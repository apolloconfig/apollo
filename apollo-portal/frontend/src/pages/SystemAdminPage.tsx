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
  CheckCircleOutlined,
  CloudServerOutlined,
  CopyOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  HeartOutlined,
  LockOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SettingOutlined,
  StopOutlined,
  UserAddOutlined,
  UserOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Result,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Statistic,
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
import { useSearchParams } from 'react-router';
import { fetchAllApps } from '@/api/apps';
import { checkRootPermission, fetchCurrentUser, searchUsers } from '@/api/auth';
import { ApiError } from '@/api/client';
import { fetchEnvs } from '@/api/config';
import { invalidateAppMetadata, invalidateAppTopology, queryKeys } from '@/api/queryKeys';
import {
  type AppNamespaceDeletionCheckEnvDTO,
  allowAppMasterManageRole,
  changeLocalUserEnabled,
  checkAppNamespaceDeletion,
  checkInstanceHealth,
  createOrUpdateLocalUser,
  deleteAppNamespaceResource,
  deleteAppResource,
  deleteClusterResource,
  deleteConfigDBConfig,
  deletePortalDBConfig,
  fetchAppRoleUsers,
  fetchConfigDBConfigs,
  fetchCreateApplicationRoleUsers,
  fetchManageAppMasterLimitStatus,
  fetchPortalDBConfigs,
  fetchSystemInfo,
  forbidAppMasterManageRole,
  grantCreateApplicationRole,
  isUnsupportedUserOperationError,
  listLocalUsers,
  lookupAppForDelete,
  lookupAppNamespaceForDelete,
  lookupClusterForDelete,
  type OpenUserDTO,
  revokeCreateApplicationRole,
  type ServerConfigDTO,
  type ServiceDTO,
  upsertConfigDBConfig,
  upsertPortalDBConfig,
} from '@/api/systemAdmin';
import type { OpenAppDTO, OpenAppNamespaceDTO, OpenClusterDTO, OpenUserInfoDTO } from '@/api/types';

export type SystemAdminTabKey = 'users' | 'roles' | 'server-config' | 'delete' | 'system-info';

const VALID_TABS: ReadonlySet<SystemAdminTabKey> = new Set([
  'users',
  'roles',
  'server-config',
  'delete',
  'system-info',
]);

export interface SystemAdminPageProps {
  currentUser?: OpenUserInfoDTO;
}

function formatTimestamp(ts?: string): string {
  if (!ts) return '—';
  const parsed = dayjs(ts);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : ts;
}

function SuperAdminRequiredCard() {
  const { t } = useTranslation();
  return (
    <Card variant="outlined" data-testid="system-admin-forbidden">
      <Result
        icon={<LockOutlined />}
        title={t('systemAdmin.superAdminOnlyTitle')}
        subTitle={t('systemAdmin.superAdminOnlyDesc')}
      />
    </Card>
  );
}

/**
 * Debounced searchable user selector backed by `/openapi/v1/users?keyword=...&limit=50`.
 * Supports searching from 1+ chars (or empty initial list) so short usernames are easy to pick.
 */
function UserSearchSelect({
  value,
  onChange,
  placeholder,
  testId,
  style,
}: {
  value?: string;
  onChange?: (val: string | undefined) => void;
  placeholder?: string;
  testId?: string;
  style?: React.CSSProperties;
}) {
  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keyword.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  const { data: users = [], isFetching } = useQuery({
    queryKey: queryKeys.systemAdminUserSearch(debouncedKeyword),
    queryFn: () => searchUsers(debouncedKeyword, 50),
    staleTime: 15_000,
  });

  const options = useMemo(
    () =>
      users.map((u) => ({
        value: u.userId,
        label: `${u.userId}${u.name ? ` · ${u.name}` : ''}${u.email ? ` (${u.email})` : ''}`,
      })),
    [users],
  );

  return (
    <Select
      showSearch
      allowClear
      filterOption={false}
      value={value}
      onChange={(v) => onChange?.(v)}
      onSearch={setKeyword}
      loading={isFetching}
      options={options}
      placeholder={placeholder}
      notFoundContent={isFetching ? <Spin size="small" /> : undefined}
      style={style}
      data-testid={testId}
    />
  );
}

// =============================================================================
// Tab 1: Users Management
// =============================================================================

interface UserFormValues {
  username: string;
  userDisplayName: string;
  email?: string;
  password: string;
  confirmPassword: string;
  enabled: boolean;
}

function UsersTab({
  currentUser,
  isSuperAdmin,
}: {
  currentUser: OpenUserInfoDTO;
  isSuperAdmin: boolean;
}) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<UserFormValues>();

  const [searchKeyword, setSearchKeyword] = useState('');
  const [unsupportedMode, setUnsupportedMode] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<OpenUserInfoDTO | null>(null);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);

  const {
    data: allUsers = [],
    isLoading,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: queryKeys.systemAdminUsers(),
    queryFn: () => listLocalUsers({ keyword: '', includeInactiveUsers: true, limit: 1000 }),
    enabled: isSuperAdmin,
  });

  const sourceUsers = useMemo(
    () => (isSuperAdmin ? allUsers : [currentUser]),
    [isSuperAdmin, allUsers, currentUser],
  );

  const filteredUsers = useMemo(() => {
    const q = searchKeyword.trim().toLowerCase();
    if (!q) return sourceUsers;
    return sourceUsers.filter((u) => {
      return (
        u.userId.toLowerCase().includes(q) ||
        (u.name ?? '').toLowerCase().includes(q) ||
        (u.email ?? '').toLowerCase().includes(q)
      );
    });
  }, [sourceUsers, searchKeyword]);

  const handleUserError = useCallback(
    (err: unknown) => {
      if (isUnsupportedUserOperationError(err)) {
        setUnsupportedMode(true);
        message.warning(t('systemAdmin.users.unsupportedTitle'));
        return;
      }
      message.error(err instanceof Error ? err.message : t('errors.requestFailed'));
    },
    [message, t],
  );

  const saveUserMutation = useMutation({
    mutationFn: ({ isCreate, payload }: { isCreate: boolean; payload: OpenUserDTO }) =>
      createOrUpdateLocalUser(isCreate, payload),
    onSuccess: (_, variables) => {
      message.success(
        variables.isCreate
          ? t('systemAdmin.users.createSuccess', { username: variables.payload.username })
          : t('systemAdmin.users.updateSuccess', { username: variables.payload.username }),
      );
      setModalOpen(false);
      setEditingUser(null);
      form.resetFields();
      void queryClient.invalidateQueries({ queryKey: ['system-admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['current-user'] });
    },
    onError: handleUserError,
  });

  const toggleEnabledMutation = useMutation({
    mutationFn: (payload: Omit<OpenUserDTO, 'password'>) => changeLocalUserEnabled(payload),
    onMutate: (payload) => {
      setTogglingUserId(payload.username);
    },
    onSuccess: (_, payload) => {
      message.success(t('systemAdmin.users.statusUpdated', { username: payload.username }));
      void queryClient.invalidateQueries({ queryKey: ['system-admin', 'users'] });
    },
    onError: handleUserError,
    onSettled: () => {
      setTogglingUserId(null);
    },
  });

  const openCreateModal = () => {
    setEditingUser(null);
    form.setFieldsValue({
      username: '',
      userDisplayName: '',
      email: '',
      password: '',
      confirmPassword: '',
      enabled: true,
    });
    setModalOpen(true);
  };

  const openEditModal = (user: OpenUserInfoDTO) => {
    setEditingUser(user);
    form.setFieldsValue({
      username: user.userId,
      userDisplayName: user.name ?? '',
      email: user.email ?? '',
      password: '',
      confirmPassword: '',
      enabled: isSuperAdmin ? user.enabled !== 0 : true,
    });
    setModalOpen(true);
  };

  const handleSubmitModal = async () => {
    const values = await form.validateFields();
    const isCreate = !editingUser;
    const payload: OpenUserDTO = {
      username: values.username.trim(),
      userDisplayName: values.userDisplayName.trim(),
      email: values.email?.trim() ?? '',
      password: values.password,
      enabled: isSuperAdmin ? (values.enabled ? 1 : 0) : 1,
    };
    saveUserMutation.mutate({ isCreate, payload });
  };

  const columns: ColumnsType<OpenUserInfoDTO> = [
    {
      title: t('systemAdmin.users.colUsername'),
      dataIndex: 'userId',
      key: 'userId',
      width: 200,
      render: (userId: string) => (
        <Space size={6}>
          <UserOutlined className="opacity-60" />
          <span className="apollo-mono font-semibold text-xs">{userId}</span>
        </Space>
      ),
    },
    {
      title: t('systemAdmin.users.colDisplayName'),
      dataIndex: 'name',
      key: 'name',
      width: 200,
      render: (name: string) => name || '—',
    },
    {
      title: t('systemAdmin.users.colEmail'),
      dataIndex: 'email',
      key: 'email',
      render: (email: string) => (
        <Typography.Text type={email ? undefined : 'secondary'} className="text-xs">
          {email || '—'}
        </Typography.Text>
      ),
    },
    {
      title: t('systemAdmin.users.colStatus'),
      dataIndex: 'enabled',
      key: 'enabled',
      width: 150,
      render: (enabled: number | undefined, row) => {
        const isEnabled = enabled !== 0;
        if (!isSuperAdmin) {
          return (
            <Badge
              status={isEnabled ? 'success' : 'default'}
              text={isEnabled ? t('systemAdmin.users.enabled') : t('systemAdmin.users.disabled')}
            />
          );
        }
        return (
          <Switch
            size="small"
            checked={isEnabled}
            loading={togglingUserId === row.userId && toggleEnabledMutation.isPending}
            checkedChildren={t('systemAdmin.users.enabled')}
            unCheckedChildren={t('systemAdmin.users.disabled')}
            onChange={(checked) => {
              toggleEnabledMutation.mutate({
                username: row.userId,
                userDisplayName: row.name ?? '',
                email: row.email ?? '',
                enabled: checked ? 1 : 0,
              });
            }}
            data-testid={`user-enabled-switch-${row.userId}`}
          />
        );
      },
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 110,
      render: (_, row) => (
        <Button
          type="link"
          size="small"
          icon={<EditOutlined />}
          onClick={() => openEditModal(row)}
          data-testid={`user-edit-btn-${row.userId}`}
        >
          {t('common.edit')}
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4" data-testid="system-admin-users-panel">
      {!isSuperAdmin && (
        <Alert
          type="info"
          showIcon
          title={t('systemAdmin.users.selfOnlyNoticeTitle')}
          description={t('systemAdmin.users.selfOnlyNoticeDesc')}
          data-testid="users-self-only-alert"
        />
      )}

      {unsupportedMode && (
        <Alert
          type="info"
          showIcon
          closable
          onClose={() => setUnsupportedMode(false)}
          title={t('systemAdmin.users.unsupportedTitle')}
          description={t('systemAdmin.users.unsupportedDesc')}
          data-testid="users-unsupported-alert"
        />
      )}

      <Card variant="outlined">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <Input
            allowClear
            prefix={<SearchOutlined className="opacity-50" />}
            placeholder={t('systemAdmin.users.searchPlaceholder')}
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
            style={{ width: 320, maxWidth: '100%' }}
            data-testid="users-search-input"
          />

          <Tag className="apollo-mono m-0" data-testid="users-total-count">
            {t('systemAdmin.users.totalCount', { count: filteredUsers.length })}
          </Tag>

          <div className="ml-auto flex items-center gap-2">
            {isSuperAdmin && (
              <>
                <Button
                  icon={<ReloadOutlined />}
                  loading={isFetching}
                  onClick={() => void refetch()}
                  data-testid="users-refresh-btn"
                >
                  {t('common.refresh')}
                </Button>
                <Button
                  type="primary"
                  icon={<UserAddOutlined />}
                  onClick={openCreateModal}
                  data-testid="users-create-btn"
                >
                  {t('systemAdmin.users.createBtn')}
                </Button>
              </>
            )}
          </div>
        </div>

        <Table<OpenUserInfoDTO>
          rowKey="userId"
          loading={isSuperAdmin && isLoading}
          columns={columns}
          dataSource={filteredUsers}
          size="middle"
          pagination={{
            defaultPageSize: 15,
            showSizeChanger: true,
            pageSizeOptions: ['10', '15', '30', '50'],
          }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('systemAdmin.users.empty')}
              />
            ),
          }}
          data-testid="users-table"
        />
      </Card>

      <Modal
        open={modalOpen}
        title={
          editingUser
            ? t('systemAdmin.users.modalEditTitle', { username: editingUser.userId })
            : t('systemAdmin.users.modalCreateTitle')
        }
        onCancel={() => {
          setModalOpen(false);
          setEditingUser(null);
          form.resetFields();
        }}
        onOk={() => void handleSubmitModal()}
        confirmLoading={saveUserMutation.isPending}
        okButtonProps={{ 'data-testid': 'user-form-submit-btn' } as Record<string, string>}
        destroyOnHidden
        data-testid="user-form-modal"
      >
        <Form<UserFormValues> form={form} layout="vertical" className="mt-3">
          <Form.Item
            name="username"
            label={t('systemAdmin.users.usernameLabel')}
            rules={[
              {
                required: true,
                whitespace: true,
                message: t('systemAdmin.users.usernameRequired'),
              },
            ]}
          >
            <Input
              disabled={Boolean(editingUser)}
              placeholder={t('systemAdmin.users.usernamePlaceholder')}
              data-testid="user-form-username"
            />
          </Form.Item>

          <Form.Item
            name="userDisplayName"
            label={t('systemAdmin.users.displayNameLabel')}
            rules={[
              {
                required: true,
                whitespace: true,
                message: t('systemAdmin.users.displayNameRequired'),
              },
            ]}
          >
            <Input
              placeholder={t('systemAdmin.users.displayNamePlaceholder')}
              data-testid="user-form-display-name"
            />
          </Form.Item>

          <Form.Item
            name="email"
            label={t('systemAdmin.users.emailLabel')}
            rules={[{ type: 'email', message: t('systemAdmin.users.emailInvalid') }]}
          >
            <Input
              placeholder={t('systemAdmin.users.emailPlaceholder')}
              data-testid="user-form-email"
            />
          </Form.Item>

          <Form.Item
            name="password"
            label={t('systemAdmin.users.passwordLabel')}
            extra={t('systemAdmin.users.passwordUpdateHint')}
            rules={[{ required: true, message: t('systemAdmin.users.passwordRequired') }]}
          >
            <Input.Password
              autoComplete="new-password"
              placeholder={t('systemAdmin.users.passwordPlaceholder')}
              data-testid="user-form-password"
            />
          </Form.Item>

          <Form.Item
            name="confirmPassword"
            label={t('systemAdmin.users.confirmPasswordLabel')}
            dependencies={['password']}
            rules={[
              { required: true, message: t('systemAdmin.users.confirmPasswordRequired') },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('password') === value) {
                    return Promise.resolve();
                  }
                  return Promise.reject(new Error(t('systemAdmin.users.passwordMismatch')));
                },
              }),
            ]}
          >
            <Input.Password
              autoComplete="new-password"
              placeholder={t('systemAdmin.users.confirmPasswordPlaceholder')}
              data-testid="user-form-confirm-password"
            />
          </Form.Item>

          {isSuperAdmin && (
            <Form.Item
              name="enabled"
              label={t('systemAdmin.users.enabledLabel')}
              valuePropName="checked"
            >
              <Switch data-testid="user-form-enabled" />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </div>
  );
}

// =============================================================================
// Tab 2: System Roles Management (CreateApplication + ManageAppMaster)
// =============================================================================

function SystemRolesTab({ currentUser }: { currentUser: OpenUserInfoDTO }) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();

  const [selectedCreateAppUser, setSelectedCreateAppUser] = useState<string | undefined>(undefined);
  const [memberFilter, setMemberFilter] = useState('');

  // ManageAppMaster state
  const [appIdInput, setAppIdInput] = useState('');
  const [inspectedApp, setInspectedApp] = useState<OpenAppDTO | null>(null);
  const [inspectedMasters, setInspectedMasters] = useState<OpenUserInfoDTO[]>([]);
  const [selectedMasterTargetUser, setSelectedMasterTargetUser] = useState<string | undefined>(
    undefined,
  );

  const {
    data: createAppUsers = [],
    isLoading: createAppUsersLoading,
    refetch: refetchCreateAppUsers,
  } = useQuery({
    queryKey: queryKeys.systemAdminCreateAppRoleUsers(),
    queryFn: fetchCreateApplicationRoleUsers,
  });

  const { data: manageMasterLimit } = useQuery({
    queryKey: queryKeys.systemAdminManageAppMasterLimit(),
    queryFn: fetchManageAppMasterLimitStatus,
  });

  const { data: allApps = [] } = useQuery({
    queryKey: queryKeys.appsAll(),
    queryFn: fetchAllApps,
    staleTime: 60_000,
  });

  const filteredCreateAppUsers = useMemo(() => {
    const q = memberFilter.trim().toLowerCase();
    const list = createAppUsers.map((userId) => ({ userId }));
    if (!q) return list;
    return list.filter((row) => row.userId.toLowerCase().includes(q));
  }, [createAppUsers, memberFilter]);

  const grantCreateAppMutation = useMutation({
    mutationFn: (userId: string) => grantCreateApplicationRole([userId], currentUser.userId),
    onSuccess: (_, userId) => {
      message.success(t('systemAdmin.roles.grantSuccess', { userId }));
      setSelectedCreateAppUser(undefined);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.systemAdminCreateAppRoleUsers(),
      });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const revokeCreateAppMutation = useMutation({
    mutationFn: (userId: string) => revokeCreateApplicationRole(userId, currentUser.userId),
    onSuccess: (_, userId) => {
      message.success(t('systemAdmin.roles.revokeSuccess', { userId }));
      void queryClient.invalidateQueries({
        queryKey: queryKeys.systemAdminCreateAppRoleUsers(),
      });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const inspectAppMutation = useMutation({
    mutationFn: async (appId: string) => {
      const app = await lookupAppForDelete(appId);
      let masters: OpenUserInfoDTO[] = [];
      try {
        const roleData = await fetchAppRoleUsers(appId);
        masters = roleData.masterUsers ?? [];
      } catch {
        masters = [];
      }
      return { app, masters };
    },
    onSuccess: ({ app, masters }) => {
      setInspectedApp(app);
      setInspectedMasters(masters);
    },
    onError: (err: Error) => {
      setInspectedApp(null);
      setInspectedMasters([]);
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const allowMasterManageMutation = useMutation({
    mutationFn: ({ appId, userId }: { appId: string; userId: string }) =>
      allowAppMasterManageRole(appId, userId, currentUser.userId),
    onSuccess: (_, { appId, userId }) => {
      message.success(t('systemAdmin.roles.allowSuccess', { appId, userId }));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const forbidMasterManageMutation = useMutation({
    mutationFn: ({ appId, userId }: { appId: string; userId: string }) =>
      forbidAppMasterManageRole(appId, userId, currentUser.userId),
    onSuccess: (_, { appId, userId }) => {
      message.success(t('systemAdmin.roles.forbidSuccess', { appId, userId }));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const handleInspectApp = () => {
    const trimmed = appIdInput.trim();
    if (!trimmed) {
      message.warning(t('systemAdmin.roles.appIdPlaceholder'));
      return;
    }
    inspectAppMutation.mutate(trimmed);
  };

  const createAppColumns: ColumnsType<{ userId: string }> = [
    {
      title: t('systemAdmin.roles.memberColUserId'),
      dataIndex: 'userId',
      key: 'userId',
      render: (userId: string) => (
        <Space size={6}>
          <UserOutlined className="opacity-60" />
          <span className="apollo-mono font-semibold text-xs">{userId}</span>
        </Space>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 110,
      render: (_, row) => (
        <Popconfirm
          title={t('systemAdmin.roles.revokeConfirm', { userId: row.userId })}
          onConfirm={() => revokeCreateAppMutation.mutate(row.userId)}
          okText={t('common.confirm')}
          cancelText={t('common.cancel')}
        >
          <Button
            type="link"
            danger
            size="small"
            icon={<DeleteOutlined />}
            data-testid={`revoke-create-app-btn-${row.userId}`}
          >
            {t('systemAdmin.roles.revokeBtn')}
          </Button>
        </Popconfirm>
      ),
    },
  ];

  return (
    <Row gutter={[16, 16]} data-testid="system-admin-roles-panel">
      {/* CreateApplication Role */}
      <Col xs={24} lg={12}>
        <Card
          variant="outlined"
          title={
            <Space>
              <SafetyCertificateOutlined />
              <span>{t('systemAdmin.roles.createAppTitle')}</span>
            </Space>
          }
          extra={
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => void refetchCreateAppUsers()}
              data-testid="refresh-create-app-roles-btn"
            >
              {t('common.refresh')}
            </Button>
          }
          data-testid="role-create-app-card"
        >
          <Typography.Paragraph type="secondary" className="text-sm mb-4">
            {t('systemAdmin.roles.createAppDesc')}
          </Typography.Paragraph>

          <div className="flex flex-wrap items-center gap-2 mb-4">
            <UserSearchSelect
              value={selectedCreateAppUser}
              onChange={setSelectedCreateAppUser}
              placeholder={t('systemAdmin.roles.userSelectPlaceholder')}
              style={{ flex: 1, minWidth: 220 }}
              testId="create-app-user-select"
            />
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={!selectedCreateAppUser}
              loading={grantCreateAppMutation.isPending}
              onClick={() => {
                if (selectedCreateAppUser) {
                  grantCreateAppMutation.mutate(selectedCreateAppUser);
                }
              }}
              data-testid="grant-create-app-btn"
            >
              {t('systemAdmin.roles.grantBtn')}
            </Button>
          </div>

          <Input
            allowClear
            prefix={<SearchOutlined className="opacity-50" />}
            placeholder={t('systemAdmin.roles.filterMembersPlaceholder')}
            value={memberFilter}
            onChange={(e) => setMemberFilter(e.target.value)}
            className="mb-3"
            data-testid="create-app-member-filter"
          />

          <Table<{ userId: string }>
            rowKey="userId"
            loading={createAppUsersLoading}
            columns={createAppColumns}
            dataSource={filteredCreateAppUsers}
            size="small"
            pagination={{ pageSize: 10 }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t('systemAdmin.roles.noMembers')}
                />
              ),
            }}
            data-testid="create-app-role-table"
          />
        </Card>
      </Col>

      {/* ManageAppMaster Role */}
      <Col xs={24} lg={12}>
        <Card
          variant="outlined"
          title={
            <Space>
              <SafetyCertificateOutlined />
              <span>{t('systemAdmin.roles.manageMasterTitle')}</span>
            </Space>
          }
          extra={
            manageMasterLimit !== undefined && (
              <Tag
                color={
                  manageMasterLimit.isManageAppMasterPermissionEnabled ? 'processing' : 'default'
                }
                data-testid="manage-app-master-limit-tag"
              >
                {manageMasterLimit.isManageAppMasterPermissionEnabled
                  ? t('systemAdmin.roles.limitEnabledTag')
                  : t('systemAdmin.roles.limitDisabledTag')}
              </Tag>
            )
          }
          data-testid="role-manage-master-card"
        >
          <Typography.Paragraph type="secondary" className="text-sm mb-4">
            {t('systemAdmin.roles.manageMasterDesc')}
          </Typography.Paragraph>

          <div className="flex flex-wrap items-center gap-2 mb-4">
            <Select
              showSearch
              allowClear
              value={appIdInput || undefined}
              placeholder={t('systemAdmin.roles.appIdPlaceholder')}
              style={{ flex: 1, minWidth: 220 }}
              options={allApps.map((app) => ({
                value: app.appId,
                label: `${app.appId} · ${app.name}`,
              }))}
              onChange={(val) => {
                setAppIdInput(val ?? '');
                setInspectedApp(null);
                setInspectedMasters([]);
              }}
              onSearch={(val) => {
                if (val) setAppIdInput(val);
              }}
              filterOption={(input, option) =>
                String(option?.label ?? '')
                  .toLowerCase()
                  .includes(input.toLowerCase())
              }
              data-testid="manage-master-app-select"
            />
            <Button
              type="default"
              icon={<SearchOutlined />}
              loading={inspectAppMutation.isPending}
              onClick={handleInspectApp}
              data-testid="manage-master-lookup-btn"
            >
              {t('systemAdmin.roles.loadAppBtn')}
            </Button>
          </div>

          {inspectedApp && (
            <div className="flex flex-col gap-4" data-testid="manage-master-app-details">
              <Alert
                type="info"
                showIcon
                title={inspectedApp.appId}
                description={t('systemAdmin.roles.appLoadedInfo', {
                  name: inspectedApp.name,
                  orgName: inspectedApp.orgName,
                  orgId: inspectedApp.orgId,
                  ownerName: inspectedApp.ownerName,
                })}
              />

              <div>
                <Typography.Text strong className="block mb-2 text-xs">
                  {t('systemAdmin.roles.targetUserLabel')}
                </Typography.Text>
                <div className="flex flex-wrap items-center gap-2">
                  <UserSearchSelect
                    value={selectedMasterTargetUser}
                    onChange={setSelectedMasterTargetUser}
                    placeholder={t('systemAdmin.roles.userSelectPlaceholder')}
                    style={{ flex: 1, minWidth: 200 }}
                    testId="manage-master-user-select"
                  />
                  <Popconfirm
                    title={t('systemAdmin.roles.allowConfirm', {
                      appId: inspectedApp.appId,
                      userId: selectedMasterTargetUser ?? '',
                    })}
                    disabled={!selectedMasterTargetUser}
                    onConfirm={() => {
                      if (selectedMasterTargetUser) {
                        allowMasterManageMutation.mutate({
                          appId: inspectedApp.appId,
                          userId: selectedMasterTargetUser,
                        });
                      }
                    }}
                  >
                    <Button
                      type="primary"
                      icon={<CheckCircleOutlined />}
                      disabled={!selectedMasterTargetUser}
                      loading={allowMasterManageMutation.isPending}
                      data-testid="manage-master-allow-btn"
                    >
                      {t('systemAdmin.roles.allowBtn')}
                    </Button>
                  </Popconfirm>
                  <Popconfirm
                    title={t('systemAdmin.roles.forbidConfirm', {
                      appId: inspectedApp.appId,
                      userId: selectedMasterTargetUser ?? '',
                    })}
                    disabled={!selectedMasterTargetUser}
                    onConfirm={() => {
                      if (selectedMasterTargetUser) {
                        forbidMasterManageMutation.mutate({
                          appId: inspectedApp.appId,
                          userId: selectedMasterTargetUser,
                        });
                      }
                    }}
                  >
                    <Button
                      danger
                      icon={<StopOutlined />}
                      disabled={!selectedMasterTargetUser}
                      loading={forbidMasterManageMutation.isPending}
                      data-testid="manage-master-forbid-btn"
                    >
                      {t('systemAdmin.roles.forbidBtn')}
                    </Button>
                  </Popconfirm>
                </div>
              </div>

              <div>
                <Typography.Text strong className="block mb-2 text-xs">
                  {t('systemAdmin.roles.appMastersHeading')} ({inspectedMasters.length})
                </Typography.Text>
                {inspectedMasters.length === 0 ? (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={t('systemAdmin.roles.noAppMasters')}
                  />
                ) : (
                  <Table<OpenUserInfoDTO>
                    rowKey="userId"
                    size="small"
                    pagination={false}
                    dataSource={inspectedMasters}
                    columns={[
                      {
                        title: t('systemAdmin.roles.memberColUserId'),
                        dataIndex: 'userId',
                        key: 'userId',
                        render: (uid: string, row) => (
                          <span className="apollo-mono text-xs">
                            {uid}
                            {row.name ? ` (${row.name})` : ''}
                          </span>
                        ),
                      },
                      {
                        title: t('common.actions'),
                        key: 'actions',
                        width: 200,
                        render: (_, row) => (
                          <Space size="small">
                            <Popconfirm
                              title={t('systemAdmin.roles.allowConfirm', {
                                appId: inspectedApp.appId,
                                userId: row.userId,
                              })}
                              onConfirm={() =>
                                allowMasterManageMutation.mutate({
                                  appId: inspectedApp.appId,
                                  userId: row.userId,
                                })
                              }
                            >
                              <Button
                                type="link"
                                size="small"
                                data-testid={`manage-master-row-allow-${row.userId}`}
                              >
                                {t('systemAdmin.roles.allowBtn')}
                              </Button>
                            </Popconfirm>
                            <Popconfirm
                              title={t('systemAdmin.roles.forbidConfirm', {
                                appId: inspectedApp.appId,
                                userId: row.userId,
                              })}
                              onConfirm={() =>
                                forbidMasterManageMutation.mutate({
                                  appId: inspectedApp.appId,
                                  userId: row.userId,
                                })
                              }
                            >
                              <Button
                                type="link"
                                danger
                                size="small"
                                data-testid={`manage-master-row-forbid-${row.userId}`}
                              >
                                {t('systemAdmin.roles.forbidBtn')}
                              </Button>
                            </Popconfirm>
                          </Space>
                        ),
                      },
                    ]}
                    data-testid="manage-master-current-table"
                  />
                )}
              </div>
            </div>
          )}
        </Card>
      </Col>
    </Row>
  );
}

// =============================================================================
// Tab 3: Server Config Management (PortalDB + ConfigDB)
// =============================================================================

type ServerConfigDbMode = 'portal-db' | 'config-db';

interface ServerConfigFormValues {
  key: string;
  cluster?: string;
  value: string;
  comment?: string;
}

function ServerConfigTab() {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<ServerConfigFormValues>();

  const [dbMode, setDbMode] = useState<ServerConfigDbMode>('portal-db');
  const [selectedEnv, setSelectedEnv] = useState<string>('');
  const [clusterFilter, setClusterFilter] = useState<string>('__all__');
  const [searchText, setSearchText] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<ServerConfigDTO | null>(null);
  const [useCustomCluster, setUseCustomCluster] = useState(false);

  const { data: envs = [], isLoading: envsLoading } = useQuery({
    queryKey: queryKeys.envs(),
    queryFn: fetchEnvs,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!selectedEnv && envs.length > 0) {
      setSelectedEnv(envs[0]);
    }
  }, [envs, selectedEnv]);

  const {
    data: portalConfigs = [],
    isLoading: portalLoading,
    isFetching: portalFetching,
    refetch: refetchPortal,
  } = useQuery({
    queryKey: queryKeys.systemAdminPortalDbConfigs(),
    queryFn: fetchPortalDBConfigs,
    enabled: dbMode === 'portal-db',
  });

  const {
    data: configDbConfigs = [],
    isLoading: configDbLoading,
    isFetching: configDbFetching,
    refetch: refetchConfigDb,
  } = useQuery({
    queryKey: queryKeys.systemAdminConfigDbConfigs(selectedEnv),
    queryFn: () => fetchConfigDBConfigs(selectedEnv),
    enabled: dbMode === 'config-db' && Boolean(selectedEnv),
  });

  const availableClusters = useMemo(() => {
    const set = new Set<string>(['default']);
    for (const row of configDbConfigs) {
      if (row.cluster?.trim()) {
        set.add(row.cluster.trim());
      }
    }
    return Array.from(set);
  }, [configDbConfigs]);

  const activeRows = dbMode === 'portal-db' ? portalConfigs : configDbConfigs;

  const filteredRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return activeRows.filter((row) => {
      if (
        dbMode === 'config-db' &&
        clusterFilter !== '__all__' &&
        (row.cluster || 'default') !== clusterFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        row.key.toLowerCase().includes(q) ||
        (row.value ?? '').toLowerCase().includes(q) ||
        (row.comment ?? '').toLowerCase().includes(q) ||
        (row.cluster ?? '').toLowerCase().includes(q)
      );
    });
  }, [activeRows, dbMode, clusterFilter, searchText]);

  const upsertPortalMutation = useMutation({
    mutationFn: upsertPortalDBConfig,
    onSuccess: (_, payload) => {
      message.success(t('systemAdmin.serverConfig.saveSuccess', { key: payload.key }));
      setModalOpen(false);
      setEditingRow(null);
      form.resetFields();
      void queryClient.invalidateQueries({
        queryKey: queryKeys.systemAdminPortalDbConfigs(),
      });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const upsertConfigDbMutation = useMutation({
    mutationFn: ({
      env,
      payload,
    }: {
      env: string;
      payload: { key: string; value: string; cluster: string; comment?: string };
    }) => upsertConfigDBConfig(env, payload),
    onSuccess: (_, { env, payload }) => {
      message.success(t('systemAdmin.serverConfig.saveSuccess', { key: payload.key }));
      setModalOpen(false);
      setEditingRow(null);
      form.resetFields();
      void queryClient.invalidateQueries({
        queryKey: queryKeys.systemAdminConfigDbConfigs(env),
      });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const deletePortalMutation = useMutation({
    mutationFn: (key: string) => deletePortalDBConfig(key),
    onSuccess: (_, key) => {
      message.success(t('systemAdmin.serverConfig.deleteSuccess', { key }));
      void queryClient.invalidateQueries({
        queryKey: queryKeys.systemAdminPortalDbConfigs(),
      });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const deleteConfigDbMutation = useMutation({
    mutationFn: ({ env, key, cluster }: { env: string; key: string; cluster: string }) =>
      deleteConfigDBConfig(env, key, cluster),
    onSuccess: (_, { env, key }) => {
      message.success(t('systemAdmin.serverConfig.deleteSuccess', { key }));
      void queryClient.invalidateQueries({
        queryKey: queryKeys.systemAdminConfigDbConfigs(env),
      });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const openAddModal = () => {
    setEditingRow(null);
    const defaultCluster = clusterFilter !== '__all__' ? clusterFilter : 'default';
    setUseCustomCluster(false);
    form.setFieldsValue({
      key: '',
      cluster: defaultCluster,
      value: '',
      comment: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (row: ServerConfigDTO) => {
    setEditingRow(row);
    const rowCluster = row.cluster || 'default';
    const isKnown = availableClusters.includes(rowCluster);
    setUseCustomCluster(!isKnown);
    form.setFieldsValue({
      key: row.key,
      cluster: rowCluster,
      value: row.value ?? '',
      comment: row.comment ?? '',
    });
    setModalOpen(true);
  };

  const handleSaveModal = async () => {
    const values = await form.validateFields();
    if (dbMode === 'portal-db') {
      upsertPortalMutation.mutate({
        key: values.key.trim(),
        value: values.value,
        comment: values.comment?.trim() ?? '',
      });
    } else {
      if (!selectedEnv) {
        message.warning(t('systemAdmin.serverConfig.noEnvAvailable'));
        return;
      }
      upsertConfigDbMutation.mutate({
        env: selectedEnv,
        payload: {
          key: values.key.trim(),
          cluster: (values.cluster ?? 'default').trim() || 'default',
          value: values.value,
          comment: values.comment?.trim() ?? '',
        },
      });
    }
  };

  const handleCopyValue = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      message.success(t('common.copied'));
    } catch {
      message.error(t('errors.requestFailed'));
    }
  };

  const columns: ColumnsType<ServerConfigDTO> = [
    {
      title: t('systemAdmin.serverConfig.colKey'),
      dataIndex: 'key',
      key: 'key',
      width: '24%',
      render: (key: string) => (
        <span className="apollo-mono apollo-key-text font-semibold text-xs">{key}</span>
      ),
    },
    ...(dbMode === 'config-db'
      ? [
          {
            title: t('systemAdmin.serverConfig.colCluster'),
            dataIndex: 'cluster',
            key: 'cluster',
            width: 130,
            render: (cluster?: string) => (
              <Tag className="apollo-mono m-0">{cluster || 'default'}</Tag>
            ),
          },
        ]
      : []),
    {
      title: t('systemAdmin.serverConfig.colValue'),
      dataIndex: 'value',
      key: 'value',
      render: (val: string) => (
        <div className="flex items-start justify-between gap-2">
          <pre className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap flex-1">
            {val ?? ''}
          </pre>
          <Tooltip title={t('common.copy')}>
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined />}
              onClick={() => void handleCopyValue(val ?? '')}
            />
          </Tooltip>
        </div>
      ),
    },
    {
      title: t('systemAdmin.serverConfig.colComment'),
      dataIndex: 'comment',
      key: 'comment',
      width: '18%',
      render: (comment?: string) => (
        <Typography.Text type="secondary" className="text-xs">
          {comment || '—'}
        </Typography.Text>
      ),
    },
    {
      title: t('systemAdmin.serverConfig.colUpdated'),
      key: 'updated',
      width: 170,
      render: (_, row) => (
        <div className="flex flex-col text-xs">
          <span>{row.dataChangeLastModifiedBy || row.dataChangeCreatedBy || '—'}</span>
          <Typography.Text type="secondary" className="text-xs apollo-mono">
            {formatTimestamp(row.dataChangeLastModifiedTime || row.dataChangeCreatedTime)}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 130,
      render: (_, row) => {
        const clusterName = row.cluster || 'default';
        return (
          <Space size="small">
            <Button
              type="link"
              size="small"
              icon={<EditOutlined />}
              onClick={() => openEditModal(row)}
              data-testid={`server-config-edit-${row.key}`}
            >
              {t('common.edit')}
            </Button>
            <Popconfirm
              title={
                dbMode === 'portal-db'
                  ? t('systemAdmin.serverConfig.deleteConfirmPortal', { key: row.key })
                  : t('systemAdmin.serverConfig.deleteConfirmConfig', {
                      key: row.key,
                      env: selectedEnv,
                      cluster: clusterName,
                    })
              }
              onConfirm={() => {
                if (dbMode === 'portal-db') {
                  deletePortalMutation.mutate(row.key);
                } else {
                  deleteConfigDbMutation.mutate({
                    env: selectedEnv,
                    key: row.key,
                    cluster: clusterName,
                  });
                }
              }}
              okText={t('common.delete')}
              okButtonProps={{ danger: true }}
              cancelText={t('common.cancel')}
            >
              <Button
                type="link"
                danger
                size="small"
                icon={<DeleteOutlined />}
                data-testid={`server-config-delete-${row.key}`}
              >
                {t('common.delete')}
              </Button>
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  const isTableLoading = dbMode === 'portal-db' ? portalLoading : configDbLoading || envsLoading;
  const isRefreshing = dbMode === 'portal-db' ? portalFetching : configDbFetching;

  return (
    <div className="flex flex-col gap-4" data-testid="system-admin-server-config-panel">
      <Card variant="outlined">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <Segmented<ServerConfigDbMode>
            value={dbMode}
            onChange={(val) => {
              setDbMode(val);
              setClusterFilter('__all__');
              setSearchText('');
            }}
            options={[
              {
                value: 'portal-db',
                icon: <DatabaseOutlined />,
                label: t('systemAdmin.serverConfig.portalDb'),
              },
              {
                value: 'config-db',
                icon: <CloudServerOutlined />,
                label: t('systemAdmin.serverConfig.configDb'),
              },
            ]}
            data-testid="server-config-db-switch"
          />

          {dbMode === 'config-db' && (
            <>
              <Select
                value={selectedEnv || undefined}
                loading={envsLoading}
                onChange={(val) => {
                  setSelectedEnv(val);
                  setClusterFilter('__all__');
                }}
                options={envs.map((env) => ({ value: env, label: env }))}
                style={{ width: 140 }}
                placeholder={t('systemAdmin.serverConfig.envLabel')}
                data-testid="config-db-env-select"
              />
              <Select
                value={clusterFilter}
                onChange={setClusterFilter}
                options={[
                  { value: '__all__', label: t('systemAdmin.serverConfig.allClusters') },
                  ...availableClusters.map((c) => ({ value: c, label: c })),
                ]}
                style={{ width: 160 }}
                data-testid="config-db-cluster-filter"
              />
            </>
          )}

          <Input
            allowClear
            prefix={<SearchOutlined className="opacity-50" />}
            placeholder={t('systemAdmin.serverConfig.searchPlaceholder')}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ width: 280, maxWidth: '100%' }}
            data-testid="server-config-search-input"
          />

          <Tag className="apollo-mono m-0" data-testid="server-config-count">
            {t('systemAdmin.serverConfig.totalCount', { count: filteredRows.length })}
          </Tag>

          <div className="ml-auto flex items-center gap-2">
            <Button
              icon={<ReloadOutlined />}
              loading={isRefreshing}
              onClick={() => {
                if (dbMode === 'portal-db') {
                  void refetchPortal();
                } else {
                  void refetchConfigDb();
                }
              }}
              data-testid="server-config-refresh-btn"
            >
              {t('common.refresh')}
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={dbMode === 'config-db' && !selectedEnv}
              onClick={openAddModal}
              data-testid="server-config-add-btn"
            >
              {t('systemAdmin.serverConfig.addBtn')}
            </Button>
          </div>
        </div>

        <Table<ServerConfigDTO>
          className="apollo-config-table"
          tableLayout="fixed"
          rowKey={(row) =>
            dbMode === 'config-db' ? `${row.cluster || 'default'}::${row.key}` : row.key
          }
          loading={isTableLoading}
          columns={columns}
          dataSource={filteredRows}
          size="middle"
          pagination={{
            defaultPageSize: 15,
            showSizeChanger: true,
            pageSizeOptions: ['10', '15', '30', '50'],
          }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('systemAdmin.serverConfig.empty')}
              />
            ),
          }}
          data-testid="server-config-table"
        />
      </Card>

      <Modal
        open={modalOpen}
        title={
          dbMode === 'portal-db'
            ? editingRow
              ? t('systemAdmin.serverConfig.modalEditPortalTitle')
              : t('systemAdmin.serverConfig.modalAddPortalTitle')
            : editingRow
              ? t('systemAdmin.serverConfig.modalEditConfigTitle', { env: selectedEnv })
              : t('systemAdmin.serverConfig.modalAddConfigTitle', { env: selectedEnv })
        }
        onCancel={() => {
          setModalOpen(false);
          setEditingRow(null);
          form.resetFields();
        }}
        onOk={() => void handleSaveModal()}
        confirmLoading={upsertPortalMutation.isPending || upsertConfigDbMutation.isPending}
        okButtonProps={{ 'data-testid': 'server-config-modal-submit' } as Record<string, string>}
        destroyOnHidden
        width={580}
        data-testid="server-config-modal"
      >
        <Form<ServerConfigFormValues> form={form} layout="vertical" className="mt-3">
          {dbMode === 'config-db' && (
            <>
              <Alert
                type="info"
                showIcon
                className="mb-4"
                title={t('systemAdmin.serverConfig.clusterIsolationHint')}
              />
              <div className="flex items-center justify-between mb-2">
                <Typography.Text strong className="text-xs">
                  {t('systemAdmin.serverConfig.clusterLabel')}
                </Typography.Text>
                <Space size={6}>
                  <Typography.Text type="secondary" className="text-xs">
                    {t('systemAdmin.serverConfig.clusterCustomToggle')}
                  </Typography.Text>
                  <Switch
                    size="small"
                    checked={useCustomCluster}
                    disabled={Boolean(editingRow)}
                    onChange={(checked) => {
                      setUseCustomCluster(checked);
                      if (!checked) {
                        const current = form.getFieldValue('cluster');
                        if (!availableClusters.includes(current)) {
                          form.setFieldValue('cluster', 'default');
                        }
                      }
                    }}
                    data-testid="server-config-cluster-mode-switch"
                  />
                </Space>
              </div>
              <Form.Item
                name="cluster"
                rules={[
                  {
                    required: true,
                    whitespace: true,
                    message: t('systemAdmin.serverConfig.clusterRequired'),
                  },
                ]}
              >
                {useCustomCluster ? (
                  <Input
                    disabled={Boolean(editingRow)}
                    placeholder={t('systemAdmin.serverConfig.clusterPlaceholder')}
                    data-testid="server-config-cluster-custom-input"
                  />
                ) : (
                  <Select
                    disabled={Boolean(editingRow)}
                    options={availableClusters.map((c) => ({ value: c, label: c }))}
                    data-testid="server-config-cluster-select"
                  />
                )}
              </Form.Item>
            </>
          )}

          <Form.Item
            name="key"
            label={t('systemAdmin.serverConfig.keyLabel')}
            rules={[
              {
                required: true,
                whitespace: true,
                message: t('systemAdmin.serverConfig.keyRequired'),
              },
            ]}
          >
            <Input
              disabled={Boolean(editingRow)}
              placeholder={t('systemAdmin.serverConfig.keyPlaceholder')}
              data-testid="server-config-key-input"
            />
          </Form.Item>

          <Form.Item
            name="value"
            label={t('systemAdmin.serverConfig.valueLabel')}
            rules={[{ required: true, message: t('systemAdmin.serverConfig.valueRequired') }]}
          >
            <Input.TextArea
              rows={4}
              placeholder={t('systemAdmin.serverConfig.valuePlaceholder')}
              className="apollo-mono"
              data-testid="server-config-value-input"
            />
          </Form.Item>

          <Form.Item name="comment" label={t('systemAdmin.serverConfig.commentLabel')}>
            <Input
              placeholder={t('systemAdmin.serverConfig.commentPlaceholder')}
              data-testid="server-config-comment-input"
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

// =============================================================================
// Tab 4: Danger Zone — Delete App / Cluster / AppNamespace
// =============================================================================

function DeleteResourcesTab({ currentUser }: { currentUser: OpenUserInfoDTO }) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const queryClient = useQueryClient();

  const { data: envs = [] } = useQuery({
    queryKey: queryKeys.envs(),
    queryFn: fetchEnvs,
    staleTime: 60_000,
  });

  // --- 1. Delete App state ---
  const [appIdInput, setAppIdInput] = useState('');
  const [inspectedApp, setInspectedApp] = useState<OpenAppDTO | null>(null);
  const [appConfirmText, setAppConfirmText] = useState('');

  const inspectAppMutation = useMutation({
    mutationFn: (appId: string) => lookupAppForDelete(appId),
    onSuccess: (app) => {
      if (!app?.appId) {
        setInspectedApp(null);
        message.warning(t('systemAdmin.deleteZone.appNotFound', { appId: appIdInput.trim() }));
        return;
      }
      setInspectedApp(app);
      setAppConfirmText('');
    },
    onError: (err: Error) => {
      setInspectedApp(null);
      setAppConfirmText('');
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const deleteAppMutation = useMutation({
    mutationFn: (appId: string) => deleteAppResource(appId, currentUser.userId),
    onSuccess: (_, appId) => {
      message.success(t('systemAdmin.deleteZone.appDeleted', { appId }));
      setInspectedApp(null);
      setAppConfirmText('');
      setAppIdInput('');
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
    onSettled: (_data, _error, appId) => {
      void invalidateAppMetadata(queryClient, appId);
      void invalidateAppTopology(queryClient, { appId });
    },
  });

  // --- 2. Delete Cluster state ---
  const [clusterEnv, setClusterEnv] = useState<string>('');
  const [clusterAppId, setClusterAppId] = useState('');
  const [clusterNameInput, setClusterNameInput] = useState('');
  const [inspectedCluster, setInspectedCluster] = useState<{
    env: string;
    cluster: OpenClusterDTO;
  } | null>(null);
  const [clusterConfirmText, setClusterConfirmText] = useState('');

  useEffect(() => {
    if (!clusterEnv && envs.length > 0) {
      setClusterEnv(envs[0]);
    }
  }, [envs, clusterEnv]);

  const inspectClusterMutation = useMutation({
    mutationFn: ({ env, appId, name }: { env: string; appId: string; name: string }) =>
      lookupClusterForDelete(env, appId, name),
    onSuccess: (cluster, vars) => {
      setInspectedCluster({ env: vars.env, cluster });
      setClusterConfirmText('');
    },
    onError: (err: Error) => {
      setInspectedCluster(null);
      setClusterConfirmText('');
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const deleteClusterMutation = useMutation({
    mutationFn: ({ env, appId, name }: { env: string; appId: string; name: string }) =>
      deleteClusterResource(env, appId, name, currentUser.userId),
    onSuccess: (_, { env, appId, name }) => {
      message.success(t('systemAdmin.deleteZone.clusterDeleted', { env, appId, cluster: name }));
      setInspectedCluster(null);
      setClusterConfirmText('');
      setClusterNameInput('');
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
    onSettled: (_data, _error, { env, appId, name }) => {
      void invalidateAppTopology(queryClient, { appId, env, clusterName: name });
    },
  });

  // --- 3. Delete AppNamespace state (declarative useQuery for lookup + /deletion-check) ---
  const [nsAppId, setNsAppId] = useState('');
  const [nsNameInput, setNsNameInput] = useState('');
  const [appNsTarget, setAppNsTarget] = useState<{
    appId: string;
    namespaceName: string;
  } | null>(null);
  const [inspectSeq, setInspectSeq] = useState(0);
  const [nsConfirmText, setNsConfirmText] = useState('');

  const resetAppNsState = () => {
    setAppNsTarget(null);
    setNsConfirmText('');
  };

  const triggerInspectAppNs = (targetAppId: string, targetNsName: string) => {
    const appId = targetAppId.trim();
    const namespaceName = targetNsName.trim();
    if (!appId || !namespaceName) return;
    setNsConfirmText('');
    setAppNsTarget({ appId, namespaceName });
    setInspectSeq((seq) => seq + 1);
  };

  const appNsLookupQuery = useQuery({
    queryKey: [
      ...queryKeys.systemAdminDeleteInspectAppNs(
        appNsTarget?.appId ?? '',
        appNsTarget?.namespaceName ?? '',
      ),
      inspectSeq,
    ],
    queryFn: async (): Promise<{
      existsInPortal: boolean;
      appNamespace: OpenAppNamespaceDTO | null;
    }> => {
      try {
        const result = await lookupAppNamespaceForDelete(
          appNsTarget!.appId,
          appNsTarget!.namespaceName,
        );
        return { existsInPortal: true, appNamespace: result ?? null };
      } catch (err) {
        if (err instanceof ApiError && err.status === 400) {
          return { existsInPortal: false, appNamespace: null };
        }
        throw err;
      }
    },
    enabled: Boolean(appNsTarget),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });

  const deletionCheckQuery = useQuery({
    queryKey: [
      ...queryKeys.systemAdminDeleteInspectAppNsCheck(
        appNsTarget?.appId ?? '',
        appNsTarget?.namespaceName ?? '',
      ),
      inspectSeq,
    ],
    queryFn: () => checkAppNamespaceDeletion(appNsTarget!.appId, appNsTarget!.namespaceName),
    enabled: Boolean(appNsTarget),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });

  const inspectedAppNs = appNsLookupQuery.data?.appNamespace ?? null;
  const deletionCheck = deletionCheckQuery.data ?? null;
  const lookupError = appNsLookupQuery.isError
    ? appNsLookupQuery.error instanceof Error
      ? appNsLookupQuery.error.message
      : t('errors.requestFailed')
    : null;
  const deletionCheckError = deletionCheckQuery.isError
    ? deletionCheckQuery.error instanceof Error
      ? deletionCheckQuery.error.message
      : t('errors.requestFailed')
    : null;
  const nsNotInPortal = Boolean(
    appNsTarget &&
      (appNsLookupQuery.data?.existsInPortal === false || deletionCheck?.existsInPortal === false),
  );
  const nsInspecting =
    Boolean(appNsTarget) && (appNsLookupQuery.isFetching || deletionCheckQuery.isFetching);
  const retryingDeletionCheck = Boolean(appNsTarget) && deletionCheckQuery.isFetching;

  const deleteAppNsMutation = useMutation({
    mutationFn: ({
      appId,
      namespaceName,
      recovery,
    }: {
      appId: string;
      namespaceName: string;
      recovery: boolean;
    }) => deleteAppNamespaceResource(appId, namespaceName, currentUser.userId, recovery),
    onSuccess: (_, { appId, namespaceName, recovery }) => {
      message.success(
        recovery
          ? t('systemAdmin.deleteZone.appNsRecovered', { name: namespaceName })
          : t('systemAdmin.deleteZone.appNsDeleted', { name: namespaceName }),
      );
      setNsConfirmText('');
      if (recovery) {
        triggerInspectAppNs(appId, namespaceName);
      } else {
        resetAppNsState();
        setNsNameInput('');
      }
    },
    onError: (err: Error, { appId, namespaceName, recovery }) => {
      message.error(err.message || t('errors.requestFailed'));
      if (recovery) {
        triggerInspectAppNs(appId, namespaceName);
      }
    },
    onSettled: (_data, _error, { appId }) => {
      void invalidateAppTopology(queryClient, { appId });
    },
  });

  const remainingEnvs = useMemo(
    () =>
      (deletionCheck?.environments ?? []).filter((e) => e.status === 'REMAINING').map((e) => e.env),
    [deletionCheck],
  );

  const uncheckedEnvs = useMemo(
    () =>
      (deletionCheck?.environments ?? [])
        .filter((e) => e.status === 'UNREACHABLE' || e.status === 'SKIPPED')
        .map((e) => e.env),
    [deletionCheck],
  );

  const showNormalDeleteAppNs = Boolean(
    inspectedAppNs && (!deletionCheck || deletionCheck.existsInPortal),
  );
  // Require a successful lookup + /deletion-check result before enabling app-wide Delete so
  // partial deletion cannot proceed blindly when an env/check endpoint returns 503.
  const canNormalDeleteAppNs = Boolean(
    inspectedAppNs &&
      !lookupError &&
      deletionCheck &&
      !deletionCheckError &&
      !deletionCheckQuery.isFetching &&
      deletionCheck.existsInPortal,
  );
  const canRecoveryCleanupAppNs = Boolean(
    deletionCheck &&
      !deletionCheckError &&
      !deletionCheckQuery.isFetching &&
      !deletionCheck.existsInPortal &&
      remainingEnvs.length > 0,
  );
  const activeAppNsTargetName = deletionCheck?.namespaceName ?? inspectedAppNs?.name ?? '';
  const activeAppNsTargetAppId = deletionCheck?.appId ?? inspectedAppNs?.appId ?? '';

  const renderDeletionStatusTag = (status: string) => {
    switch (status) {
      case 'REMAINING':
        return <Tag color="warning">{t('systemAdmin.deleteZone.statusRemaining')}</Tag>;
      case 'ABSENT':
        return <Tag color="success">{t('systemAdmin.deleteZone.statusAbsent')}</Tag>;
      case 'UNREACHABLE':
        return <Tag color="error">{t('systemAdmin.deleteZone.statusUnreachable')}</Tag>;
      case 'SKIPPED':
        return <Tag>{t('systemAdmin.deleteZone.statusSkipped')}</Tag>;
      default:
        return <Tag>{status}</Tag>;
    }
  };

  const dangerCardStyle: React.CSSProperties = {
    borderLeft: `3px solid ${token.colorErrorBorder}`,
  };

  return (
    <div className="flex flex-col gap-4" data-testid="system-admin-delete-panel">
      <Alert
        type="warning"
        showIcon
        icon={<WarningOutlined />}
        title={t('systemAdmin.deleteZone.warningTitle')}
        description={t('systemAdmin.deleteZone.warningDesc')}
      />

      {/* 1. Delete Application */}
      <Card
        variant="outlined"
        style={dangerCardStyle}
        title={
          <Space>
            <ExclamationCircleOutlined style={{ color: token.colorError }} />
            <span>{t('systemAdmin.deleteZone.appCardTitle')}</span>
          </Space>
        }
        data-testid="delete-app-card"
      >
        <Typography.Paragraph type="secondary" className="text-sm mb-4">
          {t('systemAdmin.deleteZone.appCardDesc')}
        </Typography.Paragraph>

        <div className="flex flex-wrap items-center gap-3">
          <Input
            allowClear
            placeholder={t('systemAdmin.deleteZone.appIdPlaceholder')}
            value={appIdInput}
            onChange={(e) => {
              setAppIdInput(e.target.value);
              setInspectedApp(null);
              setAppConfirmText('');
            }}
            onPressEnter={() => {
              if (appIdInput.trim()) inspectAppMutation.mutate(appIdInput.trim());
            }}
            style={{ width: 280, maxWidth: '100%' }}
            data-testid="delete-app-id-input"
          />
          <Button
            icon={<SearchOutlined />}
            loading={inspectAppMutation.isPending}
            disabled={!appIdInput.trim()}
            onClick={() => inspectAppMutation.mutate(appIdInput.trim())}
            data-testid="delete-app-lookup-btn"
          >
            {t('systemAdmin.deleteZone.inspectAppBtn')}
          </Button>
        </div>

        {inspectedApp && (
          <div className="mt-4 flex flex-col gap-4" data-testid="delete-app-inspected">
            <Descriptions size="small" bordered column={{ xs: 1, sm: 2 }}>
              <Descriptions.Item label={t('systemAdmin.deleteZone.appIdLabel')}>
                <span className="apollo-mono font-semibold">{inspectedApp.appId}</span>
              </Descriptions.Item>
              <Descriptions.Item label={t('systemAdmin.deleteZone.fieldAppName')}>
                {inspectedApp.name}
              </Descriptions.Item>
              <Descriptions.Item label={t('systemAdmin.deleteZone.fieldOrg')}>
                {inspectedApp.orgName} ({inspectedApp.orgId})
              </Descriptions.Item>
              <Descriptions.Item label={t('systemAdmin.deleteZone.fieldOwner')}>
                {inspectedApp.ownerName}
              </Descriptions.Item>
            </Descriptions>

            <div className="flex flex-wrap items-center gap-3">
              <Input
                placeholder={t('systemAdmin.deleteZone.confirmLabel', {
                  target: inspectedApp.appId,
                })}
                value={appConfirmText}
                onChange={(e) => setAppConfirmText(e.target.value)}
                style={{ width: 320, maxWidth: '100%' }}
                data-testid="delete-app-confirm-input"
              />
              <Button
                type="primary"
                danger
                icon={<DeleteOutlined />}
                disabled={appConfirmText.trim() !== inspectedApp.appId}
                loading={deleteAppMutation.isPending}
                onClick={() => deleteAppMutation.mutate(inspectedApp.appId)}
                data-testid="delete-app-submit-btn"
              >
                {t('systemAdmin.deleteZone.deleteAppBtn')}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* 2. Delete Cluster */}
      <Card
        variant="outlined"
        style={dangerCardStyle}
        title={
          <Space>
            <ExclamationCircleOutlined style={{ color: token.colorError }} />
            <span>{t('systemAdmin.deleteZone.clusterCardTitle')}</span>
          </Space>
        }
        data-testid="delete-cluster-card"
      >
        <Typography.Paragraph type="secondary" className="text-sm mb-4">
          {t('systemAdmin.deleteZone.clusterCardDesc')}
        </Typography.Paragraph>

        <div className="flex flex-wrap items-center gap-3">
          <Select
            value={clusterEnv || undefined}
            onChange={(val) => {
              setClusterEnv(val);
              setInspectedCluster(null);
              setClusterConfirmText('');
            }}
            options={envs.map((env) => ({ value: env, label: env }))}
            placeholder={t('systemAdmin.deleteZone.envLabel')}
            style={{ width: 140 }}
            data-testid="delete-cluster-env-select"
          />
          <Input
            allowClear
            placeholder={t('systemAdmin.deleteZone.appIdPlaceholder')}
            value={clusterAppId}
            onChange={(e) => {
              setClusterAppId(e.target.value);
              setInspectedCluster(null);
              setClusterConfirmText('');
            }}
            style={{ width: 220, maxWidth: '100%' }}
            data-testid="delete-cluster-app-input"
          />
          <Input
            allowClear
            placeholder={t('systemAdmin.deleteZone.clusterNamePlaceholder')}
            value={clusterNameInput}
            onChange={(e) => {
              setClusterNameInput(e.target.value);
              setInspectedCluster(null);
              setClusterConfirmText('');
            }}
            style={{ width: 220, maxWidth: '100%' }}
            data-testid="delete-cluster-name-input"
          />
          <Button
            icon={<SearchOutlined />}
            loading={inspectClusterMutation.isPending}
            disabled={!clusterEnv || !clusterAppId.trim() || !clusterNameInput.trim()}
            onClick={() =>
              inspectClusterMutation.mutate({
                env: clusterEnv,
                appId: clusterAppId.trim(),
                name: clusterNameInput.trim(),
              })
            }
            data-testid="delete-cluster-lookup-btn"
          >
            {t('systemAdmin.deleteZone.inspectClusterBtn')}
          </Button>
        </div>

        {inspectedCluster && (
          <div className="mt-4 flex flex-col gap-4" data-testid="delete-cluster-inspected">
            <Descriptions size="small" bordered column={{ xs: 1, sm: 3 }}>
              <Descriptions.Item label={t('systemAdmin.deleteZone.envLabel')}>
                <Tag color="blue" className="apollo-mono m-0">
                  {inspectedCluster.env}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label={t('systemAdmin.deleteZone.appIdLabel')}>
                <span className="apollo-mono font-semibold">{inspectedCluster.cluster.appId}</span>
              </Descriptions.Item>
              <Descriptions.Item label={t('systemAdmin.deleteZone.clusterNameLabel')}>
                <span className="apollo-mono font-semibold">{inspectedCluster.cluster.name}</span>
              </Descriptions.Item>
              <Descriptions.Item label={t('systemAdmin.deleteZone.fieldCreatedBy')}>
                {inspectedCluster.cluster.dataChangeCreatedBy || '—'}
              </Descriptions.Item>
              <Descriptions.Item label={t('systemAdmin.deleteZone.fieldComment')} span={2}>
                {inspectedCluster.cluster.comment || '—'}
              </Descriptions.Item>
            </Descriptions>

            <div className="flex flex-wrap items-center gap-3">
              <Input
                placeholder={t('systemAdmin.deleteZone.confirmLabel', {
                  target: inspectedCluster.cluster.name,
                })}
                value={clusterConfirmText}
                onChange={(e) => setClusterConfirmText(e.target.value)}
                style={{ width: 320, maxWidth: '100%' }}
                data-testid="delete-cluster-confirm-input"
              />
              <Button
                type="primary"
                danger
                icon={<DeleteOutlined />}
                disabled={clusterConfirmText.trim() !== inspectedCluster.cluster.name}
                loading={deleteClusterMutation.isPending}
                onClick={() =>
                  deleteClusterMutation.mutate({
                    env: inspectedCluster.env,
                    appId: inspectedCluster.cluster.appId,
                    name: inspectedCluster.cluster.name,
                  })
                }
                data-testid="delete-cluster-submit-btn"
              >
                {t('systemAdmin.deleteZone.deleteClusterBtn')}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* 3. Delete AppNamespace (with deletion-check & recovery=true) */}
      <Card
        variant="outlined"
        style={dangerCardStyle}
        title={
          <Space>
            <ExclamationCircleOutlined style={{ color: token.colorError }} />
            <span>{t('systemAdmin.deleteZone.appNsCardTitle')}</span>
          </Space>
        }
        data-testid="delete-appns-card"
      >
        <Typography.Paragraph type="secondary" className="text-sm mb-4">
          {t('systemAdmin.deleteZone.appNsCardDesc')}
        </Typography.Paragraph>

        <div className="flex flex-wrap items-center gap-3">
          <Input
            allowClear
            placeholder={t('systemAdmin.deleteZone.appIdPlaceholder')}
            value={nsAppId}
            onChange={(e) => {
              setNsAppId(e.target.value);
              resetAppNsState();
            }}
            style={{ width: 220, maxWidth: '100%' }}
            data-testid="delete-appns-app-input"
          />
          <Input
            allowClear
            placeholder={t('systemAdmin.deleteZone.namespaceNamePlaceholder')}
            value={nsNameInput}
            onChange={(e) => {
              setNsNameInput(e.target.value);
              resetAppNsState();
            }}
            style={{ width: 240, maxWidth: '100%' }}
            data-testid="delete-appns-name-input"
          />
          <Button
            icon={<SearchOutlined />}
            loading={nsInspecting}
            disabled={!nsAppId.trim() || !nsNameInput.trim()}
            onClick={() => triggerInspectAppNs(nsAppId, nsNameInput)}
            data-testid="delete-appns-lookup-btn"
          >
            {t('systemAdmin.deleteZone.inspectAppNsBtn')}
          </Button>
        </div>

        {(inspectedAppNs ||
          deletionCheck ||
          lookupError ||
          deletionCheckError ||
          nsNotInPortal) && (
          <div className="mt-4 flex flex-col gap-4" data-testid="delete-appns-inspected">
            {lookupError && (
              <Alert
                type="error"
                showIcon
                data-testid="admin-appns-lookup-error-alert"
                title={t('errors.lookupNamespaceFailedTitle')}
                description={lookupError}
                action={
                  <Button
                    size="small"
                    loading={appNsLookupQuery.isFetching}
                    onClick={() => void appNsLookupQuery.refetch()}
                    data-testid="admin-appns-lookup-retry-btn"
                  >
                    {t('errors.retryBtn')}
                  </Button>
                }
              />
            )}

            {(inspectedAppNs || nsNotInPortal) && (
              <Descriptions size="small" bordered column={{ xs: 1, sm: 3 }}>
                <Descriptions.Item label={t('systemAdmin.deleteZone.portalStatusLabel')}>
                  <Tag
                    color={nsNotInPortal ? 'warning' : 'processing'}
                    data-testid="delete-appns-portal-status"
                  >
                    {nsNotInPortal
                      ? t('systemAdmin.deleteZone.portalAbsent')
                      : t('systemAdmin.deleteZone.portalExists')}
                  </Tag>
                </Descriptions.Item>
                {inspectedAppNs && (
                  <>
                    <Descriptions.Item label={t('systemAdmin.deleteZone.fieldFormat')}>
                      <Tag className="apollo-mono m-0">{inspectedAppNs.format}</Tag>
                    </Descriptions.Item>
                    <Descriptions.Item label={t('systemAdmin.deleteZone.fieldVisibility')}>
                      <Tag color={inspectedAppNs.isPublic ? 'blue' : 'default'} className="m-0">
                        {inspectedAppNs.isPublic
                          ? t('systemAdmin.deleteZone.publicTag')
                          : t('systemAdmin.deleteZone.privateTag')}
                      </Tag>
                    </Descriptions.Item>
                  </>
                )}
              </Descriptions>
            )}

            {deletionCheck && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Typography.Text strong className="text-xs">
                    {t('systemAdmin.deleteZone.deletionCheckTitle')}
                  </Typography.Text>
                  <Button
                    size="small"
                    icon={<ReloadOutlined />}
                    loading={nsInspecting}
                    onClick={() =>
                      triggerInspectAppNs(deletionCheck.appId, deletionCheck.namespaceName)
                    }
                    data-testid="delete-appns-recheck-btn"
                  >
                    {t('systemAdmin.deleteZone.recheckBtn')}
                  </Button>
                </div>

                <Table<AppNamespaceDeletionCheckEnvDTO>
                  rowKey="env"
                  size="small"
                  pagination={false}
                  dataSource={deletionCheck.environments ?? []}
                  columns={[
                    {
                      title: t('systemAdmin.deleteZone.envCol'),
                      dataIndex: 'env',
                      key: 'env',
                      width: 140,
                      render: (env: string) => (
                        <Tag color="blue" className="apollo-mono m-0">
                          {env}
                        </Tag>
                      ),
                    },
                    {
                      title: t('systemAdmin.deleteZone.statusCol'),
                      dataIndex: 'status',
                      key: 'status',
                      width: 160,
                      render: (status: string) => renderDeletionStatusTag(status),
                    },
                    {
                      title: t('systemAdmin.deleteZone.messageCol'),
                      dataIndex: 'message',
                      key: 'message',
                      render: (msg?: string) => (
                        <Typography.Text type="secondary" className="text-xs">
                          {msg || '—'}
                        </Typography.Text>
                      ),
                    },
                  ]}
                  data-testid="delete-appns-check-table"
                />
              </div>
            )}

            {deletionCheckError && (
              <Alert
                type="error"
                showIcon
                data-testid="admin-deletion-check-error-alert"
                title={t('errors.deletionCheckFailedTitle')}
                description={`${t('errors.deletionCheckFailedDesc')} (${deletionCheckError})`}
                action={
                  <Button
                    size="small"
                    loading={retryingDeletionCheck}
                    onClick={() => void deletionCheckQuery.refetch()}
                    data-testid="admin-deletion-check-retry-btn"
                  >
                    {t('errors.retryBtn')}
                  </Button>
                }
              />
            )}

            {canRecoveryCleanupAppNs && (
              <Alert
                type="warning"
                showIcon
                title={t('systemAdmin.deleteZone.recoveryHint', {
                  envs: remainingEnvs.join(', '),
                })}
                description={
                  uncheckedEnvs.length > 0
                    ? t('systemAdmin.deleteZone.recoveryUncheckedHint', {
                        envs: uncheckedEnvs.join(', '),
                      })
                    : undefined
                }
                data-testid="delete-appns-recovery-alert"
              />
            )}

            {!showNormalDeleteAppNs && !canRecoveryCleanupAppNs && deletionCheck && (
              <Alert type="info" showIcon title={t('systemAdmin.deleteZone.noRemainingHint')} />
            )}

            {(showNormalDeleteAppNs || canRecoveryCleanupAppNs) && activeAppNsTargetName && (
              <div className="flex flex-wrap items-center gap-3">
                <Input
                  placeholder={t('systemAdmin.deleteZone.confirmLabel', {
                    target: activeAppNsTargetName,
                  })}
                  value={nsConfirmText}
                  onChange={(e) => setNsConfirmText(e.target.value)}
                  style={{ width: 320, maxWidth: '100%' }}
                  data-testid="delete-appns-confirm-input"
                />

                {showNormalDeleteAppNs && (
                  <Button
                    type="primary"
                    danger
                    icon={<DeleteOutlined />}
                    disabled={
                      !canNormalDeleteAppNs ||
                      retryingDeletionCheck ||
                      nsConfirmText.trim() !== activeAppNsTargetName
                    }
                    loading={deleteAppNsMutation.isPending}
                    onClick={() =>
                      deleteAppNsMutation.mutate({
                        appId: activeAppNsTargetAppId,
                        namespaceName: activeAppNsTargetName,
                        recovery: false,
                      })
                    }
                    data-testid="delete-appns-submit-btn"
                  >
                    {t('systemAdmin.deleteZone.deleteAppNsBtn')}
                  </Button>
                )}

                {canRecoveryCleanupAppNs && (
                  <Button
                    type="primary"
                    danger
                    icon={<DeleteOutlined />}
                    disabled={nsConfirmText.trim() !== activeAppNsTargetName}
                    loading={deleteAppNsMutation.isPending}
                    onClick={() =>
                      deleteAppNsMutation.mutate({
                        appId: activeAppNsTargetAppId,
                        namespaceName: activeAppNsTargetName,
                        recovery: true,
                      })
                    }
                    data-testid="delete-appns-recovery-btn"
                  >
                    {t('systemAdmin.deleteZone.recoveryBtn')}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

// =============================================================================
// Tab 5: System Info & Health Check
// =============================================================================

interface InstanceHealthState {
  status: 'unknown' | 'checking' | 'up' | 'down';
  code?: string;
  detail?: string;
}

function SystemInfoTab() {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const [healthMap, setHealthMap] = useState<Record<string, InstanceHealthState>>({});
  const [checkingAll, setCheckingAll] = useState(false);

  const {
    data: systemInfo,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: queryKeys.systemAdminSystemInfo(),
    queryFn: fetchSystemInfo,
  });

  const summary = useMemo(() => {
    const envs = systemInfo?.environments ?? [];
    let activeEnvs = 0;
    let configNodes = 0;
    let adminNodes = 0;
    const allInstanceIds: string[] = [];

    for (const env of envs) {
      if (env.active) activeEnvs += 1;
      for (const s of env.configServices ?? []) {
        configNodes += 1;
        allInstanceIds.push(s.instanceId);
      }
      for (const s of env.adminServices ?? []) {
        adminNodes += 1;
        allInstanceIds.push(s.instanceId);
      }
    }
    return {
      totalEnvs: envs.length,
      activeEnvs,
      configNodes,
      adminNodes,
      allInstanceIds,
    };
  }, [systemInfo]);

  const runHealthCheck = useCallback(
    async (instanceId: string, silent = false) => {
      setHealthMap((prev) => ({
        ...prev,
        [instanceId]: { status: 'checking' },
      }));
      try {
        const res = await checkInstanceHealth(instanceId);
        const code = res?.status?.code ?? 'UNKNOWN';
        const isUp = code.toUpperCase() === 'UP';
        setHealthMap((prev) => ({
          ...prev,
          [instanceId]: {
            status: isUp ? 'up' : 'down',
            code,
            detail: res?.status?.description,
          },
        }));
        if (!silent) {
          if (isUp) {
            message.success(t('systemAdmin.systemInfo.healthUpToast', { instanceId }));
          } else {
            message.error(
              t('systemAdmin.systemInfo.healthDownToast', { instanceId, status: code }),
            );
          }
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : t('errors.requestFailed');
        setHealthMap((prev) => ({
          ...prev,
          [instanceId]: { status: 'down', code: 'ERROR', detail: errMsg },
        }));
        if (!silent) {
          message.error(`${instanceId}: ${errMsg}`);
        }
      }
    },
    [message, t],
  );

  const handleCheckAll = async () => {
    if (summary.allInstanceIds.length === 0) return;
    setCheckingAll(true);
    try {
      await Promise.allSettled(summary.allInstanceIds.map((id) => runHealthCheck(id, true)));
    } finally {
      setCheckingAll(false);
    }
  };

  const renderHealthBadge = (instanceId: string) => {
    const state = healthMap[instanceId];
    if (!state || state.status === 'unknown') {
      return <Badge status="default" text={t('systemAdmin.systemInfo.healthUnknown')} />;
    }
    if (state.status === 'checking') {
      return <Badge status="processing" text={t('systemAdmin.systemInfo.healthChecking')} />;
    }
    if (state.status === 'up') {
      return <Badge status="success" text={state.code || t('systemAdmin.systemInfo.healthUp')} />;
    }
    return (
      <Tooltip title={state.detail}>
        <Badge status="error" text={state.code || t('systemAdmin.systemInfo.healthDown')} />
      </Tooltip>
    );
  };

  const buildServiceColumns = (): ColumnsType<ServiceDTO> => [
    {
      title: t('systemAdmin.systemInfo.colAppName'),
      dataIndex: 'appName',
      key: 'appName',
      width: 210,
      render: (appName: string) => <Tag className="apollo-mono m-0">{appName}</Tag>,
    },
    {
      title: t('systemAdmin.systemInfo.colInstanceId'),
      dataIndex: 'instanceId',
      key: 'instanceId',
      render: (id: string) => <span className="apollo-mono text-xs">{id}</span>,
    },
    {
      title: t('systemAdmin.systemInfo.colHomepage'),
      dataIndex: 'homepageUrl',
      key: 'homepageUrl',
      render: (url: string) => (
        <Typography.Link
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="apollo-mono text-xs"
        >
          {url}
        </Typography.Link>
      ),
    },
    {
      title: t('systemAdmin.systemInfo.colHealth'),
      key: 'health',
      width: 150,
      render: (_, row) => (
        <span data-testid={`health-badge-${row.instanceId}`}>
          {renderHealthBadge(row.instanceId)}
        </span>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 130,
      render: (_, row) => (
        <Button
          size="small"
          icon={<HeartOutlined />}
          loading={healthMap[row.instanceId]?.status === 'checking'}
          onClick={() => void runHealthCheck(row.instanceId)}
          data-testid={`health-check-btn-${row.instanceId}`}
        >
          {t('systemAdmin.systemInfo.healthCheckBtn')}
        </Button>
      ),
    },
  ];

  if (isLoading) {
    return (
      <Card variant="outlined">
        <div className="py-12 flex justify-center">
          <Spin size="large" />
        </div>
      </Card>
    );
  }

  const environments = systemInfo?.environments ?? [];

  return (
    <div className="flex flex-col gap-4" data-testid="system-admin-system-info-panel">
      {/* Portal Overview Bar */}
      <Card variant="outlined">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Row gutter={[24, 12]} className="flex-1">
            <Col xs={12} sm={6}>
              <Statistic
                title={t('systemAdmin.systemInfo.portalVersion')}
                value={systemInfo?.version || t('systemAdmin.systemInfo.unknownVersion')}
                styles={{ content: { fontSize: 18 } }}
              />
            </Col>
            <Col xs={12} sm={6}>
              <Statistic
                title={t('systemAdmin.systemInfo.environmentsCount')}
                value={`${summary.activeEnvs} / ${summary.totalEnvs}`}
                styles={{ content: { fontSize: 18 } }}
              />
            </Col>
            <Col xs={12} sm={6}>
              <Statistic
                title={t('systemAdmin.systemInfo.configServicesCount')}
                value={summary.configNodes}
                styles={{ content: { fontSize: 18 } }}
              />
            </Col>
            <Col xs={12} sm={6}>
              <Statistic
                title={t('systemAdmin.systemInfo.adminServicesCount')}
                value={summary.adminNodes}
                styles={{ content: { fontSize: 18 } }}
              />
            </Col>
          </Row>

          <Space>
            <Button
              icon={<HeartOutlined />}
              loading={checkingAll}
              disabled={summary.allInstanceIds.length === 0}
              onClick={() => void handleCheckAll()}
              data-testid="system-info-check-all-btn"
            >
              {t('systemAdmin.systemInfo.checkAllBtn')}
            </Button>
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              loading={isFetching}
              onClick={() => {
                setHealthMap({});
                void refetch();
              }}
              data-testid="system-info-refresh-btn"
            >
              {t('common.refresh')}
            </Button>
          </Space>
        </div>
      </Card>

      {environments.length === 0 ? (
        <Card variant="outlined">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('systemAdmin.systemInfo.noEnvironments')}
          />
        </Card>
      ) : (
        environments.map((envInfo) => (
          <Card
            key={envInfo.env}
            variant="outlined"
            title={
              <Space size="middle">
                <Tag color="blue" className="apollo-mono m-0 text-sm">
                  {envInfo.env}
                </Tag>
                <Badge
                  status={envInfo.active ? 'success' : 'error'}
                  text={
                    envInfo.active
                      ? t('systemAdmin.systemInfo.envActive')
                      : t('systemAdmin.systemInfo.envInactive')
                  }
                />
              </Space>
            }
            extra={
              <Typography.Text type="secondary" className="text-xs apollo-mono">
                {t('systemAdmin.systemInfo.metaServer')}: {envInfo.metaServerAddress || '—'}
              </Typography.Text>
            }
            data-testid={`system-info-env-${envInfo.env}`}
          >
            {envInfo.errorMessage && (
              <Alert type="error" showIcon className="mb-4" title={envInfo.errorMessage} />
            )}

            <Typography.Text strong className="block mb-2 text-xs">
              {t('systemAdmin.systemInfo.configServicesTitle')} (
              {envInfo.configServices?.length ?? 0})
            </Typography.Text>
            <Table<ServiceDTO>
              rowKey="instanceId"
              size="small"
              pagination={false}
              columns={buildServiceColumns()}
              dataSource={envInfo.configServices ?? []}
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={t('systemAdmin.systemInfo.noInstances')}
                  />
                ),
              }}
              data-testid={`system-info-config-table-${envInfo.env}`}
            />

            <Divider className="my-4" />

            <Typography.Text strong className="block mb-2 text-xs">
              {t('systemAdmin.systemInfo.adminServicesTitle')} ({envInfo.adminServices?.length ?? 0}
              )
            </Typography.Text>
            <Table<ServiceDTO>
              rowKey="instanceId"
              size="small"
              pagination={false}
              columns={buildServiceColumns()}
              dataSource={envInfo.adminServices ?? []}
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={t('systemAdmin.systemInfo.noInstances')}
                  />
                ),
              }}
              data-testid={`system-info-admin-table-${envInfo.env}`}
            />
          </Card>
        ))
      )}
    </div>
  );
}

// =============================================================================
// Main Page: SystemAdminPage
// =============================================================================

export function SystemAdminPage({ currentUser: propUser }: SystemAdminPageProps) {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const { data: fetchedUser, isLoading: userLoading } = useQuery({
    queryKey: queryKeys.currentUser(),
    queryFn: fetchCurrentUser,
    enabled: !propUser,
  });

  const currentUser = propUser ?? fetchedUser;

  const { data: rootPerm, isLoading: permLoading } = useQuery({
    queryKey: queryKeys.permRoot(currentUser?.userId),
    queryFn: () => checkRootPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
  });

  const isSuperAdmin = Boolean(rootPerm?.hasPermission);

  const rawTab = searchParams.get('tab') as SystemAdminTabKey | null;
  const activeTab: SystemAdminTabKey = rawTab && VALID_TABS.has(rawTab) ? rawTab : 'users';
  const isExplicitAdminTab = Boolean(rawTab && rawTab !== 'users' && VALID_TABS.has(rawTab));

  const handleTabChange = (nextKey: string) => {
    const key = VALID_TABS.has(nextKey as SystemAdminTabKey)
      ? (nextKey as SystemAdminTabKey)
      : 'users';
    setSearchParams({ tab: key }, { replace: true });
  };

  if (userLoading || permLoading || !currentUser) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-12 flex justify-center">
        <Spin size="large" />
      </div>
    );
  }

  // Non-super-admin self-service mode: hide the 4 super-admin-only tabs unless
  // explicitly targeted via `?tab=roles|server-config|delete|system-info`.
  if (!isSuperAdmin) {
    if (isExplicitAdminTab) {
      return (
        <div
          className="max-w-7xl mx-auto px-6 py-6 flex flex-col gap-4"
          data-testid="system-admin-page"
        >
          <div>
            <Typography.Title level={3} style={{ margin: 0 }}>
              {t('systemAdmin.title')}
            </Typography.Title>
            <Typography.Text type="secondary" className="text-sm block mt-1">
              {t('systemAdmin.subtitle')}
            </Typography.Text>
          </div>
          <SuperAdminRequiredCard />
        </div>
      );
    }

    return (
      <div
        className="max-w-7xl mx-auto px-6 py-6 flex flex-col gap-4"
        data-testid="system-admin-page"
      >
        <div data-testid="account-settings-header">
          <Typography.Title level={3} style={{ margin: 0 }}>
            {t('nav.accountSettings', {
              defaultValue: t('systemAdmin.users.selfOnlyNoticeTitle'),
            })}
          </Typography.Title>
          <Typography.Text type="secondary" className="text-sm block mt-1">
            {t('systemAdmin.users.selfOnlyNoticeDesc')}
          </Typography.Text>
        </div>
        <UsersTab currentUser={currentUser} isSuperAdmin={false} />
      </div>
    );
  }

  const tabItems = [
    {
      key: 'users',
      label: (
        <span data-testid="system-admin-tab-users">
          <UserOutlined className="mr-1.5" />
          {t('systemAdmin.tabs.users')}
        </span>
      ),
      children: <UsersTab currentUser={currentUser} isSuperAdmin={isSuperAdmin} />,
    },
    {
      key: 'roles',
      label: (
        <span data-testid="system-admin-tab-roles">
          <SafetyCertificateOutlined className="mr-1.5" />
          {t('systemAdmin.tabs.roles')}
        </span>
      ),
      children: isSuperAdmin ? (
        <SystemRolesTab currentUser={currentUser} />
      ) : (
        <SuperAdminRequiredCard />
      ),
    },
    {
      key: 'server-config',
      label: (
        <span data-testid="system-admin-tab-server-config">
          <SettingOutlined className="mr-1.5" />
          {t('systemAdmin.tabs.serverConfig')}
        </span>
      ),
      children: isSuperAdmin ? <ServerConfigTab /> : <SuperAdminRequiredCard />,
    },
    {
      key: 'delete',
      label: (
        <span data-testid="system-admin-tab-delete">
          <DeleteOutlined className="mr-1.5" />
          {t('systemAdmin.tabs.delete')}
        </span>
      ),
      children: isSuperAdmin ? (
        <DeleteResourcesTab currentUser={currentUser} />
      ) : (
        <SuperAdminRequiredCard />
      ),
    },
    {
      key: 'system-info',
      label: (
        <span data-testid="system-admin-tab-system-info">
          <CloudServerOutlined className="mr-1.5" />
          {t('systemAdmin.tabs.systemInfo')}
        </span>
      ),
      children: isSuperAdmin ? <SystemInfoTab /> : <SuperAdminRequiredCard />,
    },
  ];

  return (
    <div
      className="max-w-7xl mx-auto px-6 py-6 flex flex-col gap-4"
      data-testid="system-admin-page"
    >
      <div>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('systemAdmin.title')}
        </Typography.Title>
        <Typography.Text type="secondary" className="text-sm block mt-1">
          {t('systemAdmin.subtitle')}
        </Typography.Text>
      </div>

      <Tabs
        activeKey={activeTab}
        onChange={handleTabChange}
        items={tabItems}
        destroyOnHidden={false}
        data-testid="system-admin-tabs"
      />
    </div>
  );
}

export default SystemAdminPage;
