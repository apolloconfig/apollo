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
  EyeInvisibleOutlined,
  EyeOutlined,
  KeyOutlined,
  LockOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  AutoComplete,
  Button,
  DatePicker,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Result,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchAllApps, fetchOrganizations } from '@/api/apps';
import { checkRootPermission, searchUsers } from '@/api/auth';
import { fetchEnvs } from '@/api/config';
import { queryKeys } from '@/api/queryKeys';
import {
  assignConsumerRole,
  type ConsumerInfo,
  type ConsumerRoleType,
  type ConsumerToken,
  createConsumer,
  deleteConsumerByAppId,
  fetchConsumerRoles,
  fetchConsumers,
  fetchConsumerTokenByAppId,
  type OpenConsumerRoleDTO,
  revokeConsumerRole,
} from '@/api/tokensAudit';
import type { OpenUserInfoDTO } from '@/api/types';
import { APOLLO_ID_REGEX } from '@/utils/format';

export interface OpenApiConsumersPageProps {
  currentUser?: OpenUserInfoDTO;
}

interface CreateConsumerFormValues {
  appId: string;
  name: string;
  orgId: string;
  ownerName: string;
  allowCreateApplication: boolean;
  allowManageUsers: boolean;
  rateLimitEnabled: boolean;
  rateLimit?: number;
  expires?: Dayjs | null;
}

interface AssignRoleFormValues {
  token: string;
  type: ConsumerRoleType;
  appId: string;
  namespaceName?: string;
  envs?: string[];
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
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

function maskToken(token?: string): string {
  if (!token) return '••••••••••••';
  if (token.length <= 10) return '••••••••';
  return `${token.slice(0, 6)}••••••••${token.slice(-4)}`;
}

export function OpenApiConsumersPage({ currentUser }: OpenApiConsumersPageProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token: designToken } = theme.useToken();
  const queryClient = useQueryClient();

  const [searchText, setSearchText] = useState('');
  const [pageSize, setPageSize] = useState(100);
  const [revealedTokens, setRevealedTokens] = useState<Record<number, boolean>>({});
  const [resolvedTokens, setResolvedTokens] = useState<Record<string, string>>({});
  const [loadingTokenAppId, setLoadingTokenAppId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [createdConsumer, setCreatedConsumer] = useState<ConsumerInfo | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignTargetConsumer, setAssignTargetConsumer] = useState<ConsumerInfo | null>(null);
  const [assignTokenLoading, setAssignTokenLoading] = useState(false);
  const [assignTokenError, setAssignTokenError] = useState<string | null>(null);
  const assignLookupSeqRef = useRef(0);
  const [rolesConsumer, setRolesConsumer] = useState<ConsumerInfo | null>(null);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupAppId, setLookupAppId] = useState('');
  const [lookupResult, setLookupResult] = useState<ConsumerToken | null | undefined>(undefined);

  // User search for owner selector
  const [ownerKeyword, setOwnerKeyword] = useState('');

  const [createForm] = Form.useForm<CreateConsumerFormValues>();
  const [assignForm] = Form.useForm<AssignRoleFormValues>();

  const rateLimitEnabled = Form.useWatch('rateLimitEnabled', createForm);
  const assignRoleType = Form.useWatch('type', assignForm) ?? 'AppRole';

  const { data: rootPerm, isLoading: permLoading } = useQuery({
    queryKey: queryKeys.permRoot(currentUser?.userId),
    queryFn: () => checkRootPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
  });
  const isSuperAdmin = Boolean(rootPerm?.hasPermission);

  const {
    data: consumers = [],
    isLoading: consumersLoading,
    isFetching: consumersFetching,
    refetch: refetchConsumers,
  } = useQuery({
    queryKey: ['openapi-consumers', pageSize],
    queryFn: () => fetchConsumers(0, pageSize),
    enabled: isSuperAdmin,
  });

  const { data: organizations = [] } = useQuery({
    queryKey: queryKeys.organizations(),
    queryFn: fetchOrganizations,
    enabled: isSuperAdmin && createOpen,
  });

  const { data: ownerCandidates = [] } = useQuery({
    queryKey: ['user-search-consumer-owner', ownerKeyword],
    queryFn: () => searchUsers(ownerKeyword, 30),
    enabled: isSuperAdmin && createOpen,
  });

  const { data: allApps = [] } = useQuery({
    queryKey: queryKeys.appsAll(),
    queryFn: fetchAllApps,
    enabled: isSuperAdmin && assignOpen,
  });

  const { data: allEnvs = [] } = useQuery({
    queryKey: queryKeys.envs(),
    queryFn: fetchEnvs,
    enabled: isSuperAdmin && assignOpen,
  });

  const {
    data: consumerRoles = [],
    isLoading: rolesLoading,
    refetch: refetchRoles,
  } = useQuery({
    queryKey: ['openapi-consumer-roles', rolesConsumer?.consumerId],
    queryFn: () => fetchConsumerRoles(rolesConsumer!.consumerId),
    enabled: isSuperAdmin && Boolean(rolesConsumer?.consumerId),
  });

  const createMutation = useMutation({
    mutationFn: ({ values, orgName }: { values: CreateConsumerFormValues; orgName: string }) => {
      const expiresParam = values.expires ? values.expires.format('YYYYMMDDHHmmss') : undefined;
      return createConsumer(
        {
          appId: values.appId.trim(),
          name: values.name.trim(),
          orgId: values.orgId,
          orgName,
          ownerName: values.ownerName.trim(),
          allowCreateApplication: Boolean(values.allowCreateApplication),
          allowManageUsers: Boolean(values.allowManageUsers),
          rateLimitEnabled: Boolean(values.rateLimitEnabled),
          rateLimit: values.rateLimitEnabled ? Number(values.rateLimit ?? 1) : 0,
        },
        expiresParam,
      );
    },
    onSuccess: (created) => {
      message.success(t('tokensAudit.consumers.createSuccess'));
      setCreateOpen(false);
      createForm.resetFields();
      if (created.token) {
        setResolvedTokens((prev) => ({ ...prev, [created.appId]: created.token! }));
      }
      setCreatedConsumer(created);
      void queryClient.invalidateQueries({ queryKey: ['openapi-consumers'] });
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const resolveConsumerTokenOnDemand = async (appId: string): Promise<string> => {
    const existing =
      consumers.find((c) => c.appId === appId)?.token?.trim() || resolvedTokens[appId]?.trim();
    if (existing) return existing;
    const tokenRes = await fetchConsumerTokenByAppId(appId);
    const tokenValue = tokenRes?.token?.trim() ?? '';
    if (!tokenValue) {
      throw new Error(t('tokensAudit.consumers.lookupNotFound'));
    }
    setResolvedTokens((prev) => ({ ...prev, [appId]: tokenValue }));
    return tokenValue;
  };

  const assignRoleMutation = useMutation({
    mutationFn: async (values: AssignRoleFormValues) => {
      let tokenValue = values.token?.trim() ?? '';
      if (!tokenValue && assignTargetConsumer?.appId) {
        tokenValue = await resolveConsumerTokenOnDemand(assignTargetConsumer.appId);
      } else if (tokenValue) {
        const matchedConsumer = consumers.find((c) => c.appId === tokenValue);
        if (matchedConsumer && matchedConsumer.token !== tokenValue) {
          tokenValue = await resolveConsumerTokenOnDemand(matchedConsumer.appId);
        }
      }
      if (!tokenValue) {
        throw new Error(t('tokensAudit.consumers.lookupNotFound'));
      }
      return assignConsumerRole(tokenValue, {
        type: values.type,
        appId: values.appId.trim(),
        namespaceName: values.type === 'NamespaceRole' ? values.namespaceName?.trim() : undefined,
        envs:
          values.type === 'NamespaceRole' && values.envs && values.envs.length > 0
            ? values.envs
            : undefined,
      });
    },
    onSuccess: () => {
      message.success(t('tokensAudit.consumers.assignSuccess'));
      setAssignOpen(false);
      setAssignTargetConsumer(null);
      setAssignTokenError(null);
      assignForm.resetFields();
      if (rolesConsumer) {
        void refetchRoles();
      }
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const revokeRoleMutation = useMutation({
    mutationFn: ({ consumerId, role }: { consumerId: number; role: OpenConsumerRoleDTO }) =>
      revokeConsumerRole(consumerId, {
        type: role.type,
        appId: role.appId,
        namespaceName: role.namespaceName,
        env: role.env,
      }),
    onSuccess: () => {
      message.success(t('tokensAudit.consumers.revokeRoleSuccess'));
      void refetchRoles();
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const deleteConsumerMutation = useMutation({
    mutationFn: (appId: string) => deleteConsumerByAppId(appId),
    onSuccess: (_, appId) => {
      message.success(t('tokensAudit.consumers.deleteSuccess', { appId }));
      setResolvedTokens((prev) => {
        if (!(appId in prev)) return prev;
        const next = { ...prev };
        delete next[appId];
        return next;
      });
      setRolesConsumer((prev) => (prev?.appId === appId ? null : prev));
      void queryClient.invalidateQueries({ queryKey: ['openapi-consumers'] });
    },
    onError: (err: Error) => {
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const lookupMutation = useMutation({
    mutationFn: (appId: string) => fetchConsumerTokenByAppId(appId.trim()),
    onSuccess: (res, appId) => {
      const key = appId.trim();
      setLookupResult(res ?? null);
      if (res?.token) {
        setResolvedTokens((prev) => ({ ...prev, [key]: res.token }));
      } else if (res === null) {
        setResolvedTokens((prev) => {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    onError: (err: Error) => {
      setLookupResult(null);
      message.error(err.message || t('tokensAudit.common.requestFailed'));
    },
  });

  const handleCopy = async (value: string, key: string) => {
    const ok = await copyText(value);
    if (ok) {
      setCopiedId(key);
      message.success(t('tokensAudit.common.copySuccess'));
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === key ? null : prev));
      }, 1800);
    } else {
      message.error(t('tokensAudit.common.copyFailed'));
    }
  };

  const openCreateModal = () => {
    createForm.resetFields();
    createForm.setFieldsValue({
      ownerName: currentUser?.userId ?? '',
      allowCreateApplication: false,
      allowManageUsers: false,
      rateLimitEnabled: false,
      rateLimit: 20,
      expires: null,
    });
    setCreateOpen(true);
  };

  const loadTokenForAssignTarget = async (appId: string) => {
    const seq = ++assignLookupSeqRef.current;
    setAssignTokenLoading(true);
    setAssignTokenError(null);
    try {
      const tokenValue = await resolveConsumerTokenOnDemand(appId);
      if (seq !== assignLookupSeqRef.current) return;
      assignForm.setFieldValue('token', tokenValue);
    } catch (err) {
      if (seq !== assignLookupSeqRef.current) return;
      setAssignTokenError(err instanceof Error ? err.message : t('errors.requestFailed'));
    } finally {
      if (seq === assignLookupSeqRef.current) {
        setAssignTokenLoading(false);
      }
    }
  };

  const openAssignModal = (consumer?: ConsumerInfo | null) => {
    assignLookupSeqRef.current += 1;
    assignForm.resetFields();
    setAssignTokenError(null);
    setAssignTokenLoading(false);
    setAssignTargetConsumer(consumer ?? null);

    const knownToken = consumer
      ? consumer.token?.trim() || resolvedTokens[consumer.appId]?.trim() || ''
      : '';

    assignForm.setFieldsValue({
      token: knownToken,
      type: 'AppRole',
      appId: '',
      namespaceName: '',
      envs: [],
    });
    setAssignOpen(true);

    if (consumer && !knownToken) {
      void loadTokenForAssignTarget(consumer.appId);
    }
  };

  const filteredConsumers = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return consumers;
    return consumers.filter(
      (c) =>
        c.appId?.toLowerCase().includes(q) ||
        c.name?.toLowerCase().includes(q) ||
        c.orgName?.toLowerCase().includes(q) ||
        c.orgId?.toLowerCase().includes(q) ||
        c.ownerName?.toLowerCase().includes(q) ||
        c.token?.toLowerCase().includes(q),
    );
  }, [consumers, searchText]);

  const ownerOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts: Array<{ value: string; label: string }> = [];
    if (currentUser?.userId) {
      seen.add(currentUser.userId);
      opts.push({
        value: currentUser.userId,
        label: currentUser.name
          ? `${currentUser.userId} (${currentUser.name})`
          : currentUser.userId,
      });
    }
    for (const u of ownerCandidates) {
      if (!seen.has(u.userId)) {
        seen.add(u.userId);
        opts.push({
          value: u.userId,
          label: u.name ? `${u.userId} (${u.name})` : u.userId,
        });
      }
    }
    return opts;
  }, [currentUser, ownerCandidates]);

  const consumerTokenOptions = useMemo(
    () =>
      consumers.map((c) => {
        const knownToken = c.token?.trim() || resolvedTokens[c.appId]?.trim() || '';
        return {
          value: knownToken || c.appId,
          label: knownToken
            ? `${c.appId} — ${c.name} (${maskToken(knownToken)})`
            : `${c.appId} — ${c.name}`,
        };
      }),
    [consumers, resolvedTokens],
  );

  const appIdOptions = useMemo(
    () =>
      allApps.map((a) => ({
        value: a.appId,
        label: `${a.appId} — ${a.name}`,
      })),
    [allApps],
  );

  if (!permLoading && rootPerm && !rootPerm.hasPermission) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-12" data-testid="consumers-unauthorized">
        <div className="apollo-surface rounded-xl p-6 flex flex-col gap-4">
          <Alert
            type="warning"
            showIcon
            title={t('tokensAudit.common.superAdminRequiredTitle')}
            description={t('tokensAudit.common.superAdminRequiredDesc')}
          />
          <Result
            icon={<LockOutlined />}
            title={t('tokensAudit.common.superAdminRequiredTitle')}
            subTitle={t('tokensAudit.common.superAdminRequiredDesc')}
          />
        </div>
      </div>
    );
  }

  const columns: ColumnsType<ConsumerInfo> = [
    {
      title: t('tokensAudit.consumers.colAppId'),
      dataIndex: 'appId',
      key: 'appId',
      width: 210,
      render: (appId: string, record) => (
        <div className="flex flex-col gap-0.5">
          <span className="apollo-mono font-semibold text-xs">{appId}</span>
          <Typography.Text type="secondary" className="text-xs">
            {record.name}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: t('tokensAudit.consumers.colOrg'),
      dataIndex: 'orgName',
      key: 'orgName',
      width: 150,
      render: (orgName: string, record) => (
        <div className="flex flex-col">
          <span className="text-xs">{orgName || record.orgId}</span>
          {record.orgId && orgName && (
            <Typography.Text type="secondary" className="apollo-mono text-xs">
              {record.orgId}
            </Typography.Text>
          )}
        </div>
      ),
    },
    {
      title: t('tokensAudit.consumers.colOwner'),
      dataIndex: 'ownerName',
      key: 'ownerName',
      width: 120,
      render: (owner: string) => <span className="text-xs">{owner}</span>,
    },
    {
      title: t('tokensAudit.consumers.colToken'),
      dataIndex: 'token',
      key: 'token',
      width: 260,
      render: (consumerToken: string | undefined, record) => {
        const effectiveToken = consumerToken?.trim() || resolvedTokens[record.appId]?.trim() || '';
        const revealed = Boolean(revealedTokens[record.consumerId] && effectiveToken);
        const copyKey = `row-${record.consumerId}`;
        const isResolving = loadingTokenAppId === record.appId;

        const handleRevealClick = async () => {
          if (revealed) {
            setRevealedTokens((prev) => ({ ...prev, [record.consumerId]: false }));
            return;
          }
          if (effectiveToken) {
            setRevealedTokens((prev) => ({ ...prev, [record.consumerId]: true }));
            return;
          }
          setLoadingTokenAppId(record.appId);
          try {
            await resolveConsumerTokenOnDemand(record.appId);
            setRevealedTokens((prev) => ({ ...prev, [record.consumerId]: true }));
          } catch (err) {
            message.error(err instanceof Error ? err.message : t('errors.requestFailed'));
          } finally {
            setLoadingTokenAppId((curr) => (curr === record.appId ? null : curr));
          }
        };

        const handleCopyClick = async () => {
          if (effectiveToken) {
            await handleCopy(effectiveToken, copyKey);
            return;
          }
          setLoadingTokenAppId(record.appId);
          try {
            const fetched = await resolveConsumerTokenOnDemand(record.appId);
            await handleCopy(fetched, copyKey);
          } catch (err) {
            message.error(err instanceof Error ? err.message : t('errors.requestFailed'));
          } finally {
            setLoadingTokenAppId((curr) => (curr === record.appId ? null : curr));
          }
        };

        return (
          <div className="flex items-center gap-1.5">
            <code
              className="apollo-mono text-xs px-1.5 py-0.5 rounded"
              style={{
                background: designToken.colorFillAlter,
                border: `1px solid ${designToken.colorBorderSecondary}`,
                wordBreak: 'break-all',
              }}
              data-testid={`consumer-token-${record.appId}`}
            >
              {revealed ? effectiveToken : maskToken(effectiveToken)}
            </code>
            <Tooltip
              title={revealed ? t('tokensAudit.common.hide') : t('tokensAudit.common.reveal')}
            >
              <Button
                type="text"
                size="small"
                loading={isResolving}
                icon={revealed ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                onClick={() => void handleRevealClick()}
                data-testid={`consumer-toggle-token-${record.appId}`}
              />
            </Tooltip>
            <Tooltip title={t('common.copy')}>
              <Button
                type="text"
                size="small"
                loading={isResolving}
                icon={copiedId === copyKey ? <CheckOutlined /> : <CopyOutlined />}
                onClick={() => void handleCopyClick()}
                data-testid={`consumer-copy-token-${record.appId}`}
              />
            </Tooltip>
          </div>
        );
      },
    },
    {
      title: t('tokensAudit.consumers.colCapabilities'),
      key: 'capabilities',
      width: 220,
      render: (_, record) => (
        <div className="flex flex-wrap gap-1">
          {record.allowCreateApplication && (
            <Tag color="blue" className="m-0 text-xs">
              {t('tokensAudit.consumers.allowCreateApp')}
            </Tag>
          )}
          {record.allowManageUsers && (
            <Tag color="cyan" className="m-0 text-xs">
              {t('tokensAudit.consumers.allowManageUsers')}
            </Tag>
          )}
          <Tag
            color={record.rateLimit && record.rateLimit > 0 ? 'orange' : 'default'}
            className="m-0 text-xs apollo-mono"
          >
            {record.rateLimit && record.rateLimit > 0
              ? t('tokensAudit.consumers.rateLimitValue', { limit: record.rateLimit })
              : t('tokensAudit.common.unlimited')}
          </Tag>
        </div>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 240,
      render: (_, record) => (
        <Space size={4} wrap>
          <Button
            size="small"
            icon={<SafetyOutlined />}
            onClick={() => setRolesConsumer(record)}
            data-testid={`consumer-roles-btn-${record.appId}`}
          >
            {t('tokensAudit.consumers.viewRolesBtn')}
          </Button>
          <Button
            size="small"
            icon={<KeyOutlined />}
            onClick={() => openAssignModal(record)}
            data-testid={`consumer-assign-btn-${record.appId}`}
          >
            {t('tokensAudit.consumers.assignRoleBtn')}
          </Button>
          <Popconfirm
            title={t('tokensAudit.consumers.deleteConfirmTitle', { appId: record.appId })}
            description={t('tokensAudit.consumers.deleteConfirmDesc')}
            okText={t('common.delete')}
            okButtonProps={{ danger: true }}
            cancelText={t('common.cancel')}
            onConfirm={() => deleteConsumerMutation.mutate(record.appId)}
          >
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              loading={
                deleteConsumerMutation.isPending &&
                deleteConsumerMutation.variables === record.appId
              }
              data-testid={`consumer-delete-btn-${record.appId}`}
            />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const roleColumns: ColumnsType<OpenConsumerRoleDTO> = [
    {
      title: t('tokensAudit.consumers.colRoleType'),
      dataIndex: 'type',
      key: 'type',
      width: 140,
      render: (roleType: string) => (
        <Tag color={roleType === 'AppRole' ? 'blue' : 'cyan'} className="m-0 apollo-mono text-xs">
          {roleType}
        </Tag>
      ),
    },
    {
      title: t('tokensAudit.consumers.colTargetApp'),
      dataIndex: 'appId',
      key: 'appId',
      render: (appId: string) => <span className="apollo-mono font-semibold text-xs">{appId}</span>,
    },
    {
      title: t('tokensAudit.consumers.colNamespace'),
      dataIndex: 'namespaceName',
      key: 'namespaceName',
      render: (ns?: string | null) => (
        <span className="apollo-mono text-xs">{ns || t('tokensAudit.common.none')}</span>
      ),
    },
    {
      title: t('tokensAudit.consumers.colEnv'),
      dataIndex: 'env',
      key: 'env',
      width: 120,
      render: (env?: string | null, record?: OpenConsumerRoleDTO) => {
        if (record?.type === 'AppRole') {
          return <span className="text-xs">{t('tokensAudit.common.allEnvs')}</span>;
        }
        return env ? (
          <Tag color="geekblue" className="m-0 apollo-mono text-xs">
            {env}
          </Tag>
        ) : (
          <Tag className="m-0 text-xs">{t('tokensAudit.common.allEnvs')}</Tag>
        );
      },
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 100,
      render: (_, role) => {
        const envLabel =
          role.type === 'AppRole'
            ? t('tokensAudit.common.allEnvs')
            : role.env || t('tokensAudit.common.allEnvs');
        const namespaceLabel =
          role.type === 'NamespaceRole'
            ? role.namespaceName || t('tokensAudit.common.none')
            : t('tokensAudit.consumers.roleTypeApp');
        return (
          <Popconfirm
            title={t('tokensAudit.consumers.revokeRoleConfirmTitle')}
            description={
              <div
                className="flex flex-col gap-1 text-xs mt-1"
                data-testid="revoke-consumer-role-confirm-desc"
              >
                <div>{t('tokensAudit.consumers.revokeRoleConfirmDesc')}</div>
                <div>
                  <strong>{t('tokensAudit.consumers.colAppId')}:</strong>{' '}
                  <span className="apollo-mono">{rolesConsumer?.appId ?? '—'}</span>
                  {rolesConsumer?.name ? ` (${rolesConsumer.name})` : ''}
                </div>
                <div>
                  <strong>{t('tokensAudit.consumers.colRoleType')}:</strong>{' '}
                  <span className="apollo-mono">{role.type}</span>
                </div>
                <div>
                  <strong>{t('tokensAudit.consumers.colTargetApp')}:</strong>{' '}
                  <span className="apollo-mono">{role.appId}</span>
                </div>
                <div>
                  <strong>{t('tokensAudit.consumers.colEnv')}:</strong>{' '}
                  <span className="apollo-mono">{envLabel}</span>
                </div>
                <div>
                  <strong>{t('tokensAudit.consumers.colNamespace')}:</strong>{' '}
                  <span className="apollo-mono">{namespaceLabel}</span>
                </div>
              </div>
            }
            okText={t('tokensAudit.consumers.revokeRoleBtn')}
            okButtonProps={{ danger: true }}
            cancelText={t('common.cancel')}
            onConfirm={() => {
              if (rolesConsumer) {
                revokeRoleMutation.mutate({ consumerId: rolesConsumer.consumerId, role });
              }
            }}
          >
            <Button
              size="small"
              danger
              loading={revokeRoleMutation.isPending}
              data-testid={`revoke-consumer-role-${role.type}-${role.appId}-${role.namespaceName ?? 'all'}-${role.env ?? 'all'}`}
            >
              {t('tokensAudit.consumers.revokeRoleBtn')}
            </Button>
          </Popconfirm>
        );
      },
    },
  ];

  const handleCreateSubmit = async () => {
    const values = await createForm.validateFields();
    const org = organizations.find((o) => o.orgId === values.orgId);
    createMutation.mutate({
      values,
      orgName: org?.orgName ?? values.orgId,
    });
  };

  const handleAssignSubmit = async () => {
    const values = await assignForm.validateFields();
    assignRoleMutation.mutate(values);
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 flex flex-col gap-4" data-testid="consumers-page">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            {t('tokensAudit.consumers.title')}
          </Typography.Title>
          <Typography.Text type="secondary" className="text-sm block mt-1">
            {t('tokensAudit.consumers.subtitle')}
          </Typography.Text>
        </div>

        <Space wrap>
          <Button
            icon={<SearchOutlined />}
            onClick={() => {
              setLookupAppId('');
              setLookupResult(undefined);
              setLookupOpen(true);
            }}
            data-testid="consumers-lookup-btn"
          >
            {t('tokensAudit.consumers.lookupBtn')}
          </Button>
          <Button
            icon={<KeyOutlined />}
            onClick={() => openAssignModal()}
            data-testid="consumers-assign-role-btn"
          >
            {t('tokensAudit.consumers.assignRoleBtn')}
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={openCreateModal}
            data-testid="consumers-create-btn"
          >
            {t('tokensAudit.consumers.createBtn')}
          </Button>
        </Space>
      </div>

      {/* Filter Toolbar */}
      <div className="apollo-surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: designToken.colorTextTertiary }} />}
          placeholder={t('tokensAudit.consumers.searchPlaceholder')}
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          style={{ width: 380, maxWidth: '100%' }}
          data-testid="consumers-search-input"
        />
        <Button
          icon={<ReloadOutlined />}
          loading={consumersFetching}
          onClick={() => void refetchConsumers()}
          data-testid="consumers-refresh-btn"
        >
          {t('common.refresh')}
        </Button>
      </div>

      {/* Consumers Table */}
      <div className="apollo-surface rounded-xl p-4">
        <Table<ConsumerInfo>
          data-testid="consumers-table"
          rowKey={(r) => `${r.consumerId}-${r.appId}`}
          loading={permLoading || consumersLoading}
          columns={columns}
          dataSource={filteredConsumers}
          size="middle"
          scroll={{ x: 1020 }}
          pagination={{
            defaultPageSize: 20,
            showSizeChanger: true,
            pageSizeOptions: ['10', '20', '50', '100'],
          }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('tokensAudit.consumers.empty')}
              />
            ),
          }}
        />
        {consumers.length >= pageSize && (
          <div className="flex justify-center mt-3">
            <Button
              onClick={() => setPageSize((s) => s + 100)}
              loading={consumersFetching}
              data-testid="consumers-load-more-btn"
            >
              {t('tokensAudit.consumers.loadMore')}
            </Button>
          </div>
        )}
      </div>

      {/* Create Consumer Modal */}
      <Modal
        open={createOpen}
        title={t('tokensAudit.consumers.createModalTitle')}
        okText={t('common.create')}
        cancelText={t('common.cancel')}
        confirmLoading={createMutation.isPending}
        onOk={() => void handleCreateSubmit()}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
        width={600}
        data-testid="create-consumer-modal"
      >
        <Form<CreateConsumerFormValues>
          form={createForm}
          layout="vertical"
          className="mt-4"
          initialValues={{
            allowCreateApplication: false,
            allowManageUsers: false,
            rateLimitEnabled: false,
            rateLimit: 20,
          }}
        >
          <Form.Item
            name="appId"
            label={t('tokensAudit.consumers.fieldAppId')}
            rules={[
              { required: true },
              {
                pattern: APOLLO_ID_REGEX,
                message: t('tokensAudit.consumers.fieldAppIdPattern'),
              },
            ]}
          >
            <Input
              placeholder={t('tokensAudit.consumers.fieldAppIdPlaceholder')}
              data-testid="consumer-appid-input"
            />
          </Form.Item>

          <Form.Item
            name="name"
            label={t('tokensAudit.consumers.fieldName')}
            rules={[{ required: true }]}
          >
            <Input
              placeholder={t('tokensAudit.consumers.fieldNamePlaceholder')}
              data-testid="consumer-name-input"
            />
          </Form.Item>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Form.Item
              name="orgId"
              label={t('tokensAudit.consumers.fieldOrg')}
              rules={[{ required: true }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                placeholder={t('tokensAudit.consumers.fieldOrgPlaceholder')}
                options={organizations.map((org) => ({
                  value: org.orgId,
                  label: `${org.orgName} (${org.orgId})`,
                }))}
                data-testid="consumer-org-select"
              />
            </Form.Item>

            <Form.Item
              name="ownerName"
              label={t('tokensAudit.consumers.fieldOwner')}
              rules={[{ required: true }]}
            >
              <AutoComplete
                options={ownerOptions}
                onSearch={(val) => setOwnerKeyword(val)}
                placeholder={t('tokensAudit.consumers.fieldOwnerPlaceholder')}
                data-testid="consumer-owner-input"
              />
            </Form.Item>
          </div>

          <Form.Item name="expires" label={t('tokensAudit.consumers.fieldExpires')}>
            <DatePicker
              showTime
              style={{ width: '100%' }}
              placeholder={t('tokensAudit.consumers.fieldExpiresPlaceholder')}
              disabledDate={(current) => Boolean(current && current < dayjs().startOf('day'))}
              data-testid="consumer-expires-picker"
            />
          </Form.Item>

          <div
            className="rounded-lg p-3 mb-4 flex flex-col gap-3"
            style={{
              background: designToken.colorFillAlter,
              border: `1px solid ${designToken.colorBorderSecondary}`,
            }}
          >
            <div className="flex flex-wrap gap-6">
              <Form.Item
                name="allowCreateApplication"
                label={t('tokensAudit.consumers.fieldAllowCreateApp')}
                valuePropName="checked"
                className="mb-0"
              >
                <Switch data-testid="consumer-allow-create-app-switch" />
              </Form.Item>
              <Form.Item
                name="allowManageUsers"
                label={t('tokensAudit.consumers.fieldAllowManageUsers')}
                valuePropName="checked"
                className="mb-0"
              >
                <Switch data-testid="consumer-allow-manage-users-switch" />
              </Form.Item>
              <Form.Item
                name="rateLimitEnabled"
                label={t('tokensAudit.consumers.fieldRateLimitEnabled')}
                valuePropName="checked"
                className="mb-0"
              >
                <Switch data-testid="consumer-rate-limit-switch" />
              </Form.Item>
            </div>

            {rateLimitEnabled && (
              <Form.Item
                name="rateLimit"
                label={t('tokensAudit.consumers.fieldRateLimit')}
                className="mb-0"
                rules={[
                  {
                    required: true,
                    type: 'number',
                    min: 1,
                    message: t('tokensAudit.consumers.fieldRateLimitMin'),
                  },
                ]}
              >
                <InputNumber
                  min={1}
                  precision={0}
                  style={{ width: 200 }}
                  data-testid="consumer-rate-limit-input"
                />
              </Form.Item>
            )}
          </div>
        </Form>
      </Modal>

      {/* Created Consumer Token Reveal Modal */}
      <Modal
        open={Boolean(createdConsumer)}
        title={t('tokensAudit.consumers.createdModalTitle')}
        onCancel={() => setCreatedConsumer(null)}
        destroyOnHidden
        width={560}
        footer={[
          <Button
            key="assign"
            icon={<KeyOutlined />}
            onClick={() => {
              const target = createdConsumer;
              setCreatedConsumer(null);
              openAssignModal(target);
            }}
            data-testid="consumer-created-assign-btn"
          >
            {t('tokensAudit.consumers.createdAssignNowBtn')}
          </Button>,
          <Button
            key="close"
            type="primary"
            onClick={() => setCreatedConsumer(null)}
            data-testid="consumer-created-close-btn"
          >
            {t('common.close')}
          </Button>,
        ]}
        data-testid="consumer-created-token-modal"
      >
        {createdConsumer && (
          <div className="flex flex-col gap-4 mt-3">
            <Alert type="success" showIcon title={t('tokensAudit.consumers.createdModalNotice')} />
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label={t('tokensAudit.consumers.fieldAppId')}>
                <span className="apollo-mono font-semibold">{createdConsumer.appId}</span>
              </Descriptions.Item>
              <Descriptions.Item label={t('tokensAudit.consumers.fieldName')}>
                {createdConsumer.name}
              </Descriptions.Item>
              <Descriptions.Item label={t('tokensAudit.consumers.colToken')}>
                <div className="flex items-center justify-between gap-2">
                  <code
                    className="apollo-mono text-xs break-all"
                    data-testid="consumer-created-token-value"
                  >
                    {createdConsumer.token}
                  </code>
                  <Button
                    type="primary"
                    size="small"
                    icon={copiedId === 'created' ? <CheckOutlined /> : <CopyOutlined />}
                    onClick={() => void handleCopy(createdConsumer.token ?? '', 'created')}
                    data-testid="consumer-created-copy-btn"
                  >
                    {copiedId === 'created' ? t('common.copied') : t('common.copy')}
                  </Button>
                </div>
              </Descriptions.Item>
            </Descriptions>
          </div>
        )}
      </Modal>

      {/* Assign Role Modal */}
      <Modal
        open={assignOpen}
        title={t('tokensAudit.consumers.assignModalTitle')}
        okText={t('common.confirm')}
        cancelText={t('common.cancel')}
        confirmLoading={assignRoleMutation.isPending || assignTokenLoading}
        okButtonProps={{ disabled: assignTokenLoading || Boolean(assignTokenError) }}
        onOk={() => void handleAssignSubmit()}
        onCancel={() => {
          assignLookupSeqRef.current += 1;
          setAssignOpen(false);
          setAssignTargetConsumer(null);
          setAssignTokenError(null);
          setAssignTokenLoading(false);
        }}
        destroyOnHidden
        width={560}
        data-testid="assign-consumer-role-modal"
      >
        {assignTargetConsumer && (
          <Alert
            type="info"
            showIcon
            className="mt-3"
            title={`${assignTargetConsumer.appId}${assignTargetConsumer.name ? ` — ${assignTargetConsumer.name}` : ''}`}
            data-testid="assign-role-consumer-banner"
          />
        )}
        {assignTokenError && assignTargetConsumer && (
          <Alert
            type="error"
            showIcon
            className="mt-3"
            title={t('errors.loadDataFailed')}
            description={assignTokenError}
            action={
              <Button
                size="small"
                loading={assignTokenLoading}
                onClick={() => void loadTokenForAssignTarget(assignTargetConsumer.appId)}
                data-testid="assign-role-token-retry-btn"
              >
                {t('errors.retryBtn')}
              </Button>
            }
            data-testid="assign-role-token-error-alert"
          />
        )}
        <Form<AssignRoleFormValues>
          form={assignForm}
          layout="vertical"
          className="mt-4"
          initialValues={{ type: 'AppRole', envs: [] }}
        >
          <Form.Item
            name="token"
            label={t('tokensAudit.consumers.fieldConsumerToken')}
            rules={[{ required: !assignTargetConsumer }]}
          >
            <AutoComplete
              options={consumerTokenOptions}
              disabled={assignTokenLoading}
              filterOption={(input, option) =>
                (option?.label ?? '').toLowerCase().includes(input.toLowerCase()) ||
                (option?.value ?? '').toLowerCase().includes(input.toLowerCase())
              }
              placeholder={
                assignTokenLoading
                  ? t('common.loading')
                  : t('tokensAudit.consumers.fieldConsumerTokenPlaceholder')
              }
              data-testid="assign-role-token-input"
            />
          </Form.Item>

          <Form.Item
            name="type"
            label={t('tokensAudit.consumers.fieldRoleType')}
            rules={[{ required: true }]}
          >
            <Radio.Group optionType="button" buttonStyle="solid" data-testid="assign-role-type">
              <Radio.Button value="AppRole" data-testid="assign-role-type-app">
                {t('tokensAudit.consumers.roleTypeApp')}
              </Radio.Button>
              <Radio.Button value="NamespaceRole" data-testid="assign-role-type-namespace">
                {t('tokensAudit.consumers.roleTypeNamespace')}
              </Radio.Button>
            </Radio.Group>
          </Form.Item>

          <Form.Item
            name="appId"
            label={t('tokensAudit.consumers.fieldTargetAppId')}
            rules={[{ required: true }]}
          >
            <AutoComplete
              options={appIdOptions}
              filterOption={(input, option) =>
                (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
              }
              placeholder={t('tokensAudit.consumers.fieldTargetAppIdPlaceholder')}
              data-testid="assign-role-appid-input"
            />
          </Form.Item>

          {assignRoleType === 'NamespaceRole' && (
            <>
              <Form.Item
                name="namespaceName"
                label={t('tokensAudit.consumers.fieldNamespaceName')}
                rules={[{ required: true }]}
              >
                <Input
                  placeholder={t('tokensAudit.consumers.fieldNamespaceNamePlaceholder')}
                  data-testid="assign-role-namespace-input"
                />
              </Form.Item>

              <Form.Item name="envs" label={t('tokensAudit.consumers.fieldEnvs')}>
                <Select
                  mode="multiple"
                  allowClear
                  placeholder={t('tokensAudit.consumers.fieldEnvsPlaceholder')}
                  options={allEnvs.map((env) => ({ value: env, label: env }))}
                  data-testid="assign-role-envs-select"
                />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>

      {/* View & Revoke Consumer Roles Modal */}
      <Modal
        open={Boolean(rolesConsumer)}
        title={
          rolesConsumer
            ? t('tokensAudit.consumers.rolesModalTitle', {
                name: rolesConsumer.name,
                appId: rolesConsumer.appId,
              })
            : ''
        }
        onCancel={() => setRolesConsumer(null)}
        destroyOnHidden
        width={760}
        footer={[
          <Button
            key="assign"
            type="primary"
            icon={<KeyOutlined />}
            onClick={() => {
              openAssignModal(rolesConsumer);
            }}
            data-testid="roles-modal-assign-btn"
          >
            {t('tokensAudit.consumers.assignRoleBtn')}
          </Button>,
          <Button key="close" onClick={() => setRolesConsumer(null)}>
            {t('common.close')}
          </Button>,
        ]}
        data-testid="consumer-roles-modal"
      >
        <Table<OpenConsumerRoleDTO>
          className="mt-3"
          rowKey={(r, idx) =>
            `${r.type}::${r.appId}::${r.namespaceName ?? ''}::${r.env ?? ''}::${idx}`
          }
          loading={rolesLoading}
          columns={roleColumns}
          dataSource={consumerRoles}
          size="small"
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('tokensAudit.consumers.rolesEmpty')}
              />
            ),
          }}
        />
      </Modal>

      {/* Lookup Token by AppId Modal */}
      <Modal
        open={lookupOpen}
        title={t('tokensAudit.consumers.lookupModalTitle')}
        onCancel={() => setLookupOpen(false)}
        footer={null}
        destroyOnHidden
        width={520}
        data-testid="lookup-consumer-token-modal"
      >
        <div className="flex flex-col gap-4 mt-3">
          <Space.Compact style={{ width: '100%' }}>
            <Input
              placeholder={t('tokensAudit.consumers.lookupAppIdPlaceholder')}
              value={lookupAppId}
              onChange={(e) => setLookupAppId(e.target.value)}
              onPressEnter={() => {
                if (lookupAppId.trim()) lookupMutation.mutate(lookupAppId);
              }}
              data-testid="lookup-appid-input"
            />
            <Button
              type="primary"
              loading={lookupMutation.isPending}
              disabled={!lookupAppId.trim()}
              onClick={() => lookupMutation.mutate(lookupAppId)}
              data-testid="lookup-submit-btn"
            >
              {t('common.search')}
            </Button>
          </Space.Compact>

          {lookupResult === null && (
            <Alert type="info" showIcon title={t('tokensAudit.consumers.lookupNotFound')} />
          )}

          {lookupResult && (
            <Descriptions
              bordered
              size="small"
              column={1}
              title={t('tokensAudit.consumers.lookupFoundTitle')}
            >
              <Descriptions.Item label={t('tokensAudit.consumers.colToken')}>
                <div className="flex items-center justify-between gap-2">
                  <code className="apollo-mono text-xs break-all" data-testid="lookup-token-value">
                    {lookupResult.token}
                  </code>
                  <Button
                    size="small"
                    icon={copiedId === 'lookup' ? <CheckOutlined /> : <CopyOutlined />}
                    onClick={() => void handleCopy(lookupResult.token, 'lookup')}
                  >
                    {t('common.copy')}
                  </Button>
                </div>
              </Descriptions.Item>
              <Descriptions.Item label={t('tokensAudit.consumers.fieldExpires')}>
                <span className="apollo-mono text-xs">
                  {lookupResult.expires
                    ? dayjs(lookupResult.expires).format('YYYY-MM-DD HH:mm:ss')
                    : t('tokensAudit.common.none')}
                </span>
              </Descriptions.Item>
              <Descriptions.Item label={t('tokensAudit.consumers.colCapabilities')}>
                <span className="apollo-mono text-xs">
                  {lookupResult.rateLimit && lookupResult.rateLimit > 0
                    ? t('tokensAudit.consumers.rateLimitValue', { limit: lookupResult.rateLimit })
                    : t('tokensAudit.common.unlimited')}
                </span>
              </Descriptions.Item>
            </Descriptions>
          )}
        </div>
      </Modal>
    </div>
  );
}

export default OpenApiConsumersPage;
