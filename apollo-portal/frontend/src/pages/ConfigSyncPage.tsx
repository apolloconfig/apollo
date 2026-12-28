/*
 * Copyright 2025 Apollo Authors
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
import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  DiffOutlined,
  SyncOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Empty,
  Select,
  Skeleton,
  Space,
  Steps,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { fetchEnvClusterInfo } from '@/api/config';
import {
  diffSyncItems,
  fetchNamespacesMeta,
  fetchSingleNamespace,
  syncNamespaceItems,
} from '@/api/phase2';
import { invalidateNamespaceData, queryKeys } from '@/api/queryKeys';
import type {
  OpenEnvClusterInfo,
  OpenItemDiffDTO,
  OpenItemDTO,
  OpenNamespaceDTO,
  OpenNamespaceIdentifier,
  OpenNamespaceSyncDTO,
} from '@/api/types';

interface SyncTargetReadError {
  target: OpenNamespaceIdentifier;
  message: string;
}

const EMPTY_ENV_CLUSTERS: OpenEnvClusterInfo[] = [];
const EMPTY_NAMESPACES: OpenNamespaceDTO[] = [];
const EMPTY_ITEMS: OpenItemDTO[] = [];

interface SyncPreviewSnapshot {
  sourceEnv: string;
  sourceCluster: string;
  sourceNs: string;
  syncItems: OpenNamespaceSyncDTO['syncItems'];
  targetOldValues: Record<string, Record<string, string>>;
}

function targetIdKey(target: Pick<OpenNamespaceIdentifier, 'env' | 'clusterName'>): string {
  return `${target.env}::${target.clusterName}`;
}

class PartialSyncError extends Error {
  completedTargets: OpenNamespaceIdentifier[];

  constructor(message: string, completedTargets: OpenNamespaceIdentifier[]) {
    super(message);
    this.name = 'PartialSyncError';
    this.completedTargets = completedTargets;
  }
}

class SyncTargetDriftError extends Error {
  target: OpenNamespaceIdentifier;
  driftedKeys: string[];
  completedTargets: OpenNamespaceIdentifier[];

  constructor(
    target: OpenNamespaceIdentifier,
    driftedKeys: string[],
    completedTargets: OpenNamespaceIdentifier[],
  ) {
    super(
      `Target ${target.env}/${target.clusterName} changed since preview (${driftedKeys.join(', ')})`,
    );
    this.name = 'SyncTargetDriftError';
    this.target = target;
    this.driftedKeys = driftedKeys;
    this.completedTargets = completedTargets;
  }
}

export function ConfigSyncPage() {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { appId: rawAppId = '' } = useParams();
  const appId = decodeURIComponent(rawAppId);
  const [searchParams] = useSearchParams();

  const [sourceEnv, setSourceEnv] = useState(searchParams.get('env') ?? '');
  const [sourceCluster, setSourceCluster] = useState(searchParams.get('cluster') ?? '');
  const [sourceNs, setSourceNs] = useState(searchParams.get('namespace') ?? 'application');
  const [targetPairs, setTargetPairs] = useState<string[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [excludedByTarget, setExcludedByTarget] = useState<Record<string, string[]>>({});
  const [step, setStep] = useState<0 | 1>(0);
  const [diffResults, setDiffResults] = useState<OpenItemDiffDTO[]>([]);
  const [previewSnapshot, setPreviewSnapshot] = useState<SyncPreviewSnapshot | null>(null);
  const [targetReadErrors, setTargetReadErrors] = useState<Record<string, SyncTargetReadError>>({});
  const [syncCompletedTargets, setSyncCompletedTargets] = useState<OpenNamespaceIdentifier[]>([]);
  const [partialSyncError, setPartialSyncError] = useState<string | null>(null);
  const [targetDriftError, setTargetDriftError] = useState<string | null>(null);
  const previewRequestIdRef = useRef(0);

  const {
    data: envClusters = EMPTY_ENV_CLUSTERS,
    isLoading: envLoading,
    isFetching: envFetching,
    isError: envError,
    error: envErrObj,
    refetch: refetchEnvClusters,
  } = useQuery({
    queryKey: queryKeys.envClusterInfo(appId),
    queryFn: () => fetchEnvClusterInfo(appId),
    enabled: Boolean(appId),
  });

  const clusterPairs = useMemo(() => {
    const pairs: Array<{ env: string; cluster: string; key: string; label: string }> = [];
    for (const ec of envClusters) {
      if (ec.code !== 200) continue;
      for (const c of ec.clusters ?? []) {
        pairs.push({
          env: ec.env,
          cluster: c.name,
          key: `${ec.env}::${c.name}`,
          label: `${ec.env} / ${c.name}`,
        });
      }
    }
    return pairs;
  }, [envClusters]);

  const unhealthyEnvs = useMemo(() => envClusters.filter((ec) => ec.code !== 200), [envClusters]);
  const selectedSourceEnvOutage = useMemo(
    () => unhealthyEnvs.find((ec) => ec.env === sourceEnv),
    [unhealthyEnvs, sourceEnv],
  );

  useEffect(() => {
    if (envLoading || envFetching || envError) return;
    if (selectedSourceEnvOutage) return;
    if (clusterPairs.length === 0) return;
    if (!sourceEnv || !sourceCluster) {
      const def = clusterPairs.find((p) => p.cluster === 'default') ?? clusterPairs[0];
      setSourceEnv(def.env);
      setSourceCluster(def.cluster);
    }
  }, [
    clusterPairs,
    selectedSourceEnvOutage,
    sourceEnv,
    sourceCluster,
    envLoading,
    envFetching,
    envError,
  ]);

  const {
    data: namespacesMeta = EMPTY_NAMESPACES,
    isPending: namespacesMetaPending,
    isFetching: namespacesMetaFetching,
    isError: namespacesMetaError,
    error: namespacesMetaErrObj,
    refetch: refetchNamespacesMeta,
  } = useQuery({
    queryKey: queryKeys.nsMeta(sourceEnv, appId, sourceCluster),
    queryFn: () => fetchNamespacesMeta(sourceEnv, appId, sourceCluster),
    enabled: Boolean(appId && sourceEnv && sourceCluster),
  });

  useEffect(() => {
    if (namespacesMetaPending || namespacesMetaFetching || namespacesMetaError) return;
    if (namespacesMeta.length > 0 && !namespacesMeta.some((n) => n.namespaceName === sourceNs)) {
      setSourceNs(namespacesMeta[0].namespaceName);
    }
  }, [
    namespacesMeta,
    sourceNs,
    namespacesMetaPending,
    namespacesMetaFetching,
    namespacesMetaError,
  ]);

  const {
    data: sourceDetail,
    isLoading: sourceLoading,
    isError: sourceError,
    error: sourceErrObj,
    refetch: refetchSourceDetail,
  } = useQuery({
    queryKey: queryKeys.singleNs(sourceEnv, appId, sourceCluster, sourceNs),
    queryFn: () =>
      fetchSingleNamespace({
        env: sourceEnv,
        appId,
        clusterName: sourceCluster,
        namespaceName: sourceNs,
      }),
    enabled: Boolean(appId && sourceEnv && sourceCluster && sourceNs),
  });

  const isSourceConfigHidden = Boolean(sourceDetail?.extendInfo?.isConfigHidden);

  const activeSourceItems = useMemo(() => {
    if (isSourceConfigHidden || !sourceDetail?.items) return EMPTY_ITEMS;
    return sourceDetail.items.filter((item) => item.key !== '' && !item.extendInfo?.isDeleted);
  }, [isSourceConfigHidden, sourceDetail?.items]);

  // Default select all active items when source changes
  useEffect(() => {
    previewRequestIdRef.current += 1;
    const nextKeys = activeSourceItems.map((i) => i.key);
    setSelectedKeys((prev) =>
      prev.length === nextKeys.length && prev.every((k, idx) => k === nextKeys[idx])
        ? prev
        : nextKeys,
    );
    setExcludedByTarget((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    setStep(0);
    setDiffResults((prev) => (prev.length === 0 ? prev : []));
    setPreviewSnapshot(null);
    setTargetReadErrors((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    setSyncCompletedTargets((prev) => (prev.length === 0 ? prev : []));
    setPartialSyncError(null);
    setTargetDriftError(null);
  }, [activeSourceItems]);

  const invalidatePreview = () => {
    previewRequestIdRef.current += 1;
    setExcludedByTarget({});
    setStep(0);
    setDiffResults([]);
    setPreviewSnapshot(null);
    setTargetReadErrors({});
    setSyncCompletedTargets([]);
    setPartialSyncError(null);
    setTargetDriftError(null);
  };

  const availableTargets = useMemo(
    () => clusterPairs.filter((p) => !(p.env === sourceEnv && p.cluster === sourceCluster)),
    [clusterPairs, sourceEnv, sourceCluster],
  );

  // Auto-remove invalid targets if source changed
  useEffect(() => {
    const validSet = new Set(availableTargets.map((p) => p.key));
    setTargetPairs((prev) => {
      const next = prev.filter((k) => validSet.has(k));
      return next.length === prev.length ? prev : next;
    });
  }, [availableTargets]);

  const buildPayload = (): OpenNamespaceSyncDTO => {
    const syncToNamespaces: OpenNamespaceIdentifier[] = targetPairs.map((pair) => {
      const [env, clusterName] = pair.split('::');
      return {
        appId,
        env,
        clusterName,
        namespaceName: sourceNs,
      };
    });
    const selectedSet = new Set(selectedKeys);
    const syncItems = activeSourceItems
      .filter((i) => selectedSet.has(i.key))
      .map((i) => ({
        key: i.key,
        value: i.value ?? '',
        type: i.type ?? 0,
        comment: i.comment ?? '',
        lineNum: i.lineNum,
      }));
    return { syncToNamespaces, syncItems };
  };

  const readTargetCurrentValues = async (target: OpenNamespaceIdentifier) => {
    const tKey = targetIdKey(target);
    try {
      const ns = await fetchSingleNamespace({
        env: target.env,
        appId,
        clusterName: target.clusterName,
        namespaceName: target.namespaceName,
      });
      const valueMap: Record<string, string> = {};
      if (!ns.extendInfo?.isConfigHidden) {
        for (const item of ns.items ?? []) {
          if (item.key && !item.extendInfo?.isDeleted) {
            valueMap[item.key] = item.value ?? '';
          }
        }
      }
      return { tKey, target, ok: true as const, valueMap };
    } catch (err) {
      return {
        tKey,
        target,
        ok: false as const,
        error: err instanceof Error ? err.message : t('errors.requestFailed'),
      };
    }
  };

  const previewMutation = useMutation({
    mutationFn: async (vars: {
      requestId: number;
      retryFromSnapshot?: {
        sourceEnv: string;
        sourceCluster: string;
        sourceNs: string;
        payload: OpenNamespaceSyncDTO;
      };
    }) => {
      const effectiveSourceEnv = vars.retryFromSnapshot?.sourceEnv ?? sourceEnv;
      const effectiveSourceCluster = vars.retryFromSnapshot?.sourceCluster ?? sourceCluster;
      const effectiveSourceNs = vars.retryFromSnapshot?.sourceNs ?? sourceNs;
      const payload = vars.retryFromSnapshot?.payload ?? buildPayload();
      const [diffs, targetDetails] = await Promise.all([
        diffSyncItems({
          env: effectiveSourceEnv,
          appId,
          clusterName: effectiveSourceCluster,
          namespaceName: effectiveSourceNs,
          payload,
        }),
        Promise.all(payload.syncToNamespaces.map((target) => readTargetCurrentValues(target))),
      ]);
      const targetOldValues: Record<string, Record<string, string>> = {};
      const readErrors: Record<string, SyncTargetReadError> = {};
      for (const result of targetDetails) {
        if (result.ok) {
          targetOldValues[result.tKey] = result.valueMap;
        } else {
          readErrors[result.tKey] = { target: result.target, message: result.error };
        }
      }
      const snapshot: SyncPreviewSnapshot = {
        sourceEnv: effectiveSourceEnv,
        sourceCluster: effectiveSourceCluster,
        sourceNs: effectiveSourceNs,
        syncItems: payload.syncItems,
        targetOldValues,
      };
      return { diffs: diffs ?? [], snapshot, readErrors, requestId: vars.requestId };
    },
    onSuccess: ({ diffs, snapshot, readErrors, requestId }) => {
      if (requestId !== previewRequestIdRef.current) return;
      setExcludedByTarget({});
      setDiffResults(diffs);
      setPreviewSnapshot(snapshot);
      setTargetReadErrors(readErrors);
      setStep(1);
      setSyncCompletedTargets([]);
      setPartialSyncError(null);
      setTargetDriftError(null);
    },
    onError: (err: Error, vars) => {
      if (vars.requestId !== previewRequestIdRef.current) return;
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const handleRetryCoupledPreview = () => {
    const retryTargets =
      diffResults.length > 0
        ? diffResults.map((d) => d.namespace)
        : failedTargetReadEntries.map((e) => e.target);
    previewRequestIdRef.current += 1;
    previewMutation.mutate({
      requestId: previewRequestIdRef.current,
      retryFromSnapshot: previewSnapshot
        ? {
            sourceEnv: previewSnapshot.sourceEnv,
            sourceCluster: previewSnapshot.sourceCluster,
            sourceNs: previewSnapshot.sourceNs,
            payload: {
              syncToNamespaces: retryTargets,
              syncItems: previewSnapshot.syncItems,
            },
          }
        : undefined,
    });
  };

  const failedTargetReadEntries = useMemo(
    () => Object.values(targetReadErrors),
    [targetReadErrors],
  );
  const hasTargetReadErrors = failedTargetReadEntries.length > 0;

  const syncMutation = useMutation({
    mutationFn: async (vars: {
      snapshot: SyncPreviewSnapshot;
      diffs: OpenItemDiffDTO[];
      excluded: Record<string, string[]>;
    }) => {
      const { snapshot, diffs, excluded } = vars;
      const syncedTargets: OpenNamespaceIdentifier[] = [];

      // Always sync target-by-target so per-target exclusions are exact, target drift
      // is detected before overwriting, and any partial progress is reported accurately.
      for (const diff of diffs) {
        const tKey = targetIdKey(diff.namespace);
        const excludedSet = new Set(excluded[tKey] ?? []);
        const createKeys = new Set((diff.createItems ?? []).map((item) => item.key));
        const updateKeys = new Set((diff.updateItems ?? []).map((item) => item.key));
        const perTargetItems = snapshot.syncItems.filter(
          (item) =>
            !excludedSet.has(item.key) && (createKeys.has(item.key) || updateKeys.has(item.key)),
        );
        if (perTargetItems.length === 0) continue;

        const liveTarget = await readTargetCurrentValues(diff.namespace);
        if (!liveTarget.ok) {
          if (syncedTargets.length > 0) {
            throw new PartialSyncError(liveTarget.error, syncedTargets);
          }
          throw new Error(liveTarget.error);
        }

        const expectedValues = snapshot.targetOldValues[tKey] ?? {};
        const driftedKeys = perTargetItems
          .map((item) => item.key)
          .filter((key) => liveTarget.valueMap[key] !== expectedValues[key]);
        if (driftedKeys.length > 0) {
          throw new SyncTargetDriftError(diff.namespace, driftedKeys, syncedTargets);
        }

        try {
          await syncNamespaceItems({
            env: snapshot.sourceEnv,
            appId,
            clusterName: snapshot.sourceCluster,
            namespaceName: snapshot.sourceNs,
            payload: {
              syncToNamespaces: [diff.namespace],
              syncItems: perTargetItems,
            },
          });
          syncedTargets.push(diff.namespace);
        } catch (err) {
          const msg = err instanceof Error ? err.message : t('errors.requestFailed');
          if (syncedTargets.length > 0) {
            throw new PartialSyncError(msg, syncedTargets);
          }
          throw err;
        }
      }

      return syncedTargets;
    },
    onSuccess: (targets) => {
      message.success(t('syncPage.syncSuccess'));
      setPartialSyncError(null);
      setTargetDriftError(null);
      setSyncCompletedTargets(targets);
      setPreviewSnapshot(null);
    },
    onError: (err: Error, vars) => {
      if (err instanceof SyncTargetDriftError) {
        setTargetDriftError(err.message);
        setPreviewSnapshot((prev) => (prev === vars.snapshot ? null : prev));
        if (err.completedTargets.length > 0) {
          setSyncCompletedTargets(err.completedTargets);
          setPartialSyncError(err.message);
        }
        message.warning(err.message);
        return;
      }
      if (err instanceof PartialSyncError) {
        setSyncCompletedTargets(err.completedTargets);
        setPartialSyncError(err.message);
        setPreviewSnapshot((prev) => (prev === vars.snapshot ? null : prev));
      }
      message.error(err.message || t('errors.requestFailed'));
    },
    onSettled: (_data, _error, vars) => {
      // Invalidate every attempted target on BOTH success and failure so partial server writes never leave stale cache.
      for (const diff of vars.diffs) {
        void invalidateNamespaceData(queryClient, {
          env: diff.namespace.env,
          appId,
          clusterName: diff.namespace.clusterName,
          namespaceName: diff.namespace.namespaceName,
          includeReleases: false,
        });
      }
    },
  });

  const itemColumns: ColumnsType<OpenItemDTO> = [
    {
      title: t('configTable.key'),
      dataIndex: 'key',
      key: 'key',
      width: '32%',
      render: (key: string) => (
        <span className="apollo-mono apollo-key-text text-xs font-semibold">{key}</span>
      ),
    },
    {
      title: t('configTable.value'),
      dataIndex: 'value',
      key: 'value',
      render: (val: string) => (
        <pre className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap">
          {val === '' ? t('configTable.emptyValue') : val}
        </pre>
      ),
    },
    {
      title: t('configTable.comment'),
      dataIndex: 'comment',
      key: 'comment',
      width: '22%',
      render: (comment?: string) => (
        <span className="text-xs opacity-75 break-words">{comment || '—'}</span>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto px-6 py-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Space size={8} className="mb-1">
            <Button
              size="small"
              icon={<ArrowLeftOutlined />}
              onClick={() =>
                navigate(
                  `/apps/${encodeURIComponent(appId)}?env=${encodeURIComponent(sourceEnv)}&cluster=${encodeURIComponent(sourceCluster)}&namespace=${encodeURIComponent(sourceNs)}`,
                )
              }
            >
              {t('nav.workbench')}
            </Button>
            <Tag className="apollo-mono m-0">{appId}</Tag>
          </Space>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {t('syncPage.title')}
          </Typography.Title>
          <Typography.Text type="secondary" className="text-xs">
            {t('syncPage.subtitle')}
          </Typography.Text>
        </div>
      </div>

      <div className="apollo-surface rounded-xl p-4">
        <Steps
          size="small"
          current={step}
          items={[{ title: t('syncPage.stepSelect') }, { title: t('syncPage.stepPreview') }]}
        />
      </div>

      {partialSyncError && (
        <Alert
          type="warning"
          showIcon
          data-testid="sync-partial-error-alert"
          title={t('syncPage.partialSyncTitle', {
            count: syncCompletedTargets.length,
            message: partialSyncError,
          })}
          description={
            <div className="flex flex-col gap-2 mt-1">
              <span>{t('syncPage.partialSyncDesc')}</span>
              <Space wrap>
                {syncCompletedTargets.map((target) => (
                  <Button
                    key={`${target.env}::${target.clusterName}`}
                    size="small"
                    onClick={() =>
                      navigate(
                        `/apps/${encodeURIComponent(appId)}?env=${encodeURIComponent(target.env)}&cluster=${encodeURIComponent(target.clusterName)}&namespace=${encodeURIComponent(target.namespaceName)}`,
                      )
                    }
                  >
                    {t('syncPage.openTarget')}: {target.env} / {target.clusterName}
                  </Button>
                ))}
                <Button
                  size="small"
                  type="primary"
                  disabled={syncMutation.isPending}
                  onClick={invalidatePreview}
                >
                  {t('syncPage.repreviewBtn')}
                </Button>
              </Space>
            </div>
          }
        />
      )}

      {!partialSyncError && syncCompletedTargets.length > 0 && (
        <Alert
          type="success"
          showIcon
          icon={<CheckCircleOutlined />}
          data-testid="sync-success-alert"
          title={t('syncPage.syncSuccess')}
          description={
            <Space wrap className="mt-2">
              {syncCompletedTargets.map((target) => (
                <Button
                  key={`${target.env}::${target.clusterName}`}
                  size="small"
                  onClick={() =>
                    navigate(
                      `/apps/${encodeURIComponent(appId)}?env=${encodeURIComponent(target.env)}&cluster=${encodeURIComponent(target.clusterName)}&namespace=${encodeURIComponent(target.namespaceName)}`,
                    )
                  }
                >
                  {t('syncPage.openTarget')}: {target.env} / {target.clusterName}
                </Button>
              ))}
            </Space>
          }
        />
      )}

      {unhealthyEnvs.length > 0 && (
        <Alert
          type={selectedSourceEnvOutage ? 'error' : 'warning'}
          showIcon
          title={t('errors.loadDataFailed')}
          description={unhealthyEnvs
            .map((ec) => `${ec.env}: ${ec.message || `HTTP ${ec.code}`}`)
            .join('; ')}
          action={
            <Button
              size="small"
              onClick={() => void refetchEnvClusters()}
              data-testid="sync-env-outage-retry-btn"
            >
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="sync-env-outage-alert"
        />
      )}

      {envError && clusterPairs.length > 0 && (
        <Alert
          type="error"
          showIcon
          title={t('errors.loadDataFailed')}
          description={envErrObj instanceof Error ? envErrObj.message : t('errors.requestFailed')}
          action={
            <Button size="small" onClick={() => void refetchEnvClusters()}>
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="sync-env-error-alert"
        />
      )}

      {envLoading ? (
        <div className="apollo-surface rounded-xl p-6">
          <Skeleton active paragraph={{ rows: 6 }} />
        </div>
      ) : envError && clusterPairs.length === 0 ? (
        <Alert
          type="error"
          showIcon
          title={t('errors.loadDataFailed')}
          description={envErrObj instanceof Error ? envErrObj.message : t('errors.requestFailed')}
          action={
            <Button size="small" onClick={() => void refetchEnvClusters()}>
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="sync-env-error-alert"
        />
      ) : availableTargets.length === 0 ? (
        <div className="apollo-surface rounded-xl py-12">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('syncPage.noOtherClusters')} />
        </div>
      ) : step === 0 ? (
        <div className="apollo-surface rounded-xl p-5 flex flex-col gap-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                {t('syncPage.sourceLabel')}
              </div>
              <Select
                className="w-full"
                value={sourceEnv && sourceCluster ? `${sourceEnv}::${sourceCluster}` : undefined}
                onChange={(val) => {
                  const [env, cluster] = val.split('::');
                  setSourceEnv(env);
                  setSourceCluster(cluster);
                  invalidatePreview();
                }}
                options={clusterPairs.map((p) => ({ value: p.key, label: p.label }))}
                data-testid="sync-source-cluster"
              />
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                {t('workbench.namespaces')}
              </div>
              <Select
                className="w-full"
                value={sourceNs || undefined}
                onChange={(ns) => {
                  setSourceNs(ns);
                  invalidatePreview();
                }}
                options={namespacesMeta.map((n) => ({
                  value: n.namespaceName,
                  label: n.namespaceName,
                }))}
                data-testid="sync-source-namespace"
              />
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                {t('syncPage.targetsLabel')}
              </div>
              <Select
                mode="multiple"
                className="w-full"
                value={targetPairs}
                onChange={(vals) => {
                  setTargetPairs(vals);
                  invalidatePreview();
                }}
                placeholder={t('syncPage.targetsPlaceholder')}
                options={availableTargets.map((p) => ({ value: p.key, label: p.label }))}
                data-testid="sync-targets-select"
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <Typography.Text strong className="text-xs">
              {t('syncPage.selectItemsLabel', {
                selected: selectedKeys.length,
                total: activeSourceItems.length,
              })}
            </Typography.Text>

            <Button
              type="primary"
              icon={<DiffOutlined />}
              disabled={
                isSourceConfigHidden ||
                targetPairs.length === 0 ||
                selectedKeys.length === 0 ||
                syncMutation.isPending
              }
              loading={previewMutation.isPending}
              onClick={() => {
                previewRequestIdRef.current += 1;
                previewMutation.mutate({ requestId: previewRequestIdRef.current });
              }}
              data-testid="sync-preview-btn"
            >
              {t('syncPage.previewDiffBtn')}
            </Button>
          </div>

          {(namespacesMetaError || sourceError) && (
            <Alert
              type="error"
              showIcon
              title={t('errors.loadDataFailed')}
              description={
                [
                  namespacesMetaError && namespacesMetaErrObj instanceof Error
                    ? namespacesMetaErrObj.message
                    : null,
                  sourceError && sourceErrObj instanceof Error ? sourceErrObj.message : null,
                ]
                  .filter(Boolean)
                  .join('; ') || t('errors.requestFailed')
              }
              action={
                <Button
                  size="small"
                  onClick={() => {
                    if (namespacesMetaError) void refetchNamespacesMeta();
                    if (sourceError) void refetchSourceDetail();
                  }}
                >
                  {t('errors.retryBtn')}
                </Button>
              }
              data-testid="sync-source-error-alert"
            />
          )}

          {isSourceConfigHidden ? (
            <Alert
              type="warning"
              showIcon
              title={t('workbench.configHiddenTitle')}
              description={t('workbench.configHiddenDesc')}
              data-testid="sync-config-hidden-alert"
            />
          ) : !sourceDetail && sourceError ? null : (
            <Table<OpenItemDTO>
              rowKey="key"
              loading={sourceLoading}
              columns={itemColumns}
              dataSource={activeSourceItems}
              size="small"
              pagination={{ pageSize: 30, hideOnSinglePage: activeSourceItems.length <= 30 }}
              rowSelection={{
                selectedRowKeys: selectedKeys,
                onChange: (keys) => {
                  previewRequestIdRef.current += 1;
                  setSelectedKeys(keys.map(String));
                },
              }}
            />
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {targetDriftError && !partialSyncError && (
            <Alert
              type="warning"
              showIcon
              data-testid="sync-target-drift-alert"
              title={targetDriftError}
              action={
                <Button size="small" type="primary" onClick={invalidatePreview}>
                  {t('syncPage.repreviewBtn')}
                </Button>
              }
            />
          )}

          {hasTargetReadErrors && (
            <Alert
              type="error"
              showIcon
              data-testid="sync-target-read-error-alert"
              title={t('syncPage.targetReadErrorTitle', {
                targets: failedTargetReadEntries
                  .map((e) => `${e.target.env} / ${e.target.clusterName}`)
                  .join(', '),
              })}
              description={t('syncPage.targetReadErrorDesc')}
              action={
                <Button
                  size="small"
                  loading={previewMutation.isPending}
                  onClick={handleRetryCoupledPreview}
                  data-testid="sync-target-retry-btn"
                >
                  {t('errors.retryBtn')}
                </Button>
              }
            />
          )}

          <Alert
            type="warning"
            showIcon
            data-testid="sync-concurrency-warning"
            title={t('syncPage.concurrencyWarning')}
          />

          <div className="apollo-surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <Typography.Text type="secondary" className="text-xs">
              {t('syncPage.draftReminder')}
            </Typography.Text>

            <Space>
              <Button disabled={syncMutation.isPending} onClick={invalidatePreview}>
                {t('syncPage.backBtn')}
              </Button>
              <Button
                type="primary"
                icon={<SyncOutlined />}
                disabled={
                  !previewSnapshot ||
                  hasTargetReadErrors ||
                  previewMutation.isPending ||
                  diffResults.reduce((acc, d) => {
                    const excludedSet = new Set(excludedByTarget[targetIdKey(d.namespace)] ?? []);
                    const activeCreates = (d.createItems ?? []).filter(
                      (i) => !excludedSet.has(i.key),
                    ).length;
                    const activeUpdates = (d.updateItems ?? []).filter(
                      (i) => !excludedSet.has(i.key),
                    ).length;
                    return acc + activeCreates + activeUpdates;
                  }, 0) === 0
                }
                loading={syncMutation.isPending}
                onClick={() => {
                  if (!previewSnapshot || hasTargetReadErrors) return;
                  syncMutation.mutate({
                    snapshot: previewSnapshot,
                    diffs: diffResults,
                    excluded: excludedByTarget,
                  });
                }}
                data-testid="sync-confirm-btn"
              >
                {t('syncPage.confirmSyncBtn')}
              </Button>
            </Space>
          </div>

          {diffResults.map((diff) => {
            const tKey = targetIdKey(diff.namespace);
            const excludedKeys = excludedByTarget[tKey] ?? [];
            const excludedSet = new Set(excludedKeys);
            const createList = (diff.createItems ?? []).filter((i) => !excludedSet.has(i.key));
            const updateList = (diff.updateItems ?? []).filter((i) => !excludedSet.has(i.key));
            const targetOldMap = previewSnapshot?.targetOldValues[tKey] ?? {};
            const rows = [
              ...createList.map((item) => ({
                ...item,
                _action: 'create' as const,
                _oldValue: undefined as string | undefined,
              })),
              ...updateList.map((item) => ({
                ...item,
                _action: 'update' as const,
                _oldValue:
                  item.extendInfo?.oldValue !== undefined
                    ? item.extendInfo.oldValue
                    : targetOldMap[item.key],
              })),
            ];

            return (
              <Card
                key={tKey}
                className="apollo-surface"
                size="small"
                title={
                  <Space wrap>
                    <span className="apollo-mono font-semibold text-xs">
                      {diff.namespace.env} / {diff.namespace.clusterName} /{' '}
                      {diff.namespace.namespaceName}
                    </span>
                    <Tag color="success" className="apollo-mono m-0 text-xs">
                      {t('syncPage.willCreate', { count: createList.length })}
                    </Tag>
                    <Tag color="warning" className="apollo-mono m-0 text-xs">
                      {t('syncPage.willUpdate', { count: updateList.length })}
                    </Tag>
                    {excludedKeys.length > 0 && (
                      <Space size={4}>
                        <Tag className="apollo-mono m-0 text-xs">
                          {t('syncPage.excludedCount', { count: excludedKeys.length })}
                        </Tag>
                        <Button
                          size="small"
                          type="link"
                          className="px-1 text-xs"
                          icon={<UndoOutlined />}
                          disabled={
                            !previewSnapshot || Boolean(partialSyncError) || syncMutation.isPending
                          }
                          onClick={() =>
                            setExcludedByTarget((prev) => {
                              const next = { ...prev };
                              delete next[tKey];
                              return next;
                            })
                          }
                          data-testid={`sync-restore-${diff.namespace.env}-${diff.namespace.clusterName}`}
                        >
                          {t('syncPage.restoreExcludedBtn')}
                        </Button>
                      </Space>
                    )}
                  </Space>
                }
              >
                {diff.message && (
                  <Alert
                    type="warning"
                    showIcon
                    className="mb-3"
                    title={t('syncPage.permissionWarning', { message: diff.message })}
                  />
                )}
                {rows.length === 0 ? (
                  <Typography.Text type="secondary" className="text-xs">
                    {t('syncPage.noChangesForTarget')}
                  </Typography.Text>
                ) : (
                  <Table
                    rowKey="key"
                    size="small"
                    tableLayout="fixed"
                    pagination={false}
                    dataSource={rows}
                    columns={[
                      {
                        title: t('common.status'),
                        dataIndex: '_action',
                        width: 92,
                        render: (action: 'create' | 'update') =>
                          action === 'create' ? (
                            <Tag color="success">{t('configTable.statusNew')}</Tag>
                          ) : (
                            <Tag color="warning">{t('configTable.statusModified')}</Tag>
                          ),
                      },
                      {
                        title: t('configTable.key'),
                        dataIndex: 'key',
                        width: '22%',
                        render: (k: string) => (
                          <span className="apollo-mono text-xs font-semibold break-all">{k}</span>
                        ),
                      },
                      {
                        title: t('syncPage.targetOldValue'),
                        dataIndex: '_oldValue',
                        width: '28%',
                        render: (oldVal: string | undefined, row) =>
                          row._action === 'create' ? (
                            <span className="text-xs opacity-45">—</span>
                          ) : targetReadErrors[tKey] ? (
                            <Tag color="error" className="m-0 text-xs">
                              {t('syncPage.targetReadErrorBadge')}
                            </Tag>
                          ) : oldVal === undefined ? (
                            <span className="text-xs opacity-45">—</span>
                          ) : (
                            <pre
                              className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap opacity-75"
                              data-testid={`sync-old-value-${row.key}`}
                            >
                              {oldVal === '' ? t('configTable.emptyValue') : oldVal}
                            </pre>
                          ),
                      },
                      {
                        title: t('syncPage.sourceNewValue'),
                        dataIndex: 'value',
                        render: (v: string, row) => (
                          <pre
                            className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap"
                            data-testid={`sync-new-value-${row.key}`}
                          >
                            {v === '' ? t('configTable.emptyValue') : v}
                          </pre>
                        ),
                      },
                      {
                        title: t('common.actions'),
                        key: 'exclude',
                        width: 84,
                        render: (_, row) => (
                          <Tooltip title={t('syncPage.excludeKeyTooltip')}>
                            <Button
                              type="text"
                              size="small"
                              danger
                              icon={<CloseOutlined />}
                              disabled={
                                !previewSnapshot ||
                                Boolean(partialSyncError) ||
                                syncMutation.isPending
                              }
                              onClick={() =>
                                setExcludedByTarget((prev) => ({
                                  ...prev,
                                  [tKey]: [...(prev[tKey] ?? []), row.key],
                                }))
                              }
                              data-testid={`sync-exclude-${diff.namespace.env}-${diff.namespace.clusterName}-${row.key}`}
                            >
                              {t('syncPage.excludeKeyBtn')}
                            </Button>
                          </Tooltip>
                        ),
                      },
                    ]}
                  />
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
