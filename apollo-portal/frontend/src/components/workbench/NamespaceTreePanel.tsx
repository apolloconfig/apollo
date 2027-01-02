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
  ClusterOutlined,
  FileTextOutlined,
  LinkOutlined,
  PlusOutlined,
  ShareAltOutlined,
} from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Badge,
  Button,
  Checkbox,
  Empty,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Skeleton,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createAppNamespace, createCluster } from '@/api/config';
import { queryKeys } from '@/api/queryKeys';
import type { ConfigFormat, OpenAppDTO, OpenEnvClusterInfo, OpenNamespaceDTO } from '@/api/types';
import { AssociateNamespaceModal } from '@/components/workbench/AssociateNamespaceModal';
import {
  APOLLO_ID_REGEX,
  FORBIDDEN_NAMESPACE_SUFFIXES,
  getFormatBadgeColor,
  validateNamespaceNameLength,
} from '@/utils/format';

interface NamespaceTreePanelProps {
  appId: string;
  appDetail?: OpenAppDTO;
  envClusters: OpenEnvClusterInfo[];
  clusterReleaseStatus?: Record<string, Record<string, boolean>>;
  selectedEnv: string;
  selectedCluster: string;
  selectedNamespace: string;
  namespaces: OpenNamespaceDTO[];
  namespacesLoading: boolean;
  canCreateCluster?: boolean;
  canCreateNamespace?: boolean;
  canCreatePrivateNamespace?: boolean;
  onSelectEnv: (env: string) => void;
  onSelectCluster: (cluster: string) => void;
  onSelectNamespace: (namespaceName: string) => void;
  onClusterCreated: (clusterName: string) => void;
  onNamespaceCreated: (namespaceName: string) => void;
}

interface CreateClusterForm {
  name: string;
  comment?: string;
}

interface CreateNamespaceForm {
  name: string;
  isPublic: boolean;
  appendNamespacePrefix: boolean;
  format: ConfigFormat;
  comment?: string;
}

export function NamespaceTreePanel({
  appId,
  appDetail,
  envClusters,
  clusterReleaseStatus,
  selectedEnv,
  selectedCluster,
  selectedNamespace,
  namespaces,
  namespacesLoading,
  canCreateCluster = true,
  canCreateNamespace = true,
  canCreatePrivateNamespace = true,
  onSelectEnv,
  onSelectCluster,
  onSelectNamespace,
  onClusterCreated,
  onNamespaceCreated,
}: NamespaceTreePanelProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();

  const [clusterModalOpen, setClusterModalOpen] = useState(false);
  const [nsModalOpen, setNsModalOpen] = useState(false);
  const [associateModalOpen, setAssociateModalOpen] = useState(false);
  const [clusterForm] = Form.useForm<CreateClusterForm>();
  const [nsForm] = Form.useForm<CreateNamespaceForm>();

  const healthyEnvs = envClusters.filter((ec) => ec.code === 200);
  const degradedEnvs = envClusters.filter((ec) => ec.code !== 200);
  const currentEnvInfo = healthyEnvs.find((ec) => ec.env === selectedEnv);
  const clusters = currentEnvInfo?.clusters ?? [];

  const createClusterMutation = useMutation({
    mutationFn: (values: CreateClusterForm) =>
      createCluster(selectedEnv, appId, {
        name: values.name.trim(),
        appId,
        comment: values.comment?.trim() ?? '',
      }),
    onSuccess: (created) => {
      message.success(t('workbench.clusterCreated'));
      setClusterModalOpen(false);
      clusterForm.resetFields();
      onClusterCreated(created.name);
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const createNsMutation = useMutation({
    mutationFn: (values: CreateNamespaceForm) =>
      createAppNamespace(appId, {
        appId,
        name: values.name.trim(),
        format: values.format,
        isPublic: values.isPublic,
        appendNamespacePrefix: values.isPublic ? values.appendNamespacePrefix : false,
        comment: values.comment?.trim() ?? '',
      }),
    onSuccess: (created) => {
      message.success(t('workbench.namespaceCreated'));
      setNsModalOpen(false);
      nsForm.resetFields();
      void queryClient.invalidateQueries({ queryKey: queryKeys.publicAppNamespaces() });
      onNamespaceCreated(created.name);
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const watchedIsPublic = Form.useWatch('isPublic', nsForm) ?? false;
  const watchedAppendPrefix = Form.useWatch('appendNamespacePrefix', nsForm) ?? true;
  const watchedFormat = (Form.useWatch('format', nsForm) ?? 'properties') as ConfigFormat;
  const watchedNsName = Form.useWatch('name', nsForm) ?? '';

  const lenCheck = validateNamespaceNameLength({
    name: watchedNsName.trim(),
    format: watchedFormat,
    isPublic: watchedIsPublic,
    appendNamespacePrefix: watchedAppendPrefix,
    orgId: appDetail?.orgId,
  });

  const resolvedPreviewName = (() => {
    const trimmed = watchedNsName.trim();
    if (!trimmed) return '';
    const prefix =
      watchedIsPublic && watchedAppendPrefix && appDetail?.orgId ? `${appDetail.orgId}.` : '';
    const suffix = watchedFormat === 'properties' ? '' : `.${watchedFormat}`;
    return `${prefix}${trimmed}${suffix}`;
  })();

  const activeClusterHasDrafts = namespaces.some((n) => (n.extendInfo?.itemModifiedCnt ?? 0) > 0);

  return (
    <aside
      className="apollo-surface rounded-xl flex flex-col shrink-0 w-full lg:w-72 lg:sticky lg:top-[72px] overflow-hidden"
      style={{ maxHeight: 'calc(100vh - 96px)' }}
    >
      {/* Environment Switcher */}
      <div className="p-3.5" style={{ borderBottom: '1px solid var(--apollo-border)' }}>
        <div className="text-[11px] font-semibold uppercase tracking-wider opacity-55 mb-2">
          {t('workbench.environment')}
        </div>
        {healthyEnvs.length === 0 ? (
          <Typography.Text type="secondary" className="text-xs">
            {t('workbench.noEnvs')}
          </Typography.Text>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {healthyEnvs.map((ec) => {
              const active = ec.env === selectedEnv;
              const envHasDrafts =
                Object.values(clusterReleaseStatus?.[ec.env] ?? {}).some(Boolean) ||
                (active && activeClusterHasDrafts);
              return (
                <button
                  key={ec.env}
                  type="button"
                  data-testid={`env-btn-${ec.env}`}
                  onClick={() => onSelectEnv(ec.env)}
                  className="px-2.5 py-1 rounded-md text-xs font-semibold apollo-mono border cursor-pointer transition-colors flex items-center gap-1.5"
                  style={{
                    background: active ? 'var(--apollo-primary)' : 'var(--apollo-bg-subtle)',
                    borderColor: active ? 'var(--apollo-primary)' : 'var(--apollo-border)',
                    color: active ? '#ffffff' : 'var(--apollo-text-primary)',
                  }}
                >
                  <span>{ec.env}</span>
                  {envHasDrafts && (
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ background: active ? '#fde047' : '#f59e0b' }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {degradedEnvs.length > 0 && (
          <div className="mt-2 flex flex-col gap-1">
            {degradedEnvs.map((ec) => (
              <Alert
                key={ec.env}
                type="warning"
                banner
                title={t('workbench.envDegradedWarning', {
                  env: ec.env,
                  message: ec.message || `HTTP ${ec.code}`,
                })}
              />
            ))}
          </div>
        )}
      </div>

      {/* Cluster List */}
      <div className="px-3.5 py-3" style={{ borderBottom: '1px solid var(--apollo-border)' }}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider opacity-55 flex items-center gap-1">
            <ClusterOutlined />
            {t('workbench.cluster')} ({clusters.length})
          </span>
          <Tooltip
            title={
              !canCreateCluster
                ? t('workbench.noCreateClusterPermission')
                : t('workbench.createCluster')
            }
          >
            <Button
              type="text"
              size="small"
              icon={<PlusOutlined />}
              disabled={!selectedEnv || !canCreateCluster}
              onClick={() => {
                clusterForm.resetFields();
                setClusterModalOpen(true);
              }}
              data-testid="create-cluster-btn"
            />
          </Tooltip>
        </div>

        {clusters.length === 0 ? (
          <Typography.Text type="secondary" className="text-xs">
            {t('workbench.noClusters')}
          </Typography.Text>
        ) : (
          <div className="max-h-44 overflow-y-auto flex flex-col gap-1" data-testid="cluster-list">
            {clusters.map((c) => {
              const active = c.name === selectedCluster;
              const hasDrafts =
                Boolean(clusterReleaseStatus?.[selectedEnv]?.[c.name]) ||
                (active && activeClusterHasDrafts);
              return (
                <button
                  key={c.name}
                  type="button"
                  data-testid={`cluster-item-${c.name}`}
                  aria-current={active ? 'true' : undefined}
                  title={c.comment || c.name}
                  onClick={() => onSelectCluster(c.name)}
                  className="apollo-sidebar-item w-full text-left px-2.5 py-2 rounded-lg border cursor-pointer transition-colors flex items-center justify-between gap-2"
                  style={{
                    background: active ? 'var(--apollo-primary-bg)' : undefined,
                    borderColor: active ? 'var(--apollo-primary-border)' : 'transparent',
                    color: 'var(--apollo-text-primary)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{
                        background: active
                          ? 'var(--apollo-primary)'
                          : 'var(--apollo-border-strong)',
                      }}
                    />
                    <span
                      className="apollo-mono text-xs font-semibold truncate"
                      style={{
                        color: active ? 'var(--apollo-primary)' : 'var(--apollo-text-primary)',
                      }}
                    >
                      {c.name}
                    </span>
                  </div>
                  {hasDrafts && (
                    <Tooltip title={t('workbench.hasUnpublishedChanges')}>
                      <Badge status="warning" />
                    </Tooltip>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Namespace List */}
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="px-3.5 pt-3 pb-2 flex items-center justify-between gap-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider opacity-55">
            {t('workbench.namespaces')} ({namespaces.length})
          </span>
          <div className="flex items-center gap-0.5">
            <Tooltip
              title={
                !canCreateNamespace
                  ? t('workbench.noCreateNamespacePermission')
                  : t('workbench.associateNamespace')
              }
            >
              <Button
                type="text"
                size="small"
                icon={<LinkOutlined />}
                disabled={!selectedEnv || !selectedCluster || !canCreateNamespace}
                onClick={() => setAssociateModalOpen(true)}
                data-testid="associate-namespace-btn"
              />
            </Tooltip>
            <Tooltip
              title={
                !canCreateNamespace
                  ? t('workbench.noCreateNamespacePermission')
                  : t('workbench.createNamespace')
              }
            >
              <Button
                type="text"
                size="small"
                icon={<PlusOutlined />}
                disabled={!canCreateNamespace}
                onClick={() => {
                  nsForm.resetFields();
                  nsForm.setFieldsValue({
                    isPublic: !canCreatePrivateNamespace,
                    appendNamespacePrefix: true,
                    format: 'properties',
                  });
                  setNsModalOpen(true);
                }}
                data-testid="create-namespace-btn"
              />
            </Tooltip>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3 flex flex-col gap-1">
          {namespacesLoading ? (
            <div className="px-2 py-2">
              <Skeleton active title={false} paragraph={{ rows: 4 }} />
            </div>
          ) : namespaces.length === 0 ? (
            <div className="py-8">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('workbench.noNamespaces')}
              />
            </div>
          ) : (
            namespaces.map((ns) => {
              const active = ns.namespaceName === selectedNamespace;
              const modifiedCnt = ns.extendInfo?.itemModifiedCnt ?? 0;
              const isLinked = Boolean(
                ns.isPublic && ns.extendInfo?.parentAppId && ns.extendInfo.parentAppId !== appId,
              );
              return (
                <button
                  key={ns.namespaceName}
                  type="button"
                  data-testid={`namespace-item-${ns.namespaceName}`}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => onSelectNamespace(ns.namespaceName)}
                  className="apollo-sidebar-item w-full text-left px-3 py-2.5 rounded-lg border cursor-pointer transition-colors"
                  style={{
                    background: active ? 'var(--apollo-primary-bg)' : undefined,
                    borderColor: active ? 'var(--apollo-primary-border)' : 'transparent',
                    color: 'var(--apollo-text-primary)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileTextOutlined className="text-xs opacity-60 shrink-0" />
                      <span
                        className="apollo-mono text-xs font-semibold truncate"
                        style={{
                          color: active ? 'var(--apollo-primary)' : 'var(--apollo-text-primary)',
                        }}
                      >
                        {ns.namespaceName}
                      </span>
                    </div>

                    {modifiedCnt > 0 && (
                      <Badge
                        count={modifiedCnt}
                        color="#f59e0b"
                        size="small"
                        title={t('workbench.unpublishedCount', { count: modifiedCnt })}
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1 mt-1.5">
                    <Tag
                      color={getFormatBadgeColor(ns.format)}
                      className="m-0 text-[10px] leading-4 px-1.5 apollo-mono"
                    >
                      {ns.format || 'properties'}
                    </Tag>

                    {isLinked ? (
                      <Tag
                        color="geekblue"
                        icon={<LinkOutlined />}
                        className="m-0 text-[10px] leading-4 px-1.5"
                      >
                        {t('workbench.linkedBadge')}
                      </Tag>
                    ) : ns.isPublic ? (
                      <Tag
                        color="green"
                        icon={<ShareAltOutlined />}
                        className="m-0 text-[10px] leading-4 px-1.5"
                      >
                        {t('workbench.publicBadge')}
                      </Tag>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Create Cluster Modal */}
      <Modal
        open={clusterModalOpen}
        title={`${t('workbench.createClusterTitle')} (${selectedEnv})`}
        okText={t('common.create')}
        cancelText={t('common.cancel')}
        confirmLoading={createClusterMutation.isPending}
        onCancel={() => setClusterModalOpen(false)}
        onOk={() => clusterForm.submit()}
        destroyOnHidden
      >
        <Form
          form={clusterForm}
          layout="vertical"
          className="mt-4"
          onFinish={(values) => createClusterMutation.mutate(values)}
        >
          <Form.Item
            name="name"
            label={t('workbench.clusterName')}
            rules={[
              { required: true },
              {
                validator: (_, val: string) => {
                  const trimmed = (val ?? '').trim();
                  if (!trimmed) return Promise.resolve();
                  if (!APOLLO_ID_REGEX.test(trimmed)) {
                    return Promise.reject(new Error(t('workbench.clusterNamePlaceholder')));
                  }
                  if (trimmed.length > 32) {
                    return Promise.reject(
                      new Error(t('workbench.clusterNameLengthError', { total: trimmed.length })),
                    );
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <Input
              className="apollo-mono"
              placeholder={t('workbench.clusterNamePlaceholder')}
              data-testid="create-cluster-name-input"
            />
          </Form.Item>
          <Form.Item name="comment" label={t('workbench.namespaceComment')}>
            <Input maxLength={64} />
          </Form.Item>
        </Form>
      </Modal>

      {/* Create Namespace Modal */}
      <Modal
        open={nsModalOpen}
        title={t('workbench.createNamespaceTitle')}
        okText={t('common.create')}
        cancelText={t('common.cancel')}
        confirmLoading={createNsMutation.isPending}
        onCancel={() => setNsModalOpen(false)}
        onOk={() => nsForm.submit()}
        destroyOnHidden
      >
        <Form
          form={nsForm}
          layout="vertical"
          className="mt-4"
          initialValues={{ isPublic: false, appendNamespacePrefix: true, format: 'properties' }}
          onFinish={(values) => createNsMutation.mutate(values)}
        >
          <Form.Item
            name="isPublic"
            label={t('workbench.namespaceType')}
            extra={
              !canCreatePrivateNamespace ? (
                <span className="text-xs opacity-70">
                  {t('workbench.privateNamespaceSuperAdminOnly')}
                </span>
              ) : undefined
            }
          >
            <Radio.Group>
              <Radio value={false} disabled={!canCreatePrivateNamespace}>
                {t('workbench.namespaceTypePrivate')}
              </Radio>
              <Radio value={true}>{t('workbench.namespaceTypePublic')}</Radio>
            </Radio.Group>
          </Form.Item>

          {watchedIsPublic && (
            <Form.Item name="appendNamespacePrefix" valuePropName="checked">
              <Checkbox>
                {t('workbench.namespaceAppendPrefix')}
                {appDetail?.orgId ? ` (${appDetail.orgId}.)` : ''}
              </Checkbox>
            </Form.Item>
          )}

          <Form.Item
            name="format"
            label={t('workbench.namespaceFormat')}
            rules={[{ required: true }]}
          >
            <Select
              options={[
                { value: 'properties', label: 'properties' },
                { value: 'yaml', label: 'yaml' },
                { value: 'yml', label: 'yml' },
                { value: 'json', label: 'json' },
                { value: 'xml', label: 'xml' },
                { value: 'txt', label: 'txt' },
              ]}
            />
          </Form.Item>

          <Form.Item
            name="name"
            label={t('workbench.namespaceName')}
            dependencies={['format', 'isPublic', 'appendNamespacePrefix']}
            extra={
              <div className="flex items-center justify-between gap-2 mt-1">
                <span className="text-xs opacity-65 truncate">
                  {resolvedPreviewName ? (
                    <>
                      {t('workbench.resolvedNamePreview')}:{' '}
                      <span className="apollo-mono font-medium">{resolvedPreviewName}</span>
                    </>
                  ) : null}
                </span>
                <span
                  className="text-xs shrink-0 apollo-mono"
                  data-testid="create-ns-length-counter"
                  style={{ color: lenCheck.valid ? 'var(--apollo-text-muted)' : '#ff4d4f' }}
                >
                  {lenCheck.totalLen}/32
                </span>
              </div>
            }
            rules={[
              { required: true },
              {
                validator: (_, val: string) => {
                  const trimmed = (val ?? '').trim();
                  if (!trimmed) return Promise.resolve();
                  if (!APOLLO_ID_REGEX.test(trimmed)) {
                    return Promise.reject(new Error(t('workbench.namespaceNameRule')));
                  }
                  const lower = trimmed.toLowerCase();
                  if (FORBIDDEN_NAMESPACE_SUFFIXES.some((s) => lower.endsWith(s))) {
                    return Promise.reject(new Error(t('workbench.namespaceNameRule')));
                  }
                  const check = validateNamespaceNameLength({
                    name: trimmed,
                    format: watchedFormat,
                    isPublic: watchedIsPublic,
                    appendNamespacePrefix: watchedAppendPrefix,
                    orgId: appDetail?.orgId,
                  });
                  if (!check.valid) {
                    return Promise.reject(
                      new Error(
                        t('workbench.namespaceLengthError', {
                          total: check.totalLen,
                          prefix: check.prefixLen,
                          name: trimmed.length,
                          suffix: check.suffixLen,
                        }),
                      ),
                    );
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <Input
              className="apollo-mono"
              placeholder={t('workbench.namespaceNamePlaceholder')}
              data-testid="create-ns-name-input"
            />
          </Form.Item>

          <Form.Item name="comment" label={t('workbench.namespaceComment')}>
            <Input.TextArea
              rows={2}
              maxLength={64}
              placeholder={t('workbench.namespaceCommentPlaceholder')}
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* Associate Public Namespace Modal */}
      <AssociateNamespaceModal
        open={associateModalOpen}
        onClose={() => setAssociateModalOpen(false)}
        appId={appId}
        envClusters={envClusters}
        selectedEnv={selectedEnv}
        selectedCluster={selectedCluster}
        existingNamespaces={namespaces}
        onAssociated={(nsName) => {
          onNamespaceCreated(nsName);
        }}
      />
    </aside>
  );
}
