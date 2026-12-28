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
  CloudDownloadOutlined,
  CloudUploadOutlined,
  InboxOutlined,
  LockOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Radio,
  Result,
  Select,
  Tabs,
  Typography,
  Upload,
} from 'antd';
import type { UploadFile } from 'antd/es/upload/interface';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchAllApps } from '@/api/apps';
import { checkRootPermission } from '@/api/auth';
import { fetchEnvClusterInfo, fetchEnvs } from '@/api/config';
import {
  exportAppClusterConfigsZip,
  exportEnvConfigsZip,
  importAppClusterConfigsZip,
  importEnvConfigsZip,
} from '@/api/phase2';
import { invalidateAfterImport, queryKeys } from '@/api/queryKeys';
import type { ConflictAction, OpenUserInfoDTO } from '@/api/types';

interface ExportImportPageProps {
  currentUser?: OpenUserInfoDTO;
}

export function ExportImportPage({ currentUser }: ExportImportPageProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();

  // Independent state per tab so conflict strategy never leaks across tabs (EXP-02.07)
  const [selectedAppId, setSelectedAppId] = useState('');
  const [appEnv, setAppEnv] = useState('');
  const [appCluster, setAppCluster] = useState('');
  const [appConflictAction, setAppConflictAction] = useState<ConflictAction>('ignore');
  const [appFileList, setAppFileList] = useState<UploadFile[]>([]);
  const [appImportError, setAppImportError] = useState<string | null>(null);

  const [selectedEnvs, setSelectedEnvs] = useState<string[]>([]);
  const [envConflictAction, setEnvConflictAction] = useState<ConflictAction>('ignore');
  const [envFileList, setEnvFileList] = useState<UploadFile[]>([]);
  const [envImportError, setEnvImportError] = useState<string | null>(null);

  const { data: rootPerm } = useQuery({
    queryKey: queryKeys.permRoot(currentUser?.userId),
    queryFn: () => checkRootPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
  });
  const isSuperAdmin = Boolean(rootPerm?.hasPermission);

  const {
    data: apps = [],
    isLoading: appsLoading,
    isError: appsError,
    error: appsErrObj,
    refetch: refetchApps,
  } = useQuery({
    queryKey: queryKeys.appsAll(),
    queryFn: fetchAllApps,
  });

  const {
    data: allEnvs = [],
    isLoading: envsLoading,
    isError: envsError,
    error: envsErrObj,
    refetch: refetchEnvs,
  } = useQuery({
    queryKey: queryKeys.envs(),
    queryFn: fetchEnvs,
  });

  useEffect(() => {
    if (!selectedAppId && apps.length > 0) {
      setSelectedAppId(apps[0].appId);
    }
  }, [apps, selectedAppId]);

  useEffect(() => {
    if (selectedEnvs.length === 0 && allEnvs.length > 0) {
      setSelectedEnvs([allEnvs[0]]);
    }
  }, [allEnvs, selectedEnvs.length]);

  const {
    data: envClusters = [],
    isLoading: clustersLoading,
    isFetching: clustersFetching,
    isError: clustersError,
    error: clustersErrObj,
    refetch: refetchClusters,
  } = useQuery({
    queryKey: queryKeys.envClusterInfo(selectedAppId),
    queryFn: () => fetchEnvClusterInfo(selectedAppId),
    enabled: Boolean(selectedAppId),
  });

  const healthyAppEnvs = useMemo(() => envClusters.filter((ec) => ec.code === 200), [envClusters]);
  const unhealthyAppEnvs = useMemo(
    () => envClusters.filter((ec) => ec.code !== 200),
    [envClusters],
  );
  const selectedAppEnvOutage = useMemo(
    () => unhealthyAppEnvs.find((ec) => ec.env === appEnv),
    [unhealthyAppEnvs, appEnv],
  );

  useEffect(() => {
    if (clustersLoading || clustersFetching || clustersError || selectedAppEnvOutage) return;
    if (healthyAppEnvs.length === 0) return;
    const matchedEnv = healthyAppEnvs.find((e) => e.env === appEnv) ?? healthyAppEnvs[0];
    if (matchedEnv.env !== appEnv) {
      setAppEnv(matchedEnv.env);
    }
    const clusters = matchedEnv.clusters ?? [];
    if (!clusters.some((c) => c.name === appCluster)) {
      const def = clusters.find((c) => c.name === 'default') ?? clusters[0];
      setAppCluster(def?.name ?? '');
    }
  }, [
    healthyAppEnvs,
    selectedAppEnvOutage,
    appEnv,
    appCluster,
    clustersLoading,
    clustersFetching,
    clustersError,
  ]);

  const clustersInAppEnv = useMemo(
    () => healthyAppEnvs.find((e) => e.env === appEnv)?.clusters ?? [],
    [healthyAppEnvs, appEnv],
  );

  // Mutations
  const exportAppMutation = useMutation({
    mutationFn: () =>
      exportAppClusterConfigsZip({
        appId: selectedAppId,
        env: appEnv,
        clusterName: appCluster,
      }),
    onSuccess: (filename) => {
      message.success(t('exportImport.exportSuccess', { filename }));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const importAppMutation = useMutation({
    mutationFn: (vars: {
      appId: string;
      env: string;
      clusterName: string;
      conflictAction: ConflictAction;
      file: File;
    }) => importAppClusterConfigsZip(vars),
    onSuccess: () => {
      setAppImportError(null);
      setAppFileList([]);
      message.success(t('exportImport.importSuccess'));
    },
    onError: (err: Error) => {
      setAppImportError(err.message || t('errors.requestFailed'));
      message.error(err.message || t('errors.requestFailed'));
    },
    onSettled: (_data, _error, vars) => {
      void invalidateAfterImport(queryClient, {
        appId: vars.appId,
        env: vars.env,
        clusterName: vars.clusterName,
      });
    },
  });

  const exportEnvMutation = useMutation({
    mutationFn: () => exportEnvConfigsZip(selectedEnvs),
    onSuccess: (filename) => {
      message.success(t('exportImport.exportSuccess', { filename }));
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const importEnvMutation = useMutation({
    mutationFn: (vars: { envs: string[]; conflictAction: ConflictAction; file: File }) =>
      importEnvConfigsZip(vars),
    onSuccess: () => {
      setEnvImportError(null);
      setEnvFileList([]);
      message.success(t('exportImport.importSuccess'));
    },
    onError: (err: Error) => {
      setEnvImportError(err.message || t('errors.requestFailed'));
      message.error(err.message || t('errors.requestFailed'));
    },
    onSettled: () => {
      void invalidateAfterImport(queryClient);
    },
  });

  return (
    <div className="max-w-6xl mx-auto px-6 py-6 flex flex-col gap-4">
      <div>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('exportImport.title')}
        </Typography.Title>
        <Typography.Text type="secondary" className="text-sm block mt-1">
          {t('exportImport.subtitle')}
        </Typography.Text>
      </div>

      <div className="apollo-surface rounded-xl p-5">
        <Tabs
          items={[
            {
              key: 'app-cluster',
              label: <span data-testid="export-tab-app">{t('exportImport.tabAppCluster')}</span>,
              children: (
                <div className="flex flex-col gap-4 pt-2">
                  {(appsError || clustersError) && (
                    <Alert
                      type="error"
                      showIcon
                      title={t('errors.loadDataFailed')}
                      description={
                        [
                          appsError && appsErrObj instanceof Error ? appsErrObj.message : null,
                          clustersError && clustersErrObj instanceof Error
                            ? clustersErrObj.message
                            : null,
                        ]
                          .filter(Boolean)
                          .join('; ') || t('errors.requestFailed')
                      }
                      action={
                        <Button
                          size="small"
                          onClick={() => {
                            if (appsError) void refetchApps();
                            if (clustersError) void refetchClusters();
                          }}
                          data-testid="export-app-retry-btn"
                        >
                          {t('errors.retryBtn')}
                        </Button>
                      }
                      data-testid="export-app-error-alert"
                    />
                  )}
                  {unhealthyAppEnvs.length > 0 && (
                    <Alert
                      type="warning"
                      showIcon
                      title={t('errors.loadDataFailed')}
                      description={unhealthyAppEnvs
                        .map((ec) => `${ec.env}: ${ec.message || `HTTP ${ec.code}`}`)
                        .join('; ')}
                      action={
                        <Button
                          size="small"
                          onClick={() => void refetchClusters()}
                          data-testid="export-app-env-outage-retry-btn"
                        >
                          {t('errors.retryBtn')}
                        </Button>
                      }
                      data-testid="export-app-env-outage-alert"
                    />
                  )}
                  {/* Target App / Env / Cluster Selectors */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                        {t('exportImport.selectApp')}
                      </div>
                      <Select
                        className="w-full"
                        showSearch
                        loading={appsLoading}
                        value={selectedAppId || undefined}
                        onChange={setSelectedAppId}
                        options={apps.map((a) => ({
                          value: a.appId,
                          label: `${a.appId} (${a.name})`,
                        }))}
                        data-testid="export-app-select"
                      />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                        {t('exportImport.selectEnv')}
                      </div>
                      <Select
                        className="w-full"
                        loading={clustersLoading}
                        value={appEnv || undefined}
                        onChange={setAppEnv}
                        options={[
                          ...healthyAppEnvs.map((e) => ({ value: e.env, label: e.env })),
                          ...(selectedAppEnvOutage
                            ? [{ value: selectedAppEnvOutage.env, label: selectedAppEnvOutage.env }]
                            : []),
                        ]}
                        data-testid="export-app-env-select"
                      />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                        {t('exportImport.selectCluster')}
                      </div>
                      <Select
                        className="w-full"
                        loading={clustersLoading}
                        value={appCluster || undefined}
                        onChange={setAppCluster}
                        options={clustersInAppEnv.map((c) => ({ value: c.name, label: c.name }))}
                        data-testid="export-app-cluster-select"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <Card
                      size="small"
                      title={
                        <span className="flex items-center gap-2">
                          <CloudDownloadOutlined />
                          {t('exportImport.exportTitle')}
                        </span>
                      }
                    >
                      <Button
                        type="primary"
                        icon={<CloudDownloadOutlined />}
                        disabled={
                          !selectedAppId || !appEnv || !appCluster || Boolean(selectedAppEnvOutage)
                        }
                        loading={exportAppMutation.isPending}
                        onClick={() => exportAppMutation.mutate()}
                        data-testid="export-app-download-btn"
                      >
                        {t('exportImport.exportBtn')}
                      </Button>
                    </Card>

                    <Card
                      size="small"
                      title={
                        <span className="flex items-center gap-2">
                          <CloudUploadOutlined />
                          {t('exportImport.importTitle')}
                        </span>
                      }
                    >
                      <div className="flex flex-col gap-3">
                        <div>
                          <div className="text-xs font-medium mb-1.5">
                            {t('exportImport.conflictStrategy')}
                          </div>
                          <Radio.Group
                            value={appConflictAction}
                            onChange={(e) => setAppConflictAction(e.target.value)}
                            data-testid="app-conflict-strategy"
                          >
                            <Radio value="ignore">{t('exportImport.conflictIgnore')}</Radio>
                            <Radio value="cover">{t('exportImport.conflictCover')}</Radio>
                          </Radio.Group>
                        </div>

                        <Upload.Dragger
                          accept=".zip"
                          maxCount={1}
                          fileList={appFileList}
                          beforeUpload={(file) => {
                            setAppImportError(null);
                            setAppFileList([
                              {
                                uid: file.uid,
                                name: file.name,
                                status: 'done',
                                originFileObj: file,
                              },
                            ]);
                            return false;
                          }}
                          onRemove={() => setAppFileList([])}
                        >
                          <p className="ant-upload-drag-icon">
                            <InboxOutlined />
                          </p>
                          <p className="ant-upload-text text-sm">{t('exportImport.uploadTitle')}</p>
                          <p className="ant-upload-hint text-xs">{t('exportImport.uploadHint')}</p>
                        </Upload.Dragger>

                        {appImportError && (
                          <Alert
                            type="error"
                            showIcon
                            title={appImportError}
                            description={t('exportImport.importPartialErrorNote')}
                          />
                        )}

                        <Button
                          type="primary"
                          icon={<CloudUploadOutlined />}
                          disabled={
                            !selectedAppId ||
                            !appEnv ||
                            !appCluster ||
                            Boolean(selectedAppEnvOutage) ||
                            appFileList.length === 0
                          }
                          loading={importAppMutation.isPending}
                          onClick={() => {
                            const file = appFileList[0]?.originFileObj;
                            if (!file) {
                              message.error(t('exportImport.selectFileFirst'));
                              return;
                            }
                            importAppMutation.mutate({
                              appId: selectedAppId,
                              env: appEnv,
                              clusterName: appCluster,
                              conflictAction: appConflictAction,
                              file,
                            });
                          }}
                          data-testid="import-app-submit-btn"
                        >
                          {t('exportImport.importBtn')}
                        </Button>
                      </div>
                    </Card>
                  </div>
                </div>
              ),
            },
            {
              key: 'env-wide',
              label: <span data-testid="export-tab-env">{t('exportImport.tabEnvWide')}</span>,
              children: !isSuperAdmin ? (
                <Result icon={<LockOutlined />} subTitle={t('exportImport.adminOnlyEnv')} />
              ) : (
                <div className="flex flex-col gap-4 pt-2">
                  {envsError && (
                    <Alert
                      type="error"
                      showIcon
                      title={t('errors.loadDataFailed')}
                      description={
                        envsErrObj instanceof Error ? envsErrObj.message : t('errors.requestFailed')
                      }
                      action={
                        <Button
                          size="small"
                          onClick={() => void refetchEnvs()}
                          data-testid="export-envs-retry-btn"
                        >
                          {t('errors.retryBtn')}
                        </Button>
                      }
                      data-testid="export-envs-error-alert"
                    />
                  )}
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                      {t('exportImport.selectEnvs')}
                    </div>
                    <Select
                      mode="multiple"
                      className="w-full max-w-md"
                      loading={envsLoading}
                      value={selectedEnvs}
                      onChange={setSelectedEnvs}
                      options={allEnvs.map((e) => ({ value: e, label: e }))}
                      data-testid="export-envs-select"
                    />
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <Card
                      size="small"
                      title={
                        <span className="flex items-center gap-2">
                          <CloudDownloadOutlined />
                          {t('exportImport.exportTitle')}
                        </span>
                      }
                    >
                      <Button
                        type="primary"
                        icon={<CloudDownloadOutlined />}
                        disabled={selectedEnvs.length === 0}
                        loading={exportEnvMutation.isPending}
                        onClick={() => exportEnvMutation.mutate()}
                        data-testid="export-env-download-btn"
                      >
                        {t('exportImport.exportBtn')}
                      </Button>
                    </Card>

                    <Card
                      size="small"
                      title={
                        <span className="flex items-center gap-2">
                          <CloudUploadOutlined />
                          {t('exportImport.importTitle')}
                        </span>
                      }
                    >
                      <div className="flex flex-col gap-3">
                        <div>
                          <div className="text-xs font-medium mb-1.5">
                            {t('exportImport.conflictStrategy')}
                          </div>
                          <Radio.Group
                            value={envConflictAction}
                            onChange={(e) => setEnvConflictAction(e.target.value)}
                            data-testid="env-conflict-strategy"
                          >
                            <Radio value="ignore">{t('exportImport.conflictIgnore')}</Radio>
                            <Radio value="cover">{t('exportImport.conflictCover')}</Radio>
                          </Radio.Group>
                        </div>

                        <Upload.Dragger
                          accept=".zip"
                          maxCount={1}
                          fileList={envFileList}
                          beforeUpload={(file) => {
                            setEnvImportError(null);
                            setEnvFileList([
                              {
                                uid: file.uid,
                                name: file.name,
                                status: 'done',
                                originFileObj: file,
                              },
                            ]);
                            return false;
                          }}
                          onRemove={() => setEnvFileList([])}
                        >
                          <p className="ant-upload-drag-icon">
                            <InboxOutlined />
                          </p>
                          <p className="ant-upload-text text-sm">{t('exportImport.uploadTitle')}</p>
                          <p className="ant-upload-hint text-xs">{t('exportImport.uploadHint')}</p>
                        </Upload.Dragger>

                        {envImportError && (
                          <Alert
                            type="error"
                            showIcon
                            title={envImportError}
                            description={t('exportImport.importPartialErrorNote')}
                          />
                        )}

                        <Button
                          type="primary"
                          icon={<CloudUploadOutlined />}
                          disabled={selectedEnvs.length === 0 || envFileList.length === 0}
                          loading={importEnvMutation.isPending}
                          onClick={() => {
                            const file = envFileList[0]?.originFileObj;
                            if (!file) {
                              message.error(t('exportImport.selectFileFirst'));
                              return;
                            }
                            importEnvMutation.mutate({
                              envs: [...selectedEnvs],
                              conflictAction: envConflictAction,
                              file,
                            });
                          }}
                          data-testid="import-env-submit-btn"
                        >
                          {t('exportImport.importBtn')}
                        </Button>
                      </div>
                    </Card>
                  </div>
                </div>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
