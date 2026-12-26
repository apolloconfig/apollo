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
  CheckOutlined,
  CopyOutlined,
  DeleteOutlined,
  KeyOutlined,
  LockOutlined,
  MinusCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  StopOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  DatePicker,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Result,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchAllApps } from '@/api/apps';
import { checkRootPermission } from '@/api/auth';
import { fetchEnvs } from '@/api/config';
import { queryKeys } from '@/api/queryKeys';
import {
  adminDeleteUserToken,
  adminFetchUserTokens,
  adminRevokeUserToken,
  createUserToken,
  deleteUserToken,
  fetchMyUserTokens,
  fetchUserTokenCapabilities,
  type NormalizedTokenStatus,
  normalizeUserTokenStatus,
  type OpenUserTokenNamespaceScope,
  type OpenUserTokenSummary,
  revokeUserToken,
  rotateUserToken,
  type UserTokenStatusFilter,
} from '@/api/tokensAudit';
import type { OpenUserInfoDTO } from '@/api/types';

export interface UserTokensPageProps {
  currentUser?: OpenUserInfoDTO;
  adminMode?: boolean;
}

interface CreateTokenFormValues {
  name: string;
  expires?: Dayjs | null;
  operations?: string[];
  appIds?: string[];
  envs?: string[];
  namespaces?: OpenUserTokenNamespaceScope[];
  rateLimit?: number;
}

interface RevealedTokenState {
  mode: 'create' | 'rotate';
  name: string;
  tokenPrefix: string;
  tokenValue: string;
  expires?: string | null;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

function formatDateTime(value?: string | null): string {
  if (!value) return '-';
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : value;
}

function getStatusTagColor(status: NormalizedTokenStatus): string {
  switch (status) {
    case 'active':
      return 'success';
    case 'revoked':
      return 'error';
    case 'expired':
      return 'warning';
    default:
      return 'default';
  }
}

export function UserTokensPage({ currentUser, adminMode = false }: UserTokensPageProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token: designToken } = theme.useToken();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'my' | 'admin'>(adminMode ? 'admin' : 'my');
  const [fallbackToMy, setFallbackToMy] = useState(false);

  // My Tokens filters
  const [mySearch, setMySearch] = useState('');
  const [myStatusFilter, setMyStatusFilter] = useState<UserTokenStatusFilter>('all');

  // Admin Tokens filters
  const [adminUserInput, setAdminUserInput] = useState('');
  const [adminStatusInput, setAdminStatusInput] = useState<UserTokenStatusFilter>('all');
  const [submittedAdminFilter, setSubmittedAdminFilter] = useState<{
    userId: string;
    status: UserTokenStatusFilter;
  }>({ userId: '', status: 'all' });

  // Create & One-time Reveal Modals (strictly in-memory, NEVER persisted)
  const [createOpen, setCreateOpen] = useState(false);
  const [revealedToken, setRevealedToken] = useState<RevealedTokenState | null>(null);
  const [copiedReveal, setCopiedReveal] = useState(false);

  const [createForm] = Form.useForm<CreateTokenFormValues>();

  useEffect(() => {
    setActiveTab(adminMode ? 'admin' : 'my');
    setFallbackToMy(false);
  }, [adminMode]);

  const { data: rootPerm, isLoading: permLoading } = useQuery({
    queryKey: queryKeys.permRoot(currentUser?.userId),
    queryFn: () => checkRootPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
  });
  const isSuperAdmin = Boolean(rootPerm?.hasPermission);

  const { data: capabilities } = useQuery({
    queryKey: queryKeys.userTokenCapabilities(),
    queryFn: fetchUserTokenCapabilities,
    enabled: Boolean(currentUser?.userId),
  });

  const {
    data: myTokens = [],
    isLoading: myTokensLoading,
    isFetching: myTokensFetching,
    isError: myTokensError,
    error: myTokensErrObj,
    refetch: refetchMyTokens,
  } = useQuery({
    queryKey: queryKeys.userTokensMy(),
    queryFn: fetchMyUserTokens,
    enabled: Boolean(currentUser?.userId),
  });

  const {
    data: adminTokens = [],
    isLoading: adminTokensLoading,
    isFetching: adminTokensFetching,
    isError: adminTokensError,
    error: adminTokensErrObj,
    refetch: refetchAdminTokens,
  } = useQuery({
    queryKey: queryKeys.userTokensAdmin(submittedAdminFilter),
    queryFn: () =>
      adminFetchUserTokens({
        userId: submittedAdminFilter.userId || undefined,
        status: submittedAdminFilter.status,
      }),
    enabled: isSuperAdmin && activeTab === 'admin',
  });

  const { data: allApps = [] } = useQuery({
    queryKey: queryKeys.appsAll(),
    queryFn: fetchAllApps,
    enabled: createOpen,
  });

  const { data: allEnvs = [] } = useQuery({
    queryKey: queryKeys.envs(),
    queryFn: fetchEnvs,
    enabled: createOpen,
  });

  const createMutation = useMutation({
    mutationFn: (values: CreateTokenFormValues) => {
      const validNamespaces = (values.namespaces ?? [])
        .map((ns) => ({
          appId: (ns?.appId ?? '').trim(),
          env: (ns?.env ?? '').trim(),
          clusterName: (ns?.clusterName ?? '').trim() || 'default',
          namespaceName: (ns?.namespaceName ?? '').trim(),
        }))
        .filter((ns) => ns.appId && ns.env && ns.namespaceName);

      // CRITICAL: ISO-8601 OffsetDateTime UTC format
      const expiresIso = values.expires ? values.expires.endOf('day').toISOString() : null;

      return createUserToken({
        name: values.name.trim(),
        operations: values.operations ?? [],
        appIds: values.appIds ?? [],
        envs: values.envs ?? [],
        namespaces: validNamespaces,
        rateLimit: Number(values.rateLimit ?? 0),
        expires: expiresIso,
      });
    },
    onSuccess: (created) => {
      message.success(t('tokensAudit.userTokens.createSuccess'));
      setCreateOpen(false);
      createForm.resetFields();
      setCopiedReveal(false);
      setRevealedToken({
        mode: 'create',
        name: created.name,
        tokenPrefix: created.tokenPrefix,
        tokenValue: created.tokenValue,
        expires: created.expires,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.userTokensRoot() });
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const rotateMutation = useMutation({
    mutationFn: (tokenId: number) => rotateUserToken(tokenId),
    onSuccess: (rotated) => {
      message.success(t('tokensAudit.userTokens.rotateSuccess'));
      setCopiedReveal(false);
      setRevealedToken({
        mode: 'rotate',
        name: rotated.name,
        tokenPrefix: rotated.tokenPrefix,
        tokenValue: rotated.tokenValue,
        expires: rotated.expires,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.userTokensRoot() });
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const revokeMyMutation = useMutation({
    mutationFn: (tokenId: number) => revokeUserToken(tokenId),
    onSuccess: () => {
      message.success(t('tokensAudit.userTokens.revokeSuccess'));
      void queryClient.invalidateQueries({ queryKey: queryKeys.userTokensRoot() });
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const deleteMyMutation = useMutation({
    mutationFn: (tokenId: number) => deleteUserToken(tokenId),
    onSuccess: () => {
      message.success(t('tokensAudit.userTokens.deleteSuccess'));
      void queryClient.invalidateQueries({ queryKey: queryKeys.userTokensRoot() });
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const adminRevokeMutation = useMutation({
    mutationFn: (tokenId: number) => adminRevokeUserToken(tokenId),
    onSuccess: () => {
      message.success(t('tokensAudit.userTokens.revokeSuccess'));
      void queryClient.invalidateQueries({ queryKey: queryKeys.userTokensRoot() });
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const adminDeleteMutation = useMutation({
    mutationFn: (tokenId: number) => adminDeleteUserToken(tokenId),
    onSuccess: () => {
      message.success(t('tokensAudit.userTokens.deleteSuccess'));
      void queryClient.invalidateQueries({ queryKey: queryKeys.userTokensRoot() });
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const defaultExpireDays = capabilities?.defaultExpireDays ?? 30;
  const maxExpireDays = capabilities?.maxExpireDays ?? 0;

  const openCreateModal = () => {
    createForm.resetFields();
    createForm.setFieldsValue({
      name: '',
      expires: dayjs().add(defaultExpireDays, 'day'),
      operations: [],
      appIds: [],
      envs: [],
      namespaces: [],
      rateLimit: 0,
    });
    setCreateOpen(true);
  };

  const handleCopyRevealed = async () => {
    if (!revealedToken?.tokenValue) return;
    const ok = await copyText(revealedToken.tokenValue);
    if (ok) {
      setCopiedReveal(true);
      message.success(t('tokensAudit.common.copySuccess'));
    } else {
      message.error(t('tokensAudit.common.copyFailed'));
    }
  };

  const getStatusLabel = (status: NormalizedTokenStatus): string => {
    switch (status) {
      case 'active':
        return t('tokensAudit.userTokens.statusActive');
      case 'revoked':
        return t('tokensAudit.userTokens.statusRevoked');
      case 'expired':
        return t('tokensAudit.userTokens.statusExpired');
      default:
        return t('tokensAudit.userTokens.statusUnknown');
    }
  };

  const filteredMyTokens = useMemo(() => {
    const q = mySearch.trim().toLowerCase();
    return myTokens.filter((item) => {
      const normalized = normalizeUserTokenStatus(item.status);
      if (myStatusFilter !== 'all' && normalized !== myStatusFilter) {
        return false;
      }
      if (!q) return true;
      return item.name?.toLowerCase().includes(q) || item.tokenPrefix?.toLowerCase().includes(q);
    });
  }, [myTokens, mySearch, myStatusFilter]);

  const renderScopeSummary = (record: OpenUserTokenSummary) => {
    const ops = record.operations ?? [];
    const apps = record.appIds ?? [];
    const envs = record.envs ?? [];
    const namespaces = record.namespaces ?? [];
    return (
      <div className="flex flex-wrap gap-1">
        <Tag color={ops.length === 0 ? 'blue' : 'cyan'} className="m-0 text-xs">
          {ops.length === 0
            ? t('tokensAudit.common.allOperations')
            : t('tokensAudit.userTokens.scopeOpsCount', { count: ops.length })}
        </Tag>
        <Tag className="m-0 text-xs">
          {apps.length === 0
            ? t('tokensAudit.common.allApps')
            : t('tokensAudit.userTokens.scopeAppsCount', { count: apps.length })}
        </Tag>
        <Tag className="m-0 text-xs">
          {envs.length === 0
            ? t('tokensAudit.common.allEnvs')
            : t('tokensAudit.userTokens.scopeEnvsCount', { count: envs.length })}
        </Tag>
        {namespaces.length > 0 && (
          <Tag color="geekblue" className="m-0 text-xs">
            {t('tokensAudit.userTokens.scopeNsCount', { count: namespaces.length })}
          </Tag>
        )}
        {record.rateLimit > 0 && (
          <Tag color="orange" className="m-0 text-xs apollo-mono">
            {t('tokensAudit.consumers.rateLimitValue', { limit: record.rateLimit })}
          </Tag>
        )}
      </div>
    );
  };

  const renderExpandedTokenRow = (record: OpenUserTokenSummary) => (
    <Descriptions bordered size="small" column={2}>
      <Descriptions.Item label={t('tokensAudit.userTokens.scopeOperationsLabel')} span={2}>
        {record.operations && record.operations.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {record.operations.map((op) => (
              <Tag key={op} color="cyan" className="m-0 apollo-mono text-xs">
                {op}
              </Tag>
            ))}
          </div>
        ) : (
          <Typography.Text type="secondary">
            {t('tokensAudit.common.allOperations')}
          </Typography.Text>
        )}
      </Descriptions.Item>
      <Descriptions.Item label={t('tokensAudit.userTokens.scopeAppsLabel')}>
        {record.appIds && record.appIds.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {record.appIds.map((app) => (
              <Tag key={app} className="m-0 apollo-mono text-xs">
                {app}
              </Tag>
            ))}
          </div>
        ) : (
          <Typography.Text type="secondary">{t('tokensAudit.common.allApps')}</Typography.Text>
        )}
      </Descriptions.Item>
      <Descriptions.Item label={t('tokensAudit.userTokens.scopeEnvsLabel')}>
        {record.envs && record.envs.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {record.envs.map((env) => (
              <Tag key={env} color="blue" className="m-0 apollo-mono text-xs">
                {env}
              </Tag>
            ))}
          </div>
        ) : (
          <Typography.Text type="secondary">{t('tokensAudit.common.allEnvs')}</Typography.Text>
        )}
      </Descriptions.Item>
      <Descriptions.Item label={t('tokensAudit.userTokens.scopeNamespacesLabel')} span={2}>
        {record.namespaces && record.namespaces.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {record.namespaces.map((ns) => (
              <Tag
                key={`${ns.appId}::${ns.env}::${ns.clusterName}::${ns.namespaceName}`}
                className="m-0 apollo-mono text-xs"
              >
                {ns.appId} / {ns.env} / {ns.clusterName} / {ns.namespaceName}
              </Tag>
            ))}
          </div>
        ) : (
          <Typography.Text type="secondary">
            {t('tokensAudit.common.allNamespaces')}
          </Typography.Text>
        )}
      </Descriptions.Item>
      <Descriptions.Item label={t('tokensAudit.userTokens.lastUsedIpLabel')}>
        <span className="apollo-mono text-xs">
          {record.lastUsedIp || t('tokensAudit.common.none')}
        </span>
      </Descriptions.Item>
      <Descriptions.Item label={t('tokensAudit.userTokens.lastUsedUaLabel')}>
        <span className="text-xs break-all">
          {record.lastUsedUserAgent || t('tokensAudit.common.none')}
        </span>
      </Descriptions.Item>
      {record.revokedAt && (
        <Descriptions.Item label={t('tokensAudit.userTokens.statusRevoked')} span={2}>
          <Typography.Text type="danger" className="text-xs">
            {t('tokensAudit.userTokens.revokedMeta', {
              by: record.revokedBy || '-',
              at: formatDateTime(record.revokedAt),
            })}
          </Typography.Text>
        </Descriptions.Item>
      )}
    </Descriptions>
  );

  const buildColumns = (isAdminTable: boolean): ColumnsType<OpenUserTokenSummary> => {
    const cols: ColumnsType<OpenUserTokenSummary> = [];
    if (isAdminTable) {
      cols.push({
        title: t('tokensAudit.userTokens.colUser'),
        dataIndex: 'userId',
        key: 'userId',
        width: 120,
        render: (uid: string) => <span className="apollo-mono font-semibold text-xs">{uid}</span>,
      });
    }

    cols.push(
      {
        title: t('tokensAudit.userTokens.colName'),
        dataIndex: 'name',
        key: 'name',
        width: 210,
        render: (name: string, record) => (
          <div className="flex flex-col gap-0.5">
            <span className="font-medium text-sm">{name}</span>
            <code
              className="apollo-mono text-xs px-1.5 py-0.5 rounded w-fit"
              style={{
                background: designToken.colorFillAlter,
                border: `1px solid ${designToken.colorBorderSecondary}`,
              }}
            >
              {record.tokenPrefix}••••
            </code>
          </div>
        ),
      },
      {
        title: t('tokensAudit.userTokens.colStatus'),
        dataIndex: 'status',
        key: 'status',
        width: 105,
        render: (rawStatus: string, record) => {
          const normalized = normalizeUserTokenStatus(rawStatus);
          return (
            <Tag
              color={getStatusTagColor(normalized)}
              className="m-0"
              data-testid={`token-status-${record.id}`}
            >
              {getStatusLabel(normalized)}
            </Tag>
          );
        },
      },
      {
        title: t('tokensAudit.userTokens.colScope'),
        key: 'scope',
        width: 240,
        render: (_, record) => renderScopeSummary(record),
      },
      {
        title: t('tokensAudit.userTokens.colExpires'),
        dataIndex: 'expires',
        key: 'expires',
        width: 155,
        render: (val?: string | null) => (
          <span className="apollo-mono text-xs">{formatDateTime(val)}</span>
        ),
      },
      {
        title: t('tokensAudit.userTokens.colLastUsed'),
        dataIndex: 'lastUsedTime',
        key: 'lastUsedTime',
        width: 155,
        render: (val?: string | null, record?: OpenUserTokenSummary) => {
          if (!val) {
            return (
              <Typography.Text type="secondary" className="text-xs">
                {t('tokensAudit.common.never')}
              </Typography.Text>
            );
          }
          const tip = [record?.lastUsedIp, record?.lastUsedUserAgent].filter(Boolean).join(' · ');
          return (
            <Tooltip title={tip || undefined}>
              <span className="apollo-mono text-xs">{formatDateTime(val)}</span>
            </Tooltip>
          );
        },
      },
      {
        title: t('tokensAudit.userTokens.colCreated'),
        dataIndex: 'dataChangeCreatedTime',
        key: 'dataChangeCreatedTime',
        width: 155,
        render: (val: string) => <span className="apollo-mono text-xs">{formatDateTime(val)}</span>,
      },
      {
        title: t('common.actions'),
        key: 'actions',
        width: isAdminTable ? 150 : 210,
        render: (_, record) => {
          const normalized = normalizeUserTokenStatus(record.status);
          const isActive = normalized === 'active';
          if (isAdminTable) {
            return (
              <Space size={4}>
                <Popconfirm
                  title={t('tokensAudit.userTokens.revokeConfirmTitle', { name: record.name })}
                  description={t('tokensAudit.userTokens.revokeConfirmDesc')}
                  okText={t('tokensAudit.userTokens.revokeBtn')}
                  okButtonProps={{ danger: true }}
                  cancelText={t('common.cancel')}
                  disabled={!isActive}
                  onConfirm={() => adminRevokeMutation.mutate(record.id)}
                >
                  <Button
                    size="small"
                    icon={<StopOutlined />}
                    disabled={!isActive}
                    loading={
                      adminRevokeMutation.isPending && adminRevokeMutation.variables === record.id
                    }
                    data-testid={`admin-token-revoke-btn-${record.id}`}
                  >
                    {t('tokensAudit.userTokens.revokeBtn')}
                  </Button>
                </Popconfirm>
                <Popconfirm
                  title={t('tokensAudit.userTokens.deleteConfirmTitle', { name: record.name })}
                  description={t('tokensAudit.userTokens.deleteConfirmDesc')}
                  okText={t('common.delete')}
                  okButtonProps={{ danger: true }}
                  cancelText={t('common.cancel')}
                  onConfirm={() => adminDeleteMutation.mutate(record.id)}
                >
                  <Button
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    loading={
                      adminDeleteMutation.isPending && adminDeleteMutation.variables === record.id
                    }
                    data-testid={`admin-token-delete-btn-${record.id}`}
                  />
                </Popconfirm>
              </Space>
            );
          }

          return (
            <Space size={4}>
              <Popconfirm
                title={t('tokensAudit.userTokens.rotateConfirmTitle', { name: record.name })}
                description={t('tokensAudit.userTokens.rotateConfirmDesc')}
                okText={t('tokensAudit.userTokens.rotateBtn')}
                cancelText={t('common.cancel')}
                disabled={!isActive}
                onConfirm={() => rotateMutation.mutate(record.id)}
              >
                <Button
                  size="small"
                  icon={<SyncOutlined />}
                  disabled={!isActive}
                  loading={rotateMutation.isPending && rotateMutation.variables === record.id}
                  data-testid={`token-rotate-btn-${record.id}`}
                >
                  {t('tokensAudit.userTokens.rotateBtn')}
                </Button>
              </Popconfirm>

              <Popconfirm
                title={t('tokensAudit.userTokens.revokeConfirmTitle', { name: record.name })}
                description={t('tokensAudit.userTokens.revokeConfirmDesc')}
                okText={t('tokensAudit.userTokens.revokeBtn')}
                okButtonProps={{ danger: true }}
                cancelText={t('common.cancel')}
                disabled={!isActive}
                onConfirm={() => revokeMyMutation.mutate(record.id)}
              >
                <Button
                  size="small"
                  icon={<StopOutlined />}
                  disabled={!isActive}
                  loading={revokeMyMutation.isPending && revokeMyMutation.variables === record.id}
                  data-testid={`token-revoke-btn-${record.id}`}
                >
                  {t('tokensAudit.userTokens.revokeBtn')}
                </Button>
              </Popconfirm>

              <Popconfirm
                title={t('tokensAudit.userTokens.deleteConfirmTitle', { name: record.name })}
                description={t('tokensAudit.userTokens.deleteConfirmDesc')}
                okText={t('common.delete')}
                okButtonProps={{ danger: true }}
                cancelText={t('common.cancel')}
                onConfirm={() => deleteMyMutation.mutate(record.id)}
              >
                <Button
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  loading={deleteMyMutation.isPending && deleteMyMutation.variables === record.id}
                  data-testid={`token-delete-btn-${record.id}`}
                />
              </Popconfirm>
            </Space>
          );
        },
      },
    );

    return cols;
  };

  const myTokensContent = (
    <div className="flex flex-col gap-4" data-testid="my-tokens-panel">
      <div className="apollo-surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <Space wrap>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: designToken.colorTextTertiary }} />}
            placeholder={t('tokensAudit.userTokens.searchPlaceholder')}
            value={mySearch}
            onChange={(e) => setMySearch(e.target.value)}
            style={{ width: 280, maxWidth: '100%' }}
            data-testid="my-tokens-search-input"
          />
          <Select<UserTokenStatusFilter>
            value={myStatusFilter}
            onChange={setMyStatusFilter}
            style={{ width: 150 }}
            options={[
              { value: 'all', label: t('tokensAudit.userTokens.statusFilterAll') },
              { value: 'active', label: t('tokensAudit.userTokens.statusActive') },
              { value: 'revoked', label: t('tokensAudit.userTokens.statusRevoked') },
              { value: 'expired', label: t('tokensAudit.userTokens.statusExpired') },
            ]}
            data-testid="my-tokens-status-filter"
          />
        </Space>
        <Space>
          <Button
            icon={<ReloadOutlined />}
            loading={myTokensFetching}
            onClick={() => void refetchMyTokens()}
            data-testid="my-tokens-refresh-btn"
          >
            {t('common.refresh')}
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={openCreateModal}
            data-testid="create-user-token-btn"
          >
            {t('tokensAudit.userTokens.createBtn')}
          </Button>
        </Space>
      </div>

      {myTokensError && (
        <Alert
          type="error"
          showIcon
          title={t('errors.loadDataFailed')}
          description={
            myTokensErrObj instanceof Error ? myTokensErrObj.message : t('errors.requestFailed')
          }
          action={
            <Button size="small" onClick={() => void refetchMyTokens()}>
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="my-tokens-error-alert"
        />
      )}

      <div className="apollo-surface rounded-xl p-4">
        <Table<OpenUserTokenSummary>
          data-testid="my-tokens-table"
          rowKey="id"
          loading={myTokensLoading}
          columns={buildColumns(false)}
          dataSource={filteredMyTokens}
          size="middle"
          scroll={{ x: 1080 }}
          expandable={{
            expandedRowRender: renderExpandedTokenRow,
          }}
          pagination={{
            pageSize: 20,
            showSizeChanger: true,
            pageSizeOptions: ['10', '20', '50'],
          }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('tokensAudit.userTokens.emptyMyTokens')}
              />
            ),
          }}
        />
      </div>
    </div>
  );

  const adminTokensContent = (
    <div className="flex flex-col gap-4" data-testid="admin-tokens-panel">
      <div className="apollo-surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <Space wrap>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: designToken.colorTextTertiary }} />}
            placeholder={t('tokensAudit.userTokens.adminUserFilterPlaceholder')}
            value={adminUserInput}
            onChange={(e) => setAdminUserInput(e.target.value)}
            onPressEnter={() =>
              setSubmittedAdminFilter({
                userId: adminUserInput.trim(),
                status: adminStatusInput,
              })
            }
            style={{ width: 260, maxWidth: '100%' }}
            data-testid="admin-tokens-user-filter"
          />
          <Select<UserTokenStatusFilter>
            value={adminStatusInput}
            onChange={(val) => {
              setAdminStatusInput(val);
              setSubmittedAdminFilter({
                userId: adminUserInput.trim(),
                status: val,
              });
            }}
            style={{ width: 150 }}
            options={[
              { value: 'all', label: t('tokensAudit.userTokens.statusFilterAll') },
              { value: 'active', label: t('tokensAudit.userTokens.statusActive') },
              { value: 'revoked', label: t('tokensAudit.userTokens.statusRevoked') },
              { value: 'expired', label: t('tokensAudit.userTokens.statusExpired') },
            ]}
            data-testid="admin-tokens-status-filter"
          />
          <Button
            type="primary"
            icon={<SearchOutlined />}
            loading={adminTokensFetching}
            onClick={() =>
              setSubmittedAdminFilter({
                userId: adminUserInput.trim(),
                status: adminStatusInput,
              })
            }
            data-testid="admin-tokens-search-btn"
          >
            {t('tokensAudit.userTokens.adminSearchBtn')}
          </Button>
        </Space>

        <Button
          icon={<ReloadOutlined />}
          loading={adminTokensFetching}
          onClick={() => void refetchAdminTokens()}
          data-testid="admin-tokens-refresh-btn"
        >
          {t('common.refresh')}
        </Button>
      </div>

      {adminTokensError && (
        <Alert
          type="error"
          showIcon
          title={t('errors.loadDataFailed')}
          description={
            adminTokensErrObj instanceof Error
              ? adminTokensErrObj.message
              : t('errors.requestFailed')
          }
          action={
            <Button size="small" onClick={() => void refetchAdminTokens()}>
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="admin-tokens-error-alert"
        />
      )}

      <div className="apollo-surface rounded-xl p-4">
        <Table<OpenUserTokenSummary>
          data-testid="admin-tokens-table"
          rowKey="id"
          loading={adminTokensLoading}
          columns={buildColumns(true)}
          dataSource={adminTokens}
          size="middle"
          scroll={{ x: 1140 }}
          expandable={{
            expandedRowRender: renderExpandedTokenRow,
          }}
          pagination={{
            pageSize: 20,
            showSizeChanger: true,
            pageSizeOptions: ['10', '20', '50'],
          }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('tokensAudit.userTokens.emptyAdminTokens')}
              />
            ),
          }}
        />
      </div>
    </div>
  );

  // Guard non-super-admin visiting /admin/tokens directly
  if (adminMode && !fallbackToMy && !permLoading && rootPerm && !rootPerm.hasPermission) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-12" data-testid="user-tokens-admin-unauthorized">
        <div className="apollo-surface rounded-xl p-6 flex flex-col gap-4">
          <Alert
            type="warning"
            showIcon
            title={t('tokensAudit.userTokens.adminUnauthorizedTitle')}
            description={t('tokensAudit.userTokens.adminUnauthorizedDesc')}
          />
          <Result
            icon={<LockOutlined />}
            title={t('tokensAudit.userTokens.adminUnauthorizedTitle')}
            subTitle={t('tokensAudit.userTokens.adminUnauthorizedDesc')}
            extra={
              <Button
                type="primary"
                onClick={() => {
                  setFallbackToMy(true);
                  setActiveTab('my');
                }}
              >
                {t('tokensAudit.userTokens.goToMyTokens')}
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 flex flex-col gap-4" data-testid="user-tokens-page">
      <div>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {activeTab === 'admin' && isSuperAdmin
            ? t('tokensAudit.userTokens.adminTitle')
            : t('tokensAudit.userTokens.title')}
        </Typography.Title>
        <Typography.Text type="secondary" className="text-sm block mt-1">
          {t('tokensAudit.userTokens.subtitle')}
        </Typography.Text>
      </div>

      {isSuperAdmin ? (
        <Tabs
          activeKey={activeTab}
          onChange={(k) => setActiveTab(k as 'my' | 'admin')}
          data-testid="user-tokens-tabs"
          items={[
            {
              key: 'my',
              label: (
                <span data-testid="user-tokens-tab-my">
                  <KeyOutlined className="mr-1.5" />
                  {t('tokensAudit.userTokens.tabMyTokens')}
                </span>
              ),
              children: myTokensContent,
            },
            {
              key: 'admin',
              label: (
                <span data-testid="user-tokens-tab-admin">
                  <LockOutlined className="mr-1.5" />
                  {t('tokensAudit.userTokens.tabAdminTokens')}
                </span>
              ),
              children: adminTokensContent,
            },
          ]}
        />
      ) : (
        myTokensContent
      )}

      {/* Create Personal Token Modal */}
      <Modal
        open={createOpen}
        title={t('tokensAudit.userTokens.createModalTitle')}
        okText={t('common.create')}
        cancelText={t('common.cancel')}
        confirmLoading={createMutation.isPending}
        onOk={async () => {
          const values = await createForm.validateFields();
          createMutation.mutate(values);
        }}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
        width={640}
        data-testid="create-user-token-modal"
      >
        <Form<CreateTokenFormValues>
          form={createForm}
          layout="vertical"
          className="mt-4"
          initialValues={{
            rateLimit: 0,
            operations: [],
            appIds: [],
            envs: [],
            namespaces: [],
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Form.Item
              name="name"
              label={t('tokensAudit.userTokens.fieldName')}
              rules={[{ required: true }]}
            >
              <Input
                placeholder={t('tokensAudit.userTokens.fieldNamePlaceholder')}
                maxLength={64}
                data-testid="token-name-input"
              />
            </Form.Item>

            <Form.Item
              name="expires"
              label={t('tokensAudit.userTokens.fieldExpires')}
              rules={[{ required: true }]}
              extra={
                maxExpireDays > 0
                  ? t('tokensAudit.userTokens.fieldExpiresHelp', {
                      defaultDays: defaultExpireDays,
                      maxDays: maxExpireDays,
                    })
                  : t('tokensAudit.userTokens.fieldExpiresHelpNoMax', {
                      defaultDays: defaultExpireDays,
                    })
              }
            >
              <DatePicker
                style={{ width: '100%' }}
                placeholder={t('tokensAudit.userTokens.fieldExpiresPlaceholder')}
                disabledDate={(current) => {
                  if (!current) return false;
                  if (current < dayjs().startOf('day')) return true;
                  if (
                    maxExpireDays > 0 &&
                    current > dayjs().add(maxExpireDays, 'day').endOf('day')
                  ) {
                    return true;
                  }
                  return false;
                }}
                data-testid="token-expires-picker"
              />
            </Form.Item>
          </div>

          <Form.Item name="operations" label={t('tokensAudit.userTokens.fieldOperations')}>
            <Select
              mode="multiple"
              allowClear
              placeholder={t('tokensAudit.userTokens.fieldOperationsPlaceholder')}
              options={(capabilities?.operations ?? []).map((op) => ({
                value: op,
                label: op,
              }))}
              data-testid="token-operations-select"
            />
          </Form.Item>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Form.Item name="appIds" label={t('tokensAudit.userTokens.fieldAppIds')}>
              <Select
                mode="tags"
                allowClear
                placeholder={t('tokensAudit.userTokens.fieldAppIdsPlaceholder')}
                options={allApps.map((app) => ({
                  value: app.appId,
                  label: `${app.appId} (${app.name})`,
                }))}
                data-testid="token-appids-select"
              />
            </Form.Item>

            <Form.Item name="envs" label={t('tokensAudit.userTokens.fieldEnvs')}>
              <Select
                mode="multiple"
                allowClear
                placeholder={t('tokensAudit.userTokens.fieldEnvsPlaceholder')}
                options={allEnvs.map((env) => ({ value: env, label: env }))}
                data-testid="token-envs-select"
              />
            </Form.Item>
          </div>

          <Form.Item name="rateLimit" label={t('tokensAudit.userTokens.fieldRateLimit')}>
            <InputNumber
              min={0}
              precision={0}
              style={{ width: 220 }}
              data-testid="token-ratelimit-input"
            />
          </Form.Item>

          <Form.Item label={t('tokensAudit.userTokens.fieldNamespaces')} className="mb-0">
            <Form.List name="namespaces">
              {(fields, { add, remove }) => (
                <div className="flex flex-col gap-2">
                  {fields.map(({ key, name, ...restField }) => (
                    <div key={key} className="grid grid-cols-12 gap-2 items-start">
                      <Form.Item
                        {...restField}
                        name={[name, 'appId']}
                        rules={[{ required: true }]}
                        className="col-span-3 mb-0"
                      >
                        <Input placeholder={t('tokensAudit.userTokens.nsAppId')} />
                      </Form.Item>
                      <Form.Item
                        {...restField}
                        name={[name, 'env']}
                        rules={[{ required: true }]}
                        className="col-span-2 mb-0"
                      >
                        <Input placeholder={t('tokensAudit.userTokens.nsEnv')} />
                      </Form.Item>
                      <Form.Item
                        {...restField}
                        name={[name, 'clusterName']}
                        initialValue="default"
                        className="col-span-3 mb-0"
                      >
                        <Input placeholder={t('tokensAudit.userTokens.nsCluster')} />
                      </Form.Item>
                      <Form.Item
                        {...restField}
                        name={[name, 'namespaceName']}
                        rules={[{ required: true }]}
                        className="col-span-3 mb-0"
                      >
                        <Input placeholder={t('tokensAudit.userTokens.nsName')} />
                      </Form.Item>
                      <Button
                        type="text"
                        danger
                        icon={<MinusCircleOutlined />}
                        onClick={() => remove(name)}
                        className="col-span-1"
                      />
                    </div>
                  ))}
                  <Button
                    type="dashed"
                    icon={<PlusOutlined />}
                    onClick={() => add({ clusterName: 'default' })}
                    block
                    data-testid="token-add-namespace-scope-btn"
                  >
                    {t('tokensAudit.userTokens.addNamespaceScope')}
                  </Button>
                </div>
              )}
            </Form.List>
          </Form.Item>
        </Form>
      </Modal>

      {/* One-Time Plaintext Token Reveal Modal (NEVER persisted) */}
      <Modal
        open={Boolean(revealedToken)}
        title={
          revealedToken?.mode === 'rotate'
            ? t('tokensAudit.userTokens.revealModalTitleRotate')
            : t('tokensAudit.userTokens.revealModalTitleCreate')
        }
        mask={{ closable: false }}
        onCancel={() => setRevealedToken(null)}
        destroyOnHidden
        width={580}
        footer={[
          <Button
            key="copy"
            icon={copiedReveal ? <CheckOutlined /> : <CopyOutlined />}
            onClick={() => void handleCopyRevealed()}
            data-testid="token-reveal-copy-btn"
          >
            {copiedReveal ? t('common.copied') : t('tokensAudit.userTokens.revealCopyBtn')}
          </Button>,
          <Button
            key="done"
            type="primary"
            onClick={() => setRevealedToken(null)}
            data-testid="token-reveal-close-btn"
          >
            {t('tokensAudit.userTokens.revealCloseBtn')}
          </Button>,
        ]}
        data-testid="token-reveal-modal"
      >
        {revealedToken && (
          <div className="flex flex-col gap-4 mt-3">
            <Alert
              type="warning"
              showIcon
              title={t('tokensAudit.userTokens.revealWarningTitle')}
              description={t('tokensAudit.userTokens.revealWarningDesc')}
            />

            <div
              className="rounded-lg p-3 flex items-center justify-between gap-3"
              style={{
                background: designToken.colorFillAlter,
                border: `1px solid ${designToken.colorBorder}`,
              }}
            >
              <code
                className="apollo-mono text-sm font-semibold break-all select-all"
                data-testid="token-reveal-value"
              >
                {revealedToken.tokenValue}
              </code>
              <Button
                type="primary"
                size="small"
                icon={copiedReveal ? <CheckOutlined /> : <CopyOutlined />}
                onClick={() => void handleCopyRevealed()}
              >
                {copiedReveal ? t('common.copied') : t('common.copy')}
              </Button>
            </div>

            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label={t('tokensAudit.userTokens.fieldName')}>
                {revealedToken.name}
              </Descriptions.Item>
              <Descriptions.Item label={t('tokensAudit.userTokens.colExpires')}>
                <span className="apollo-mono text-xs">{formatDateTime(revealedToken.expires)}</span>
              </Descriptions.Item>
            </Descriptions>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default UserTokensPage;
