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
  CloudUploadOutlined,
  DeleteOutlined,
  KeyOutlined,
  LockOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SettingOutlined,
  TeamOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Empty,
  Form,
  Input,
  Popconfirm,
  Result,
  Segmented,
  Select,
  Skeleton,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { fetchAppDetail, fetchOrganizations } from '@/api/apps';
import {
  checkAppPermission,
  checkCreateApplicationPermission,
  checkRootPermission,
  fetchCurrentUser,
} from '@/api/auth';
import { ApiError } from '@/api/client';
import { fetchEnvClusterInfo, fetchEnvs } from '@/api/config';
import {
  assignAppMaster,
  assignClusterRole,
  assignEnvNamespaceRole,
  assignNamespaceRole,
  type ClusterRoleType,
  createAppInEnv,
  fetchAppNamespaces,
  fetchAppRoleUsers,
  fetchClusterRoleUsers,
  fetchEnvNamespaceRoleUsers,
  fetchManageAppMasterEnabled,
  fetchMissEnvs,
  fetchNamespaceRoleUsers,
  initClusterRoles,
  initNamespaceRoles,
  type NamespaceRoleType,
  type OpenAppUpdatePayload,
  removeAppMaster,
  removeClusterRole,
  removeEnvNamespaceRole,
  removeNamespaceRole,
  searchGovernanceUsers,
  updateApp,
} from '@/api/governance';
import { fetchNamespacesMeta } from '@/api/phase2';
import { invalidateAppMetadata, invalidateAppTopology, queryKeys } from '@/api/queryKeys';
import type { OpenAppDTO, OpenUserInfoDTO } from '@/api/types';

const GLOBAL_ENV_VALUE = '__GLOBAL__';

export interface AppManagePageProps {
  currentUser?: OpenUserInfoDTO;
}

interface AppSettingsFormValues {
  name: string;
  orgId: string;
  ownerName: string;
  ownerEmail?: string;
}

function useDebouncedValue(value: string, delayMs = 250): string {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

function formatUserOptionLabel(user: OpenUserInfoDTO): string {
  const parts = [user.userId];
  if (user.name && user.name !== user.userId) {
    parts.push(user.name);
  }
  if (user.email) {
    parts.push(user.email);
  }
  return parts.join(' | ');
}

interface UserSearchSelectProps {
  value?: string;
  onChange?: (userId: string | undefined, user?: OpenUserInfoDTO) => void;
  placeholder?: string;
  disabled?: boolean;
  excludeUserIds?: Set<string>;
  extraUsers?: OpenUserInfoDTO[];
  style?: React.CSSProperties;
  testId?: string;
}

function UserSearchSelect({
  value,
  onChange,
  placeholder,
  disabled,
  excludeUserIds,
  extraUsers = [],
  style,
  testId,
}: UserSearchSelectProps) {
  const { t } = useTranslation();
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebouncedValue(keyword, 250);

  const { data: users = [], isFetching } = useQuery({
    queryKey: ['governance-user-search', debouncedKeyword],
    queryFn: () => searchGovernanceUsers(debouncedKeyword.trim(), 50),
    enabled: !disabled,
  });

  const userMap = useMemo(() => {
    const map = new Map<string, OpenUserInfoDTO>();
    for (const u of extraUsers) {
      if (u?.userId) map.set(u.userId, u);
    }
    for (const u of users) {
      if (u?.userId) map.set(u.userId, u);
    }
    return map;
  }, [extraUsers, users]);

  const options = useMemo(
    () =>
      Array.from(userMap.values()).map((u) => ({
        value: u.userId,
        label: formatUserOptionLabel(u),
        disabled: excludeUserIds?.has(u.userId) ?? false,
      })),
    [userMap, excludeUserIds],
  );

  return (
    <Select<string>
      showSearch
      allowClear
      disabled={disabled}
      value={value}
      placeholder={placeholder || t('governance.userSearchPlaceholder')}
      filterOption={false}
      onSearch={setKeyword}
      onChange={(next) => onChange?.(next, next ? userMap.get(next) : undefined)}
      notFoundContent={
        isFetching ? (
          <Spin size="small" />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('governance.noUsersFound')} />
        )
      }
      options={options}
      style={style}
      data-testid={testId}
    />
  );
}

// ============================================================================
// Tab 1: App Settings & Create Missing Envs
// ============================================================================

function AppSettingsTab({
  appId,
  appDetail,
  appDetailError,
  operator,
  canEditApp,
  canCreateMissingEnv,
}: {
  appId: string;
  appDetail?: OpenAppDTO;
  appDetailError: boolean;
  operator: string;
  canEditApp: boolean;
  canCreateMissingEnv: boolean;
}) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<AppSettingsFormValues>();

  const {
    data: organizations = [],
    isLoading: orgsLoading,
    isError: orgsError,
    error: orgsErrObj,
    refetch: refetchOrganizations,
  } = useQuery({
    queryKey: queryKeys.organizations(),
    queryFn: fetchOrganizations,
  });

  const canSaveAppSettings = canEditApp && Boolean(appDetail) && !appDetailError && !orgsError;

  const {
    data: missEnvsRaw = [],
    isLoading: missEnvsLoading,
    isError: missEnvsError,
    error: missEnvsErrObj,
    refetch: refetchMissEnvs,
  } = useQuery({
    queryKey: queryKeys.missEnvs(appId),
    queryFn: () => fetchMissEnvs(appId),
    enabled: Boolean(appId),
  });

  useEffect(() => {
    if (!appDetail) return;
    form.setFieldsValue({
      name: appDetail.name,
      orgId: appDetail.orgId,
      ownerName: appDetail.ownerName,
      ownerEmail: appDetail.ownerEmail ?? '',
    });
  }, [appDetail, form]);

  const ownerExtraUsers = useMemo<OpenUserInfoDTO[]>(() => {
    if (!appDetail?.ownerName) return [];
    return [
      {
        userId: appDetail.ownerName,
        name: appDetail.ownerDisplayName || appDetail.ownerName,
        email: appDetail.ownerEmail || '',
      },
    ];
  }, [appDetail]);

  const orgOptions = useMemo(() => {
    const list = organizations.map((o) => ({
      value: o.orgId,
      label: `${o.orgName} (${o.orgId})`,
    }));
    if (appDetail?.orgId && !organizations.some((o) => o.orgId === appDetail.orgId)) {
      list.unshift({
        value: appDetail.orgId,
        label: `${appDetail.orgName || appDetail.orgId} (${appDetail.orgId})`,
      });
    }
    return list;
  }, [organizations, appDetail]);

  const updateMutation = useMutation({
    mutationFn: async (values: AppSettingsFormValues) => {
      if (!appDetail || appDetailError || orgsError) {
        throw new Error(t('errors.loadDataFailed'));
      }
      const org = organizations.find((o) => o.orgId === values.orgId);
      const payload: OpenAppUpdatePayload = {
        appId,
        name: values.name.trim(),
        orgId: org?.orgId ?? values.orgId,
        orgName: org?.orgName ?? appDetail.orgName ?? values.orgId,
        ownerName: values.ownerName.trim(),
        ownerEmail: values.ownerEmail?.trim() || undefined,
      };
      await updateApp(appId, payload, operator);
    },
    onSuccess: () => {
      message.success(t('governance.settings.updateSuccess'));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
    onSettled: () => {
      void invalidateAppMetadata(queryClient, appId);
    },
  });

  const missingEnvs = useMemo(
    () =>
      missEnvsRaw
        .filter((item) => item.code === 200 && Boolean(item.message))
        .map((item) => item.message),
    [missEnvsRaw],
  );

  const envWarnings = useMemo(
    () => missEnvsRaw.filter((item) => item.code !== 200 && Boolean(item.message)),
    [missEnvsRaw],
  );

  const buildCurrentAppPayload = (): OpenAppUpdatePayload => {
    const values = form.getFieldsValue();
    const orgId = values.orgId || appDetail?.orgId || '';
    const org = organizations.find((o) => o.orgId === orgId);
    return {
      appId,
      name: (values.name || appDetail?.name || appId).trim(),
      orgId,
      orgName: org?.orgName || appDetail?.orgName || orgId,
      ownerName: (values.ownerName || appDetail?.ownerName || operator).trim(),
      ownerEmail: (values.ownerEmail || appDetail?.ownerEmail || '').trim() || undefined,
    };
  };

  const createSingleMissingEnvMutation = useMutation({
    mutationFn: (env: string) => createAppInEnv(env, buildCurrentAppPayload(), operator),
    onSuccess: (_, env) => {
      message.success(t('governance.settings.createEnvSuccess', { env }));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
    onSettled: () => {
      void invalidateAppTopology(queryClient, { appId });
    },
  });

  const createAllMissingEnvsMutation = useMutation({
    mutationFn: async (envsToCreate: string[]) => {
      const payload = buildCurrentAppPayload();
      let createdCount = 0;
      for (const env of envsToCreate) {
        await createAppInEnv(env, payload, operator);
        createdCount += 1;
      }
      return createdCount;
    },
    onSuccess: (createdCount) => {
      message.success(t('governance.settings.createAllEnvSuccess', { count: createdCount }));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
    onSettled: () => {
      void invalidateAppTopology(queryClient, { appId });
    },
  });

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {!canEditApp && (
        <Alert
          type="info"
          showIcon
          title={t('governance.noPermissionSettingsNotice')}
          data-testid="app-settings-readonly-alert"
        />
      )}

      {orgsError && (
        <Alert
          type="error"
          showIcon
          title={t('errors.loadDataFailed')}
          description={orgsErrObj instanceof Error ? orgsErrObj.message : t('errors.requestFailed')}
          action={
            <Button size="small" onClick={() => void refetchOrganizations()}>
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="app-settings-orgs-error-alert"
        />
      )}

      <Card
        title={
          <Space>
            <SettingOutlined style={{ color: token.colorPrimary }} />
            <span>{t('governance.settings.basicInfoTitle')}</span>
          </Space>
        }
        data-testid="app-settings-card"
      >
        <Form
          form={form}
          layout="vertical"
          disabled={!canEditApp}
          style={{ maxWidth: 640 }}
          onFinish={(values) => updateMutation.mutate(values)}
          data-testid="app-settings-form"
        >
          <Form.Item label={t('governance.settings.appIdLabel')}>
            <Input
              value={appId}
              disabled
              className="apollo-mono"
              data-testid="app-settings-appid"
            />
          </Form.Item>

          <Form.Item
            name="name"
            label={t('governance.settings.appNameLabel')}
            rules={[
              { required: true, message: t('governance.settings.appNameRequired') },
              { max: 64 },
            ]}
          >
            <Input
              placeholder={t('governance.settings.appNamePlaceholder')}
              data-testid="app-settings-name-input"
            />
          </Form.Item>

          <Form.Item
            name="orgId"
            label={t('governance.departmentLabel')}
            rules={[{ required: true, message: t('governance.settings.departmentRequired') }]}
          >
            <Select
              showSearch
              loading={orgsLoading}
              optionFilterProp="label"
              options={orgOptions}
              data-testid="app-settings-org-select"
            />
          </Form.Item>

          <Form.Item
            name="ownerName"
            label={t('governance.ownerLabel')}
            rules={[{ required: true, message: t('governance.settings.ownerRequired') }]}
          >
            <UserSearchSelect
              disabled={!canEditApp}
              extraUsers={ownerExtraUsers}
              onChange={(userId, user) => {
                form.setFieldValue('ownerName', userId ?? '');
                if (user?.email) {
                  form.setFieldValue('ownerEmail', user.email);
                }
              }}
              testId="app-settings-owner-select"
            />
          </Form.Item>

          <Form.Item name="ownerEmail" label={t('governance.ownerEmailLabel')}>
            <Input
              placeholder={t('governance.ownerEmailPlaceholder')}
              data-testid="app-settings-owner-email-input"
            />
          </Form.Item>

          <Form.Item style={{ marginBottom: 0 }}>
            <Space>
              <Button
                type="primary"
                htmlType="submit"
                icon={<SaveOutlined />}
                loading={updateMutation.isPending}
                disabled={!canSaveAppSettings}
                data-testid="app-settings-save-btn"
              >
                {t('governance.settings.saveButton')}
              </Button>
              <Button
                disabled={!canEditApp}
                onClick={() => {
                  if (!appDetail) return;
                  form.setFieldsValue({
                    name: appDetail.name,
                    orgId: appDetail.orgId,
                    ownerName: appDetail.ownerName,
                    ownerEmail: appDetail.ownerEmail ?? '',
                  });
                }}
                data-testid="app-settings-reset-btn"
              >
                {t('governance.settings.resetButton')}
              </Button>
            </Space>
          </Form.Item>
        </Form>
      </Card>

      <Card
        title={
          <Space>
            <CloudUploadOutlined style={{ color: token.colorPrimary }} />
            <span>{t('governance.settings.missEnvsTitle')}</span>
          </Space>
        }
        extra={
          <Space>
            {missingEnvs.length > 1 && (
              <Button
                type="primary"
                size="small"
                icon={<ThunderboltOutlined />}
                loading={createAllMissingEnvsMutation.isPending}
                disabled={!canCreateMissingEnv || createSingleMissingEnvMutation.isPending}
                onClick={() => createAllMissingEnvsMutation.mutate(missingEnvs)}
                data-testid="create-all-miss-envs-btn"
              >
                {t('governance.settings.createAllMissingBtn', { count: missingEnvs.length })}
              </Button>
            )}
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={missEnvsLoading}
              onClick={() => void refetchMissEnvs()}
              data-testid="refresh-miss-envs-btn"
            >
              {t('common.refresh')}
            </Button>
          </Space>
        }
        data-testid="app-missing-envs-card"
      >
        <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
          {t('governance.settings.missEnvsSubtitle')}
        </Typography.Paragraph>

        {!canCreateMissingEnv && missingEnvs.length > 0 && (
          <Alert
            type="info"
            showIcon
            title={t('governance.settings.noCreateEnvPerm')}
            style={{ marginBottom: 12 }}
          />
        )}

        {missEnvsLoading ? (
          <Skeleton active paragraph={{ rows: 2 }} />
        ) : (
          <Space orientation="vertical" size="small" style={{ width: '100%' }}>
            {missEnvsError && (
              <Alert
                type="error"
                showIcon
                title={t('errors.loadDataFailed')}
                description={
                  missEnvsErrObj instanceof Error
                    ? missEnvsErrObj.message
                    : t('errors.requestFailed')
                }
                action={
                  <Button size="small" onClick={() => void refetchMissEnvs()}>
                    {t('errors.retryBtn')}
                  </Button>
                }
                data-testid="miss-envs-error-alert"
              />
            )}
            {missEnvsError && missEnvsRaw.length === 0 ? null : missingEnvs.length === 0 ? (
              <Alert
                type="success"
                showIcon
                icon={<CheckCircleOutlined />}
                title={t('governance.settings.missEnvsAllSynced')}
                data-testid="miss-envs-all-synced-alert"
              />
            ) : (
              <>
                <Alert
                  type="warning"
                  showIcon
                  title={t('governance.settings.missEnvsDetected', { count: missingEnvs.length })}
                />
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 12,
                    paddingTop: 8,
                  }}
                >
                  {missingEnvs.map((env) => (
                    <div
                      key={env}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 12px',
                        borderRadius: token.borderRadiusLG,
                        border: `1px solid ${token.colorBorderSecondary}`,
                        background: token.colorFillQuaternary,
                      }}
                    >
                      <Tag color="warning" className="apollo-mono" style={{ margin: 0 }}>
                        {env}
                      </Tag>
                      <Button
                        type="primary"
                        size="small"
                        icon={<PlusOutlined />}
                        disabled={!canCreateMissingEnv || createAllMissingEnvsMutation.isPending}
                        loading={
                          createSingleMissingEnvMutation.isPending &&
                          createSingleMissingEnvMutation.variables === env
                        }
                        onClick={() => createSingleMissingEnvMutation.mutate(env)}
                        data-testid={`create-miss-env-${env}`}
                      >
                        {t('governance.settings.createInEnvBtn', { env })}
                      </Button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {envWarnings.length > 0 && (
              <Alert
                type="warning"
                showIcon
                title={t('governance.settings.missEnvsWarningTitle')}
                description={
                  <Space orientation="vertical" size={4}>
                    {envWarnings.map((w) => (
                      <Typography.Text key={`${w.code}-${w.message}`} type="secondary">
                        [{w.code}] {w.message}
                      </Typography.Text>
                    ))}
                  </Space>
                }
                data-testid="miss-envs-warning-alert"
              />
            )}
          </Space>
        )}
      </Card>
    </Space>
  );
}

// ============================================================================
// Tab 2: App Masters
// ============================================================================

function AppMastersTab({
  appId,
  operator,
  isSuperAdmin,
  hasAssignRole,
  hasManageAppMaster,
  isManageAppMasterLimitEnabled,
}: {
  appId: string;
  operator: string;
  isSuperAdmin: boolean;
  hasAssignRole: boolean;
  hasManageAppMaster: boolean;
  isManageAppMasterLimitEnabled: boolean;
}) {
  const { t } = useTranslation();
  const { message, modal } = AntdApp.useApp();
  const { token } = theme.useToken();
  const queryClient = useQueryClient();
  const [selectedUserId, setSelectedUserId] = useState<string | undefined>();

  const canModifyMasters = isManageAppMasterLimitEnabled
    ? hasManageAppMaster || isSuperAdmin
    : hasAssignRole || isSuperAdmin;

  const {
    data: appRoleData,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.appRoleUsers(appId),
    queryFn: () => fetchAppRoleUsers(appId),
    enabled: Boolean(appId),
    retry: false,
  });

  const masterUsers = appRoleData?.masterUsers ?? [];
  const masterUserIdSet = useMemo(() => new Set(masterUsers.map((u) => u.userId)), [masterUsers]);
  const isLastMaster = masterUsers.length <= 1;

  const assignMutation = useMutation({
    mutationFn: (userId: string) => assignAppMaster(appId, userId, operator),
    onSuccess: (_, userId) => {
      message.success(t('governance.masters.assignSuccess', { userId }));
      setSelectedUserId(undefined);
      void queryClient.invalidateQueries({ queryKey: queryKeys.appRoleUsers(appId) });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const removeMutation = useMutation({
    mutationFn: (userId: string) => removeAppMaster(appId, userId, operator),
    onSuccess: (_, userId) => {
      message.success(t('governance.masters.removeSuccess', { userId }));
      void queryClient.invalidateQueries({ queryKey: queryKeys.appRoleUsers(appId) });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const handleAssign = () => {
    if (!selectedUserId) return;
    if (masterUserIdSet.has(selectedUserId)) {
      message.warning(t('governance.masters.alreadyAssigned'));
      return;
    }
    assignMutation.mutate(selectedUserId);
  };

  const handleBlockedLastMasterRemove = (userId: string) => {
    modal.warning({
      title: t('governance.masters.lastMasterWarningTitle'),
      content: t('governance.masters.lastMasterWarningContent', { userId }),
    });
  };

  if (error instanceof ApiError && error.status === 403) {
    return (
      <Card data-testid="app-masters-forbidden">
        <Result
          icon={<LockOutlined />}
          title={t('governance.noPermissionTitle')}
          subTitle={t('governance.noPermissionMastersReadDesc')}
        />
      </Card>
    );
  }

  const columns: ColumnsType<OpenUserInfoDTO> = [
    {
      title: t('governance.masters.colUserId'),
      dataIndex: 'userId',
      key: 'userId',
      render: (uid: string) => (
        <Space size={6}>
          <Typography.Text strong className="apollo-mono">
            {uid}
          </Typography.Text>
          {uid === operator && <Tag color="blue">You</Tag>}
        </Space>
      ),
    },
    {
      title: t('governance.masters.colName'),
      dataIndex: 'name',
      key: 'name',
      render: (name: string) => name || '—',
    },
    {
      title: t('governance.masters.colEmail'),
      dataIndex: 'email',
      key: 'email',
      render: (email: string) => email || '—',
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 140,
      render: (_, user) => {
        if (!canModifyMasters) {
          return (
            <Button
              size="small"
              danger
              disabled
              icon={<DeleteOutlined />}
              data-testid={`remove-master-${user.userId}`}
            >
              {t('governance.masters.removeBtn')}
            </Button>
          );
        }

        if (isLastMaster) {
          return (
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              onClick={() => handleBlockedLastMasterRemove(user.userId)}
              data-testid={`remove-master-${user.userId}`}
            >
              {t('governance.masters.removeBtn')}
            </Button>
          );
        }

        return (
          <Popconfirm
            title={t('governance.masters.removeConfirmTitle')}
            description={t('governance.masters.removeConfirmDesc', { userId: user.userId })}
            okText={t('common.confirm')}
            cancelText={t('common.cancel')}
            okButtonProps={{ danger: true }}
            onConfirm={() => removeMutation.mutate(user.userId)}
          >
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              loading={removeMutation.isPending && removeMutation.variables === user.userId}
              data-testid={`remove-master-${user.userId}`}
            >
              {t('governance.masters.removeBtn')}
            </Button>
          </Popconfirm>
        );
      },
    },
  ];

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {isManageAppMasterLimitEnabled && (
        <Alert
          type={canModifyMasters ? 'info' : 'warning'}
          showIcon
          title={t('governance.masters.manageLimitEnabledTitle')}
          description={
            canModifyMasters
              ? t('governance.masters.manageLimitEnabledDesc')
              : t('governance.masters.manageLimitNoPermDesc')
          }
          data-testid="manage-app-master-limit-alert"
        />
      )}

      {!isLoading && isLastMaster && masterUsers.length === 1 && (
        <Alert
          type="info"
          showIcon
          title={t('governance.masters.lastMasterBanner')}
          data-testid="last-master-protection-alert"
        />
      )}

      <Card
        title={
          <Space>
            <TeamOutlined style={{ color: token.colorPrimary }} />
            <span>{t('governance.masters.title')}</span>
            <Tag color="blue" style={{ margin: 0 }}>
              {masterUsers.length}
            </Tag>
          </Space>
        }
        extra={
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={isLoading}
            onClick={() => void refetch()}
            data-testid="refresh-masters-btn"
          >
            {t('common.refresh')}
          </Button>
        }
        data-testid="app-masters-card"
      >
        <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
          {t('governance.masters.subtitle')}
        </Typography.Paragraph>

        <Space wrap style={{ marginBottom: 16 }}>
          <UserSearchSelect
            value={selectedUserId}
            onChange={(uid) => setSelectedUserId(uid)}
            placeholder={t('governance.masters.assignPlaceholder')}
            disabled={!canModifyMasters}
            excludeUserIds={masterUserIdSet}
            style={{ width: 360, maxWidth: '100%' }}
            testId="assign-master-user-select"
          />
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!canModifyMasters || !selectedUserId}
            loading={assignMutation.isPending}
            onClick={handleAssign}
            data-testid="assign-master-btn"
          >
            {t('governance.masters.assignButton')}
          </Button>
        </Space>

        <Table<OpenUserInfoDTO>
          rowKey="userId"
          loading={isLoading}
          columns={columns}
          dataSource={masterUsers}
          size="middle"
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('governance.masters.emptyMasters')}
              />
            ),
          }}
          data-testid="app-masters-table"
        />
      </Card>
    </Space>
  );
}

// ============================================================================
// Tab 3: Namespace & Cluster Permissions
// ============================================================================

interface RolePanelCardProps {
  title: string;
  description: string;
  roleTag: string;
  users: OpenUserInfoDTO[];
  loading: boolean;
  assignPending: boolean;
  removingUserId?: string;
  onAssign: (userId: string) => void;
  onRemove: (userId: string) => void;
  selectTestId: string;
  assignBtnTestId: string;
  removeTestIdPrefix: string;
  cardTestId: string;
}

function RolePanelCard({
  title,
  description,
  roleTag,
  users,
  loading,
  assignPending,
  removingUserId,
  onAssign,
  onRemove,
  selectTestId,
  assignBtnTestId,
  removeTestIdPrefix,
  cardTestId,
}: RolePanelCardProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const [selectedUserId, setSelectedUserId] = useState<string | undefined>();

  const existingIds = useMemo(() => new Set(users.map((u) => u.userId)), [users]);

  const handleAssignClick = () => {
    if (!selectedUserId) return;
    if (existingIds.has(selectedUserId)) {
      message.warning(t('governance.permissions.alreadyHasRole'));
      return;
    }
    onAssign(selectedUserId);
    setSelectedUserId(undefined);
  };

  const columns: ColumnsType<OpenUserInfoDTO> = [
    {
      title: t('governance.masters.colUserId'),
      dataIndex: 'userId',
      key: 'userId',
      render: (uid: string) => (
        <Typography.Text strong className="apollo-mono">
          {uid}
        </Typography.Text>
      ),
    },
    {
      title: t('governance.masters.colName'),
      dataIndex: 'name',
      key: 'name',
      render: (name: string) => name || '—',
    },
    {
      title: t('governance.masters.colEmail'),
      dataIndex: 'email',
      key: 'email',
      render: (email: string) => email || '—',
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 110,
      render: (_, user) => (
        <Popconfirm
          title={t('governance.permissions.removeConfirmTitle')}
          description={t('governance.permissions.removeConfirmDesc', {
            role: roleTag,
            userId: user.userId,
          })}
          okText={t('common.confirm')}
          cancelText={t('common.cancel')}
          okButtonProps={{ danger: true }}
          onConfirm={() => onRemove(user.userId)}
        >
          <Button
            size="small"
            danger
            icon={<DeleteOutlined />}
            loading={removingUserId === user.userId}
            data-testid={`${removeTestIdPrefix}-${user.userId}`}
          >
            {t('governance.masters.removeBtn')}
          </Button>
        </Popconfirm>
      ),
    },
  ];

  return (
    <Card
      title={
        <Space>
          <span>{title}</span>
          <Tag color="blue" style={{ margin: 0 }}>
            {users.length}
          </Tag>
        </Space>
      }
      data-testid={cardTestId}
    >
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        {description}
      </Typography.Paragraph>

      <Space wrap style={{ marginBottom: 16 }}>
        <UserSearchSelect
          value={selectedUserId}
          onChange={(uid) => setSelectedUserId(uid)}
          excludeUserIds={existingIds}
          style={{ width: 320, maxWidth: '100%' }}
          testId={selectTestId}
        />
        <Button
          type="primary"
          icon={<PlusOutlined />}
          disabled={!selectedUserId}
          loading={assignPending}
          onClick={handleAssignClick}
          data-testid={assignBtnTestId}
        >
          {t('governance.permissions.assignUserBtn')}
        </Button>
      </Space>

      <Table<OpenUserInfoDTO>
        rowKey="userId"
        loading={loading}
        columns={columns}
        dataSource={users}
        size="small"
        pagination={false}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t('governance.permissions.emptyRoleUsers')}
            />
          ),
        }}
      />
    </Card>
  );
}

function NamespaceClusterPermissionsTab({
  appId,
  operator,
  hasAssignRolePermission,
  permLoading,
  initialEnv,
  initialCluster,
  initialNamespace,
  initialScope,
}: {
  appId: string;
  operator: string;
  hasAssignRolePermission: boolean;
  permLoading: boolean;
  initialEnv?: string;
  initialCluster?: string;
  initialNamespace?: string;
  initialScope?: 'namespace' | 'cluster';
}) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const queryClient = useQueryClient();

  const [scopeMode, setScopeMode] = useState<'namespace' | 'cluster'>(
    initialScope === 'cluster' ? 'cluster' : 'namespace',
  );
  const [selectedEnv, setSelectedEnv] = useState<string>(initialEnv || GLOBAL_ENV_VALUE);
  const [selectedNamespace, setSelectedNamespace] = useState<string>(
    initialNamespace || 'application',
  );
  const [selectedClusterEnv, setSelectedClusterEnv] = useState<string>(initialEnv || '');
  const [selectedCluster, setSelectedCluster] = useState<string>(initialCluster || '');

  useEffect(() => {
    if (initialScope === 'cluster' || initialScope === 'namespace') {
      setScopeMode(initialScope);
    }
  }, [initialScope]);

  useEffect(() => {
    if (initialEnv) {
      setSelectedEnv(initialEnv);
      setSelectedClusterEnv(initialEnv);
    }
  }, [initialEnv]);

  useEffect(() => {
    if (initialCluster) {
      setSelectedCluster(initialCluster);
    }
  }, [initialCluster]);

  useEffect(() => {
    if (initialNamespace) {
      setSelectedNamespace(initialNamespace);
    }
  }, [initialNamespace]);

  const {
    data: envClusters = [],
    isLoading: envClustersLoading,
    isPending: envClustersPending,
    isFetching: envClustersFetching,
    isError: envClustersError,
    error: envClustersErrObj,
    refetch: refetchEnvClusters,
  } = useQuery({
    queryKey: queryKeys.envClusterInfo(appId),
    queryFn: () => fetchEnvClusterInfo(appId),
    enabled: Boolean(appId && hasAssignRolePermission),
  });

  const { data: allEnvs = [] } = useQuery({
    queryKey: queryKeys.envs(),
    queryFn: fetchEnvs,
    enabled: Boolean(hasAssignRolePermission),
  });

  const {
    data: appNamespaces = [],
    isLoading: appNamespacesLoading,
    isPending: appNamespacesPending,
    isFetching: appNamespacesFetching,
    isError: appNamespacesError,
    error: appNamespacesErrObj,
    refetch: refetchAppNamespaces,
  } = useQuery({
    queryKey: queryKeys.appNamespaces(appId),
    queryFn: () => fetchAppNamespaces(appId),
    enabled: Boolean(appId && hasAssignRolePermission),
  });

  const activeEnvEntries = useMemo(
    () => envClusters.filter((ec) => ec.code === 200),
    [envClusters],
  );
  const unhealthyEnvEntries = useMemo(
    () => envClusters.filter((ec) => ec.code !== 200),
    [envClusters],
  );
  const relevantUnhealthyEnvs = useMemo(
    () =>
      selectedEnv === GLOBAL_ENV_VALUE
        ? unhealthyEnvEntries
        : unhealthyEnvEntries.filter((ec) => ec.env === selectedEnv),
    [unhealthyEnvEntries, selectedEnv],
  );
  const selectedClusterEnvOutage = useMemo(
    () => unhealthyEnvEntries.find((ec) => ec.env === selectedClusterEnv),
    [unhealthyEnvEntries, selectedClusterEnv],
  );

  const envList = useMemo(() => {
    const set = new Set<string>();
    for (const ec of activeEnvEntries) {
      set.add(ec.env);
    }
    for (const ec of unhealthyEnvEntries) {
      set.add(ec.env);
    }
    for (const env of allEnvs) {
      set.add(env);
    }
    if (selectedEnv && selectedEnv !== GLOBAL_ENV_VALUE) {
      set.add(selectedEnv);
    }
    return Array.from(set);
  }, [activeEnvEntries, unhealthyEnvEntries, allEnvs, selectedEnv]);

  useEffect(() => {
    if (envClustersPending || envClustersFetching || envClustersError) return;
    if (selectedClusterEnvOutage) return;
    if (activeEnvEntries.length === 0) return;
    if (!selectedClusterEnv || !activeEnvEntries.some((e) => e.env === selectedClusterEnv)) {
      const firstEnv = activeEnvEntries[0];
      setSelectedClusterEnv(firstEnv.env);
      const defCluster =
        firstEnv.clusters?.find((c) => c.name === 'default')?.name ??
        firstEnv.clusters?.[0]?.name ??
        '';
      setSelectedCluster(defCluster);
    }
  }, [
    activeEnvEntries,
    selectedClusterEnv,
    selectedClusterEnvOutage,
    envClustersPending,
    envClustersFetching,
    envClustersError,
  ]);

  const clustersInSelectedEnv = useMemo(() => {
    const entry = activeEnvEntries.find((e) => e.env === selectedClusterEnv);
    return entry?.clusters ?? [];
  }, [activeEnvEntries, selectedClusterEnv]);

  useEffect(() => {
    if (envClustersPending || envClustersFetching || envClustersError) return;
    if (selectedClusterEnvOutage) return;
    if (clustersInSelectedEnv.length === 0) return;
    if (!clustersInSelectedEnv.some((c) => c.name === selectedCluster)) {
      const defCluster =
        clustersInSelectedEnv.find((c) => c.name === 'default')?.name ??
        clustersInSelectedEnv[0].name;
      setSelectedCluster(defCluster);
    }
  }, [
    clustersInSelectedEnv,
    selectedCluster,
    selectedClusterEnvOutage,
    envClustersPending,
    envClustersFetching,
    envClustersError,
  ]);

  const targetClusterPairs = useMemo(() => {
    const pairs: Array<{ env: string; cluster: string }> = [];
    const seen = new Set<string>();
    const addPair = (env: string, cluster: string) => {
      if (!env || !cluster) return;
      const key = `${env}::${cluster}`;
      if (!seen.has(key)) {
        seen.add(key);
        pairs.push({ env, cluster });
      }
    };

    const relevantEnvs =
      selectedEnv === GLOBAL_ENV_VALUE
        ? activeEnvEntries
        : activeEnvEntries.filter((ec) => ec.env === selectedEnv);

    for (const ec of relevantEnvs) {
      for (const c of ec.clusters ?? []) {
        addPair(ec.env, c.name);
      }
    }

    if (
      initialEnv &&
      initialCluster &&
      (selectedEnv === GLOBAL_ENV_VALUE || selectedEnv === initialEnv)
    ) {
      addPair(initialEnv, initialCluster);
    }

    return pairs;
  }, [activeEnvEntries, selectedEnv, initialEnv, initialCluster]);

  const clusterNamespaceQueries = useQueries({
    queries: targetClusterPairs.map(({ env, cluster }) => ({
      queryKey: queryKeys.nsMeta(env, appId, cluster),
      queryFn: () => fetchNamespacesMeta(env, appId, cluster),
      enabled: Boolean(hasAssignRolePermission && appId && env && cluster),
      retry: false,
    })),
  });

  const failedClusterQueries = targetClusterPairs
    .map((pair, idx) => ({ pair, query: clusterNamespaceQueries[idx] }))
    .filter((entry) => entry.query?.isError);
  const hasClusterReadError = failedClusterQueries.length > 0;
  const hasRelevantEnvOutage =
    scopeMode === 'cluster' ? Boolean(selectedClusterEnvOutage) : relevantUnhealthyEnvs.length > 0;
  const hasNamespaceListError =
    envClustersError || appNamespacesError || hasClusterReadError || hasRelevantEnvOutage;

  const namespacesPending =
    permLoading ||
    !hasAssignRolePermission ||
    envClustersPending ||
    envClustersFetching ||
    appNamespacesPending ||
    appNamespacesFetching ||
    clusterNamespaceQueries.some((q) => q.isPending || q.isFetching);

  const namespacesLoading =
    envClustersLoading || appNamespacesLoading || clusterNamespaceQueries.some((q) => q.isLoading);

  const namespaceOptions = useMemo(() => {
    const names = new Set<string>();
    for (const ns of appNamespaces) {
      if (ns.name) names.add(ns.name);
    }
    for (const query of clusterNamespaceQueries) {
      for (const ns of query.data ?? []) {
        if (ns.namespaceName) names.add(ns.namespaceName);
      }
    }
    if ((namespacesPending || hasNamespaceListError) && selectedNamespace) {
      names.add(selectedNamespace);
    }
    if (names.size === 0) {
      names.add('application');
    }
    return Array.from(names)
      .sort((a, b) => (a === 'application' ? -1 : b === 'application' ? 1 : a.localeCompare(b)))
      .map((name) => ({ value: name, label: name }));
  }, [
    appNamespaces,
    clusterNamespaceQueries,
    namespacesPending,
    hasNamespaceListError,
    selectedNamespace,
  ]);

  useEffect(() => {
    // Fail-closed: NEVER reset selectedNamespace while queries are pending or any cluster failed!
    if (namespacesPending || hasNamespaceListError) return;
    if (
      namespaceOptions.length > 0 &&
      !namespaceOptions.some((opt) => opt.value === selectedNamespace)
    ) {
      setSelectedNamespace(namespaceOptions[0].value);
    }
  }, [namespaceOptions, selectedNamespace, namespacesPending, hasNamespaceListError]);

  // Queries for Role Users (ONLY enabled when hasAssignRolePermission === true!)
  const isGlobalNs = scopeMode === 'namespace' && selectedEnv === GLOBAL_ENV_VALUE;
  const isEnvNs = scopeMode === 'namespace' && selectedEnv !== GLOBAL_ENV_VALUE;
  const isClusterScope = scopeMode === 'cluster';

  const globalNsRolesQuery = useQuery({
    queryKey: queryKeys.nsRoleUsers(appId, selectedNamespace),
    queryFn: () => fetchNamespaceRoleUsers(appId, selectedNamespace),
    enabled: Boolean(hasAssignRolePermission && isGlobalNs && appId && selectedNamespace),
    retry: false,
  });

  const envNsRolesQuery = useQuery({
    queryKey: queryKeys.envNsRoleUsers(appId, selectedEnv, selectedNamespace),
    queryFn: () => fetchEnvNamespaceRoleUsers(appId, selectedEnv, selectedNamespace),
    enabled: Boolean(
      hasAssignRolePermission && isEnvNs && appId && selectedEnv && selectedNamespace,
    ),
    retry: false,
  });

  const clusterRolesQuery = useQuery({
    queryKey: queryKeys.clusterRoleUsers(appId, selectedClusterEnv, selectedCluster),
    queryFn: () => fetchClusterRoleUsers(appId, selectedClusterEnv, selectedCluster),
    enabled: Boolean(
      hasAssignRolePermission && isClusterScope && appId && selectedClusterEnv && selectedCluster,
    ),
    retry: false,
  });

  const invalidateCurrentRoleQuery = () => {
    if (isGlobalNs) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.nsRoleUsers(appId, selectedNamespace),
      });
    } else if (isEnvNs) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.envNsRoleUsers(appId, selectedEnv, selectedNamespace),
      });
    } else {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.clusterRoleUsers(appId, selectedClusterEnv, selectedCluster),
      });
    }
  };

  // Init Mutations
  const initNsMutation = useMutation({
    mutationFn: () => initNamespaceRoles(appId, selectedNamespace, operator),
    onSuccess: () => {
      message.success(t('governance.permissions.initRolesSuccess'));
      void queryClient.invalidateQueries({
        queryKey: queryKeys.nsRoleUsers(appId, selectedNamespace),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.envNsRoleUsers(appId, selectedEnv, selectedNamespace),
      });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const initClusterMutation = useMutation({
    mutationFn: () => initClusterRoles(appId, selectedClusterEnv, selectedCluster, operator),
    onSuccess: () => {
      message.success(t('governance.permissions.initRolesSuccess'));
      void queryClient.invalidateQueries({
        queryKey: queryKeys.clusterRoleUsers(appId, selectedClusterEnv, selectedCluster),
      });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  // Assign & Remove Mutations (Namespace)
  const assignNsMutation = useMutation({
    mutationFn: (vars: { roleType: NamespaceRoleType; userId: string }) => {
      if (selectedEnv === GLOBAL_ENV_VALUE) {
        return assignNamespaceRole({
          appId,
          namespaceName: selectedNamespace,
          roleType: vars.roleType,
          userId: vars.userId,
          operator,
        });
      }
      return assignEnvNamespaceRole({
        appId,
        env: selectedEnv,
        namespaceName: selectedNamespace,
        roleType: vars.roleType,
        userId: vars.userId,
        operator,
      });
    },
    onSuccess: (_, vars) => {
      message.success(
        t('governance.permissions.assignSuccess', { role: vars.roleType, userId: vars.userId }),
      );
      invalidateCurrentRoleQuery();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const removeNsMutation = useMutation({
    mutationFn: (vars: { roleType: NamespaceRoleType; userId: string }) => {
      if (selectedEnv === GLOBAL_ENV_VALUE) {
        return removeNamespaceRole({
          appId,
          namespaceName: selectedNamespace,
          roleType: vars.roleType,
          userId: vars.userId,
          operator,
        });
      }
      return removeEnvNamespaceRole({
        appId,
        env: selectedEnv,
        namespaceName: selectedNamespace,
        roleType: vars.roleType,
        userId: vars.userId,
        operator,
      });
    },
    onSuccess: (_, vars) => {
      message.success(
        t('governance.permissions.removeSuccess', { role: vars.roleType, userId: vars.userId }),
      );
      invalidateCurrentRoleQuery();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  // Assign & Remove Mutations (Cluster)
  const assignClusterMutation = useMutation({
    mutationFn: (vars: { roleType: ClusterRoleType; userId: string }) =>
      assignClusterRole({
        appId,
        env: selectedClusterEnv,
        clusterName: selectedCluster,
        roleType: vars.roleType,
        userId: vars.userId,
        operator,
      }),
    onSuccess: (_, vars) => {
      message.success(
        t('governance.permissions.assignSuccess', { role: vars.roleType, userId: vars.userId }),
      );
      invalidateCurrentRoleQuery();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const removeClusterMutation = useMutation({
    mutationFn: (vars: { roleType: ClusterRoleType; userId: string }) =>
      removeClusterRole({
        appId,
        env: selectedClusterEnv,
        clusterName: selectedCluster,
        roleType: vars.roleType,
        userId: vars.userId,
        operator,
      }),
    onSuccess: (_, vars) => {
      message.success(
        t('governance.permissions.removeSuccess', { role: vars.roleType, userId: vars.userId }),
      );
      invalidateCurrentRoleQuery();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  if (permLoading) {
    return (
      <Card>
        <Skeleton active paragraph={{ rows: 5 }} />
      </Card>
    );
  }

  if (!hasAssignRolePermission) {
    return (
      <Card data-testid="permissions-no-permission">
        <Result
          icon={<LockOutlined />}
          title={t('governance.noPermissionTitle')}
          subTitle={t('governance.noPermissionAssignDesc')}
        />
      </Card>
    );
  }

  const activeQuery = isGlobalNs
    ? globalNsRolesQuery
    : isEnvNs
      ? envNsRolesQuery
      : clusterRolesQuery;

  const modifyUsers = activeQuery.data?.modifyRoleUsers ?? [];
  const releaseUsers = activeQuery.data?.releaseRoleUsers ?? [];

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Card data-testid="permissions-scope-card">
        <Space wrap size="middle" align="center" style={{ width: '100%' }}>
          <Space size="small">
            <Typography.Text type="secondary">
              {t('governance.permissions.scopeModeLabel')}:
            </Typography.Text>
            <Segmented<'namespace' | 'cluster'>
              value={scopeMode}
              onChange={(val) => setScopeMode(val)}
              options={[
                { label: t('governance.permissions.scopeNamespace'), value: 'namespace' },
                { label: t('governance.permissions.scopeCluster'), value: 'cluster' },
              ]}
              data-testid="permissions-scope-segmented"
            />
          </Space>

          {scopeMode === 'namespace' ? (
            <>
              <Space size="small">
                <Typography.Text type="secondary">
                  {t('governance.permissions.envLabel')}:
                </Typography.Text>
                <Select
                  value={selectedEnv}
                  onChange={setSelectedEnv}
                  style={{ minWidth: 200 }}
                  options={[
                    { value: GLOBAL_ENV_VALUE, label: t('governance.permissions.envGlobal') },
                    ...envList.map((env) => ({ value: env, label: env })),
                  ]}
                  data-testid="permissions-env-select"
                />
              </Space>

              <Space size="small">
                <Typography.Text type="secondary">
                  {t('governance.permissions.namespaceLabel')}:
                </Typography.Text>
                <Select
                  showSearch
                  loading={namespacesLoading}
                  value={selectedNamespace}
                  onChange={setSelectedNamespace}
                  style={{ minWidth: 220 }}
                  options={namespaceOptions}
                  data-testid="permissions-namespace-select"
                />
              </Space>

              <Button
                icon={<ThunderboltOutlined />}
                loading={initNsMutation.isPending}
                disabled={!selectedNamespace}
                onClick={() => initNsMutation.mutate()}
                data-testid="init-namespace-roles-btn"
              >
                {t('governance.permissions.initNamespaceRolesBtn')}
              </Button>
            </>
          ) : (
            <>
              <Space size="small">
                <Typography.Text type="secondary">
                  {t('governance.permissions.envLabel')}:
                </Typography.Text>
                <Select
                  value={selectedClusterEnv || undefined}
                  loading={envClustersLoading}
                  onChange={(nextEnv) => {
                    setSelectedClusterEnv(nextEnv);
                    const entry = activeEnvEntries.find((e) => e.env === nextEnv);
                    const nextCluster =
                      entry?.clusters?.find((c) => c.name === 'default')?.name ??
                      entry?.clusters?.[0]?.name ??
                      '';
                    setSelectedCluster(nextCluster);
                  }}
                  style={{ minWidth: 160 }}
                  options={[
                    ...activeEnvEntries.map((e) => ({ value: e.env, label: e.env })),
                    ...(selectedClusterEnvOutage
                      ? [
                          {
                            value: selectedClusterEnvOutage.env,
                            label: selectedClusterEnvOutage.env,
                          },
                        ]
                      : []),
                  ]}
                  data-testid="permissions-cluster-env-select"
                />
              </Space>

              <Space size="small">
                <Typography.Text type="secondary">
                  {t('governance.permissions.clusterLabel')}:
                </Typography.Text>
                <Select
                  showSearch
                  value={selectedCluster || undefined}
                  loading={envClustersLoading}
                  onChange={setSelectedCluster}
                  style={{ minWidth: 180 }}
                  options={clustersInSelectedEnv.map((c) => ({ value: c.name, label: c.name }))}
                  data-testid="permissions-cluster-select"
                />
              </Space>

              <Button
                icon={<ThunderboltOutlined />}
                loading={initClusterMutation.isPending}
                disabled={!selectedClusterEnv || !selectedCluster}
                onClick={() => initClusterMutation.mutate()}
                data-testid="init-cluster-roles-btn"
              >
                {t('governance.permissions.initClusterRolesBtn')}
              </Button>
            </>
          )}
        </Space>
      </Card>

      {hasNamespaceListError && (
        <Alert
          type="error"
          showIcon
          data-testid="permissions-cluster-read-error-alert"
          title={
            hasClusterReadError
              ? failedClusterQueries
                  .map(({ pair }) =>
                    t('errors.clusterNamespacesReadError', {
                      env: pair.env,
                      cluster: pair.cluster,
                    }),
                  )
                  .join(' ')
              : t('errors.loadDataFailed')
          }
          description={
            [
              envClustersError && envClustersErrObj instanceof Error
                ? envClustersErrObj.message
                : null,
              appNamespacesError && appNamespacesErrObj instanceof Error
                ? appNamespacesErrObj.message
                : null,
              ...failedClusterQueries.map(({ pair, query }) =>
                query.error instanceof Error
                  ? `${pair.env}/${pair.cluster}: ${query.error.message}`
                  : `${pair.env}/${pair.cluster}: ${t('errors.requestFailed')}`,
              ),
              ...(scopeMode === 'cluster' && selectedClusterEnvOutage
                ? [
                    `${selectedClusterEnvOutage.env}: ${selectedClusterEnvOutage.message || `HTTP ${selectedClusterEnvOutage.code}`}`,
                  ]
                : relevantUnhealthyEnvs.map(
                    (ec) => `${ec.env}: ${ec.message || `HTTP ${ec.code}`}`,
                  )),
            ]
              .filter(Boolean)
              .join('; ') || undefined
          }
          action={
            <Button
              size="small"
              loading={namespacesLoading}
              onClick={() => {
                if (envClustersError || hasRelevantEnvOutage) void refetchEnvClusters();
                if (appNamespacesError) void refetchAppNamespaces();
                for (const { query } of failedClusterQueries) {
                  void query.refetch();
                }
              }}
              data-testid="permissions-cluster-read-retry-btn"
            >
              {t('errors.retryBtn')}
            </Button>
          }
        />
      )}

      {isClusterScope && (!selectedClusterEnv || !selectedCluster) ? (
        <Card>
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('governance.permissions.noEnvsOrClusters')}
          />
        </Card>
      ) : activeQuery.isError ? (
        <Alert
          type="warning"
          showIcon
          title={t('governance.permissions.rolesNotInitializedTitle')}
          description={
            <Space orientation="vertical" size="small">
              <Typography.Text type="secondary">
                {(activeQuery.error as Error)?.message ||
                  t('governance.permissions.rolesNotInitializedDesc')}
              </Typography.Text>
              <Button
                type="primary"
                size="small"
                icon={<ThunderboltOutlined />}
                loading={isClusterScope ? initClusterMutation.isPending : initNsMutation.isPending}
                onClick={() =>
                  isClusterScope ? initClusterMutation.mutate() : initNsMutation.mutate()
                }
                data-testid="permissions-init-from-alert-btn"
              >
                {isClusterScope
                  ? t('governance.permissions.initClusterRolesBtn')
                  : t('governance.permissions.initNamespaceRolesBtn')}
              </Button>
            </Space>
          }
          data-testid="permissions-init-alert"
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))',
            gap: token.marginMD,
          }}
        >
          <RolePanelCard
            title={
              isClusterScope
                ? t('governance.permissions.modifyClusterTitle')
                : t('governance.permissions.modifyNamespaceTitle')
            }
            description={
              isClusterScope
                ? t('governance.permissions.modifyClusterDesc')
                : t('governance.permissions.modifyNamespaceDesc')
            }
            roleTag={isClusterScope ? 'ModifyNamespacesInCluster' : 'ModifyNamespace'}
            users={modifyUsers}
            loading={activeQuery.isLoading}
            assignPending={
              isClusterScope
                ? assignClusterMutation.isPending &&
                  assignClusterMutation.variables?.roleType === 'ModifyNamespacesInCluster'
                : assignNsMutation.isPending &&
                  assignNsMutation.variables?.roleType === 'ModifyNamespace'
            }
            removingUserId={
              isClusterScope
                ? removeClusterMutation.isPending &&
                  removeClusterMutation.variables?.roleType === 'ModifyNamespacesInCluster'
                  ? removeClusterMutation.variables.userId
                  : undefined
                : removeNsMutation.isPending &&
                    removeNsMutation.variables?.roleType === 'ModifyNamespace'
                  ? removeNsMutation.variables.userId
                  : undefined
            }
            onAssign={(userId) =>
              isClusterScope
                ? assignClusterMutation.mutate({
                    roleType: 'ModifyNamespacesInCluster',
                    userId,
                  })
                : assignNsMutation.mutate({ roleType: 'ModifyNamespace', userId })
            }
            onRemove={(userId) =>
              isClusterScope
                ? removeClusterMutation.mutate({
                    roleType: 'ModifyNamespacesInCluster',
                    userId,
                  })
                : removeNsMutation.mutate({ roleType: 'ModifyNamespace', userId })
            }
            selectTestId="assign-modify-user-select"
            assignBtnTestId="assign-modify-role-btn"
            removeTestIdPrefix="remove-modify-user"
            cardTestId="modify-role-card"
          />

          <RolePanelCard
            title={
              isClusterScope
                ? t('governance.permissions.releaseClusterTitle')
                : t('governance.permissions.releaseNamespaceTitle')
            }
            description={
              isClusterScope
                ? t('governance.permissions.releaseClusterDesc')
                : t('governance.permissions.releaseNamespaceDesc')
            }
            roleTag={isClusterScope ? 'ReleaseNamespacesInCluster' : 'ReleaseNamespace'}
            users={releaseUsers}
            loading={activeQuery.isLoading}
            assignPending={
              isClusterScope
                ? assignClusterMutation.isPending &&
                  assignClusterMutation.variables?.roleType === 'ReleaseNamespacesInCluster'
                : assignNsMutation.isPending &&
                  assignNsMutation.variables?.roleType === 'ReleaseNamespace'
            }
            removingUserId={
              isClusterScope
                ? removeClusterMutation.isPending &&
                  removeClusterMutation.variables?.roleType === 'ReleaseNamespacesInCluster'
                  ? removeClusterMutation.variables.userId
                  : undefined
                : removeNsMutation.isPending &&
                    removeNsMutation.variables?.roleType === 'ReleaseNamespace'
                  ? removeNsMutation.variables.userId
                  : undefined
            }
            onAssign={(userId) =>
              isClusterScope
                ? assignClusterMutation.mutate({
                    roleType: 'ReleaseNamespacesInCluster',
                    userId,
                  })
                : assignNsMutation.mutate({ roleType: 'ReleaseNamespace', userId })
            }
            onRemove={(userId) =>
              isClusterScope
                ? removeClusterMutation.mutate({
                    roleType: 'ReleaseNamespacesInCluster',
                    userId,
                  })
                : removeNsMutation.mutate({ roleType: 'ReleaseNamespace', userId })
            }
            selectTestId="assign-release-user-select"
            assignBtnTestId="assign-release-role-btn"
            removeTestIdPrefix="remove-release-user"
            cardTestId="release-role-card"
          />
        </div>
      )}
    </Space>
  );
}

// ============================================================================
// Main Page Component
// ============================================================================

export function AppManagePage({ currentUser: currentUserProp }: AppManagePageProps) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const { appId: rawAppId = '' } = useParams();
  const appId = decodeURIComponent(rawAppId);
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = searchParams.get('tab');
  const activeTab =
    initialTab === 'masters' || initialTab === 'permissions' ? initialTab : 'settings';
  const initialEnvParam = searchParams.get('env')?.trim() || undefined;
  const initialClusterParam = searchParams.get('cluster')?.trim() || undefined;
  const initialNamespaceParam = searchParams.get('namespace')?.trim() || undefined;
  const rawScopeParam = searchParams.get('scope')?.trim();
  const initialScopeParam: 'namespace' | 'cluster' | undefined =
    rawScopeParam === 'cluster' || rawScopeParam === 'namespace' ? rawScopeParam : undefined;

  const workbenchBackUrl = useMemo(() => {
    const base = `/apps/${encodeURIComponent(appId)}`;
    const params = new URLSearchParams();
    if (initialEnvParam) params.set('env', initialEnvParam);
    if (initialClusterParam) params.set('cluster', initialClusterParam);
    if (initialNamespaceParam) params.set('namespace', initialNamespaceParam);
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }, [appId, initialEnvParam, initialClusterParam, initialNamespaceParam]);

  const { data: fetchedUser } = useQuery({
    queryKey: queryKeys.currentUser(),
    queryFn: fetchCurrentUser,
    enabled: !currentUserProp,
  });
  const currentUser = currentUserProp ?? fetchedUser;
  const operator = currentUser?.userId ?? '';

  const {
    data: appDetail,
    isLoading: appLoading,
    isError: appDetailError,
    error: appDetailErrObj,
    refetch: refetchAppDetail,
  } = useQuery({
    queryKey: queryKeys.app(appId),
    queryFn: () => fetchAppDetail(appId),
    enabled: Boolean(appId),
  });

  const { data: rootPerm, isLoading: rootPermLoading } = useQuery({
    queryKey: queryKeys.permRoot(operator),
    queryFn: () => checkRootPermission(operator),
    enabled: Boolean(operator),
  });

  const { data: assignRolePerm, isLoading: assignRoleLoading } = useQuery({
    queryKey: queryKeys.permApp(appId, 'AssignRole', operator),
    queryFn: () => checkAppPermission(appId, 'AssignRole', operator),
    enabled: Boolean(appId && operator),
  });

  const { data: manageMasterPerm } = useQuery({
    queryKey: queryKeys.permApp(appId, 'ManageAppMaster', operator),
    queryFn: () => checkAppPermission(appId, 'ManageAppMaster', operator),
    enabled: Boolean(appId && operator),
  });

  const { data: manageMasterLimit } = useQuery({
    queryKey: queryKeys.manageAppMasterEnabled(),
    queryFn: fetchManageAppMasterEnabled,
    enabled: Boolean(operator),
  });

  const { data: createAppPerm } = useQuery({
    queryKey: queryKeys.permCreateApp(operator),
    queryFn: () => checkCreateApplicationPermission(operator),
    enabled: Boolean(operator),
  });

  const isSuperAdmin = Boolean(rootPerm?.hasPermission);
  const hasAssignRole = Boolean(assignRolePerm?.hasPermission);
  const hasManageAppMaster = Boolean(manageMasterPerm?.hasPermission);
  const isManageAppMasterLimitEnabled = Boolean(
    manageMasterLimit?.isManageAppMasterPermissionEnabled,
  );
  const hasCreateApp = Boolean(createAppPerm?.hasCreateApplicationPermission);
  const permLoading = rootPermLoading || assignRoleLoading;

  const canEditApp = isSuperAdmin || hasAssignRole;
  const canCreateMissingEnv = isSuperAdmin || hasAssignRole || hasCreateApp;

  const handleTabChange = (key: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', key);
    setSearchParams(next, { replace: true });
  };

  return (
    <div
      style={{
        maxWidth: 1280,
        margin: '0 auto',
        padding: `${token.paddingLG}px ${token.paddingLG}px`,
        display: 'flex',
        flexDirection: 'column',
        gap: token.marginMD,
      }}
      data-testid="app-manage-page"
    >
      {/* Header & App Summary */}
      <Card styles={{ body: { padding: token.paddingMD } }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: token.marginSM,
          }}
        >
          <Space orientation="vertical" size={6}>
            <Space wrap size={8}>
              <Button
                size="small"
                icon={<ArrowLeftOutlined />}
                onClick={() => navigate(workbenchBackUrl)}
                data-testid="app-manage-back-workbench-btn"
              >
                {t('governance.backToWorkbench')}
              </Button>
              <Tag color="blue" className="apollo-mono" style={{ margin: 0 }}>
                {appId}
              </Tag>
              {appDetail?.orgName && (
                <Tag style={{ margin: 0 }}>
                  {appDetail.orgName} ({appDetail.orgId})
                </Tag>
              )}
              {appDetail?.ownerName && (
                <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
                  {t('governance.ownerLabel')}: {appDetail.ownerDisplayName || appDetail.ownerName}
                </Typography.Text>
              )}
            </Space>
            <Typography.Title level={4} style={{ margin: 0 }}>
              {appDetail?.name
                ? `${appDetail.name} — ${t('governance.appManageTitle')}`
                : t('governance.appManageTitle')}
            </Typography.Title>
            <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
              {t('governance.appManageSubtitle')}
            </Typography.Text>
          </Space>

          <Button
            icon={<KeyOutlined />}
            onClick={() => navigate(`/apps/${encodeURIComponent(appId)}/access-keys`)}
            data-testid="app-manage-goto-accesskeys-btn"
          >
            {t('governance.openAccessKeys')}
          </Button>
        </div>
      </Card>

      {appDetailError && appDetail && (
        <Alert
          type="error"
          showIcon
          title={t('errors.loadDataFailed')}
          description={
            appDetailErrObj instanceof Error ? appDetailErrObj.message : t('errors.requestFailed')
          }
          action={
            <Button size="small" onClick={() => void refetchAppDetail()}>
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="app-manage-load-error-alert"
        />
      )}

      {appLoading ? (
        <Card>
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      ) : appDetailError && !appDetail ? (
        <Alert
          type="error"
          showIcon
          title={t('errors.loadDataFailed')}
          description={
            appDetailErrObj instanceof Error ? appDetailErrObj.message : t('errors.requestFailed')
          }
          action={
            <Button size="small" onClick={() => void refetchAppDetail()}>
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="app-manage-load-error-alert"
        />
      ) : (
        <Tabs
          activeKey={activeTab}
          onChange={handleTabChange}
          data-testid="app-manage-tabs"
          items={[
            {
              key: 'settings',
              label: (
                <span data-testid="app-manage-tab-settings">
                  <Space size={6}>
                    <SettingOutlined />
                    <span>{t('governance.tabs.settings')}</span>
                  </Space>
                </span>
              ),
              children: (
                <AppSettingsTab
                  appId={appId}
                  appDetail={appDetail}
                  appDetailError={appDetailError}
                  operator={operator}
                  canEditApp={canEditApp}
                  canCreateMissingEnv={canCreateMissingEnv}
                />
              ),
            },
            {
              key: 'masters',
              label: (
                <span data-testid="app-manage-tab-masters">
                  <Space size={6}>
                    <TeamOutlined />
                    <span>{t('governance.tabs.masters')}</span>
                  </Space>
                </span>
              ),
              children: (
                <AppMastersTab
                  appId={appId}
                  operator={operator}
                  isSuperAdmin={isSuperAdmin}
                  hasAssignRole={hasAssignRole}
                  hasManageAppMaster={hasManageAppMaster}
                  isManageAppMasterLimitEnabled={isManageAppMasterLimitEnabled}
                />
              ),
            },
            {
              key: 'permissions',
              label: (
                <span data-testid="app-manage-tab-permissions">
                  <Space size={6}>
                    <SafetyCertificateOutlined />
                    <span>{t('governance.tabs.permissions')}</span>
                  </Space>
                </span>
              ),
              children: (
                <NamespaceClusterPermissionsTab
                  appId={appId}
                  operator={operator}
                  hasAssignRolePermission={isSuperAdmin || hasAssignRole}
                  permLoading={permLoading}
                  initialEnv={initialEnvParam}
                  initialCluster={initialClusterParam}
                  initialNamespace={initialNamespaceParam}
                  initialScope={initialScopeParam}
                />
              ),
            },
          ]}
        />
      )}
    </div>
  );
}

export default AppManagePage;
