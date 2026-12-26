/*
 * Copyright 2026 Apollo Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

export class StalePreviewError<TSnapshot> extends Error {
  readonly latestSnapshot: TSnapshot;

  constructor(latestSnapshot: TSnapshot, message = 'Preview snapshot changed before commit') {
    super(message);
    this.name = 'StalePreviewError';
    this.latestSnapshot = latestSnapshot;
  }
}

export interface UseVerifiedActionPreviewOptions<TSnapshot, TPayload, TResult> {
  /** Whether the preview modal or confirmation step is currently open/active. */
  open: boolean;
  /** Stable React Query key prefix (an internal openSeq is appended automatically). */
  queryKeyBase: readonly unknown[];
  /** Fetches a fresh server snapshot. MUST NOT swallow errors (fail-closed). */
  fetchSnapshot: () => Promise<TSnapshot>;
  /** Deterministic string fingerprint of snapshot fields relevant to the commit. */
  fingerprint: (snapshot: TSnapshot) => string;
  /** Executes the commit mutation once the fresh fingerprint matches the preview. */
  commit: (payload: TPayload, verifiedSnapshot: TSnapshot) => Promise<TResult>;
  /** Optional callback invoked when commit succeeds. */
  onCommitted?: (
    result: TResult,
    verifiedSnapshot: TSnapshot,
    payload: TPayload,
  ) => void | Promise<void>;
  /** Optional callback invoked when concurrent drift is detected before commit. */
  onDrift?: (latestSnapshot: TSnapshot) => void;
  /** Optional callback for non-drift commit failures. */
  onCommitError?: (error: unknown) => void;
}

export interface UseVerifiedActionPreviewResult<TSnapshot, TPayload, TResult> {
  snapshot: TSnapshot | null;
  openSeq: number;
  isInitialLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  error: unknown;
  isReady: boolean;
  driftDetected: boolean;
  isCommitting: boolean;
  retry: () => void;
  resetDrift: () => void;
  verifyAndCommit: (payload: TPayload) => void;
  verifyAndCommitAsync: (payload: TPayload) => Promise<{
    result: TResult;
    verifiedSnapshot: TSnapshot;
    payload: TPayload;
  }>;
}

/**
 * Shared fail-closed preview + pre-commit verification hook for destructive/publish modals
 * (Master Publish, Gray Publish, Gray Merge-to-Master, Rollback, etc.).
 *
 * Guarantees:
 * 1. Fresh server read on every open (via monotonic openSeq + staleTime: 0 / gcTime: 0).
 * 2. Fail-closed: preview errors disable commit and expose retry().
 * 3. Pre-commit re-verification: re-fetches immediately before commit; if fingerprint drifted,
 *    refreshes displayed snapshot, sets driftDetected=true, and aborts commit without closing.
 */
export function useVerifiedActionPreview<TSnapshot, TPayload = void, TResult = unknown>({
  open,
  queryKeyBase,
  fetchSnapshot,
  fingerprint,
  commit,
  onCommitted,
  onDrift,
  onCommitError,
}: UseVerifiedActionPreviewOptions<TSnapshot, TPayload, TResult>): UseVerifiedActionPreviewResult<
  TSnapshot,
  TPayload,
  TResult
> {
  const baseKeySignature = JSON.stringify(queryKeyBase);
  const [state, setState] = useState<{
    prevOpen: boolean;
    prevBaseKey: string;
    openSeq: number;
    overrideSnapshot: TSnapshot | null;
    driftDetected: boolean;
  }>({
    prevOpen: false,
    prevBaseKey: baseKeySignature,
    openSeq: 0,
    overrideSnapshot: null,
    driftDetected: false,
  });

  if (open !== state.prevOpen || baseKeySignature !== state.prevBaseKey) {
    setState((prev) => ({
      prevOpen: open,
      prevBaseKey: baseKeySignature,
      openSeq: open ? prev.openSeq + 1 : prev.openSeq,
      overrideSnapshot: null,
      driftDetected: false,
    }));
  }

  const query = useQuery({
    queryKey: [...queryKeyBase, state.openSeq],
    queryFn: fetchSnapshot,
    enabled: open && state.openSeq > 0,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const snapshot = state.overrideSnapshot ?? query.data ?? null;
  const isInitialLoading = open && !snapshot && (query.isPending || query.isFetching);
  const isFetching = open && query.isFetching;
  const isError = open && query.isError && !state.overrideSnapshot;
  const isReady = open && Boolean(snapshot) && !isError && !isFetching;

  const retry = useCallback(() => {
    setState((prev) => ({
      ...prev,
      overrideSnapshot: null,
      driftDetected: false,
    }));
    void query.refetch();
  }, [query]);

  const resetDrift = useCallback(() => {
    setState((prev) => (prev.driftDetected ? { ...prev, driftDetected: false } : prev));
  }, []);

  const commitMutation = useMutation({
    mutationFn: async (payload: TPayload) => {
      if (!snapshot) {
        throw new Error('Preview snapshot is not ready');
      }
      const displayedFingerprint = fingerprint(snapshot);
      const latestSnapshot = await fetchSnapshot();
      const latestFingerprint = fingerprint(latestSnapshot);
      if (latestFingerprint !== displayedFingerprint) {
        throw new StalePreviewError(latestSnapshot);
      }
      const result = await commit(payload, latestSnapshot);
      return { result, verifiedSnapshot: latestSnapshot, payload };
    },
    onSuccess: async ({ result, verifiedSnapshot, payload }) => {
      setState((prev) => ({ ...prev, driftDetected: false }));
      await onCommitted?.(result, verifiedSnapshot, payload);
    },
    onError: (err) => {
      if (err instanceof StalePreviewError) {
        const latest = err.latestSnapshot as TSnapshot;
        setState((prev) => ({
          ...prev,
          overrideSnapshot: latest,
          driftDetected: true,
        }));
        onDrift?.(latest);
        return;
      }
      onCommitError?.(err);
    },
  });

  return {
    snapshot,
    openSeq: state.openSeq,
    isInitialLoading,
    isFetching,
    isError,
    error: query.error,
    isReady,
    driftDetected: state.driftDetected,
    isCommitting: commitMutation.isPending,
    retry,
    resetDrift,
    verifyAndCommit: (payload: TPayload) => commitMutation.mutate(payload),
    verifyAndCommitAsync: (payload: TPayload) => commitMutation.mutateAsync(payload),
  };
}
