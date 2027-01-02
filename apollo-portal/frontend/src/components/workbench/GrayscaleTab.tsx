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
  BranchesOutlined,
  CloudUploadOutlined,
  CodeOutlined,
  DeleteOutlined,
  DesktopOutlined,
  EditOutlined,
  HistoryOutlined,
  MergeCellsOutlined,
  PlusOutlined,
  ReloadOutlined,
  RollbackOutlined,
  SafetyOutlined,
  SearchOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Checkbox,
  Collapse,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Skeleton,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createBranch,
  deleteBranch,
  fetchBranch,
  fetchGrayRules,
  mergeBranchToMaster,
  publishGrayRelease,
  updateGrayRules,
} from '@/api/branches';
import { createItem, deleteItem, fetchNamespaceLock, updateItem } from '@/api/config';
import { fetchInstancesByRelease } from '@/api/instances';
import { fetchSingleNamespace } from '@/api/phase2';
import { invalidateNamespaceData, queryKeys } from '@/api/queryKeys';
import { fetchActiveReleases } from '@/api/releases';
import type {
  ItemType,
  OpenGrayReleaseRuleDTO,
  OpenGrayReleaseRuleItemDTO,
  OpenInstanceDTO,
  OpenItemDTO,
  OpenNamespaceDTO,
  OpenNamespaceLockDTO,
  OpenReleaseDTO,
  OpenUserInfoDTO,
} from '@/api/types';
import { MonacoDiffViewer } from '@/components/MonacoConfigEditor';
import { ConfigTextTab } from '@/components/workbench/ConfigTextTab';
import { ReleaseHistoryTab } from '@/components/workbench/ReleaseHistoryTab';
import { useUnsavedChanges } from '@/contexts/UnsavedChangesContext';
import { useVerifiedActionPreview } from '@/hooks/useVerifiedActionPreview';
import type { ThemePreset } from '@/theme/presets';
import {
  formatToMonacoLanguage,
  getVisibleTableItems,
  isPropertiesFormat,
  serializeConfigurationsToText,
} from '@/utils/format';

interface BranchTableItem extends OpenItemDTO {
  _masterExists: boolean;
  _masterReleaseValue?: string;
}

interface GrayscaleTabProps {
  env: string;
  appId: string;
  clusterName: string;
  masterNamespace: OpenNamespaceDTO;
  currentUser?: OpenUserInfoDTO;
  themePreset: ThemePreset;
  canModify?: boolean;
  canRelease?: boolean;
  onMasterChanged: () => void;
}

interface BranchItemFormValues {
  key: string;
  value: string;
  type: ItemType;
  comment: string;
}

interface RuleFormValues {
  clientAppId: string;
  applyAll: boolean;
  allIps: boolean;
  allLabels: boolean;
  ipsText: string;
  labelsText: string;
}

interface ReleaseFormValues {
  releaseTitle: string;
  releaseComment: string;
  isEmergencyPublish: boolean;
  deleteBranch: boolean;
}

interface GrayPublishSnapshot {
  branch: OpenNamespaceDTO | null;
  masterConfig: Record<string, string>;
  latestBranchConfig?: Record<string, string>;
  lock: OpenNamespaceLockDTO | null;
}

interface GrayMergeSnapshot {
  branch: OpenNamespaceDTO | null;
  masterNamespace: OpenNamespaceDTO;
  masterConfig: Record<string, string>;
  masterLock: OpenNamespaceLockDTO | null;
}

type GrayRuleMutationIntent =
  | {
      mode: 'upsert';
      originalAppId: string | null;
      nextItem: OpenGrayReleaseRuleItemDTO;
      expectedBaseline: OpenGrayReleaseRuleItemDTO[];
    }
  | {
      mode: 'delete';
      targetAppId: string;
      expectedBaseline: OpenGrayReleaseRuleItemDTO[];
    };

class GrayRulesConflictError extends Error {
  readonly liveRules: OpenGrayReleaseRuleDTO | null;

  constructor(liveRules: OpenGrayReleaseRuleDTO | null) {
    super('Grayscale rules changed concurrently');
    this.name = 'GrayRulesConflictError';
    this.liveRules = liveRules;
  }
}

function canonicalizeGrayRules(items: readonly OpenGrayReleaseRuleItemDTO[] | undefined): string {
  const normalized = (items ?? [])
    .map((item) => ({
      clientAppId: item.clientAppId.toLowerCase(),
      clientIpList: [...item.clientIpList].sort(),
      clientLabelList: [...item.clientLabelList].sort(),
    }))
    .sort((a, b) => a.clientAppId.localeCompare(b.clientAppId));
  return JSON.stringify(normalized);
}

const EMPTY_RELEASES: OpenReleaseDTO[] = [];
const EMPTY_RULES: OpenGrayReleaseRuleItemDTO[] = [];
const EMPTY_INSTANCES: OpenInstanceDTO[] = [];
const EMPTY_CONFIG: Record<string, string> = {};

function computePreservedGrayDelKeys(
  masterConfig: Record<string, string>,
  latestBranchConfig: Record<string, string> | undefined,
  branchItems: OpenItemDTO[] | undefined,
): string[] {
  if (!latestBranchConfig) return [];
  const activeBranchKeys = new Set(
    (branchItems ?? []).filter((i) => i.key && !i.extendInfo?.isDeleted).map((i) => i.key),
  );
  return Object.keys(masterConfig)
    .filter((k) => !Object.hasOwn(latestBranchConfig, k) && !activeBranchKeys.has(k))
    .sort((a, b) => a.localeCompare(b));
}

function computeEffectiveGrayConfig(
  masterConfig: Record<string, string>,
  items: OpenItemDTO[] | undefined,
  grayDelKeys?: readonly string[],
): Record<string, string> {
  const mergedConfig: Record<string, string> = { ...masterConfig };
  for (const item of items ?? []) {
    if (!item.key || item.extendInfo?.isDeleted) continue;
    mergedConfig[item.key] = item.value ?? '';
  }
  for (const key of grayDelKeys ?? []) {
    delete mergedConfig[key];
  }
  return mergedConfig;
}

function serializeBranchItemsSignature(items: OpenItemDTO[] | undefined) {
  return (items ?? [])
    .map((i) => ({
      k: i.key,
      v: i.value ?? '',
      c: i.comment ?? '',
      m: Boolean(i.extendInfo?.isModified),
      d: Boolean(i.extendInfo?.isDeleted),
      n: Boolean(i.extendInfo?.isNewlyAdded),
      o: i.extendInfo?.oldValue ?? '',
    }))
    .sort((a, b) => a.k.localeCompare(b.k));
}

function buildGrayPublishFingerprint(snapshot: GrayPublishSnapshot, format?: string): string {
  const preservedGrayDelKeys = computePreservedGrayDelKeys(
    snapshot.masterConfig,
    snapshot.latestBranchConfig,
    snapshot.branch?.items,
  );
  const effective = computeEffectiveGrayConfig(
    snapshot.masterConfig,
    snapshot.branch?.items,
    preservedGrayDelKeys,
  );
  const baseline = snapshot.latestBranchConfig ?? snapshot.masterConfig;
  return JSON.stringify({
    orig: serializeConfigurationsToText(baseline, format),
    mod: serializeConfigurationsToText(effective, format),
    master: serializeConfigurationsToText(snapshot.masterConfig, format),
    grayDelKeys: preservedGrayDelKeys,
    items: serializeBranchItemsSignature(snapshot.branch?.items),
    lock: {
      isLocked: Boolean(snapshot.lock?.isLocked),
      lockedBy: snapshot.lock?.lockedBy ?? '',
      emergency: Boolean(snapshot.lock?.isEmergencyPublishAllowed),
    },
  });
}

function buildGrayMergeFingerprint(snapshot: GrayMergeSnapshot, format?: string): string {
  const effective = computeEffectiveGrayConfig(snapshot.masterConfig, snapshot.branch?.items);
  return JSON.stringify({
    orig: serializeConfigurationsToText(snapshot.masterConfig, format),
    mod: serializeConfigurationsToText(effective, format),
    branchItems: serializeBranchItemsSignature(snapshot.branch?.items),
    masterDraftCnt: snapshot.masterNamespace.extendInfo?.itemModifiedCnt ?? 0,
    masterItems: serializeBranchItemsSignature(snapshot.masterNamespace.items),
    masterLock: {
      isLocked: Boolean(snapshot.masterLock?.isLocked),
      lockedBy: snapshot.masterLock?.lockedBy ?? '',
      emergency: Boolean(snapshot.masterLock?.isEmergencyPublishAllowed),
    },
  });
}

function splitTokens(raw?: string): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

export function GrayscaleTab({
  env,
  appId,
  clusterName,
  masterNamespace,
  currentUser,
  themePreset,
  canModify = true,
  canRelease = true,
  onMasterChanged,
}: GrayscaleTabProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const queryClient = useQueryClient();
  const { setSourceDirty, confirmExternalNavigation } = useUnsavedChanges();

  const namespaceName = masterNamespace.namespaceName;
  const isProps = isPropertiesFormat(masterNamespace.format);
  const isOwnedPublic = Boolean(
    masterNamespace.isPublic &&
      (!masterNamespace.extendInfo?.parentAppId ||
        masterNamespace.extendInfo.parentAppId === appId),
  );

  const [subTab, setSubTab] = useState<'items' | 'rules' | 'history' | 'instances'>('items');
  const [masterFilter, setMasterFilter] = useState('');
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<OpenItemDTO | null>(null);
  const [overrideMasterKey, setOverrideMasterKey] = useState<string | null>(null);
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingOriginalAppId, setEditingOriginalAppId] = useState<string | null>(null);
  const [ruleModalBaseline, setRuleModalBaseline] = useState<OpenGrayReleaseRuleItemDTO[] | null>(
    null,
  );
  const [ruleConflictDetected, setRuleConflictDetected] = useState(false);
  const [refreshingBranch, setRefreshingBranch] = useState(false);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [grayTextDirty, setGrayTextDirty] = useState(false);
  const [grayTextDiscardSeq, setGrayTextDiscardSeq] = useState(0);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [showNoRulesHint, setShowNoRulesHint] = useState(false);

  useEffect(() => {
    setSourceDirty('grayscale-source', grayTextDirty, () => {
      setGrayTextDirty(false);
      setGrayTextDiscardSeq((seq) => seq + 1);
    });
    return () => setSourceDirty('grayscale-source', false);
  }, [grayTextDirty, setSourceDirty]);

  const [itemForm] = Form.useForm<BranchItemFormValues>();
  const [ruleForm] = Form.useForm<RuleFormValues>();
  const [publishForm] = Form.useForm<ReleaseFormValues>();
  const [mergeForm] = Form.useForm<ReleaseFormValues>();

  const watchedApplyAll = Form.useWatch('applyAll', ruleForm) ?? false;
  const watchedAllIps = Form.useWatch('allIps', ruleForm) ?? false;
  const watchedAllLabels = Form.useWatch('allLabels', ruleForm) ?? false;
  const watchedGrayEmergency = Form.useWatch('isEmergencyPublish', publishForm) ?? false;

  const {
    data: branch,
    isLoading: branchLoading,
    isError: branchError,
    error: branchErrorObj,
    refetch: refetchBranch,
  } = useQuery({
    queryKey: queryKeys.branch(env, appId, clusterName, namespaceName),
    queryFn: () => fetchBranch({ env, appId, clusterName, namespaceName }),
  });

  const branchName = branch?.clusterName ?? '';
  const hasBranch = Boolean(branchName);

  const grayRulesQuery = useQuery({
    queryKey: queryKeys.branchRules(env, appId, clusterName, namespaceName, branchName),
    queryFn: () => fetchGrayRules({ env, appId, clusterName, namespaceName, branchName }),
    enabled: hasBranch,
    retry: false,
  });
  const branchRules = grayRulesQuery.data;
  const refetchRules = grayRulesQuery.refetch;
  const rulesReady =
    grayRulesQuery.isSuccess && !grayRulesQuery.isError && !grayRulesQuery.isFetching;

  const { data: branchLock, refetch: refetchBranchLock } = useQuery({
    queryKey: queryKeys.namespaceLock(env, appId, branchName, namespaceName),
    queryFn: async () => (await fetchNamespaceLock(env, appId, branchName, namespaceName)) ?? null,
    enabled: hasBranch,
  });

  const masterReleaseQuery = useQuery({
    queryKey: queryKeys.activeReleases(env, appId, clusterName, namespaceName, 0, 1),
    queryFn: () =>
      fetchActiveReleases({ env, appId, clusterName, namespaceName, page: 0, size: 1 }),
  });
  const masterActiveReleases = masterReleaseQuery.data ?? EMPTY_RELEASES;

  const branchReleaseQuery = useQuery({
    queryKey: queryKeys.activeReleases(env, appId, branchName, namespaceName, 0, 1),
    queryFn: () =>
      fetchActiveReleases({ env, appId, clusterName: branchName, namespaceName, page: 0, size: 1 }),
    enabled: hasBranch,
  });
  const branchActiveReleases = branchReleaseQuery.data ?? EMPTY_RELEASES;

  const releasesReady =
    masterReleaseQuery.isSuccess &&
    !masterReleaseQuery.isFetching &&
    branchReleaseQuery.isSuccess &&
    !branchReleaseQuery.isFetching;
  const releasesLoading = masterReleaseQuery.isFetching || branchReleaseQuery.isFetching;
  const releasesError = masterReleaseQuery.isError || branchReleaseQuery.isError;

  const latestBranchRelease = branchActiveReleases[0];
  const latestBranchReleaseId = latestBranchRelease?.id;
  const {
    data: branchInstancesPage,
    isLoading: branchInstancesLoading,
    isError: branchInstancesError,
    error: branchInstancesErrorObj,
    refetch: refetchBranchInstances,
  } = useQuery({
    queryKey: queryKeys.instancesByRelease(env, latestBranchReleaseId, 0, 200),
    queryFn: () =>
      fetchInstancesByRelease({ env, releaseId: latestBranchReleaseId!, page: 0, size: 200 }),
    enabled: hasBranch && subTab === 'instances' && Boolean(latestBranchReleaseId),
    retry: false,
  });

  const refreshAllBranchData = useCallback(async () => {
    setRefreshingBranch(true);
    try {
      const [, , , , branchRelRes] = await Promise.all([
        refetchBranch(),
        refetchRules(),
        refetchBranchLock(),
        masterReleaseQuery.refetch(),
        branchReleaseQuery.refetch(),
      ]);
      const freshBranchReleaseId = branchRelRes.data?.[0]?.id ?? latestBranchReleaseId;
      await Promise.all([
        invalidateNamespaceData(queryClient, {
          env,
          appId,
          clusterName,
          namespaceName,
          branchName: branchName || undefined,
        }),
        freshBranchReleaseId
          ? freshBranchReleaseId === latestBranchReleaseId && subTab === 'instances'
            ? refetchBranchInstances()
            : queryClient
                .fetchQuery({
                  queryKey: queryKeys.instancesByRelease(env, freshBranchReleaseId, 0, 200),
                  queryFn: () =>
                    fetchInstancesByRelease({
                      env,
                      releaseId: freshBranchReleaseId,
                      page: 0,
                      size: 200,
                    }),
                  staleTime: 0,
                })
                .catch(() => undefined)
          : Promise.resolve(),
      ]);
    } finally {
      setRefreshingBranch(false);
    }
  }, [
    refetchBranch,
    refetchRules,
    refetchBranchLock,
    masterReleaseQuery,
    branchReleaseQuery,
    refetchBranchInstances,
    latestBranchReleaseId,
    subTab,
    queryClient,
    env,
    appId,
    clusterName,
    namespaceName,
    branchName,
  ]);

  const masterReleaseConfig = masterActiveReleases[0]?.configurations ?? EMPTY_CONFIG;

  const masterItemsMap = useMemo(() => {
    const map = new Map<string, OpenItemDTO>();
    for (const item of getVisibleTableItems(masterNamespace.items)) {
      map.set(item.key, item);
    }
    return map;
  }, [masterNamespace.items]);

  // Port legacy Apollo Portal initBranchItems semantics (namespace-panel-directive.js):
  // Gray branch Release.configurations merges master + sparse branch overrides, so findBranch
  // emits untouched master keys as extendInfo.isDeleted=true with oldValue === masterReleaseValue.
  // Filter those inherited master keys out of branchItems and recompute branchDraftCount.
  const { branchItems, branchDraftCount, activeBranchItemsCount, inheritedMasterItems } =
    useMemo(() => {
      const visibleRaw = getVisibleTableItems(branch?.items);
      const items: BranchTableItem[] = [];
      const branchKeySet = new Set<string>();
      let draftCount = 0;
      let activeCount = 0;

      for (const item of visibleRaw) {
        const key = item.key;
        const masterItem = masterItemsMap.get(key);
        const hasMasterReleaseKey = Object.hasOwn(masterReleaseConfig, key);
        const masterPublishedExists = masterReleaseQuery.isSuccess
          ? hasMasterReleaseKey
          : Boolean(masterItem && !masterItem.extendInfo?.isNewlyAdded);
        const masterReleaseValue = hasMasterReleaseKey
          ? masterReleaseConfig[key]
          : masterItem && !masterItem.extendInfo?.isNewlyAdded
            ? masterItem.extendInfo?.isModified || masterItem.extendInfo?.isDeleted
              ? (masterItem.extendInfo.oldValue ?? '')
              : (masterItem.value ?? '')
            : undefined;

        if (item.extendInfo?.isDeleted && masterPublishedExists) {
          // Untouched master key inherited into gray release -> ignore.
          // Only show when a previously overridden gray key was reverted (oldValue !== masterReleaseValue)
          // and awaits gray republish.
          if (masterReleaseValue !== item.extendInfo.oldValue) {
            draftCount += 1;
            branchKeySet.add(key);
            items.push({
              ...item,
              _masterExists: true,
              _masterReleaseValue: masterReleaseValue,
            });
          }
        } else {
          branchKeySet.add(key);
          if (item.extendInfo?.isModified || item.extendInfo?.isDeleted) {
            draftCount += 1;
          }
          if (!item.extendInfo?.isDeleted) {
            activeCount += 1;
          }
          items.push({
            ...item,
            _masterExists: masterPublishedExists,
            _masterReleaseValue: masterReleaseValue,
          });
        }
      }

      // Derive inherited master items strictly from the PUBLISHED master release snapshot
      // (masterReleaseConfig) so unpublished master edits/additions never leak into gray
      // inheritance and unpublished master deletions stay visible until published.
      const inherited: OpenItemDTO[] = [];
      if (masterReleaseQuery.isSuccess) {
        const publishedKeys = Object.keys(masterReleaseConfig).sort((a, b) => a.localeCompare(b));
        for (const key of publishedKeys) {
          if (branchKeySet.has(key)) continue;
          const masterItem = masterItemsMap.get(key);
          inherited.push({
            key,
            value: masterReleaseConfig[key] ?? '',
            type: masterItem?.type ?? 0,
            comment: masterItem?.comment ?? '',
          });
        }
      } else {
        for (const m of getVisibleTableItems(masterNamespace.items)) {
          if (branchKeySet.has(m.key) || m.extendInfo?.isNewlyAdded) continue;
          const publishedValue =
            m.extendInfo?.isModified || m.extendInfo?.isDeleted
              ? (m.extendInfo.oldValue ?? '')
              : (m.value ?? '');
          inherited.push({
            ...m,
            value: publishedValue,
            extendInfo: undefined,
          });
        }
      }

      return {
        branchItems: items,
        branchDraftCount: draftCount,
        activeBranchItemsCount: activeCount,
        inheritedMasterItems: inherited,
      };
    }, [
      branch?.items,
      masterItemsMap,
      masterReleaseConfig,
      masterReleaseQuery.isSuccess,
      masterNamespace.items,
    ]);

  const filteredInheritedMasterItems = useMemo(() => {
    const q = masterFilter.trim().toLowerCase();
    if (!q) return inheritedMasterItems;
    return inheritedMasterItems.filter(
      (item) =>
        item.key.toLowerCase().includes(q) ||
        (item.value ?? '').toLowerCase().includes(q) ||
        (item.comment ?? '').toLowerCase().includes(q),
    );
  }, [inheritedMasterItems, masterFilter]);

  const branchHasActiveContent = useMemo(
    () => Boolean((branch?.items ?? []).some((i) => !i.extendInfo?.isDeleted)),
    [branch?.items],
  );
  // Seed an empty non-properties gray branch STRICTLY from the published master release
  // (never from unpublished master drafts); empty string if master has never been published.
  const hasMasterReleaseBaseline = masterReleaseQuery.data !== undefined;
  const nonPropsFallbackText = useMemo(() => {
    if (isProps || branchHasActiveContent || !hasMasterReleaseBaseline) return undefined;
    return masterReleaseConfig.content ?? '';
  }, [isProps, branchHasActiveContent, hasMasterReleaseBaseline, masterReleaseConfig.content]);

  const masterDraftCount = masterNamespace.extendInfo?.itemModifiedCnt ?? 0;
  const ruleItems = branchRules?.ruleItems ?? EMPTY_RULES;

  const lockedBySelf = Boolean(
    branchLock?.isLocked &&
      branchLock.lockedBy &&
      currentUser?.userId &&
      branchLock.lockedBy === currentUser.userId,
  );
  const lockedByOther = Boolean(
    branchLock?.isLocked &&
      branchLock.lockedBy &&
      currentUser?.userId &&
      branchLock.lockedBy !== currentUser.userId,
  );
  const grayEditDisabled = lockedByOther || !canModify;
  const canEditGrayRules = canModify || canRelease;
  const canMutateGrayRules = canEditGrayRules && rulesReady;
  const canDeleteBranch = canRelease || (!latestBranchReleaseId && canModify);
  const grayPublishBlockedBySelfLock = Boolean(
    lockedBySelf && !branchLock?.isEmergencyPublishAllowed,
  );

  // Mutations
  const createBranchMutation = useMutation({
    mutationFn: () => createBranch({ env, appId, clusterName, namespaceName }),
    onSuccess: () => {
      message.success(t('grayscale.branchCreated'));
      void refetchBranch();
    },
    onError: (err: Error) => message.error(err.message || t('errors.requestFailed')),
  });

  const deleteBranchMutation = useMutation({
    mutationFn: () => deleteBranch({ env, appId, clusterName, namespaceName, branchName }),
    onSuccess: () => {
      message.success(t('grayscale.branchDeleted'));
      setShowNoRulesHint(false);
      void refetchBranch();
      onMasterChanged();
    },
    onError: (err: Error) => message.error(err.message || t('errors.requestFailed')),
  });

  const saveBranchItemMutation = useMutation({
    mutationFn: async (values: BranchItemFormValues) => {
      const payload = {
        env,
        appId,
        clusterName: branchName,
        namespaceName,
        key: values.key.trim(),
        value: values.value ?? '',
        type: values.type ?? 0,
        comment: values.comment ?? '',
      };
      if (editingItem) {
        await updateItem(payload);
        return 'updated';
      }
      await createItem(payload);
      return 'created';
    },
    onSuccess: (mode) => {
      message.success(
        mode === 'created' ? t('configTable.itemCreated') : t('configTable.itemUpdated'),
      );
      setItemModalOpen(false);
      setEditingItem(null);
      setOverrideMasterKey(null);
      itemForm.resetFields();
      refreshAllBranchData();
    },
    onError: (err: Error) => message.error(err.message || t('errors.requestFailed')),
  });

  const deleteBranchItemMutation = useMutation({
    mutationFn: (key: string) =>
      deleteItem({
        env,
        appId,
        clusterName: branchName,
        namespaceName,
        key,
        operator: currentUser?.userId || 'portal-user',
      }),
    onSuccess: () => {
      message.success(t('configTable.itemDeleted'));
      refreshAllBranchData();
    },
    onError: (err: Error) => message.error(err.message || t('errors.requestFailed')),
  });

  const saveRulesMutation = useMutation({
    mutationFn: async (intent: GrayRuleMutationIntent) => {
      if (!rulesReady) {
        throw new Error(t('errors.loadDataFailed'));
      }
      // Re-read live server rules before every full-list PUT so concurrent changes
      // (e.g. another session adding another application's rule) are never silently overwritten.
      const liveRules = await fetchGrayRules({
        env,
        appId,
        clusterName,
        namespaceName,
        branchName,
      });
      const liveItems = liveRules?.ruleItems ?? EMPTY_RULES;
      if (canonicalizeGrayRules(liveItems) !== canonicalizeGrayRules(intent.expectedBaseline)) {
        throw new GrayRulesConflictError(liveRules);
      }

      let nextRuleItems: OpenGrayReleaseRuleItemDTO[];
      if (intent.mode === 'delete') {
        const targetLower = intent.targetAppId.toLowerCase();
        nextRuleItems = liveItems.filter((r) => r.clientAppId.toLowerCase() !== targetLower);
      } else {
        const origLower = intent.originalAppId?.toLowerCase() ?? null;
        const targetLower = intent.nextItem.clientAppId.toLowerCase();
        const duplicate = liveItems.some((r) => {
          const rLower = r.clientAppId.toLowerCase();
          return rLower === targetLower && rLower !== origLower;
        });
        if (duplicate) {
          throw new Error(t('grayscale.ruleDuplicateApp', { appId: intent.nextItem.clientAppId }));
        }
        const hasOriginalInLive =
          origLower !== null && liveItems.some((r) => r.clientAppId.toLowerCase() === origLower);
        nextRuleItems = hasOriginalInLive
          ? liveItems.map((r) => (r.clientAppId.toLowerCase() === origLower ? intent.nextItem : r))
          : [...liveItems, intent.nextItem];
      }

      return updateGrayRules({
        env,
        appId,
        clusterName,
        namespaceName,
        branchName,
        rules: {
          appId,
          clusterName,
          namespaceName,
          branchName,
          ruleItems: nextRuleItems,
        },
      });
    },
    onSuccess: () => {
      message.success(t('grayscale.ruleSaved'));
      setRuleModalOpen(false);
      setEditingOriginalAppId(null);
      setRuleModalBaseline(null);
      setRuleConflictDetected(false);
      setShowNoRulesHint(false);
      void refetchRules();
    },
    onError: (err: Error) => {
      if (err instanceof GrayRulesConflictError) {
        queryClient.setQueryData(
          queryKeys.branchRules(env, appId, clusterName, namespaceName, branchName),
          err.liveRules,
        );
        setRuleModalBaseline(err.liveRules?.ruleItems ?? EMPTY_RULES);
        setRuleConflictDetected(true);
        return;
      }
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const fetchFreshGrayPublishSnapshot = useCallback(async (): Promise<GrayPublishSnapshot> => {
    const [freshBranch, freshMasterReleases, freshBranchReleases, freshLock] = await Promise.all([
      fetchBranch({ env, appId, clusterName, namespaceName }),
      fetchActiveReleases({ env, appId, clusterName, namespaceName, page: 0, size: 1 }),
      fetchActiveReleases({ env, appId, clusterName: branchName, namespaceName, page: 0, size: 1 }),
      fetchNamespaceLock(env, appId, branchName, namespaceName),
    ]);
    return {
      branch: freshBranch,
      masterConfig: freshMasterReleases[0]?.configurations ?? EMPTY_CONFIG,
      latestBranchConfig: freshBranchReleases[0]?.configurations,
      lock: freshLock ?? null,
    };
  }, [env, appId, clusterName, namespaceName, branchName]);

  const grayPublishFingerprint = useCallback(
    (snap: GrayPublishSnapshot) => buildGrayPublishFingerprint(snap, masterNamespace.format),
    [masterNamespace.format],
  );

  const grayPublishPreview = useVerifiedActionPreview<
    GrayPublishSnapshot,
    ReleaseFormValues,
    unknown
  >({
    open: publishModalOpen && hasBranch,
    queryKeyBase: queryKeys.grayPublishPreview(env, appId, clusterName, namespaceName, branchName),
    fetchSnapshot: fetchFreshGrayPublishSnapshot,
    fingerprint: grayPublishFingerprint,
    commit: async (values, verifiedSnapshot) => {
      const preservedGrayDelKeys = computePreservedGrayDelKeys(
        verifiedSnapshot.masterConfig,
        verifiedSnapshot.latestBranchConfig,
        verifiedSnapshot.branch?.items,
      );
      return publishGrayRelease({
        env,
        appId,
        clusterName,
        namespaceName,
        branchName,
        releaseTitle: values.releaseTitle.trim(),
        releaseComment: values.releaseComment?.trim() ?? '',
        isEmergencyPublish: values.isEmergencyPublish,
        grayDelKeys: preservedGrayDelKeys.length > 0 ? preservedGrayDelKeys : undefined,
      });
    },
    onCommitted: () => {
      message.success(t('grayscale.grayPublishSuccess'));
      setPublishModalOpen(false);
      if (rulesReady && ruleItems.length === 0) {
        setShowNoRulesHint(true);
      }
      refreshAllBranchData();
    },
    onDrift: () => {
      refreshAllBranchData();
    },
    onCommitError: (err) => {
      message.error(err instanceof Error ? err.message : t('errors.requestFailed'));
    },
  });

  const modalBranchDiff = useMemo(() => {
    const activeGrayPreview = grayPublishPreview.snapshot;
    if (!activeGrayPreview) {
      return { original: '', modified: '' };
    }
    const preservedGrayDelKeys = computePreservedGrayDelKeys(
      activeGrayPreview.masterConfig,
      activeGrayPreview.latestBranchConfig,
      activeGrayPreview.branch?.items,
    );
    const effective = computeEffectiveGrayConfig(
      activeGrayPreview.masterConfig,
      activeGrayPreview.branch?.items,
      preservedGrayDelKeys,
    );
    const baseline = activeGrayPreview.latestBranchConfig ?? activeGrayPreview.masterConfig;
    return {
      original: serializeConfigurationsToText(baseline, masterNamespace.format),
      modified: serializeConfigurationsToText(effective, masterNamespace.format),
    };
  }, [grayPublishPreview.snapshot, masterNamespace.format]);

  const modalGrayLock = grayPublishPreview.snapshot?.lock ?? branchLock;
  const modalLockedBySelf = Boolean(
    modalGrayLock?.isLocked &&
      modalGrayLock.lockedBy &&
      currentUser?.userId &&
      modalGrayLock.lockedBy === currentUser.userId,
  );
  const modalSelfPublishBlocked = Boolean(
    modalLockedBySelf && (!modalGrayLock?.isEmergencyPublishAllowed || !watchedGrayEmergency),
  );

  const fetchFreshGrayMergeSnapshot = useCallback(async (): Promise<GrayMergeSnapshot> => {
    const [freshBranch, freshMasterNs, freshMasterReleases, freshMasterLock] = await Promise.all([
      fetchBranch({ env, appId, clusterName, namespaceName }),
      fetchSingleNamespace({ env, appId, clusterName, namespaceName }),
      fetchActiveReleases({ env, appId, clusterName, namespaceName, page: 0, size: 1 }),
      fetchNamespaceLock(env, appId, clusterName, namespaceName),
    ]);
    return {
      branch: freshBranch,
      masterNamespace: freshMasterNs,
      masterConfig: freshMasterReleases[0]?.configurations ?? EMPTY_CONFIG,
      masterLock: freshMasterLock ?? null,
    };
  }, [env, appId, clusterName, namespaceName]);

  const grayMergeFingerprint = useCallback(
    (snap: GrayMergeSnapshot) => buildGrayMergeFingerprint(snap, masterNamespace.format),
    [masterNamespace.format],
  );

  const grayMergePreview = useVerifiedActionPreview<GrayMergeSnapshot, ReleaseFormValues, unknown>({
    open: mergeModalOpen && hasBranch,
    queryKeyBase: queryKeys.grayMergePreview(env, appId, clusterName, namespaceName, branchName),
    fetchSnapshot: fetchFreshGrayMergeSnapshot,
    fingerprint: grayMergeFingerprint,
    commit: async (values, verifiedSnapshot) => {
      const freshMasterDrafts = verifiedSnapshot.masterNamespace.extendInfo?.itemModifiedCnt ?? 0;
      if (freshMasterDrafts > 0) {
        throw new Error(t('grayscale.mergeMasterDraftGuard', { count: freshMasterDrafts }));
      }
      return mergeBranchToMaster({
        env,
        appId,
        clusterName,
        namespaceName,
        branchName,
        deleteBranch: values.deleteBranch,
        releaseTitle: values.releaseTitle.trim(),
        releaseComment: values.releaseComment?.trim() ?? '',
        isEmergencyPublish: values.isEmergencyPublish,
      });
    },
    onCommitted: () => {
      message.success(t('grayscale.mergeSuccess'));
      setMergeModalOpen(false);
      setShowNoRulesHint(false);
      refreshAllBranchData();
      onMasterChanged();
    },
    onDrift: () => {
      refreshAllBranchData();
      onMasterChanged();
    },
    onCommitError: (err) => {
      message.error(err instanceof Error ? err.message : t('errors.requestFailed'));
    },
  });

  const mergeDiffTexts = useMemo(() => {
    const activeMerge = grayMergePreview.snapshot;
    if (!activeMerge) {
      return { original: '', modified: '' };
    }
    const effective = computeEffectiveGrayConfig(
      activeMerge.masterConfig,
      activeMerge.branch?.items,
    );
    return {
      original: serializeConfigurationsToText(activeMerge.masterConfig, masterNamespace.format),
      modified: serializeConfigurationsToText(effective, masterNamespace.format),
    };
  }, [grayMergePreview.snapshot, masterNamespace.format]);

  const mergeFreshMasterDraftCount =
    grayMergePreview.snapshot?.masterNamespace.extendInfo?.itemModifiedCnt ?? 0;

  const openAddRuleModal = () => {
    setEditingOriginalAppId(null);
    setRuleModalBaseline(ruleItems);
    setRuleConflictDetected(false);
    ruleForm.resetFields();
    ruleForm.setFieldsValue({
      clientAppId: appId,
      applyAll: false,
      allIps: false,
      allLabels: false,
      ipsText: '',
      labelsText: '',
    });
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (rule: OpenGrayReleaseRuleItemDTO) => {
    setEditingOriginalAppId(rule.clientAppId);
    setRuleModalBaseline(ruleItems);
    setRuleConflictDetected(false);
    const hasAllIps = rule.clientIpList.includes('*');
    const hasAllLabels = rule.clientLabelList.includes('*');
    const isBothAll = hasAllIps && hasAllLabels;
    ruleForm.setFieldsValue({
      clientAppId: rule.clientAppId,
      applyAll: isBothAll,
      allIps: hasAllIps,
      allLabels: hasAllLabels,
      ipsText: rule.clientIpList.filter((ip) => ip !== '*').join(', '),
      labelsText: rule.clientLabelList.filter((l) => l !== '*').join(', '),
    });
    setRuleModalOpen(true);
  };

  const handleRuleFormFinish = (values: RuleFormValues) => {
    if (!rulesReady) {
      message.error(t('errors.loadDataFailed'));
      return;
    }
    const targetAppId = isOwnedPublic ? values.clientAppId.trim() : appId;
    const parsedIps = splitTokens(values.ipsText);
    const parsedLabels = splitTokens(values.labelsText);
    const ips = values.applyAll || values.allIps || parsedIps.includes('*') ? ['*'] : parsedIps;
    const labels =
      values.applyAll || values.allLabels || parsedLabels.includes('*') ? ['*'] : parsedLabels;

    if (ips.length === 0 && labels.length === 0) {
      message.error(t('grayscale.ruleRequiredTarget'));
      return;
    }

    const expectedBaseline = ruleModalBaseline ?? ruleItems;
    const origLower = editingOriginalAppId?.toLowerCase() ?? null;
    const targetLower = targetAppId.toLowerCase();
    const duplicate = expectedBaseline.some((r) => {
      const rLower = r.clientAppId.toLowerCase();
      return rLower === targetLower && rLower !== origLower;
    });
    if (duplicate) {
      message.error(t('grayscale.ruleDuplicateApp', { appId: targetAppId }));
      return;
    }

    const nextItem: OpenGrayReleaseRuleItemDTO = {
      clientAppId: targetAppId,
      clientIpList: ips,
      clientLabelList: labels,
    };

    saveRulesMutation.mutate({
      mode: 'upsert',
      originalAppId: editingOriginalAppId,
      nextItem,
      expectedBaseline,
    });
  };

  if (branchLoading) {
    return (
      <div className="py-6">
        <Skeleton active paragraph={{ rows: 5 }} />
      </div>
    );
  }

  if (branchError && !hasBranch) {
    return (
      <div className="py-6">
        <Alert
          type="error"
          showIcon
          data-testid="gray-branch-error-alert"
          title={t('errors.loadDataFailed')}
          description={branchErrorObj instanceof Error ? branchErrorObj.message : undefined}
          action={
            <Button size="small" onClick={() => void refetchBranch()}>
              {t('errors.retryBtn')}
            </Button>
          }
        />
      </div>
    );
  }

  if (!hasBranch) {
    return (
      <div className="py-12 px-4">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <div className="max-w-md mx-auto">
              <Typography.Title level={5} style={{ marginBottom: 4 }}>
                {t('grayscale.emptyTitle')}
              </Typography.Title>
              <Typography.Text type="secondary" className="text-xs">
                {t('grayscale.emptyDesc')}
              </Typography.Text>
            </div>
          }
        >
          <Tooltip title={!canModify ? t('workbench.noModifyPermission') : undefined}>
            <Button
              type="primary"
              icon={<BranchesOutlined />}
              disabled={!canModify}
              loading={createBranchMutation.isPending}
              onClick={() => createBranchMutation.mutate()}
              data-testid="create-branch-btn"
            >
              {t('grayscale.createBranch')}
            </Button>
          </Tooltip>
        </Empty>
      </div>
    );
  }

  const branchItemColumns: ColumnsType<BranchTableItem> = [
    {
      title: t('common.status'),
      key: 'status',
      width: 136,
      render: (_, item) => {
        const ext = item.extendInfo;
        const isPending = Boolean(ext?.isModified || ext?.isDeleted);
        const publishTag = isPending ? (
          <Tag color="warning" className="m-0 text-xs">
            {t('grayscale.statusUnpublished')}
          </Tag>
        ) : (
          <Tag className="m-0 text-xs opacity-75">{t('configTable.statusPublished')}</Tag>
        );
        const changeTag = ext?.isDeleted ? (
          <Tag color="error" className="m-0 text-xs">
            {item._masterExists ? t('grayscale.changeRevert') : t('configTable.statusDeleted')}
          </Tag>
        ) : item._masterExists ? (
          <Tag color="blue" className="m-0 text-xs">
            {t('grayscale.changeOverride')}
          </Tag>
        ) : (
          <Tag color="success" className="m-0 text-xs">
            {t('grayscale.changeNew')}
          </Tag>
        );
        return (
          <Space size={4} wrap>
            {publishTag}
            {changeTag}
          </Space>
        );
      },
    },
    {
      title: t('configTable.key'),
      dataIndex: 'key',
      key: 'key',
      width: '18%',
      render: (key: string, item) => (
        <span
          className={`apollo-mono apollo-key-text text-xs font-semibold ${
            item.extendInfo?.isDeleted ? 'line-through opacity-60' : ''
          }`}
        >
          {key}
        </span>
      ),
    },
    {
      title: t('grayscale.grayValue'),
      dataIndex: 'value',
      key: 'value',
      width: '20%',
      render: (val: string, item) => {
        const displayVal = item.extendInfo?.isDeleted
          ? (item.extendInfo.oldValue ?? val ?? '')
          : (val ?? '');
        return (
          <pre
            className={`apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap ${
              item.extendInfo?.isDeleted ? 'line-through opacity-60' : ''
            }`}
          >
            {displayVal === '' ? t('configTable.emptyValue') : displayVal}
          </pre>
        );
      },
    },
    {
      title: t('grayscale.masterValue'),
      key: 'masterValue',
      width: '18%',
      render: (_, item) => {
        const masterVal = item._masterReleaseValue ?? masterReleaseConfig[item.key];
        return masterVal !== undefined ? (
          <pre
            className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap"
            style={{ color: token.colorTextSecondary }}
          >
            {masterVal === '' ? t('configTable.emptyValue') : masterVal}
          </pre>
        ) : (
          <span className="text-xs opacity-45">—</span>
        );
      },
    },
    {
      title: t('configTable.comment'),
      dataIndex: 'comment',
      key: 'comment',
      render: (comment?: string) => (
        <span className="text-xs opacity-75 break-words">{comment || '—'}</span>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 80,
      render: (_, item) => {
        if (item.extendInfo?.isDeleted) return <span className="text-xs opacity-40">—</span>;
        return (
          <Space size={4}>
            <Tooltip title={!canModify ? t('workbench.noModifyPermission') : t('common.edit')}>
              <Button
                type="text"
                size="small"
                icon={<EditOutlined />}
                disabled={grayEditDisabled}
                onClick={() => {
                  setEditingItem(item);
                  setOverrideMasterKey(null);
                  itemForm.setFieldsValue({
                    key: item.key,
                    value: item.value ?? '',
                    type: item.type ?? 0,
                    comment: item.comment ?? '',
                  });
                  setItemModalOpen(true);
                }}
                data-testid={`branch-edit-item-${item.key}`}
              />
            </Tooltip>
            <Popconfirm
              title={
                item._masterExists
                  ? t('grayscale.revertOverrideConfirmTitle')
                  : t('configTable.deleteConfirmTitle')
              }
              description={
                item._masterExists
                  ? t('grayscale.revertOverrideConfirmDesc', { key: item.key })
                  : t('configTable.deleteConfirmDesc', { key: item.key })
              }
              okButtonProps={{ danger: true }}
              onConfirm={() => deleteBranchItemMutation.mutate(item.key)}
              disabled={grayEditDisabled}
            >
              <Tooltip
                title={
                  !canModify
                    ? t('workbench.noModifyPermission')
                    : item._masterExists
                      ? t('grayscale.changeRevert')
                      : t('common.delete')
                }
              >
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={item._masterExists ? <RollbackOutlined /> : <DeleteOutlined />}
                  disabled={grayEditDisabled}
                  data-testid={`branch-delete-item-${item.key}`}
                />
              </Tooltip>
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  const inheritedMasterColumns: ColumnsType<OpenItemDTO> = [
    {
      title: t('configTable.key'),
      dataIndex: 'key',
      key: 'key',
      width: '24%',
      render: (key: string) => (
        <span className="apollo-mono apollo-key-text text-xs font-semibold">{key}</span>
      ),
    },
    {
      title: t('grayscale.masterValue'),
      dataIndex: 'value',
      key: 'value',
      width: '32%',
      render: (val: string) => (
        <pre
          className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap"
          style={{ color: token.colorTextSecondary }}
        >
          {val === '' ? t('configTable.emptyValue') : val}
        </pre>
      ),
    },
    {
      title: t('configTable.comment'),
      dataIndex: 'comment',
      key: 'comment',
      render: (comment?: string) => (
        <span className="text-xs opacity-75 break-words">{comment || '—'}</span>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 96,
      render: (_, item) => (
        <Tooltip title={!canModify ? t('workbench.noModifyPermission') : undefined}>
          <Button
            type="link"
            size="small"
            className="px-0 text-xs"
            disabled={grayEditDisabled}
            onClick={() => {
              setEditingItem(null);
              setOverrideMasterKey(item.key);
              itemForm.resetFields();
              itemForm.setFieldsValue({
                key: item.key,
                value: item.value ?? '',
                type: item.type ?? 0,
                comment: item.comment ?? '',
              });
              setItemModalOpen(true);
            }}
            data-testid={`gray-override-master-${item.key}`}
          >
            {t('grayscale.overrideInGray')}
          </Button>
        </Tooltip>
      ),
    },
  ];

  const ruleColumns: ColumnsType<OpenGrayReleaseRuleItemDTO> = [
    {
      title: t('grayscale.ruleAppId'),
      dataIndex: 'clientAppId',
      key: 'clientAppId',
      width: 200,
      render: (id: string) => <span className="apollo-mono font-semibold text-xs">{id}</span>,
    },
    {
      title: t('grayscale.ruleIps'),
      dataIndex: 'clientIpList',
      key: 'clientIpList',
      render: (ips: string[]) =>
        ips.includes('*') ? (
          <Tag color="blue">{t('grayscale.ruleAllInstancesTag')}</Tag>
        ) : ips.length > 0 ? (
          <Space wrap size={4}>
            {ips.map((ip) => (
              <Tag key={ip} className="apollo-mono m-0 text-xs">
                {ip}
              </Tag>
            ))}
          </Space>
        ) : (
          <span className="text-xs opacity-45">—</span>
        ),
    },
    {
      title: t('grayscale.ruleLabels'),
      dataIndex: 'clientLabelList',
      key: 'clientLabelList',
      render: (labels: string[]) =>
        labels.includes('*') ? (
          <Tag color="blue">{t('grayscale.ruleAllInstancesTag')}</Tag>
        ) : labels.length > 0 ? (
          <Space wrap size={4}>
            {labels.map((label) => (
              <Tag key={label} color="cyan" className="apollo-mono m-0 text-xs">
                {label}
              </Tag>
            ))}
          </Space>
        ) : (
          <span className="text-xs opacity-45">—</span>
        ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 110,
      render: (_, rule) => (
        <Space size={4}>
          <Button
            type="text"
            size="small"
            icon={<EditOutlined />}
            disabled={!canMutateGrayRules}
            onClick={() => openEditRuleModal(rule)}
            data-testid={`edit-rule-${rule.clientAppId}`}
          />
          <Popconfirm
            title={t('grayscale.deleteRule')}
            okButtonProps={{ danger: true }}
            disabled={!canMutateGrayRules}
            onConfirm={() => {
              if (!rulesReady) return;
              setRuleConflictDetected(false);
              saveRulesMutation.mutate({
                mode: 'delete',
                targetAppId: rule.clientAppId,
                expectedBaseline: ruleItems,
              });
            }}
          >
            <Button
              type="text"
              size="small"
              danger
              disabled={!canMutateGrayRules}
              icon={<DeleteOutlined />}
              data-testid={`delete-rule-${rule.clientAppId}`}
            />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const instanceColumns: ColumnsType<OpenInstanceDTO> = [
    {
      title: t('instances.ip'),
      dataIndex: 'ip',
      key: 'ip',
      render: (ip: string) => <span className="apollo-mono font-semibold text-xs">{ip}</span>,
    },
    {
      title: t('instances.appId'),
      dataIndex: 'appId',
      key: 'appId',
      render: (id: string) => <span className="apollo-mono text-xs">{id}</span>,
    },
    {
      title: t('instances.cluster'),
      dataIndex: 'clusterName',
      key: 'clusterName',
      render: (c: string) => <Tag className="apollo-mono m-0 text-xs">{c}</Tag>,
    },
    {
      title: t('instances.release'),
      key: 'release',
      render: (_, inst) => {
        const matchedRel =
          inst.configs?.find((c) => Boolean(c.release?.name))?.release ??
          inst.configs?.[0]?.release;
        const releaseName = matchedRel?.name || latestBranchRelease?.name;
        return releaseName ? (
          <Tag
            color="blue"
            className="apollo-mono m-0 text-xs"
            data-testid="gray-instance-release-name"
          >
            {releaseName}
          </Tag>
        ) : (
          <span className="text-xs opacity-50">—</span>
        );
      },
    },
    {
      title: t('instances.heartbeat'),
      key: 'time',
      render: (_, inst) => {
        // Never display `inst.dataChangeCreatedTime` (first client registration time) as Config Fetch Time.
        const deliveryTime = inst.configs?.find((c) =>
          Boolean(c.releaseDeliveryTime),
        )?.releaseDeliveryTime;
        return (
          <span className="apollo-mono text-xs opacity-75" data-testid="gray-instance-fetch-time">
            {deliveryTime
              ? dayjs(deliveryTime).format('YYYY-MM-DD HH:mm:ss')
              : t('instances.unknownFetchTime')}
          </span>
        );
      },
    },
  ];

  const canAddRule = isOwnedPublic || ruleItems.length === 0;

  return (
    <div className="flex flex-col gap-3">
      {/* Branch Action Bar */}
      <div
        className="rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        style={{
          background: token.colorFillQuaternary,
          border: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        <Space wrap size={8}>
          <BranchesOutlined style={{ color: token.colorPrimary }} />
          <Typography.Text strong className="text-xs">
            {t('grayscale.branchIdLabel')}:
          </Typography.Text>
          <Tag className="apollo-mono m-0 text-xs" data-testid="branch-name-tag">
            {branchName}
          </Tag>
          {branchDraftCount > 0 && (
            <Tag color="warning" className="m-0 text-xs">
              {t('workbench.unpublishedCount', { count: branchDraftCount })}
            </Tag>
          )}
          <Tag color={ruleItems.length > 0 ? 'blue' : 'default'} className="m-0 text-xs">
            {t('grayscale.subTabRules')}: {ruleItems.length}
          </Tag>
        </Space>

        <Space wrap size={8}>
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={refreshingBranch}
            onClick={() => void refreshAllBranchData()}
            data-testid="gray-refresh-btn"
          >
            {t('common.refresh')}
          </Button>

          <Tooltip
            title={
              !canRelease
                ? t('workbench.noReleasePermission')
                : grayPublishBlockedBySelfLock
                  ? t('workbench.lockedSelfPublishDisabled')
                  : releasesError
                    ? t('errors.requestFailed')
                    : undefined
            }
          >
            <Button
              size="small"
              type="primary"
              icon={<CloudUploadOutlined />}
              loading={releasesLoading && branchDraftCount > 0}
              disabled={
                branchDraftCount === 0 ||
                !canRelease ||
                grayPublishBlockedBySelfLock ||
                !releasesReady
              }
              onClick={() => {
                publishForm.setFieldsValue({
                  releaseTitle: `${dayjs().format('YYYYMMDDHHmmss')}-gray`,
                  releaseComment: '',
                  isEmergencyPublish: false,
                  deleteBranch: false,
                });
                setPublishModalOpen(true);
              }}
              data-testid="gray-publish-btn"
            >
              {t('grayscale.grayPublish')}
            </Button>
          </Tooltip>

          <Tooltip
            title={
              !canRelease
                ? t('workbench.noReleasePermission')
                : masterDraftCount > 0
                  ? t('grayscale.mergeMasterDraftGuard', { count: masterDraftCount })
                  : activeBranchItemsCount === 0
                    ? t('grayscale.mergeEmptyBranchGuard')
                    : releasesError
                      ? t('errors.requestFailed')
                      : undefined
            }
          >
            <Button
              size="small"
              icon={<MergeCellsOutlined />}
              loading={releasesLoading && masterDraftCount === 0 && activeBranchItemsCount > 0}
              disabled={
                !canRelease ||
                masterDraftCount > 0 ||
                activeBranchItemsCount === 0 ||
                !releasesReady
              }
              onClick={() => {
                mergeForm.setFieldsValue({
                  releaseTitle: `${dayjs().format('YYYYMMDDHHmmss')}-gray-merge`,
                  releaseComment: '',
                  isEmergencyPublish: false,
                  deleteBranch: true,
                });
                setMergeModalOpen(true);
              }}
              data-testid="gray-merge-btn"
            >
              {t('grayscale.fullMerge')}
            </Button>
          </Tooltip>

          <Tooltip title={!canDeleteBranch ? t('workbench.noReleasePermission') : undefined}>
            <Popconfirm
              title={t('grayscale.deleteBranchTitle')}
              description={t('grayscale.deleteBranchDesc', { branch: branchName })}
              okButtonProps={{ danger: true }}
              disabled={!canDeleteBranch}
              onConfirm={() => deleteBranchMutation.mutate()}
            >
              <Button
                size="small"
                danger
                disabled={!canDeleteBranch}
                icon={<DeleteOutlined />}
                loading={deleteBranchMutation.isPending}
                data-testid="delete-branch-btn"
              >
                {t('grayscale.deleteBranch')}
              </Button>
            </Popconfirm>
          </Tooltip>
        </Space>
      </div>

      {masterDraftCount > 0 && (
        <Alert
          type="warning"
          showIcon
          title={t('grayscale.mergeMasterDraftGuard', { count: masterDraftCount })}
        />
      )}

      {showNoRulesHint && ruleItems.length === 0 && (
        <Alert
          type="info"
          showIcon
          closable
          onClose={() => setShowNoRulesHint(false)}
          title={t('grayscale.grayPublishNoRulesHint')}
          action={
            <Button size="small" type="primary" onClick={() => setSubTab('rules')}>
              {t('grayscale.subTabRules')}
            </Button>
          }
        />
      )}

      {/* Grayscale Sub-Tabs */}
      <Tabs
        size="small"
        activeKey={subTab}
        onChange={(k) => {
          const nextTab = k as typeof subTab;
          if (nextTab === subTab) return;
          confirmExternalNavigation(() => setSubTab(nextTab));
        }}
        items={[
          {
            key: 'items',
            label: (
              <span className="flex items-center gap-1.5" data-testid="gray-subtab-items">
                <TableOutlined />
                {t('grayscale.subTabItems')} ({branchItems.length})
              </span>
            ),
            children: (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Tag className="apollo-mono m-0">{masterNamespace.format || 'properties'}</Tag>

                  {isProps && (
                    <Tooltip title={!canModify ? t('workbench.noModifyPermission') : undefined}>
                      <Button
                        type="primary"
                        size="small"
                        icon={<PlusOutlined />}
                        disabled={grayEditDisabled}
                        onClick={() => {
                          setEditingItem(null);
                          setOverrideMasterKey(null);
                          itemForm.resetFields();
                          itemForm.setFieldsValue({ key: '', value: '', type: 0, comment: '' });
                          setItemModalOpen(true);
                        }}
                        data-testid="branch-add-item-btn"
                      >
                        {t('configTable.addItem')}
                      </Button>
                    </Tooltip>
                  )}
                </div>

                {!isProps && branch ? (
                  !branchHasActiveContent &&
                  !hasMasterReleaseBaseline &&
                  masterReleaseQuery.isError ? (
                    <Alert
                      type="error"
                      showIcon
                      title={t('errors.requestFailed')}
                      action={
                        <Button size="small" onClick={() => void masterReleaseQuery.refetch()}>
                          {t('errors.retryBtn')}
                        </Button>
                      }
                    />
                  ) : !branchHasActiveContent && !hasMasterReleaseBaseline ? (
                    <Skeleton active paragraph={{ rows: 6 }} />
                  ) : (
                    <ConfigTextTab
                      key={`branch::${env}::${branchName}::${namespaceName}::${grayTextDiscardSeq}`}
                      env={env}
                      appId={appId}
                      clusterName={branchName}
                      namespace={branch}
                      fallbackInitialText={nonPropsFallbackText}
                      themePreset={themePreset}
                      canModify={canModify}
                      lockedByOther={lockedByOther}
                      onSaved={refreshAllBranchData}
                      onDirtyChange={setGrayTextDirty}
                    />
                  )
                ) : (
                  <>
                    <div data-testid="gray-branch-items-table">
                      <Table<BranchTableItem>
                        className="apollo-config-table"
                        tableLayout="fixed"
                        rowKey={(item) => `${item.key}::${item.lineNum ?? ''}`}
                        columns={branchItemColumns}
                        dataSource={branchItems}
                        size="small"
                        pagination={{ pageSize: 30, hideOnSinglePage: branchItems.length <= 30 }}
                        locale={{
                          emptyText: (
                            <Empty
                              image={Empty.PRESENTED_IMAGE_SIMPLE}
                              description={t('grayscale.noGrayItems')}
                            />
                          ),
                        }}
                      />
                    </div>

                    {inheritedMasterItems.length > 0 && (
                      <Collapse
                        size="small"
                        defaultActiveKey={['inherited-master']}
                        data-testid="gray-master-inherited-panel"
                        items={[
                          {
                            key: 'inherited-master',
                            label: (
                              <Space size={8} wrap>
                                <Typography.Text strong className="text-xs">
                                  {t('grayscale.masterInheritedTitle')}
                                </Typography.Text>
                                <Tag className="apollo-mono m-0 text-xs">
                                  {inheritedMasterItems.length}
                                </Tag>
                                <Typography.Text type="secondary" className="text-xs">
                                  {t('grayscale.masterInheritedSubtitle')}
                                </Typography.Text>
                              </Space>
                            ),
                            children: (
                              <div className="flex flex-col gap-2">
                                <Input
                                  allowClear
                                  size="small"
                                  prefix={<SearchOutlined className="opacity-50" />}
                                  placeholder={t('grayscale.masterInheritedFilterPlaceholder')}
                                  value={masterFilter}
                                  onChange={(e) => setMasterFilter(e.target.value)}
                                  style={{ width: 280, maxWidth: '100%' }}
                                />
                                <Table<OpenItemDTO>
                                  className="apollo-config-table"
                                  tableLayout="fixed"
                                  rowKey={(item) => `master::${item.key}::${item.lineNum ?? ''}`}
                                  columns={inheritedMasterColumns}
                                  dataSource={filteredInheritedMasterItems}
                                  size="small"
                                  pagination={{
                                    pageSize: 20,
                                    hideOnSinglePage: filteredInheritedMasterItems.length <= 20,
                                  }}
                                />
                              </div>
                            ),
                          },
                        ]}
                      />
                    )}
                  </>
                )}
              </div>
            ),
          },
          {
            key: 'rules',
            label: (
              <span className="flex items-center gap-1.5" data-testid="gray-subtab-rules">
                <SafetyOutlined />
                {t('grayscale.subTabRules')} ({ruleItems.length})
              </span>
            ),
            children: (
              <div className="flex flex-col gap-3">
                {ruleConflictDetected && !ruleModalOpen && (
                  <Alert
                    type="warning"
                    showIcon
                    closable
                    onClose={() => setRuleConflictDetected(false)}
                    data-testid="gray-rule-conflict-alert"
                    title={t('grayscale.ruleConflictTitle')}
                    description={t('grayscale.ruleConflictDesc')}
                  />
                )}

                {grayRulesQuery.isError && (
                  <Alert
                    type="error"
                    showIcon
                    data-testid="gray-rules-error-alert"
                    title={t('errors.loadDataFailed')}
                    description={
                      grayRulesQuery.error instanceof Error
                        ? grayRulesQuery.error.message
                        : undefined
                    }
                    action={
                      <Button
                        size="small"
                        loading={grayRulesQuery.isFetching}
                        onClick={() => void refetchRules()}
                        data-testid="gray-rules-retry-btn"
                      >
                        {t('errors.retryBtn')}
                      </Button>
                    }
                  />
                )}

                <div className="flex items-center justify-between gap-2">
                  <Typography.Text type="secondary" className="text-xs">
                    {!isOwnedPublic ? t('grayscale.privateSingleRuleHint') : ''}
                  </Typography.Text>
                  {canAddRule && (
                    <Button
                      type="primary"
                      size="small"
                      disabled={!canMutateGrayRules}
                      icon={<PlusOutlined />}
                      onClick={openAddRuleModal}
                      data-testid="add-gray-rule-btn"
                    >
                      {t('grayscale.addRule')}
                    </Button>
                  )}
                </div>

                <Table<OpenGrayReleaseRuleItemDTO>
                  rowKey="clientAppId"
                  loading={grayRulesQuery.isPending}
                  columns={ruleColumns}
                  dataSource={ruleItems}
                  size="small"
                  pagination={false}
                  locale={{
                    emptyText: grayRulesQuery.isError ? (
                      <span className="text-xs opacity-60">{t('errors.loadDataFailed')}</span>
                    ) : (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description={t('grayscale.ruleEmpty')}
                      />
                    ),
                  }}
                />
              </div>
            ),
          },
          {
            key: 'history',
            label: (
              <span className="flex items-center gap-1.5" data-testid="gray-subtab-history">
                <HistoryOutlined />
                {t('grayscale.subTabHistory')}
              </span>
            ),
            children: (
              <ReleaseHistoryTab
                env={env}
                appId={appId}
                clusterName={clusterName}
                branchName={branchName}
                namespaceName={namespaceName}
                format={masterNamespace.format}
                themePreset={themePreset}
                canRelease={canRelease}
                onRolledBack={refreshAllBranchData}
              />
            ),
          },
          {
            key: 'instances',
            label: (
              <span className="flex items-center gap-1.5" data-testid="gray-subtab-instances">
                <DesktopOutlined />
                {t('grayscale.subTabInstances')}
              </span>
            ),
            children: (
              <div className="flex flex-col gap-3">
                {branchInstancesError && (
                  <Alert
                    type="error"
                    showIcon
                    data-testid="gray-instances-error-alert"
                    title={t('errors.loadDataFailed')}
                    description={
                      branchInstancesErrorObj instanceof Error
                        ? branchInstancesErrorObj.message
                        : undefined
                    }
                    action={
                      <Button
                        size="small"
                        loading={refreshingBranch || branchInstancesLoading}
                        onClick={() => void refreshAllBranchData()}
                        data-testid="gray-instances-retry-btn"
                      >
                        {t('errors.retryBtn')}
                      </Button>
                    }
                  />
                )}
                <div className="flex items-center justify-end">
                  <Button
                    size="small"
                    icon={<ReloadOutlined />}
                    loading={refreshingBranch || branchInstancesLoading}
                    onClick={() => void refreshAllBranchData()}
                    data-testid="gray-instances-refresh-btn"
                  >
                    {t('common.refresh')}
                  </Button>
                </div>
                <Table<OpenInstanceDTO>
                  rowKey={(r) => `${r.id}-${r.ip}`}
                  loading={branchInstancesLoading || refreshingBranch}
                  columns={instanceColumns}
                  dataSource={branchInstancesPage?.instances ?? EMPTY_INSTANCES}
                  size="small"
                  pagination={{ defaultPageSize: 20, hideOnSinglePage: true }}
                  locale={{
                    emptyText: branchInstancesError ? (
                      <span className="text-xs opacity-60">{t('errors.loadDataFailed')}</span>
                    ) : (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description={t('instances.empty')}
                      />
                    ),
                  }}
                />
              </div>
            ),
          },
        ]}
      />

      {/* Add / Edit Branch Item Modal */}
      <Modal
        open={itemModalOpen}
        title={
          editingItem
            ? t('configTable.editModalTitle')
            : overrideMasterKey
              ? t('grayscale.overrideModalTitle')
              : t('configTable.addModalTitle')
        }
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saveBranchItemMutation.isPending}
        onCancel={() => {
          setItemModalOpen(false);
          setEditingItem(null);
          setOverrideMasterKey(null);
        }}
        onOk={() => itemForm.submit()}
        width={600}
        destroyOnHidden
      >
        <Form
          form={itemForm}
          layout="vertical"
          className="mt-4"
          initialValues={{ type: 0, value: '', comment: '' }}
          onFinish={(v) => saveBranchItemMutation.mutate(v)}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-3">
            <Form.Item
              name="key"
              label={t('configTable.key')}
              className="sm:col-span-2"
              rules={[{ required: true, whitespace: true }]}
            >
              <Input
                className="apollo-mono"
                disabled={Boolean(editingItem || overrideMasterKey)}
                placeholder={t('configTable.keyPlaceholder')}
                data-testid="branch-item-key-input"
              />
            </Form.Item>
            <Form.Item name="type" label={t('configTable.type')}>
              <Select
                options={[
                  { value: 0, label: t('configTable.typeString') },
                  { value: 1, label: t('configTable.typeNumber') },
                  { value: 2, label: t('configTable.typeBoolean') },
                  { value: 3, label: t('configTable.typeJson') },
                ]}
              />
            </Form.Item>
          </div>
          <Form.Item name="value" label={t('configTable.value')}>
            <Input.TextArea
              className="apollo-mono"
              rows={4}
              data-testid="branch-item-value-input"
            />
          </Form.Item>
          <Form.Item name="comment" label={t('configTable.comment')}>
            <Input maxLength={256} showCount data-testid="branch-item-comment-input" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Add / Edit Gray Rule Modal */}
      <Modal
        open={ruleModalOpen}
        title={editingOriginalAppId !== null ? t('grayscale.editRule') : t('grayscale.addRule')}
        okText={t('common.save')}
        okButtonProps={{
          disabled: !canMutateGrayRules,
          'data-testid': 'gray-rule-save-btn',
        }}
        cancelText={t('common.cancel')}
        confirmLoading={saveRulesMutation.isPending}
        onCancel={() => {
          setRuleModalOpen(false);
          setEditingOriginalAppId(null);
          setRuleModalBaseline(null);
          setRuleConflictDetected(false);
        }}
        onOk={() => ruleForm.submit()}
        destroyOnHidden
      >
        {ruleConflictDetected && (
          <Alert
            type="warning"
            showIcon
            className="mt-3"
            data-testid="gray-rule-conflict-alert"
            title={t('grayscale.ruleConflictTitle')}
            description={t('grayscale.ruleConflictDesc')}
          />
        )}
        <Form form={ruleForm} layout="vertical" className="mt-4" onFinish={handleRuleFormFinish}>
          <Form.Item
            name="clientAppId"
            label={t('grayscale.ruleAppId')}
            rules={[{ required: true, whitespace: true }]}
          >
            <Input
              className="apollo-mono"
              disabled={!isOwnedPublic}
              data-testid="gray-rule-appid-input"
            />
          </Form.Item>

          <Form.Item name="applyAll" valuePropName="checked">
            <Switch
              checkedChildren={t('grayscale.ruleApplyAll')}
              unCheckedChildren={t('grayscale.ruleApplyAll')}
              data-testid="gray-rule-apply-all-switch"
              onChange={(checked) => {
                ruleForm.setFieldsValue({ allIps: checked, allLabels: checked });
              }}
            />
          </Form.Item>

          {!watchedApplyAll && (
            <>
              <Form.Item name="allIps" valuePropName="checked" className="mb-1">
                <Checkbox data-testid="gray-rule-all-ips-checkbox">
                  {t('grayscale.ruleAllIps')}
                </Checkbox>
              </Form.Item>
              {!watchedAllIps && (
                <Form.Item name="ipsText" label={t('grayscale.ruleIps')}>
                  <Input.TextArea
                    rows={2}
                    className="apollo-mono"
                    placeholder={t('grayscale.ruleIpsPlaceholder')}
                    data-testid="gray-rule-ips-input"
                  />
                </Form.Item>
              )}

              <Form.Item name="allLabels" valuePropName="checked" className="mb-1">
                <Checkbox data-testid="gray-rule-all-labels-checkbox">
                  {t('grayscale.ruleAllLabels')}
                </Checkbox>
              </Form.Item>
              {!watchedAllLabels && (
                <Form.Item name="labelsText" label={t('grayscale.ruleLabels')}>
                  <Input.TextArea
                    rows={2}
                    className="apollo-mono"
                    placeholder={t('grayscale.ruleLabelsPlaceholder')}
                    data-testid="gray-rule-labels-input"
                  />
                </Form.Item>
              )}
            </>
          )}
        </Form>
      </Modal>

      {/* Gray Publish Modal */}
      <Modal
        open={publishModalOpen}
        title={
          <Space>
            <CodeOutlined style={{ color: token.colorPrimary }} />
            <span>{t('grayscale.grayPublishTitle')}</span>
          </Space>
        }
        width={980}
        okText={t('grayscale.grayPublish')}
        okButtonProps={{
          disabled:
            !grayPublishPreview.isReady ||
            !grayPublishPreview.snapshot?.branch ||
            modalSelfPublishBlocked,
          'data-testid': 'gray-publish-confirm-btn',
        }}
        cancelText={t('common.cancel')}
        confirmLoading={grayPublishPreview.isCommitting}
        onCancel={() => setPublishModalOpen(false)}
        onOk={() => publishForm.submit()}
        destroyOnHidden
      >
        <div className="flex flex-col gap-3 mt-3">
          {grayPublishPreview.driftDetected && (
            <Alert
              type="warning"
              showIcon
              data-testid="gray-publish-draft-changed-alert"
              title={t('grayscale.grayPublishDraftChangedTitle')}
              description={t('grayscale.grayPublishDraftChangedDesc')}
            />
          )}
          {modalLockedBySelf && (
            <Alert type="warning" showIcon title={t('publish.lockedSelfWarning')} />
          )}
          {grayPublishPreview.isInitialLoading ? (
            <div className="py-4" data-testid="gray-publish-preview-loading">
              <Skeleton active paragraph={{ rows: 5 }} />
            </div>
          ) : grayPublishPreview.isError ? (
            <Alert
              type="error"
              showIcon
              data-testid="gray-publish-preview-error"
              title={t('errors.requestFailed')}
              description={
                grayPublishPreview.error instanceof Error
                  ? grayPublishPreview.error.message
                  : undefined
              }
              action={
                <Button size="small" onClick={grayPublishPreview.retry}>
                  {t('errors.retryBtn')}
                </Button>
              }
            />
          ) : (
            <Spin spinning={grayPublishPreview.isFetching}>
              <div
                className="rounded-lg overflow-hidden"
                style={{ border: `1px solid ${token.colorBorderSecondary}` }}
              >
                <MonacoDiffViewer
                  original={modalBranchDiff.original}
                  modified={modalBranchDiff.modified}
                  language={formatToMonacoLanguage(masterNamespace.format)}
                  themePreset={themePreset}
                  height="320px"
                />
              </div>
            </Spin>
          )}
          <Form
            form={publishForm}
            layout="vertical"
            onFinish={(v) => grayPublishPreview.verifyAndCommit(v)}
            className="grid grid-cols-1 md:grid-cols-2 gap-x-4"
          >
            <Form.Item
              name="releaseTitle"
              label={t('publish.releaseTitle')}
              rules={[{ required: true }]}
            >
              <Input className="apollo-mono" data-testid="gray-publish-title-input" />
            </Form.Item>
            <Form.Item name="releaseComment" label={t('publish.releaseComment')}>
              <Input data-testid="gray-publish-comment-input" />
            </Form.Item>
            {modalLockedBySelf && modalGrayLock?.isEmergencyPublishAllowed && (
              <Form.Item
                name="isEmergencyPublish"
                valuePropName="checked"
                className="md:col-span-2 mb-0"
              >
                <Checkbox>{t('publish.emergencyPublish')}</Checkbox>
              </Form.Item>
            )}
          </Form>
        </div>
      </Modal>

      {/* Full Merge & Publish to Master Modal */}
      <Modal
        open={mergeModalOpen}
        title={
          <Space>
            <MergeCellsOutlined style={{ color: token.colorPrimary }} />
            <span>{t('grayscale.mergeModalTitle')}</span>
          </Space>
        }
        width={980}
        okText={t('grayscale.fullMerge')}
        okButtonProps={{
          disabled:
            !grayMergePreview.isReady ||
            !grayMergePreview.snapshot?.branch ||
            mergeFreshMasterDraftCount > 0,
          'data-testid': 'gray-merge-confirm-btn',
        }}
        cancelText={t('common.cancel')}
        confirmLoading={grayMergePreview.isCommitting}
        onCancel={() => setMergeModalOpen(false)}
        onOk={() => mergeForm.submit()}
        destroyOnHidden
      >
        <div className="flex flex-col gap-3 mt-3">
          {grayMergePreview.driftDetected && (
            <Alert
              type="warning"
              showIcon
              data-testid="gray-merge-draft-changed-alert"
              title={t('grayscale.grayMergeDraftChangedTitle')}
              description={t('grayscale.grayMergeDraftChangedDesc')}
            />
          )}
          {mergeFreshMasterDraftCount > 0 && (
            <Alert
              type="warning"
              showIcon
              data-testid="gray-merge-master-draft-alert"
              title={t('grayscale.mergeMasterDraftGuard', { count: mergeFreshMasterDraftCount })}
            />
          )}
          <Typography.Text type="secondary" className="text-xs">
            {t('grayscale.branchDiffSubtitle')}
          </Typography.Text>
          {grayMergePreview.isInitialLoading ? (
            <div className="py-4" data-testid="gray-merge-preview-loading">
              <Skeleton active paragraph={{ rows: 5 }} />
            </div>
          ) : grayMergePreview.isError ? (
            <Alert
              type="error"
              showIcon
              data-testid="gray-merge-preview-error"
              title={t('errors.requestFailed')}
              description={
                grayMergePreview.error instanceof Error ? grayMergePreview.error.message : undefined
              }
              action={
                <Button size="small" onClick={grayMergePreview.retry}>
                  {t('errors.retryBtn')}
                </Button>
              }
            />
          ) : (
            <Spin spinning={grayMergePreview.isFetching}>
              <div
                className="rounded-lg overflow-hidden"
                style={{ border: `1px solid ${token.colorBorderSecondary}` }}
              >
                <MonacoDiffViewer
                  original={mergeDiffTexts.original}
                  modified={mergeDiffTexts.modified}
                  language={formatToMonacoLanguage(masterNamespace.format)}
                  themePreset={themePreset}
                  height="320px"
                />
              </div>
            </Spin>
          )}
          <Form
            form={mergeForm}
            layout="vertical"
            initialValues={{
              deleteBranch: true,
              isEmergencyPublish: false,
              releaseComment: '',
            }}
            onFinish={(v) => grayMergePreview.verifyAndCommit(v)}
            className="grid grid-cols-1 md:grid-cols-2 gap-x-4"
          >
            <Form.Item
              name="releaseTitle"
              label={t('publish.releaseTitle')}
              rules={[{ required: true }]}
            >
              <Input className="apollo-mono" data-testid="gray-merge-title-input" />
            </Form.Item>
            <Form.Item name="releaseComment" label={t('publish.releaseComment')}>
              <Input data-testid="gray-merge-comment-input" />
            </Form.Item>
            <Form.Item name="deleteBranch" valuePropName="checked" className="md:col-span-2 mb-0">
              <Checkbox data-testid="gray-merge-delete-branch-checkbox">
                {t('grayscale.mergeDeleteBranchLabel')}
              </Checkbox>
            </Form.Item>
          </Form>
        </div>
      </Modal>
    </div>
  );
}
