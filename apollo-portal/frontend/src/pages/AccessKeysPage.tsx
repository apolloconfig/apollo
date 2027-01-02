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
  CopyOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  KeyOutlined,
  LockOutlined,
  PlusOutlined,
  ReloadOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Empty,
  Form,
  Modal,
  Popconfirm,
  Radio,
  Result,
  Select,
  Skeleton,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { fetchAppDetail } from '@/api/apps';
import { fetchCurrentUser } from '@/api/auth';
import { ApiError } from '@/api/client';
import { fetchEnvs } from '@/api/config';
import {
  type AccessKeyMode,
  createAccessKey,
  deleteAccessKey,
  disableAccessKey,
  enableAccessKey,
  fetchAccessKeys,
  type OpenAccessKeyDTO,
} from '@/api/governance';
import { queryKeys } from '@/api/queryKeys';
import type { OpenUserInfoDTO } from '@/api/types';

export interface AccessKeysPageProps {
  currentUser?: OpenUserInfoDTO;
}

type InitialKeyState = 'disabled' | 'observed' | 'enforced';

function formatTimestamp(ts?: string): string {
  if (!ts) return '—';
  const parsed = dayjs(ts);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : ts;
}

function maskSecret(secret: string): string {
  if (!secret) return '—';
  if (secret.length <= 8) return '••••••••';
  return `${secret.slice(0, 4)}••••••••••••••••${secret.slice(-4)}`;
}

export function AccessKeysPage({ currentUser: currentUserProp }: AccessKeysPageProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { appId: rawAppId = '' } = useParams();
  const appId = decodeURIComponent(rawAppId);
  const [searchParams, setSearchParams] = useSearchParams();

  const urlEnvParam = searchParams.get('env')?.trim() ?? '';
  const [selectedEnv, setSelectedEnv] = useState<string>(urlEnvParam);
  const [revealedIds, setRevealedIds] = useState<Set<number>>(() => new Set());
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [initialState, setInitialState] = useState<InitialKeyState>('disabled');

  useEffect(() => {
    if (urlEnvParam && urlEnvParam !== selectedEnv) {
      setSelectedEnv(urlEnvParam);
      setRevealedIds(new Set());
    }
  }, [urlEnvParam, selectedEnv]);

  const { data: fetchedUser } = useQuery({
    queryKey: queryKeys.currentUser(),
    queryFn: fetchCurrentUser,
    enabled: !currentUserProp,
  });
  const currentUser = currentUserProp ?? fetchedUser;
  const operator = currentUser?.userId ?? '';

  const { data: appDetail } = useQuery({
    queryKey: queryKeys.app(appId),
    queryFn: () => fetchAppDetail(appId),
    enabled: Boolean(appId),
  });

  const {
    data: envs = [],
    isLoading: envsLoading,
    isPending: envsPending,
    isFetching: envsFetching,
    isError: envsError,
    error: envsErrObj,
    refetch: refetchEnvs,
  } = useQuery({
    queryKey: queryKeys.envs(),
    queryFn: fetchEnvs,
  });

  useEffect(() => {
    if (envsPending || envsFetching || envsError || envs.length === 0) return;
    if (!selectedEnv || !envs.includes(selectedEnv)) {
      setSelectedEnv(envs[0]);
    }
  }, [envs, envsPending, envsFetching, envsError, selectedEnv]);

  const handleEnvChange = (nextEnv: string) => {
    setSelectedEnv(nextEnv);
    setRevealedIds(new Set());
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('env', nextEnv);
    setSearchParams(nextParams, { replace: true });
  };

  const {
    data: accessKeys = [],
    isLoading: keysLoading,
    isError: keysIsError,
    error: keysError,
    refetch: refetchKeys,
  } = useQuery({
    queryKey: queryKeys.accessKeys(appId, selectedEnv),
    queryFn: () => fetchAccessKeys(appId, selectedEnv),
    enabled: Boolean(appId && selectedEnv),
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: async (stateChoice: InitialKeyState) => {
      const created = await createAccessKey(appId, selectedEnv, operator);
      if (created?.id && stateChoice === 'observed') {
        await enableAccessKey({
          appId,
          env: selectedEnv,
          accessKeyId: created.id,
          mode: 1,
          operator,
        });
      } else if (created?.id && stateChoice === 'enforced') {
        await enableAccessKey({
          appId,
          env: selectedEnv,
          accessKeyId: created.id,
          mode: 0,
          operator,
        });
      }
      return created;
    },
    onSuccess: (created) => {
      message.success(t('governance.accessKeys.createSuccess'));
      setCreateModalOpen(false);
      setInitialState('disabled');
      if (created?.id) {
        setRevealedIds((prev) => {
          const next = new Set(prev);
          next.add(created.id);
          return next;
        });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.accessKeys(appId, selectedEnv) });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const enableMutation = useMutation({
    mutationFn: async (vars: { id: number; mode: AccessKeyMode }) => {
      await enableAccessKey({
        appId,
        env: selectedEnv,
        accessKeyId: vars.id,
        mode: vars.mode,
        operator,
      });
    },
    onSuccess: (_, vars) => {
      message.success(
        vars.mode === 0
          ? t('governance.accessKeys.enableEnforcedSuccess')
          : t('governance.accessKeys.enableObservedSuccess'),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.accessKeys(appId, selectedEnv) });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const disableMutation = useMutation({
    mutationFn: async (id: number) => {
      await disableAccessKey({
        appId,
        env: selectedEnv,
        accessKeyId: id,
        operator,
      });
    },
    onSuccess: () => {
      message.success(t('governance.accessKeys.disableSuccess'));
      void queryClient.invalidateQueries({ queryKey: queryKeys.accessKeys(appId, selectedEnv) });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await deleteAccessKey({
        appId,
        env: selectedEnv,
        accessKeyId: id,
        operator,
      });
    },
    onSuccess: () => {
      message.success(t('governance.accessKeys.deleteSuccess'));
      void queryClient.invalidateQueries({ queryKey: queryKeys.accessKeys(appId, selectedEnv) });
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const busyKeyId = enableMutation.isPending
    ? (enableMutation.variables?.id ?? null)
    : disableMutation.isPending
      ? (disableMutation.variables ?? null)
      : deleteMutation.isPending
        ? (deleteMutation.variables ?? null)
        : null;

  const toggleReveal = (id: number) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const copySecret = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      message.success(t('governance.accessKeys.secretCopied'));
    } catch {
      message.error(t('governance.accessKeys.copyFailed'));
    }
  };

  const isForbidden = keysError instanceof ApiError && keysError.status === 403;

  const columns: ColumnsType<OpenAccessKeyDTO> = [
    {
      title: t('governance.accessKeys.colSecret'),
      dataIndex: 'secret',
      key: 'secret',
      width: 340,
      render: (secret: string, row) => {
        const revealed = revealedIds.has(row.id);
        return (
          <Space size={6}>
            <Typography.Text
              className="apollo-mono"
              style={{ fontSize: token.fontSizeSM }}
              data-testid={`accesskey-secret-value-${row.id}`}
            >
              {revealed ? secret : maskSecret(secret)}
            </Typography.Text>
            <Tooltip
              title={
                revealed
                  ? t('governance.accessKeys.hideSecret')
                  : t('governance.accessKeys.showSecret')
              }
            >
              <Button
                type="text"
                size="small"
                icon={revealed ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                onClick={() => toggleReveal(row.id)}
                data-testid={`accesskey-toggle-secret-${row.id}`}
              />
            </Tooltip>
            <Tooltip title={t('governance.accessKeys.copySecret')}>
              <Button
                type="text"
                size="small"
                icon={<CopyOutlined />}
                onClick={() => void copySecret(secret)}
                data-testid={`accesskey-copy-secret-${row.id}`}
              />
            </Tooltip>
          </Space>
        );
      },
    },
    {
      title: t('governance.accessKeys.colStatus'),
      key: 'status',
      width: 130,
      render: (_, row) => {
        if (!row.enabled) {
          return (
            <Tag color="default" data-testid={`accesskey-status-tag-${row.id}`}>
              {t('governance.accessKeys.statusDisabled')}
            </Tag>
          );
        }
        if (row.mode === 1) {
          return (
            <Tag color="warning" data-testid={`accesskey-status-tag-${row.id}`}>
              {t('governance.accessKeys.statusObserved')}
            </Tag>
          );
        }
        return (
          <Tag color="success" data-testid={`accesskey-status-tag-${row.id}`}>
            {t('governance.accessKeys.statusEnforced')}
          </Tag>
        );
      },
    },
    {
      title: t('governance.accessKeys.colActiveSwitch'),
      key: 'activeSwitch',
      width: 100,
      render: (_, row) => (
        <Switch
          size="small"
          checked={row.enabled}
          loading={busyKeyId === row.id}
          onChange={(checked) => {
            if (checked) {
              enableMutation.mutate({ id: row.id, mode: row.mode === 1 ? 1 : 0 });
            } else {
              disableMutation.mutate(row.id);
            }
          }}
          data-testid={`accesskey-enabled-switch-${row.id}`}
        />
      ),
    },
    {
      title: t('governance.accessKeys.colCreated'),
      key: 'created',
      width: 210,
      render: (_, row) => (
        <Space orientation="vertical" size={0}>
          <Typography.Text style={{ fontSize: token.fontSizeSM }}>
            {row.dataChangeCreatedByDisplayName || row.dataChangeCreatedBy || '—'}
          </Typography.Text>
          <Typography.Text
            type="secondary"
            className="apollo-mono"
            style={{ fontSize: token.fontSizeSM - 1 }}
          >
            {formatTimestamp(row.dataChangeCreatedTime)}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: t('governance.accessKeys.colModified'),
      key: 'modified',
      width: 210,
      render: (_, row) => (
        <Space orientation="vertical" size={0}>
          <Typography.Text style={{ fontSize: token.fontSizeSM }}>
            {row.dataChangeLastModifiedByDisplayName || row.dataChangeLastModifiedBy || '—'}
          </Typography.Text>
          <Typography.Text
            type="secondary"
            className="apollo-mono"
            style={{ fontSize: token.fontSizeSM - 1 }}
          >
            {formatTimestamp(row.dataChangeLastModifiedTime)}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 240,
      render: (_, row) => {
        const isBusy = busyKeyId === row.id;
        const isEnforced = row.enabled && row.mode === 0;
        const isObserved = row.enabled && row.mode === 1;

        return (
          <Space size={6} wrap>
            {!isEnforced && (
              <Button
                size="small"
                type="primary"
                ghost
                loading={isBusy && enableMutation.isPending}
                disabled={isBusy}
                onClick={() => enableMutation.mutate({ id: row.id, mode: 0 })}
                data-testid={`accesskey-enforce-btn-${row.id}`}
              >
                {t('governance.accessKeys.enableEnforcedBtn')}
              </Button>
            )}

            {!isObserved && (
              <Button
                size="small"
                loading={isBusy && enableMutation.isPending}
                disabled={isBusy}
                onClick={() => enableMutation.mutate({ id: row.id, mode: 1 })}
                data-testid={`accesskey-observe-btn-${row.id}`}
              >
                {t('governance.accessKeys.enableObservedBtn')}
              </Button>
            )}

            {row.enabled && (
              <Button
                size="small"
                loading={isBusy && disableMutation.isPending}
                disabled={isBusy}
                onClick={() => disableMutation.mutate(row.id)}
                data-testid={`accesskey-disable-btn-${row.id}`}
              >
                {t('governance.accessKeys.disableBtn')}
              </Button>
            )}

            {row.enabled ? (
              <Tooltip title={t('governance.accessKeys.deleteDisabledTooltip')}>
                <Button
                  size="small"
                  danger
                  disabled
                  icon={<DeleteOutlined />}
                  data-testid={`accesskey-delete-btn-${row.id}`}
                >
                  {t('governance.accessKeys.deleteBtn')}
                </Button>
              </Tooltip>
            ) : (
              <Popconfirm
                title={t('governance.accessKeys.deleteConfirmTitle')}
                description={t('governance.accessKeys.deleteConfirmDesc')}
                okText={t('common.delete')}
                cancelText={t('common.cancel')}
                okButtonProps={{ danger: true }}
                onConfirm={() => deleteMutation.mutate(row.id)}
              >
                <Button
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  loading={isBusy && deleteMutation.isPending}
                  disabled={isBusy}
                  data-testid={`accesskey-delete-btn-${row.id}`}
                >
                  {t('governance.accessKeys.deleteBtn')}
                </Button>
              </Popconfirm>
            )}
          </Space>
        );
      },
    },
  ];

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
      data-testid="accesskeys-page"
    >
      {/* Page Header */}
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
                onClick={() => navigate(`/apps/${encodeURIComponent(appId)}`)}
                data-testid="accesskeys-back-workbench-btn"
              >
                {t('governance.backToWorkbench')}
              </Button>
              <Tag color="blue" className="apollo-mono" style={{ margin: 0 }}>
                {appId}
              </Tag>
              {selectedEnv && (
                <Tag color="geekblue" className="apollo-mono" style={{ margin: 0 }}>
                  {selectedEnv}
                </Tag>
              )}
            </Space>
            <Typography.Title level={4} style={{ margin: 0 }}>
              {appDetail?.name
                ? `${appDetail.name} — ${t('governance.accessKeys.title')}`
                : t('governance.accessKeys.title')}
            </Typography.Title>
            <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
              {t('governance.accessKeys.subtitle')}
            </Typography.Text>
          </Space>

          <Button
            icon={<SettingOutlined />}
            onClick={() => navigate(`/apps/${encodeURIComponent(appId)}/manage`)}
            data-testid="accesskeys-goto-manage-btn"
          >
            {t('governance.openAppManage')}
          </Button>
        </div>
      </Card>

      {/* Mode Guide */}
      <Alert
        type="info"
        showIcon
        title={t('governance.accessKeys.modeGuideTitle')}
        description={t('governance.accessKeys.modeGuideDesc')}
      />

      {/* Env Selector + Table */}
      <Card
        title={
          <Space wrap size="middle">
            <Space size={6}>
              <KeyOutlined style={{ color: token.colorPrimary }} />
              <span>{t('governance.accessKeys.envLabel')}:</span>
            </Space>
            <Select
              value={selectedEnv || undefined}
              loading={envsLoading}
              onChange={handleEnvChange}
              style={{ minWidth: 160 }}
              options={envs.map((env) => ({ value: env, label: env }))}
              data-testid="accesskeys-env-select"
            />
          </Space>
        }
        extra={
          <Space>
            <Button
              icon={<ReloadOutlined />}
              loading={keysLoading}
              disabled={!selectedEnv}
              onClick={() => void refetchKeys()}
              data-testid="accesskeys-refresh-btn"
            >
              {t('governance.accessKeys.refreshBtn')}
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={!selectedEnv || isForbidden}
              onClick={() => {
                setInitialState('disabled');
                setCreateModalOpen(true);
              }}
              data-testid="accesskeys-create-btn"
            >
              {t('governance.accessKeys.createBtn')}
            </Button>
          </Space>
        }
      >
        {envsError && envs.length > 0 && (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: token.marginSM }}
            title={t('errors.loadDataFailed')}
            description={
              envsErrObj instanceof Error ? envsErrObj.message : t('errors.requestFailed')
            }
            action={
              <Button size="small" onClick={() => void refetchEnvs()}>
                {t('errors.retryBtn')}
              </Button>
            }
            data-testid="accesskeys-envs-error-alert"
          />
        )}

        {keysIsError && !isForbidden && accessKeys.length > 0 && (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: token.marginSM }}
            title={t('errors.loadDataFailed')}
            description={keysError instanceof Error ? keysError.message : t('errors.requestFailed')}
            action={
              <Button size="small" onClick={() => void refetchKeys()}>
                {t('errors.retryBtn')}
              </Button>
            }
            data-testid="accesskeys-load-error-alert"
          />
        )}

        {envsLoading ? (
          <Skeleton active paragraph={{ rows: 4 }} />
        ) : envsError && envs.length === 0 ? (
          <Alert
            type="error"
            showIcon
            title={t('errors.loadDataFailed')}
            description={
              envsErrObj instanceof Error ? envsErrObj.message : t('errors.requestFailed')
            }
            action={
              <Button size="small" onClick={() => void refetchEnvs()}>
                {t('errors.retryBtn')}
              </Button>
            }
            data-testid="accesskeys-envs-error-alert"
          />
        ) : envs.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('governance.accessKeys.noEnvsAvailable')}
          />
        ) : isForbidden ? (
          <Result
            icon={<LockOutlined />}
            title={t('governance.accessKeys.noPermissionTitle')}
            subTitle={t('governance.accessKeys.noPermissionDesc')}
            data-testid="accesskeys-forbidden-result"
          />
        ) : keysIsError && accessKeys.length === 0 ? (
          <Alert
            type="error"
            showIcon
            title={t('errors.loadDataFailed')}
            description={keysError instanceof Error ? keysError.message : t('errors.requestFailed')}
            action={
              <Button size="small" onClick={() => void refetchKeys()}>
                {t('errors.retryBtn')}
              </Button>
            }
            data-testid="accesskeys-load-error-alert"
          />
        ) : (
          <Table<OpenAccessKeyDTO>
            rowKey="id"
            loading={keysLoading}
            columns={columns}
            dataSource={accessKeys}
            size="middle"
            scroll={{ x: 1080 }}
            pagination={false}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t('governance.accessKeys.emptyKeys', { env: selectedEnv })}
                />
              ),
            }}
            data-testid="accesskeys-table"
          />
        )}
      </Card>

      {/* Create AccessKey Modal */}
      <Modal
        open={createModalOpen}
        title={t('governance.accessKeys.createModalTitle')}
        okText={t('common.create')}
        cancelText={t('common.cancel')}
        confirmLoading={createMutation.isPending}
        onCancel={() => setCreateModalOpen(false)}
        onOk={() => createMutation.mutate(initialState)}
        destroyOnHidden
        data-testid="create-accesskey-modal"
      >
        <Form layout="vertical" style={{ marginTop: token.marginMD }}>
          <Form.Item label={t('governance.accessKeys.createModalEnvLabel')}>
            <Tag color="blue" className="apollo-mono">
              {appId} / {selectedEnv}
            </Tag>
          </Form.Item>

          <Form.Item label={t('governance.accessKeys.createModalInitialStateLabel')}>
            <Radio.Group
              value={initialState}
              onChange={(e) => setInitialState(e.target.value as InitialKeyState)}
              style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              data-testid="create-accesskey-mode-radio"
            >
              <Radio value="disabled">{t('governance.accessKeys.createModalStateDisabled')}</Radio>
              <Radio value="observed">{t('governance.accessKeys.createModalStateObserved')}</Radio>
              <Radio value="enforced">{t('governance.accessKeys.createModalStateEnforced')}</Radio>
            </Radio.Group>
          </Form.Item>

          <Alert type="info" showIcon title={t('governance.accessKeys.createModalHint')} />
        </Form>
      </Modal>
    </div>
  );
}

export default AccessKeysPage;
