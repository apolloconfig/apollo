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
import { ExclamationCircleOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Checkbox,
  Input,
  Modal,
  Radio,
  Skeleton,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  deleteAppNamespaceWide,
  deleteNamespaceInCluster,
  fetchAppNamespaceUsage,
  fetchNamespaceClusterUsage,
} from '@/api/phase2';
import { invalidateAppTopology, queryKeys } from '@/api/queryKeys';
import type { OpenNamespaceDTO, OpenNamespaceUsageDTO } from '@/api/types';

interface DeleteNamespaceModalProps {
  open: boolean;
  onClose: () => void;
  env: string;
  appId: string;
  clusterName: string;
  namespace?: OpenNamespaceDTO;
  operator: string;
  onDeleted: (scope: 'cluster' | 'app') => void;
}

const EMPTY_USAGE: OpenNamespaceUsageDTO[] = [];

export function DeleteNamespaceModal({
  open,
  onClose,
  env,
  appId,
  clusterName,
  namespace,
  operator,
  onDeleted,
}: DeleteNamespaceModalProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();

  const namespaceName = namespace?.namespaceName ?? '';
  const parentAppId = namespace?.extendInfo?.parentAppId;
  const isLinked = Boolean(namespace?.isPublic && parentAppId && parentAppId !== appId);
  const isOwnedPublic = Boolean(namespace?.isPublic && !isLinked);

  const [prevOpen, setPrevOpen] = useState(open);
  const [openSeq, setOpenSeq] = useState(0);
  const [deleteScope, setDeleteScope] = useState<'app' | 'cluster'>(isLinked ? 'cluster' : 'app');
  const [forceConfirmed, setForceConfirmed] = useState(false);
  const [typedName, setTypedName] = useState('');

  // Reset modal state & bump openSeq synchronously on false -> true transition so reopened
  // modals NEVER briefly reuse a cached 0-usage result from a previous open.
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setOpenSeq((seq) => seq + 1);
      setDeleteScope(isLinked ? 'cluster' : 'app');
      setForceConfirmed(false);
      setTypedName('');
    }
  }

  const effectiveScope: 'app' | 'cluster' = isLinked ? 'cluster' : deleteScope;
  const needsOwnedPublicLinksQuery = isOwnedPublic && effectiveScope === 'cluster';

  const primaryUsageQuery = useQuery({
    queryKey: queryKeys.namespaceUsage(
      openSeq,
      effectiveScope,
      appId,
      env,
      clusterName,
      namespaceName,
    ),
    queryFn: () =>
      effectiveScope === 'app'
        ? fetchAppNamespaceUsage({ appId, namespaceName })
        : fetchNamespaceClusterUsage({ appId, env, clusterName, namespaceName }),
    enabled:
      open && Boolean(appId && namespaceName && (effectiveScope === 'app' || (env && clusterName))),
    staleTime: 0,
    gcTime: 0,
  });

  // Single-cluster deletion of an app-owned public namespace must ALSO inspect app-wide
  // linked consumers so active linked apps are surfaced and gated by force-confirmation.
  const ownedPublicLinksQuery = useQuery({
    queryKey: queryKeys.namespaceUsageLinks(openSeq, appId, namespaceName),
    queryFn: () => fetchAppNamespaceUsage({ appId, namespaceName }),
    enabled: open && needsOwnedPublicLinksQuery && Boolean(appId && namespaceName),
    staleTime: 0,
    gcTime: 0,
  });

  const usageRows = useMemo<OpenNamespaceUsageDTO[]>(() => {
    const primaryRows = primaryUsageQuery.data ?? EMPTY_USAGE;
    if (!needsOwnedPublicLinksQuery) {
      return primaryRows;
    }
    const appRows = ownedPublicLinksQuery.data ?? EMPTY_USAGE;
    const merged = new Map<string, OpenNamespaceUsageDTO>();
    for (const row of primaryRows) {
      const key = `${row.envName || env}::${row.clusterName || clusterName}`;
      merged.set(key, { ...row });
    }
    for (const appRow of appRows) {
      const linkedCnt = appRow.linkedNamespaceCount ?? 0;
      if (linkedCnt <= 0) continue;
      const key = `${appRow.envName || env}::${appRow.clusterName || clusterName}`;
      const existing = merged.get(key);
      if (existing) {
        existing.linkedNamespaceCount = Math.max(existing.linkedNamespaceCount ?? 0, linkedCnt);
      } else {
        merged.set(key, {
          ...appRow,
          instanceCount: 0,
          branchInstanceCount: 0,
          linkedNamespaceCount: linkedCnt,
        });
      }
    }
    return Array.from(merged.values());
  }, [
    primaryUsageQuery.data,
    ownedPublicLinksQuery.data,
    needsOwnedPublicLinksQuery,
    env,
    clusterName,
  ]);

  const usageLoading =
    primaryUsageQuery.isPending ||
    primaryUsageQuery.isFetching ||
    (needsOwnedPublicLinksQuery &&
      (ownedPublicLinksQuery.isPending || ownedPublicLinksQuery.isFetching));

  const usageError =
    primaryUsageQuery.isError || (needsOwnedPublicLinksQuery && ownedPublicLinksQuery.isError);

  const usageReady =
    primaryUsageQuery.isSuccess &&
    !primaryUsageQuery.isFetching &&
    (!needsOwnedPublicLinksQuery ||
      (ownedPublicLinksQuery.isSuccess && !ownedPublicLinksQuery.isFetching));

  const nonZeroUsageRows = useMemo(
    () =>
      usageRows.filter(
        (u) =>
          (u.instanceCount ?? 0) > 0 ||
          (u.branchInstanceCount ?? 0) > 0 ||
          (!isLinked && (u.linkedNamespaceCount ?? 0) > 0),
      ),
    [usageRows, isLinked],
  );

  const totalInstances = useMemo(
    () => usageRows.reduce((sum, u) => sum + (u.instanceCount ?? 0), 0),
    [usageRows],
  );
  const totalBranchInstances = useMemo(
    () => usageRows.reduce((sum, u) => sum + (u.branchInstanceCount ?? 0), 0),
    [usageRows],
  );
  const totalLinkedApps = useMemo(
    () => usageRows.reduce((sum, u) => sum + (u.linkedNamespaceCount ?? 0), 0),
    [usageRows],
  );

  const hasActiveUsage = nonZeroUsageRows.length > 0;
  const requiresTypedConfirm = !isLinked && effectiveScope === 'app';
  const typedMatches = !requiresTypedConfirm || typedName.trim() === namespaceName;
  const forceSatisfied = !hasActiveUsage || forceConfirmed;
  const canConfirm = usageReady && !usageError && typedMatches && forceSatisfied;

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (effectiveScope === 'app') {
        await deleteAppNamespaceWide({
          appId,
          namespaceName,
          operator,
        });
      } else {
        await deleteNamespaceInCluster({
          appId,
          env,
          clusterName,
          namespaceName,
          operator,
        });
      }
      return effectiveScope;
    },
    onSuccess: (scope) => {
      message.success(
        isLinked
          ? t('workbench.unlinkNamespaceSuccess', { env, cluster: clusterName })
          : t('workbench.deleteNamespaceSuccess'),
      );
      void invalidateAppTopology(queryClient, {
        appId,
        env: scope === 'cluster' ? env : undefined,
        clusterName: scope === 'cluster' ? clusterName : undefined,
      });
      onDeleted(scope);
      onClose();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const usageColumns: ColumnsType<OpenNamespaceUsageDTO> = [
    {
      title: t('workbench.deleteUsageColEnv'),
      key: 'scope',
      render: (_, u) => (
        <span className="apollo-mono text-xs font-medium">
          {u.envName || env} / {u.clusterName || clusterName}
        </span>
      ),
    },
    {
      title: t('workbench.deleteUsageColInstances'),
      dataIndex: 'instanceCount',
      key: 'instances',
      width: 112,
      render: (cnt: number) => (
        <Tag color={cnt > 0 ? 'warning' : 'default'} className="apollo-mono m-0 text-xs">
          {cnt ?? 0}
        </Tag>
      ),
    },
    {
      title: t('workbench.deleteUsageColGrayInstances'),
      dataIndex: 'branchInstanceCount',
      key: 'gray',
      width: 108,
      render: (cnt: number) => (
        <Tag color={cnt > 0 ? 'warning' : 'default'} className="apollo-mono m-0 text-xs">
          {cnt ?? 0}
        </Tag>
      ),
    },
    ...(!isLinked
      ? [
          {
            title: t('workbench.deleteUsageColLinked'),
            dataIndex: 'linkedNamespaceCount',
            key: 'linked',
            width: 108,
            render: (cnt: number) => (
              <Tag color={cnt > 0 ? 'error' : 'default'} className="apollo-mono m-0 text-xs">
                {cnt ?? 0}
              </Tag>
            ),
          },
        ]
      : []),
  ];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={640}
      destroyOnHidden
      title={
        <Space>
          <ExclamationCircleOutlined style={{ color: '#ff4d4f' }} />
          <span>
            {isLinked
              ? t('workbench.unlinkNamespaceTitle', { namespace: namespaceName })
              : t('workbench.deleteNamespaceTitle', { namespace: namespaceName })}
          </span>
        </Space>
      }
      okText={isLinked ? t('workbench.unlinkNamespace') : t('common.delete')}
      cancelText={t('common.cancel')}
      okButtonProps={{
        danger: true,
        disabled: !canConfirm,
        loading: deleteMutation.isPending,
        'data-testid': 'delete-ns-confirm-btn',
      }}
      onOk={() => deleteMutation.mutate()}
    >
      <div className="flex flex-col gap-3 mt-3" data-testid="delete-ns-modal">
        {isLinked ? (
          <Alert
            type="info"
            showIcon
            data-testid="delete-ns-unlink-info"
            title={t('workbench.deleteUnlinkInfo', {
              env,
              cluster: clusterName,
              ownerApp: parentAppId || appId,
            })}
          />
        ) : (
          <div className="flex flex-col gap-2">
            <Typography.Text strong className="text-xs">
              {t('workbench.deleteScopeLabel')}
            </Typography.Text>
            <Radio.Group
              value={deleteScope}
              onChange={(e) => {
                setDeleteScope(e.target.value as 'app' | 'cluster');
                setForceConfirmed(false);
              }}
              data-testid="delete-ns-scope-radio"
              className="flex flex-col gap-1.5"
            >
              <Radio value="app" data-testid="delete-ns-scope-app">
                <span className="text-xs">{t('workbench.deleteScopeAppWide')}</span>
              </Radio>
              <Radio value="cluster" data-testid="delete-ns-scope-cluster">
                <span className="text-xs">
                  {t('workbench.deleteScopeSingleCluster', { env, cluster: clusterName })}
                </span>
              </Radio>
            </Radio.Group>

            <Alert
              type="warning"
              showIcon
              title={
                deleteScope === 'app'
                  ? t('workbench.deleteScopeAppWideWarning')
                  : t('workbench.deleteScopeSingleClusterWarning', { env, cluster: clusterName })
              }
            />
          </div>
        )}

        {/* Usage Inspection Section */}
        {usageLoading ? (
          <div className="py-2" data-testid="delete-ns-usage-loading">
            <Typography.Text type="secondary" className="text-xs block mb-2">
              {t('workbench.deleteUsageLoading')}
            </Typography.Text>
            <Skeleton active paragraph={{ rows: 2 }} title={false} />
          </div>
        ) : usageError ? (
          <Alert
            type="error"
            showIcon
            title={t('errors.requestFailed')}
            action={
              <Button
                size="small"
                onClick={() => {
                  void primaryUsageQuery.refetch();
                  if (needsOwnedPublicLinksQuery) {
                    void ownedPublicLinksQuery.refetch();
                  }
                }}
              >
                {t('errors.retryBtn')}
              </Button>
            }
          />
        ) : hasActiveUsage ? (
          <div className="flex flex-col gap-2">
            <Alert
              type="error"
              showIcon
              data-testid="delete-ns-usage-warning"
              title={t('workbench.deleteUsageActiveWarning')}
              description={
                <Space wrap size={6} className="mt-1">
                  <Tag
                    color="warning"
                    className="apollo-mono m-0 text-xs"
                    data-testid="delete-ns-active-clients"
                  >
                    {t('workbench.deleteUsageColInstances')}: {totalInstances}
                  </Tag>
                  <Tag color="warning" className="apollo-mono m-0 text-xs">
                    {t('workbench.deleteUsageColGrayInstances')}: {totalBranchInstances}
                  </Tag>
                  {!isLinked && (
                    <Tag
                      color="error"
                      className="apollo-mono m-0 text-xs"
                      data-testid="delete-ns-linked-apps"
                    >
                      {t('workbench.deleteUsageColLinked')}: {totalLinkedApps}
                    </Tag>
                  )}
                </Space>
              }
            />

            <Table<OpenNamespaceUsageDTO>
              size="small"
              rowKey={(u) => `${u.envName}::${u.clusterName}::${u.namespaceName}`}
              columns={usageColumns}
              dataSource={nonZeroUsageRows}
              pagination={false}
              data-testid="delete-ns-usage-table"
            />

            <Checkbox
              checked={forceConfirmed}
              onChange={(e) => setForceConfirmed(e.target.checked)}
              data-testid="delete-ns-force-checkbox"
            >
              <span className="text-xs font-medium">{t('workbench.deleteForceConfirmLabel')}</span>
            </Checkbox>
          </div>
        ) : (
          <Alert
            type="success"
            showIcon
            data-testid="delete-ns-usage-clean"
            title={t('workbench.deleteUsageNone')}
          />
        )}

        {requiresTypedConfirm && (
          <div className="flex flex-col gap-1.5">
            <Typography.Text strong className="text-xs">
              {t('workbench.deleteTypeConfirmLabel', { namespace: namespaceName })}
            </Typography.Text>
            <Input
              className="apollo-mono"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              placeholder={t('workbench.deleteTypeConfirmPlaceholder')}
              data-testid="delete-ns-confirm-input"
            />
          </div>
        )}
      </div>
    </Modal>
  );
}
