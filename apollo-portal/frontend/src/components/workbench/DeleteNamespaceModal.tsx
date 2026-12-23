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
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  deleteAppNamespaceWide,
  deleteNamespaceInCluster,
  fetchAppNamespaceUsage,
  fetchNamespaceClusterUsage,
} from '@/api/phase2';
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

  const [deleteScope, setDeleteScope] = useState<'app' | 'cluster'>('app');
  const [forceConfirmed, setForceConfirmed] = useState(false);
  const [typedName, setTypedName] = useState('');

  const effectiveScope: 'app' | 'cluster' = isLinked ? 'cluster' : deleteScope;

  useEffect(() => {
    if (open) {
      setDeleteScope(isLinked ? 'cluster' : 'app');
      setForceConfirmed(false);
      setTypedName('');
    }
  }, [open, isLinked]);

  const {
    data: usageRows = [],
    isLoading: usageLoading,
    isError: usageError,
  } = useQuery({
    queryKey: ['namespace-usage', effectiveScope, appId, env, clusterName, namespaceName],
    queryFn: () =>
      effectiveScope === 'app'
        ? fetchAppNamespaceUsage({ appId, namespaceName })
        : fetchNamespaceClusterUsage({ appId, env, clusterName, namespaceName }),
    enabled:
      open && Boolean(appId && namespaceName && (effectiveScope === 'app' || (env && clusterName))),
    staleTime: 0,
  });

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
  const canConfirm = !usageLoading && !usageError && typedMatches && forceSatisfied;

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
      if (scope === 'app') {
        void queryClient.invalidateQueries({ queryKey: ['public-appnamespaces'] });
      }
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
          <div className="py-2">
            <Typography.Text type="secondary" className="text-xs block mb-2">
              {t('workbench.deleteUsageLoading')}
            </Typography.Text>
            <Skeleton active paragraph={{ rows: 2 }} title={false} />
          </div>
        ) : usageError ? (
          <Alert type="error" showIcon title={t('errors.requestFailed')} />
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
                    <Tag color="error" className="apollo-mono m-0 text-xs">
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
