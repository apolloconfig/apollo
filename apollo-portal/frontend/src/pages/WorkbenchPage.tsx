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
  CheckCircleOutlined,
  CloudDownloadOutlined,
  CloudUploadOutlined,
  CodeOutlined,
  DeleteOutlined,
  DesktopOutlined,
  DiffOutlined,
  EllipsisOutlined,
  EyeInvisibleOutlined,
  FileSearchOutlined,
  HistoryOutlined,
  InboxOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  LockOutlined,
  ReloadOutlined,
  SafetyOutlined,
  SettingOutlined,
  StarFilled,
  StarOutlined,
  SyncOutlined,
  TableOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Descriptions,
  Dropdown,
  Empty,
  type MenuProps,
  Modal,
  Popconfirm,
  Popover,
  Skeleton,
  Space,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  theme,
  Upload,
} from 'antd';
import type { UploadFile } from 'antd/es/upload/interface';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { addFavorite, fetchAppDetail, fetchFavorites, removeFavorite } from '@/api/apps';
import {
  checkNamespaceEffectivePermission,
  checkRootPermission,
  fetchPageSettings,
  resolveAppPermission,
} from '@/api/auth';
import {
  fetchClusterReleaseStatus,
  fetchEnvClusterInfo,
  fetchNamespaceLock,
  fetchNamespaces,
  revokeNamespaceChanges,
} from '@/api/config';
import {
  createMissingNamespaces,
  fetchMissEnvs,
  fetchMissingNamespaces,
  type OpenMissEnvDTO,
} from '@/api/governance';
import { exportNamespaceItemsFile, importNamespaceItemsFile } from '@/api/phase2';
import {
  invalidateAppTopology,
  invalidateFavorites,
  invalidateNamespaceData,
  queryKeys,
} from '@/api/queryKeys';
import type {
  FavoriteDTO,
  OpenEnvClusterInfo,
  OpenNamespaceDTO,
  OpenUserInfoDTO,
} from '@/api/types';
import { PublishDiffModal } from '@/components/PublishDiffModal';
import { CommitHistoryTab } from '@/components/workbench/CommitHistoryTab';
import { ConfigTableTab } from '@/components/workbench/ConfigTableTab';
import { ConfigTextTab } from '@/components/workbench/ConfigTextTab';
import { DeleteNamespaceModal } from '@/components/workbench/DeleteNamespaceModal';
import { GrayscaleTab } from '@/components/workbench/GrayscaleTab';
import { InstancesTab } from '@/components/workbench/InstancesTab';
import { NamespaceTreePanel } from '@/components/workbench/NamespaceTreePanel';
import { ReleaseHistoryTab } from '@/components/workbench/ReleaseHistoryTab';
import { useUnsavedChanges } from '@/contexts/UnsavedChangesContext';
import type { ThemePreset } from '@/theme/presets';
import { getFormatBadgeColor, isPropertiesFormat } from '@/utils/format';

type WorkbenchTabKey = 'table' | 'text' | 'grayscale' | 'commits' | 'history' | 'instances';

const EMPTY_FAVORITES: FavoriteDTO[] = [];
const EMPTY_MISS_ENVS: OpenMissEnvDTO[] = [];
const EMPTY_ENV_CLUSTERS: OpenEnvClusterInfo[] = [];
const EMPTY_NAMESPACES: OpenNamespaceDTO[] = [];
const EMPTY_MISSING_NAMESPACES: string[] = [];

interface WorkbenchPageProps {
  currentUser?: OpenUserInfoDTO;
  themePreset: ThemePreset;
}

export function WorkbenchPage({ currentUser, themePreset }: WorkbenchPageProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { setSourceDirty } = useUnsavedChanges();
  const { appId: rawAppId = '' } = useParams();
  const appId = decodeURIComponent(rawAppId);
  const [searchParams, setSearchParams] = useSearchParams();
  const [publishOpen, setPublishOpen] = useState(false);
  const [importNsModalOpen, setImportNsModalOpen] = useState(false);
  const [importNsFileList, setImportNsFileList] = useState<UploadFile[]>([]);
  const [importNsError, setImportNsError] = useState<string | null>(null);
  const [deleteNsModalOpen, setDeleteNsModalOpen] = useState(false);
  const [textEditorDirty, setTextEditorDirty] = useState(false);
  const [textDiscardSeq, setTextDiscardSeq] = useState(0);

  useEffect(() => {
    setSourceDirty('workbench-source', textEditorDirty, () => {
      setTextEditorDirty(false);
      setTextDiscardSeq((seq) => seq + 1);
    });
    return () => setSourceDirty('workbench-source', false);
  }, [textEditorDirty, setSourceDirty]);

  const paramEnv = searchParams.get('env') ?? '';
  const paramCluster = searchParams.get('cluster') ?? '';
  const paramNamespace = searchParams.get('namespace') ?? '';
  const paramTab = (searchParams.get('tab') as WorkbenchTabKey | null) ?? null;
  const paramSearch = searchParams.get('search') ?? '';

  const updateUrlParams = useCallback(
    (patch: { env?: string; cluster?: string; namespace?: string; tab?: WorkbenchTabKey }) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (patch.env !== undefined) {
            if (patch.env) next.set('env', patch.env);
            else next.delete('env');
          }
          if (patch.cluster !== undefined) {
            if (patch.cluster) next.set('cluster', patch.cluster);
            else next.delete('cluster');
          }
          if (patch.namespace !== undefined) {
            if (patch.namespace) next.set('namespace', patch.namespace);
            else next.delete('namespace');
          }
          if (patch.tab !== undefined) {
            next.set('tab', patch.tab);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const { data: appDetail } = useQuery({
    queryKey: queryKeys.app(appId),
    queryFn: () => fetchAppDetail(appId),
    enabled: Boolean(appId),
  });

  const { data: favorites = EMPTY_FAVORITES } = useQuery({
    queryKey: queryKeys.favorites(currentUser?.userId),
    queryFn: () => fetchFavorites(currentUser!.userId, 0, 200),
    enabled: Boolean(currentUser?.userId),
  });
  const currentFavorite = useMemo(
    () => favorites.find((f) => f.appId === appId),
    [favorites, appId],
  );

  const toggleFavoriteMutation = useMutation({
    mutationFn: async () => {
      if (!currentUser?.userId) return;
      if (currentFavorite) {
        await removeFavorite(currentFavorite.id);
        return 'removed';
      }
      await addFavorite(currentUser.userId, appId);
      return 'added';
    },
    onSuccess: (action) => {
      void invalidateFavorites(queryClient, currentUser?.userId);
      if (action === 'added') message.success(t('apps.favoriteAdded'));
      if (action === 'removed') message.success(t('apps.favoriteRemoved'));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const { data: missEnvs = EMPTY_MISS_ENVS } = useQuery({
    queryKey: queryKeys.missEnvs(appId),
    queryFn: async () => (await fetchMissEnvs(appId)) ?? EMPTY_MISS_ENVS,
    enabled: Boolean(appId),
    retry: false,
  });

  const missingEnvNames = useMemo(() => missEnvs.map((e) => e.message).filter(Boolean), [missEnvs]);

  const {
    data: envClusters = EMPTY_ENV_CLUSTERS,
    isLoading: envLoading,
    isFetching: envFetching,
    isSuccess: envSuccess,
    isError: envError,
    error: envErrorObj,
    refetch: refetchEnvClusters,
  } = useQuery({
    queryKey: queryKeys.envClusterInfo(appId),
    queryFn: () => fetchEnvClusterInfo(appId),
    enabled: Boolean(appId),
  });

  const { data: clusterReleaseStatus, refetch: refetchReleaseStatus } = useQuery({
    queryKey: queryKeys.clusterReleaseStatus(appId),
    queryFn: () => fetchClusterReleaseStatus(appId),
    enabled: Boolean(appId),
  });

  const healthyEnvs = useMemo(() => envClusters.filter((ec) => ec.code === 200), [envClusters]);

  // Never silently fall back an explicitly URL-requested env/cluster/namespace to `default`
  // or `application` while topology is loading/fetching or missing, preventing wrong-target writes.
  const selectedEnv = useMemo(() => {
    if (paramEnv) {
      return paramEnv;
    }
    return healthyEnvs[0]?.env ?? envClusters[0]?.env ?? '';
  }, [paramEnv, envClusters, healthyEnvs]);

  const selectedEnvEntry = useMemo(
    () => envClusters.find((e) => e.env === selectedEnv),
    [envClusters, selectedEnv],
  );
  const selectedEnvOutage = Boolean(selectedEnvEntry && selectedEnvEntry.code !== 200);
  const requestedEnvMissing = Boolean(paramEnv && !selectedEnvEntry);

  const clustersInEnv = useMemo(() => {
    return healthyEnvs.find((e) => e.env === selectedEnv)?.clusters ?? [];
  }, [healthyEnvs, selectedEnv]);

  const selectedCluster = useMemo(() => {
    if (paramCluster) {
      return paramCluster;
    }
    const defaultCluster = clustersInEnv.find((c) => c.name === 'default');
    return defaultCluster?.name ?? clustersInEnv[0]?.name ?? '';
  }, [paramCluster, clustersInEnv]);

  const requestedClusterMissing = Boolean(
    paramCluster &&
      !selectedEnvOutage &&
      !requestedEnvMissing &&
      !clustersInEnv.some((c) => c.name === paramCluster),
  );

  const {
    data: namespaces = EMPTY_NAMESPACES,
    isLoading: namespacesLoading,
    isFetching: namespacesFetching,
    isSuccess: namespacesSuccess,
    isError: namespacesError,
    error: namespacesErrorObj,
    refetch: refetchNamespaces,
  } = useQuery({
    queryKey: queryKeys.namespaces(selectedEnv, appId, selectedCluster),
    queryFn: () => fetchNamespaces(selectedEnv, appId, selectedCluster),
    enabled: Boolean(
      appId &&
        selectedEnv &&
        selectedCluster &&
        !selectedEnvOutage &&
        !requestedEnvMissing &&
        !requestedClusterMissing,
    ),
  });

  const { data: missingNamespaces = EMPTY_MISSING_NAMESPACES, refetch: refetchMissingNamespaces } =
    useQuery({
      queryKey: queryKeys.missingNamespaces(appId, selectedEnv, selectedCluster),
      queryFn: async () =>
        (await fetchMissingNamespaces(appId, selectedEnv, selectedCluster)) ??
        EMPTY_MISSING_NAMESPACES,
      enabled: Boolean(
        appId &&
          selectedEnv &&
          selectedCluster &&
          !selectedEnvOutage &&
          !requestedEnvMissing &&
          !requestedClusterMissing,
      ),
      retry: false,
    });

  const repairMissingNamespacesMutation = useMutation({
    mutationFn: (target: { env: string; clusterName: string }) =>
      createMissingNamespaces(appId, target.env, target.clusterName),
    onSuccess: () => {
      message.success(t('workbench.missingNamespacesRepaired'));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
    onSettled: (_data, _err, target) => {
      void invalidateAppTopology(queryClient, {
        appId,
        env: target.env,
        clusterName: target.clusterName,
      });
      void refetchNamespaces();
      void refetchMissingNamespaces();
    },
  });

  const selectedNamespaceObj = useMemo(() => {
    if (requestedEnvMissing || requestedClusterMissing) {
      return undefined;
    }
    if (paramNamespace) {
      return namespaces.find((n) => n.namespaceName === paramNamespace);
    }
    const defaultNs = namespaces.find((n) => n.namespaceName === 'application');
    return defaultNs ?? namespaces[0];
  }, [requestedEnvMissing, requestedClusterMissing, paramNamespace, namespaces]);

  const requestedNamespaceMissing = Boolean(
    paramNamespace && !requestedEnvMissing && !requestedClusterMissing && !selectedNamespaceObj,
  );
  const hasUnresolvedRequestedTarget =
    requestedEnvMissing || requestedClusterMissing || requestedNamespaceMissing;
  const isRequestedTargetResolving =
    (requestedEnvMissing && (envLoading || envFetching || (!envSuccess && !envError))) ||
    (requestedClusterMissing && (envLoading || envFetching || (!envSuccess && !envError))) ||
    (requestedNamespaceMissing &&
      (namespacesLoading || namespacesFetching || (!namespacesSuccess && !namespacesError)));

  const selectedNamespace = selectedNamespaceObj?.namespaceName ?? '';
  const prevResolvedNsRef = useRef('');

  // Sync resolved defaults into URL strictly after topology & namespace queries succeed,
  // and NEVER overwrite an explicitly requested target that is still resolving or missing.
  // Also auto-switch from `table` to `text` whenever selecting a non-properties namespace
  // (e.g., right after creating `routing.yaml` while `tab=table` was active on `application`).
  useEffect(() => {
    if (
      !envSuccess ||
      envFetching ||
      selectedEnvOutage ||
      hasUnresolvedRequestedTarget ||
      !selectedEnv ||
      !selectedCluster ||
      !namespacesSuccess ||
      namespacesLoading ||
      namespacesFetching
    ) {
      return;
    }
    const desiredNs = selectedNamespace || paramNamespace;
    const isNonProps = Boolean(
      selectedNamespaceObj && !isPropertiesFormat(selectedNamespaceObj.format),
    );
    const nsChanged = Boolean(
      selectedNamespaceObj && selectedNamespaceObj.namespaceName !== prevResolvedNsRef.current,
    );
    if (selectedNamespaceObj) {
      prevResolvedNsRef.current = selectedNamespaceObj.namespaceName;
    }

    const defaultTab: WorkbenchTabKey = isNonProps ? 'text' : 'table';
    const desiredTab: WorkbenchTabKey =
      !paramTab || (nsChanged && isNonProps && paramTab === 'table') ? defaultTab : paramTab;

    if (
      paramEnv !== selectedEnv ||
      paramCluster !== selectedCluster ||
      (desiredNs && paramNamespace !== desiredNs) ||
      paramTab !== desiredTab
    ) {
      updateUrlParams({
        env: selectedEnv,
        cluster: selectedCluster,
        namespace: desiredNs,
        tab: desiredTab,
      });
    }
  }, [
    envSuccess,
    envFetching,
    selectedEnvOutage,
    hasUnresolvedRequestedTarget,
    selectedEnv,
    selectedCluster,
    namespacesSuccess,
    namespacesLoading,
    namespacesFetching,
    selectedNamespace,
    selectedNamespaceObj,
    paramEnv,
    paramCluster,
    paramNamespace,
    paramTab,
    updateUrlParams,
  ]);

  const activeTab: WorkbenchTabKey = paramTab || 'table';

  const { data: namespaceLock, refetch: refetchLock } = useQuery({
    queryKey: queryKeys.namespaceLock(selectedEnv, appId, selectedCluster, selectedNamespace),
    queryFn: async () =>
      (await fetchNamespaceLock(selectedEnv, appId, selectedCluster, selectedNamespace)) ?? null,
    enabled: Boolean(
      selectedEnv &&
        appId &&
        selectedCluster &&
        selectedNamespace &&
        !selectedEnvOutage &&
        !selectedNamespaceObj?.extendInfo?.isConfigHidden,
    ),
  });

  const refreshWorkspace = useCallback(() => {
    if (selectedEnvOutage || envError) {
      void refetchEnvClusters();
    }
    void refetchNamespaces();
    void refetchLock();
    void refetchReleaseStatus();
    if (selectedEnv && appId && selectedCluster) {
      void invalidateNamespaceData(queryClient, {
        env: selectedEnv,
        appId,
        clusterName: selectedCluster,
        namespaceName: selectedNamespace || undefined,
      });
    }
  }, [
    selectedEnvOutage,
    envError,
    refetchEnvClusters,
    refetchNamespaces,
    refetchLock,
    refetchReleaseStatus,
    queryClient,
    selectedEnv,
    appId,
    selectedCluster,
    selectedNamespace,
  ]);

  const revokeMutation = useMutation({
    mutationFn: () =>
      revokeNamespaceChanges({
        env: selectedEnv,
        appId,
        clusterName: selectedCluster,
        namespaceName: selectedNamespace,
      }),
    onSuccess: () => {
      message.success(t('workbench.revokeSuccess'));
      refreshWorkspace();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const exportNsMutation = useMutation({
    mutationFn: () =>
      exportNamespaceItemsFile({
        appId,
        env: selectedEnv,
        clusterName: selectedCluster,
        namespaceName: selectedNamespace,
        format: selectedNamespaceObj?.format || 'properties',
      }),
    onSuccess: (filename) => {
      message.success(t('exportImport.exportSuccess', { filename }));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const importNsMutation = useMutation({
    mutationFn: (target: { env: string; clusterName: string; namespaceName: string }) => {
      const file = importNsFileList[0]?.originFileObj;
      if (!file) throw new Error(t('workbench.importNamespaceSelectFileFirst'));
      setImportNsError(null);
      return importNamespaceItemsFile({
        appId,
        env: target.env,
        clusterName: target.clusterName,
        namespaceName: target.namespaceName,
        file,
      });
    },
    onSuccess: () => {
      message.success(t('workbench.importNamespaceSuccess'));
      setImportNsError(null);
      setImportNsModalOpen(false);
      setImportNsFileList([]);
    },
    onError: (err: Error) => {
      const rawMsg = err.message || t('errors.requestFailed');
      const dedupedMsg = Array.from(
        new Set(
          rawMsg
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean),
        ),
      ).join('\n');
      const finalMsg = dedupedMsg || t('errors.requestFailed');
      setImportNsError(finalMsg);
      message.error(finalMsg);
    },
    onSettled: (_data, _err, target) => {
      void invalidateNamespaceData(queryClient, {
        env: target.env,
        appId,
        clusterName: target.clusterName,
        namespaceName: target.namespaceName,
      });
      void refetchNamespaces();
      void refetchLock();
      void refetchReleaseStatus();
    },
  });

  const userId = currentUser?.userId ?? '';

  const {
    data: rootPerm,
    isFetched: rootPermFetched,
    isError: rootPermError,
    refetch: refetchRootPerm,
  } = useQuery({
    queryKey: queryKeys.permRoot(userId),
    queryFn: () => checkRootPermission(userId),
    enabled: Boolean(userId),
  });
  const isSuperAdmin = Boolean(rootPerm?.hasPermission);

  const { data: pageSettings } = useQuery({
    queryKey: queryKeys.pageSettings(),
    queryFn: fetchPageSettings,
  });

  const {
    data: appPerms,
    isError: appPermsError,
    refetch: refetchAppPerms,
  } = useQuery({
    queryKey: queryKeys.workbenchAppPerms(appId, userId),
    queryFn: async () => {
      const [createCluster, createNamespace, assignRole] = await Promise.all([
        resolveAppPermission(appId, 'CreateCluster', userId),
        resolveAppPermission(appId, 'CreateNamespace', userId),
        resolveAppPermission(appId, 'AssignRole', userId),
      ]);
      return { createCluster, createNamespace, assignRole };
    },
    enabled: Boolean(appId && userId && rootPermFetched && !rootPermError && !isSuperAdmin),
  });

  const {
    data: nsEffectivePerms,
    isFetched: nsPermsFetched,
    isError: nsPermsError,
    error: nsPermsErrorObj,
    refetch: refetchNsPerms,
  } = useQuery({
    queryKey: queryKeys.nsEffectivePerms(
      selectedEnv,
      appId,
      selectedCluster,
      selectedNamespace,
      userId,
    ),
    queryFn: async () => {
      const [canModify, canRelease] = await Promise.all([
        checkNamespaceEffectivePermission({
          appId,
          env: selectedEnv,
          clusterName: selectedCluster,
          namespaceName: selectedNamespace,
          userId,
          action: 'modify',
        }),
        checkNamespaceEffectivePermission({
          appId,
          env: selectedEnv,
          clusterName: selectedCluster,
          namespaceName: selectedNamespace,
          userId,
          action: 'release',
        }),
      ]);
      return { canModify, canRelease };
    },
    enabled: Boolean(
      appId &&
        selectedEnv &&
        selectedCluster &&
        selectedNamespace &&
        userId &&
        rootPermFetched &&
        !rootPermError &&
        !isSuperAdmin,
    ),
  });

  const hasPermissionCheckError = rootPermError || appPermsError || nsPermsError;
  const canCreateCluster = isSuperAdmin || Boolean(appPerms?.createCluster);
  const canCreateNamespace = isSuperAdmin || Boolean(appPerms?.createNamespace);
  const canAssignRole = isSuperAdmin || Boolean(appPerms?.assignRole);
  const canDeleteNamespace = canAssignRole;
  const canCreatePrivateNamespace =
    isSuperAdmin ||
    (canCreateNamespace && (pageSettings?.canAppAdminCreatePrivateNamespace ?? true));
  const canModifyNamespace = isSuperAdmin || Boolean(nsEffectivePerms?.canModify);
  const canReleaseNamespace = isSuperAdmin || Boolean(nsEffectivePerms?.canRelease);
  const permissionsResolved =
    Boolean(userId) &&
    rootPermFetched &&
    !hasPermissionCheckError &&
    (isSuperAdmin || nsPermsFetched);

  const unpublishedCount = selectedNamespaceObj?.extendInfo?.itemModifiedCnt ?? 0;
  const isConfigHidden = Boolean(selectedNamespaceObj?.extendInfo?.isConfigHidden);
  const isLinkedNamespace = Boolean(
    selectedNamespaceObj?.isPublic &&
      selectedNamespaceObj?.extendInfo?.parentAppId &&
      selectedNamespaceObj.extendInfo.parentAppId !== appId,
  );
  const lockedBySelf = Boolean(
    namespaceLock?.isLocked &&
      namespaceLock.lockedBy &&
      currentUser?.userId &&
      namespaceLock.lockedBy === currentUser.userId,
  );
  const lockedByOther = Boolean(
    namespaceLock?.isLocked &&
      namespaceLock.lockedBy &&
      currentUser?.userId &&
      namespaceLock.lockedBy !== currentUser.userId,
  );
  const publishBlockedBySelfLock = Boolean(
    lockedBySelf && !namespaceLock?.isEmergencyPublishAllowed,
  );

  const permissionsPageHref = `/apps/${encodeURIComponent(appId)}/manage?tab=permissions&env=${encodeURIComponent(selectedEnv)}&cluster=${encodeURIComponent(selectedCluster)}&namespace=${encodeURIComponent(selectedNamespace)}`;

  const namespaceMoreMenu: MenuProps = {
    items: [
      {
        key: 'permissions',
        icon: <SafetyOutlined />,
        label: t('workbench.namespacePermissions'),
        onClick: () => navigate(permissionsPageHref),
      },
      {
        key: 'export',
        icon: <CloudDownloadOutlined />,
        label: t('workbench.exportNamespace'),
        disabled: isConfigHidden || exportNsMutation.isPending,
        onClick: () => exportNsMutation.mutate(),
      },
      {
        key: 'import',
        icon: <CloudUploadOutlined />,
        label: t('workbench.importNamespace'),
        disabled: isConfigHidden || lockedByOther || !canModifyNamespace,
        onClick: () => {
          setImportNsFileList([]);
          setImportNsError(null);
          setImportNsModalOpen(true);
        },
      },
      ...(selectedNamespace && selectedNamespace !== 'application'
        ? [
            { type: 'divider' as const },
            {
              key: 'delete-ns',
              icon: <DeleteOutlined />,
              danger: true,
              disabled: !canDeleteNamespace,
              label: isLinkedNamespace
                ? t('workbench.unlinkNamespace')
                : t('workbench.deleteNamespace'),
              onClick: () => setDeleteNsModalOpen(true),
            },
          ]
        : []),
    ],
  };

  return (
    <div className="p-4 lg:p-5 flex flex-col lg:flex-row gap-4 items-start">
      {/* Left Environment / Cluster / Namespace Tree Panel */}
      <NamespaceTreePanel
        appId={appId}
        appDetail={appDetail}
        envClusters={envClusters}
        clusterReleaseStatus={clusterReleaseStatus}
        selectedEnv={selectedEnv}
        selectedCluster={selectedCluster}
        selectedNamespace={selectedNamespace}
        namespaces={namespaces}
        namespacesLoading={envLoading || namespacesLoading}
        canCreateCluster={
          canCreateCluster && !hasUnresolvedRequestedTarget && !selectedEnvOutage && !envError
        }
        canCreateNamespace={
          canCreateNamespace && !hasUnresolvedRequestedTarget && !selectedEnvOutage && !envError
        }
        canCreatePrivateNamespace={
          canCreatePrivateNamespace &&
          !hasUnresolvedRequestedTarget &&
          !selectedEnvOutage &&
          !envError
        }
        onSelectEnv={(env) => {
          if (env === selectedEnv) return;
          const envInfo = healthyEnvs.find((e) => e.env === env);
          const nextCluster =
            envInfo?.clusters.find((c) => c.name === 'default')?.name ??
            envInfo?.clusters[0]?.name ??
            '';
          updateUrlParams({ env, cluster: nextCluster, namespace: '' });
        }}
        onSelectCluster={(cluster) => {
          if (cluster === selectedCluster) return;
          updateUrlParams({ cluster, namespace: '' });
        }}
        onSelectNamespace={(nsName) => {
          if (nsName === selectedNamespace) return;
          const nsObj = namespaces.find((n) => n.namespaceName === nsName);
          const nextTab: WorkbenchTabKey =
            nsObj && !isPropertiesFormat(nsObj.format) && activeTab === 'table'
              ? 'text'
              : activeTab;
          updateUrlParams({ namespace: nsName, tab: nextTab });
        }}
        onClusterCreated={(clusterName) => {
          void invalidateAppTopology(queryClient, { appId });
          void refetchEnvClusters();
          updateUrlParams({ cluster: clusterName, namespace: '' });
        }}
        onNamespaceCreated={(nsName) => {
          void invalidateAppTopology(queryClient, {
            appId,
            env: selectedEnv,
            clusterName: selectedCluster,
          });
          void refetchNamespaces();
          const isNonPropsName = /\.(yaml|yml|json|xml|txt)$/i.test(nsName);
          updateUrlParams({
            namespace: nsName,
            ...(isNonPropsName && activeTab === 'table' ? { tab: 'text' } : {}),
          });
        }}
      />

      {/* Right Focused Config Workspace */}
      <section className="flex-1 min-w-0 w-full apollo-surface rounded-xl overflow-hidden flex flex-col">
        {/* App-Level Quick Links & Identity Strip */}
        <div
          className="px-5 py-2 flex flex-wrap items-center justify-between gap-2"
          style={{
            borderBottom: '1px solid var(--apollo-border)',
            background: 'var(--apollo-bg-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0 text-xs">
            <Tooltip title={currentFavorite ? t('apps.favoriteRemove') : t('apps.favoriteAdd')}>
              <Button
                type="text"
                size="small"
                loading={toggleFavoriteMutation.isPending}
                icon={
                  currentFavorite ? (
                    <StarFilled style={{ color: token.colorWarning }} />
                  ) : (
                    <StarOutlined style={{ color: token.colorTextQuaternary }} />
                  )
                }
                onClick={() => toggleFavoriteMutation.mutate()}
                data-testid="workbench-favorite-btn"
              />
            </Tooltip>

            <span className="apollo-mono font-semibold truncate">{appId}</span>
            {appDetail?.name && (
              <Typography.Text type="secondary" className="text-xs truncate">
                {appDetail.name}
              </Typography.Text>
            )}

            {appDetail && (
              <Popover
                trigger="click"
                title={t('workbench.appInfo')}
                content={
                  <Descriptions size="small" column={1} style={{ maxWidth: 320 }}>
                    <Descriptions.Item label={t('apps.appId')}>
                      <span className="apollo-mono">{appDetail.appId}</span>
                    </Descriptions.Item>
                    <Descriptions.Item label={t('apps.appName')}>
                      {appDetail.name}
                    </Descriptions.Item>
                    <Descriptions.Item label={t('apps.department')}>
                      {appDetail.orgName} ({appDetail.orgId})
                    </Descriptions.Item>
                    <Descriptions.Item label={t('apps.owner')}>
                      {appDetail.ownerDisplayName || appDetail.ownerName}
                    </Descriptions.Item>
                    {appDetail.ownerEmail && (
                      <Descriptions.Item label={t('governance.ownerEmailLabel')}>
                        {appDetail.ownerEmail}
                      </Descriptions.Item>
                    )}
                  </Descriptions>
                }
              >
                <Button
                  type="text"
                  size="small"
                  icon={<InfoCircleOutlined style={{ color: token.colorTextTertiary }} />}
                  aria-label={t('workbench.appInfo')}
                  data-testid="workbench-app-info-btn"
                />
              </Popover>
            )}
          </div>

          <Space size={6} wrap>
            <Button
              size="small"
              icon={<DiffOutlined />}
              onClick={() =>
                navigate(
                  `/apps/${encodeURIComponent(appId)}/diff?env=${encodeURIComponent(selectedEnv)}&cluster=${encodeURIComponent(selectedCluster)}&namespace=${encodeURIComponent(selectedNamespace)}`,
                )
              }
              data-testid="open-diff-page-btn"
            >
              {t('nav.configDiff')}
            </Button>

            <Button
              size="small"
              icon={<SyncOutlined />}
              onClick={() =>
                navigate(
                  `/apps/${encodeURIComponent(appId)}/sync?env=${encodeURIComponent(selectedEnv)}&cluster=${encodeURIComponent(selectedCluster)}&namespace=${encodeURIComponent(selectedNamespace)}`,
                )
              }
              data-testid="open-sync-page-btn"
            >
              {t('nav.configSync')}
            </Button>

            <Button
              size="small"
              icon={<KeyOutlined />}
              onClick={() =>
                navigate(
                  `/apps/${encodeURIComponent(appId)}/access-keys${selectedEnv ? `?env=${encodeURIComponent(selectedEnv)}` : ''}`,
                )
              }
              data-testid="open-access-keys-page-btn"
            >
              {t('nav.accessKeys')}
            </Button>

            <Button
              size="small"
              icon={<SettingOutlined />}
              onClick={() => navigate(`/apps/${encodeURIComponent(appId)}/manage`)}
              data-testid="open-manage-page-btn"
            >
              {t('nav.appManage')}
            </Button>
          </Space>
        </div>

        {/* Missing Envs / Missing Namespaces Banners */}
        {(missingEnvNames.length > 0 || missingNamespaces.length > 0) && (
          <div className="px-5 pt-3 flex flex-col gap-2">
            {missingEnvNames.length > 0 && (
              <Alert
                type="warning"
                showIcon
                title={t('workbench.missingEnvsBanner', {
                  count: missingEnvNames.length,
                  envs: missingEnvNames.join(', '),
                })}
                action={
                  <Button
                    size="small"
                    onClick={() =>
                      navigate(`/apps/${encodeURIComponent(appId)}/manage?tab=settings`)
                    }
                  >
                    {t('workbench.fixMissingEnvs')}
                  </Button>
                }
              />
            )}
            {missingNamespaces.length > 0 && (
              <Alert
                type="warning"
                showIcon
                title={t('workbench.missingNamespacesBanner', {
                  count: missingNamespaces.length,
                  namespaces: missingNamespaces.join(', '),
                })}
                action={
                  <Button
                    size="small"
                    type="primary"
                    disabled={!canCreateNamespace}
                    loading={repairMissingNamespacesMutation.isPending}
                    onClick={() =>
                      repairMissingNamespacesMutation.mutate({
                        env: selectedEnv,
                        clusterName: selectedCluster,
                      })
                    }
                  >
                    {t('workbench.repairMissingNamespaces')}
                  </Button>
                }
              />
            )}
          </div>
        )}

        {/* Non-destructive Error Banners (keep mounted editor/drafts intact when cached data exists) */}
        {(envError || selectedEnvOutage || namespacesError) && (
          <div className="px-5 pt-3 flex flex-col gap-2">
            {envError && (
              <Alert
                type="error"
                showIcon
                data-testid="workbench-env-error-alert"
                title={t('errors.loadWorkbenchFailed')}
                description={envErrorObj instanceof Error ? envErrorObj.message : undefined}
                action={
                  <Button
                    size="small"
                    loading={envFetching}
                    onClick={() => void refetchEnvClusters()}
                    data-testid="workbench-env-retry-btn"
                  >
                    {t('errors.retryBtn')}
                  </Button>
                }
              />
            )}
            {selectedEnvOutage && selectedEnvEntry && (
              <Alert
                type="error"
                showIcon
                data-testid="workbench-env-outage-alert"
                title={t('workbench.envDegradedWarning', {
                  env: selectedEnvEntry.env,
                  message: selectedEnvEntry.message || `HTTP ${selectedEnvEntry.code}`,
                })}
                action={
                  <Button
                    size="small"
                    loading={envFetching}
                    onClick={() => void refetchEnvClusters()}
                    data-testid="workbench-env-retry-btn"
                  >
                    {t('errors.retryBtn')}
                  </Button>
                }
              />
            )}
            {namespacesError && (
              <Alert
                type="error"
                showIcon
                data-testid="workbench-namespaces-error-alert"
                title={t('errors.loadWorkbenchFailed')}
                description={
                  namespacesErrorObj instanceof Error ? namespacesErrorObj.message : undefined
                }
                action={
                  <Button
                    size="small"
                    loading={namespacesFetching}
                    onClick={() => void refetchNamespaces()}
                    data-testid="workbench-namespaces-retry-btn"
                  >
                    {t('errors.retryBtn')}
                  </Button>
                }
              />
            )}
          </div>
        )}

        {isRequestedTargetResolving ? (
          <div className="p-8 flex flex-col gap-3" data-testid="workbench-target-resolving">
            <Typography.Text type="secondary" className="text-xs apollo-mono">
              {t('workbench.resolvingTargetTitle', {
                target: [selectedEnv, selectedCluster, paramNamespace].filter(Boolean).join(' / '),
              })}
            </Typography.Text>
            <Skeleton active paragraph={{ rows: 6 }} />
          </div>
        ) : hasUnresolvedRequestedTarget && !envError && !selectedEnvOutage && !namespacesError ? (
          <div className="p-6">
            <Alert
              type="warning"
              showIcon
              data-testid="workbench-target-not-found"
              title={t('workbench.targetNotFoundTitle', {
                target: [selectedEnv, selectedCluster, paramNamespace].filter(Boolean).join(' / '),
              })}
              description={t('workbench.targetNotFoundDesc')}
              action={
                <Space size={6}>
                  <Button
                    size="small"
                    loading={envFetching || namespacesFetching}
                    onClick={() => {
                      void refetchEnvClusters();
                      void refetchNamespaces();
                    }}
                  >
                    {t('errors.retryBtn')}
                  </Button>
                  <Button
                    size="small"
                    type="primary"
                    data-testid="workbench-fallback-default-btn"
                    onClick={() => {
                      const fallbackEnv = healthyEnvs[0]?.env ?? '';
                      const fallbackClusters =
                        healthyEnvs.find((e) => e.env === fallbackEnv)?.clusters ?? [];
                      const fallbackCluster =
                        fallbackClusters.find((c) => c.name === 'default')?.name ??
                        fallbackClusters[0]?.name ??
                        '';
                      updateUrlParams({
                        env: fallbackEnv,
                        cluster: fallbackCluster,
                        namespace: '',
                      });
                    }}
                  >
                    {t('workbench.switchToDefaultTarget')}
                  </Button>
                </Space>
              }
            />
          </div>
        ) : !selectedNamespaceObj ? (
          envError || selectedEnvOutage || namespacesError ? null : (
            <div className="p-10">
              {envLoading || namespacesLoading ? (
                <Skeleton active paragraph={{ rows: 6 }} />
              ) : (
                <Empty description={t('workbench.noNamespaces')} />
              )}
            </div>
          )
        ) : (
          <>
            {/* Workspace Header Bar */}
            <div
              className="px-5 py-3.5 flex flex-wrap md:flex-nowrap items-center justify-between gap-3"
              style={{ borderBottom: '1px solid var(--apollo-border)' }}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-nowrap min-w-0">
                  <Typography.Title
                    level={4}
                    className="apollo-mono truncate"
                    style={{ margin: 0 }}
                    title={selectedNamespaceObj.namespaceName}
                  >
                    {selectedNamespaceObj.namespaceName}
                  </Typography.Title>

                  <Tag
                    color={getFormatBadgeColor(selectedNamespaceObj.format)}
                    className="m-0 apollo-mono text-xs shrink-0"
                  >
                    {selectedNamespaceObj.format || 'properties'}
                  </Tag>

                  {unpublishedCount > 0 ? (
                    <Tag color="warning" className="m-0 text-xs font-medium shrink-0">
                      {t('workbench.unpublishedCount', { count: unpublishedCount })}
                    </Tag>
                  ) : (
                    <Tag
                      color="success"
                      icon={<CheckCircleOutlined />}
                      className="m-0 text-xs shrink-0"
                    >
                      {t('workbench.synced')}
                    </Tag>
                  )}
                </div>

                <div className="flex items-center gap-2 mt-0.5 text-xs opacity-65 min-w-0">
                  <span className="apollo-mono shrink-0">
                    {selectedEnv} / {selectedCluster}
                  </span>
                  {selectedNamespaceObj.comment && (
                    <>
                      <span>·</span>
                      <span className="truncate" title={selectedNamespaceObj.comment}>
                        {selectedNamespaceObj.comment}
                      </span>
                    </>
                  )}
                </div>
              </div>

              <Space size={8} className="shrink-0">
                <Button icon={<ReloadOutlined />} onClick={refreshWorkspace}>
                  {t('common.refresh')}
                </Button>

                {unpublishedCount > 0 && !isConfigHidden && (
                  <Tooltip
                    title={!canModifyNamespace ? t('workbench.noModifyPermission') : undefined}
                  >
                    <Popconfirm
                      title={t('workbench.revokeConfirmTitle')}
                      description={t('workbench.revokeConfirmDesc')}
                      okText={t('common.confirm')}
                      cancelText={t('common.cancel')}
                      okButtonProps={{ danger: true }}
                      onConfirm={() => revokeMutation.mutate()}
                      disabled={lockedByOther || !canModifyNamespace}
                    >
                      <Button
                        icon={<UndoOutlined />}
                        loading={revokeMutation.isPending}
                        disabled={lockedByOther || !canModifyNamespace}
                        data-testid="revoke-drafts-btn"
                      >
                        {t('workbench.revokeChanges')}
                      </Button>
                    </Popconfirm>
                  </Tooltip>
                )}

                <Tooltip
                  title={
                    !canReleaseNamespace
                      ? t('workbench.noReleasePermission')
                      : publishBlockedBySelfLock
                        ? t('workbench.lockedSelfPublishDisabled')
                        : undefined
                  }
                >
                  <Button
                    type="primary"
                    icon={<CloudUploadOutlined />}
                    disabled={
                      unpublishedCount === 0 ||
                      isConfigHidden ||
                      !canReleaseNamespace ||
                      publishBlockedBySelfLock
                    }
                    onClick={() => setPublishOpen(true)}
                    data-testid="publish-cta-btn"
                  >
                    {unpublishedCount > 0
                      ? t('workbench.publishChanges', { count: unpublishedCount })
                      : t('workbench.publishCta')}
                  </Button>
                </Tooltip>

                <Dropdown menu={namespaceMoreMenu} trigger={['click']} placement="bottomRight">
                  <Button
                    icon={<EllipsisOutlined />}
                    aria-label={t('workbench.moreActions')}
                    data-testid="namespace-more-btn"
                  />
                </Dropdown>
              </Space>
            </div>

            {/* Lock Banner */}
            {namespaceLock?.isLocked && namespaceLock.lockedBy && (
              <div className="px-5 pt-3">
                <Alert
                  type="warning"
                  showIcon
                  icon={<LockOutlined />}
                  title={t('workbench.lockedBy', { user: namespaceLock.lockedBy })}
                  description={
                    lockedByOther
                      ? t('workbench.lockedReviewPublishHint')
                      : publishBlockedBySelfLock
                        ? t('workbench.lockedSelfPublishDisabled')
                        : undefined
                  }
                />
              </div>
            )}

            {/* Permission Verification Error Banner (fail-closed) */}
            {hasPermissionCheckError && (
              <div className="px-5 pt-3">
                <Alert
                  type="error"
                  showIcon
                  data-testid="workbench-perm-error-alert"
                  title={t('workbench.permissionCheckErrorTitle')}
                  description={
                    nsPermsErrorObj instanceof Error
                      ? `${t('workbench.permissionCheckErrorDesc')} (${nsPermsErrorObj.message})`
                      : t('workbench.permissionCheckErrorDesc')
                  }
                  action={
                    <Button
                      size="small"
                      data-testid="workbench-perm-retry-btn"
                      onClick={() => {
                        if (rootPermError) void refetchRootPerm();
                        if (appPermsError) void refetchAppPerms();
                        if (nsPermsError) void refetchNsPerms();
                      }}
                    >
                      {t('errors.retryBtn')}
                    </Button>
                  }
                />
              </div>
            )}

            {/* Effective Permission / Request-Access Guidance Banner */}
            {permissionsResolved &&
              !isConfigHidden &&
              (!canModifyNamespace || !canReleaseNamespace) && (
                <div className="px-5 pt-3">
                  <Alert
                    type="info"
                    showIcon
                    icon={<SafetyOutlined />}
                    data-testid="request-access-banner"
                    title={t('workbench.requestAccessTitle')}
                    description={
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span>
                          {!canModifyNamespace && !canReleaseNamespace
                            ? t('workbench.requestAccessReadOnly')
                            : canModifyNamespace
                              ? t('workbench.requestAccessModifyOnly')
                              : t('workbench.requestAccessReleaseOnly')}
                          {appDetail && (appDetail.ownerDisplayName || appDetail.ownerName)
                            ? ` ${t('workbench.requestAccessOwnerHint', {
                                owner: appDetail.ownerDisplayName || appDetail.ownerName,
                              })}`
                            : ''}
                        </span>
                        {canAssignRole && (
                          <Button
                            size="small"
                            type="link"
                            className="px-0 text-xs"
                            onClick={() => navigate(permissionsPageHref)}
                          >
                            {t('workbench.requestAccessManageLink')}
                          </Button>
                        )}
                      </div>
                    }
                  />
                </div>
              )}

            {/* Main Workspace Tabs */}
            {isConfigHidden ? (
              <div className="py-16 px-6 text-center">
                <EyeInvisibleOutlined className="text-3xl opacity-40 mb-3" />
                <Typography.Title level={5} style={{ marginBottom: 4 }}>
                  {t('workbench.configHiddenTitle')}
                </Typography.Title>
                <Typography.Text type="secondary" className="text-sm">
                  {t('workbench.configHiddenDesc')}
                </Typography.Text>
              </div>
            ) : (
              <div className="px-5 pt-2 pb-5">
                <Tabs
                  activeKey={activeTab}
                  onChange={(key) => {
                    const nextKey = key as WorkbenchTabKey;
                    if (nextKey === activeTab) return;
                    updateUrlParams({ tab: nextKey });
                  }}
                  items={[
                    {
                      key: 'table',
                      label: (
                        <span className="flex items-center gap-1.5" data-testid="tab-table">
                          <TableOutlined />
                          {t('workbench.tabTable')}
                        </span>
                      ),
                      children: (
                        <ConfigTableTab
                          env={selectedEnv}
                          appId={appId}
                          clusterName={selectedCluster}
                          namespace={selectedNamespaceObj}
                          currentUser={currentUser}
                          canModify={canModifyNamespace}
                          lockedByOther={lockedByOther}
                          initialFilter={paramSearch}
                          onChanged={refreshWorkspace}
                          onSwitchToSource={() => updateUrlParams({ tab: 'text' })}
                        />
                      ),
                    },
                    {
                      key: 'text',
                      label: (
                        <span className="flex items-center gap-1.5" data-testid="tab-text">
                          <CodeOutlined />
                          {t('workbench.tabText')}
                        </span>
                      ),
                      children: (
                        <ConfigTextTab
                          key={`${selectedEnv}::${selectedCluster}::${selectedNamespaceObj.namespaceName}::${textDiscardSeq}`}
                          env={selectedEnv}
                          appId={appId}
                          clusterName={selectedCluster}
                          namespace={selectedNamespaceObj}
                          themePreset={themePreset}
                          canModify={canModifyNamespace}
                          lockedByOther={lockedByOther}
                          onSaved={refreshWorkspace}
                          onDirtyChange={setTextEditorDirty}
                        />
                      ),
                    },
                    {
                      key: 'grayscale',
                      label: (
                        <span className="flex items-center gap-1.5" data-testid="tab-grayscale">
                          <BranchesOutlined />
                          {t('workbench.tabGrayscale')}
                        </span>
                      ),
                      children: (
                        <GrayscaleTab
                          env={selectedEnv}
                          appId={appId}
                          clusterName={selectedCluster}
                          masterNamespace={selectedNamespaceObj}
                          currentUser={currentUser}
                          themePreset={themePreset}
                          canModify={canModifyNamespace}
                          canRelease={canReleaseNamespace}
                          onMasterChanged={refreshWorkspace}
                        />
                      ),
                    },
                    {
                      key: 'commits',
                      label: (
                        <span className="flex items-center gap-1.5" data-testid="tab-commits">
                          <FileSearchOutlined />
                          {t('workbench.tabCommits')}
                        </span>
                      ),
                      children: (
                        <CommitHistoryTab
                          env={selectedEnv}
                          appId={appId}
                          clusterName={selectedCluster}
                          namespaceName={selectedNamespaceObj.namespaceName}
                          format={selectedNamespaceObj.format}
                        />
                      ),
                    },
                    {
                      key: 'history',
                      label: (
                        <span className="flex items-center gap-1.5" data-testid="tab-history">
                          <HistoryOutlined />
                          {t('workbench.tabHistory')}
                        </span>
                      ),
                      children: (
                        <ReleaseHistoryTab
                          env={selectedEnv}
                          appId={appId}
                          clusterName={selectedCluster}
                          namespaceName={selectedNamespaceObj.namespaceName}
                          format={selectedNamespaceObj.format}
                          themePreset={themePreset}
                          canRelease={canReleaseNamespace}
                          onRolledBack={refreshWorkspace}
                        />
                      ),
                    },
                    {
                      key: 'instances',
                      label: (
                        <span className="flex items-center gap-1.5" data-testid="tab-instances">
                          <DesktopOutlined />
                          {t('workbench.tabInstances')}
                        </span>
                      ),
                      children: (
                        <InstancesTab
                          env={selectedEnv}
                          appId={appId}
                          clusterName={selectedCluster}
                          namespaceName={selectedNamespaceObj.namespaceName}
                        />
                      ),
                    },
                  ]}
                />
              </div>
            )}
          </>
        )}
      </section>

      {/* Pre-Publish Side-by-Side Monaco Diff Modal */}
      <PublishDiffModal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        env={selectedEnv}
        appId={appId}
        clusterName={selectedCluster}
        namespace={selectedNamespaceObj}
        lock={namespaceLock ?? undefined}
        currentUser={currentUser}
        themePreset={themePreset}
        onPublished={refreshWorkspace}
      />

      {/* Usage-Aware Delete / Unlink Namespace Modal */}
      <DeleteNamespaceModal
        open={deleteNsModalOpen}
        onClose={() => setDeleteNsModalOpen(false)}
        env={selectedEnv}
        appId={appId}
        clusterName={selectedCluster}
        namespace={selectedNamespaceObj}
        operator={currentUser?.userId || 'portal-user'}
        onDeleted={(scope) => {
          updateUrlParams({ namespace: '' });
          void invalidateAppTopology(queryClient, {
            appId,
            env: scope === 'cluster' ? selectedEnv : undefined,
            clusterName: scope === 'cluster' ? selectedCluster : undefined,
          });
          void refetchNamespaces();
          void refetchMissingNamespaces();
        }}
      />

      {/* Import Single Namespace File Modal */}
      <Modal
        open={importNsModalOpen}
        title={t('workbench.importNamespaceTitle', { namespace: selectedNamespace })}
        okText={t('exportImport.importBtn')}
        cancelText={t('common.cancel')}
        confirmLoading={importNsMutation.isPending}
        okButtonProps={{ disabled: importNsFileList.length === 0 }}
        onCancel={() => {
          setImportNsModalOpen(false);
          setImportNsFileList([]);
          setImportNsError(null);
        }}
        onOk={() =>
          importNsMutation.mutate({
            env: selectedEnv,
            clusterName: selectedCluster,
            namespaceName: selectedNamespace,
          })
        }
        destroyOnHidden
      >
        <div className="mt-4 flex flex-col gap-3">
          {importNsError && (
            <Alert
              type="error"
              showIcon
              data-testid="import-ns-error-alert"
              title={t('errors.requestFailed')}
              description={<pre className="m-0 text-xs whitespace-pre-wrap">{importNsError}</pre>}
            />
          )}
          <Upload.Dragger
            maxCount={1}
            fileList={importNsFileList}
            beforeUpload={(file) => {
              setImportNsError(null);
              setImportNsFileList([
                {
                  uid: file.uid,
                  name: file.name,
                  status: 'done',
                  originFileObj: file,
                },
              ]);
              return false;
            }}
            onRemove={() => {
              setImportNsFileList([]);
              setImportNsError(null);
            }}
          >
            <p className="ant-upload-drag-icon">
              <InboxOutlined />
            </p>
            <p className="ant-upload-text text-sm">
              {t('workbench.importNamespaceUploadTitle', {
                format: selectedNamespaceObj?.format || 'properties',
              })}
            </p>
            <p className="ant-upload-hint text-xs">
              {t('workbench.importNamespaceHint', {
                format: selectedNamespaceObj?.format || 'properties',
              })}
            </p>
          </Upload.Dragger>
        </div>
      </Modal>
    </div>
  );
}
