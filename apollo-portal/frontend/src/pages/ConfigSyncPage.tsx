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
  DiffOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Checkbox,
  Empty,
  Select,
  Skeleton,
  Space,
  Steps,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { fetchEnvClusterInfo } from '@/api/config';
import {
  diffSyncItems,
  fetchNamespacesMeta,
  fetchSingleNamespace,
  syncNamespaceItems,
} from '@/api/phase2';
import type {
  OpenItemDiffDTO,
  OpenItemDTO,
  OpenNamespaceIdentifier,
  OpenNamespaceSyncDTO,
} from '@/api/types';

interface SyncPreviewSnapshot {
  sourceEnv: string;
  sourceCluster: string;
  sourceNs: string;
  syncItems: OpenNamespaceSyncDTO['syncItems'];
}

class PartialSyncError extends Error {
  completedTargets: OpenNamespaceIdentifier[];

  constructor(message: string, completedTargets: OpenNamespaceIdentifier[]) {
    super(message);
    this.name = 'PartialSyncError';
    this.completedTargets = completedTargets;
  }
}

export function ConfigSyncPage() {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const navigate = useNavigate();
  const { appId: rawAppId = '' } = useParams();
  const appId = decodeURIComponent(rawAppId);
  const [searchParams] = useSearchParams();

  const [sourceEnv, setSourceEnv] = useState(searchParams.get('env') ?? '');
  const [sourceCluster, setSourceCluster] = useState(searchParams.get('cluster') ?? '');
  const [sourceNs, setSourceNs] = useState(searchParams.get('namespace') ?? 'application');
  const [targetPairs, setTargetPairs] = useState<string[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [skipOverwrites, setSkipOverwrites] = useState(false);
  const [step, setStep] = useState<0 | 1>(0);
  const [diffResults, setDiffResults] = useState<OpenItemDiffDTO[]>([]);
  const [previewSnapshot, setPreviewSnapshot] = useState<SyncPreviewSnapshot | null>(null);
  const [syncCompletedTargets, setSyncCompletedTargets] = useState<OpenNamespaceIdentifier[]>([]);
  const [partialSyncError, setPartialSyncError] = useState<string | null>(null);

  const { data: envClusters = [], isLoading: envLoading } = useQuery({
    queryKey: ['env-cluster-info', appId],
    queryFn: () => fetchEnvClusterInfo(appId),
    enabled: Boolean(appId),
  });

  const clusterPairs = useMemo(() => {
    const pairs: Array<{ env: string; cluster: string; key: string; label: string }> = [];
    for (const ec of envClusters) {
      if (ec.code !== 200) continue;
      for (const c of ec.clusters ?? []) {
        pairs.push({
          env: ec.env,
          cluster: c.name,
          key: `${ec.env}::${c.name}`,
          label: `${ec.env} / ${c.name}`,
        });
      }
    }
    return pairs;
  }, [envClusters]);

  useEffect(() => {
    if (clusterPairs.length === 0) return;
    if (!sourceEnv || !sourceCluster) {
      const def = clusterPairs.find((p) => p.cluster === 'default') ?? clusterPairs[0];
      setSourceEnv(def.env);
      setSourceCluster(def.cluster);
    }
  }, [clusterPairs, sourceEnv, sourceCluster]);

  const { data: namespacesMeta = [] } = useQuery({
    queryKey: ['ns-meta', sourceEnv, appId, sourceCluster],
    queryFn: () => fetchNamespacesMeta(sourceEnv, appId, sourceCluster),
    enabled: Boolean(appId && sourceEnv && sourceCluster),
  });

  useEffect(() => {
    if (namespacesMeta.length > 0 && !namespacesMeta.some((n) => n.namespaceName === sourceNs)) {
      setSourceNs(namespacesMeta[0].namespaceName);
    }
  }, [namespacesMeta, sourceNs]);

  const { data: sourceDetail, isLoading: sourceLoading } = useQuery({
    queryKey: ['single-ns', sourceEnv, appId, sourceCluster, sourceNs],
    queryFn: () =>
      fetchSingleNamespace({
        env: sourceEnv,
        appId,
        clusterName: sourceCluster,
        namespaceName: sourceNs,
      }),
    enabled: Boolean(appId && sourceEnv && sourceCluster && sourceNs),
  });

  const activeSourceItems = useMemo(
    () =>
      (sourceDetail?.items ?? []).filter((item) => item.key !== '' && !item.extendInfo?.isDeleted),
    [sourceDetail?.items],
  );

  // Default select all active items when source changes
  useEffect(() => {
    setSelectedKeys(activeSourceItems.map((i) => i.key));
    setStep(0);
    setDiffResults([]);
    setPreviewSnapshot(null);
    setSyncCompletedTargets([]);
    setPartialSyncError(null);
  }, [activeSourceItems]);

  const invalidatePreview = () => {
    setStep(0);
    setDiffResults([]);
    setPreviewSnapshot(null);
    setSyncCompletedTargets([]);
    setPartialSyncError(null);
  };

  const availableTargets = useMemo(
    () => clusterPairs.filter((p) => !(p.env === sourceEnv && p.cluster === sourceCluster)),
    [clusterPairs, sourceEnv, sourceCluster],
  );

  // Auto-remove invalid targets if source changed
  useEffect(() => {
    const validSet = new Set(availableTargets.map((p) => p.key));
    setTargetPairs((prev) => prev.filter((k) => validSet.has(k)));
  }, [availableTargets]);

  const buildPayload = (): OpenNamespaceSyncDTO => {
    const syncToNamespaces: OpenNamespaceIdentifier[] = targetPairs.map((pair) => {
      const [env, clusterName] = pair.split('::');
      return {
        appId,
        env,
        clusterName,
        namespaceName: sourceNs,
      };
    });
    const selectedSet = new Set(selectedKeys);
    const syncItems = activeSourceItems
      .filter((i) => selectedSet.has(i.key))
      .map((i) => ({
        key: i.key,
        value: i.value ?? '',
        type: i.type ?? 0,
        comment: i.comment ?? '',
        lineNum: i.lineNum,
      }));
    return { syncToNamespaces, syncItems };
  };

  const previewMutation = useMutation({
    mutationFn: async () => {
      const payload = buildPayload();
      const snapshot: SyncPreviewSnapshot = {
        sourceEnv,
        sourceCluster,
        sourceNs,
        syncItems: payload.syncItems,
      };
      const diffs = await diffSyncItems({
        env: sourceEnv,
        appId,
        clusterName: sourceCluster,
        namespaceName: sourceNs,
        payload,
      });
      return { diffs: diffs ?? [], snapshot };
    },
    onSuccess: ({ diffs, snapshot }) => {
      setDiffResults(diffs);
      setPreviewSnapshot(snapshot);
      setStep(1);
      setSyncCompletedTargets([]);
      setPartialSyncError(null);
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const syncMutation = useMutation({
    mutationFn: async () => {
      if (!previewSnapshot) {
        throw new Error(t('errors.requestFailed'));
      }
      const syncedTargets: OpenNamespaceIdentifier[] = [];

      if (skipOverwrites) {
        // Compute non-overwritten keys independently per target so overwriting keys
        // in one target never suppress creating missing keys in another target.
        for (const diff of diffResults) {
          const targetOverwriteKeys = new Set((diff.updateItems ?? []).map((item) => item.key));
          const targetCreateKeys = new Set((diff.createItems ?? []).map((item) => item.key));
          const perTargetItems = previewSnapshot.syncItems.filter(
            (item) => targetCreateKeys.has(item.key) && !targetOverwriteKeys.has(item.key),
          );
          if (perTargetItems.length === 0) continue;
          try {
            await syncNamespaceItems({
              env: previewSnapshot.sourceEnv,
              appId,
              clusterName: previewSnapshot.sourceCluster,
              namespaceName: previewSnapshot.sourceNs,
              payload: {
                syncToNamespaces: [diff.namespace],
                syncItems: perTargetItems,
              },
            });
            syncedTargets.push(diff.namespace);
          } catch (err) {
            const msg = err instanceof Error ? err.message : t('errors.requestFailed');
            if (syncedTargets.length > 0) {
              throw new PartialSyncError(msg, syncedTargets);
            }
            throw err;
          }
        }
      } else {
        const targetsWithChanges = diffResults
          .filter((d) => (d.createItems?.length ?? 0) + (d.updateItems?.length ?? 0) > 0)
          .map((d) => d.namespace);
        if (targetsWithChanges.length > 0) {
          await syncNamespaceItems({
            env: previewSnapshot.sourceEnv,
            appId,
            clusterName: previewSnapshot.sourceCluster,
            namespaceName: previewSnapshot.sourceNs,
            payload: {
              syncToNamespaces: targetsWithChanges,
              syncItems: previewSnapshot.syncItems,
            },
          });
          syncedTargets.push(...targetsWithChanges);
        }
      }

      return syncedTargets;
    },
    onSuccess: (targets) => {
      message.success(t('syncPage.syncSuccess'));
      setPartialSyncError(null);
      setSyncCompletedTargets(targets);
    },
    onError: (err: Error) => {
      if (err instanceof PartialSyncError) {
        setSyncCompletedTargets(err.completedTargets);
        setPartialSyncError(err.message);
        setPreviewSnapshot(null);
      }
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const itemColumns: ColumnsType<OpenItemDTO> = [
    {
      title: t('configTable.key'),
      dataIndex: 'key',
      key: 'key',
      width: '32%',
      render: (key: string) => (
        <span className="apollo-mono apollo-key-text text-xs font-semibold">{key}</span>
      ),
    },
    {
      title: t('configTable.value'),
      dataIndex: 'value',
      key: 'value',
      render: (val: string) => (
        <pre className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap">
          {val === '' ? t('configTable.emptyValue') : val}
        </pre>
      ),
    },
    {
      title: t('configTable.comment'),
      dataIndex: 'comment',
      key: 'comment',
      width: '22%',
      render: (comment?: string) => (
        <span className="text-xs opacity-75 break-words">{comment || '—'}</span>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto px-6 py-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Space size={8} className="mb-1">
            <Button
              size="small"
              icon={<ArrowLeftOutlined />}
              onClick={() =>
                navigate(
                  `/apps/${encodeURIComponent(appId)}?env=${encodeURIComponent(sourceEnv)}&cluster=${encodeURIComponent(sourceCluster)}&namespace=${encodeURIComponent(sourceNs)}`,
                )
              }
            >
              {t('nav.workbench')}
            </Button>
            <Tag className="apollo-mono m-0">{appId}</Tag>
          </Space>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {t('syncPage.title')}
          </Typography.Title>
          <Typography.Text type="secondary" className="text-xs">
            {t('syncPage.subtitle')}
          </Typography.Text>
        </div>
      </div>

      <div className="apollo-surface rounded-xl p-4">
        <Steps
          size="small"
          current={step}
          items={[{ title: t('syncPage.stepSelect') }, { title: t('syncPage.stepPreview') }]}
        />
      </div>

      {partialSyncError && (
        <Alert
          type="warning"
          showIcon
          data-testid="sync-partial-error-alert"
          title={t('syncPage.partialSyncTitle', {
            count: syncCompletedTargets.length,
            message: partialSyncError,
          })}
          description={
            <div className="flex flex-col gap-2 mt-1">
              <span>{t('syncPage.partialSyncDesc')}</span>
              <Space wrap>
                {syncCompletedTargets.map((target) => (
                  <Button
                    key={`${target.env}::${target.clusterName}`}
                    size="small"
                    onClick={() =>
                      navigate(
                        `/apps/${encodeURIComponent(appId)}?env=${encodeURIComponent(target.env)}&cluster=${encodeURIComponent(target.clusterName)}&namespace=${encodeURIComponent(target.namespaceName)}`,
                      )
                    }
                  >
                    {t('syncPage.openTarget')}: {target.env} / {target.clusterName}
                  </Button>
                ))}
                <Button size="small" type="primary" onClick={invalidatePreview}>
                  {t('syncPage.repreviewBtn')}
                </Button>
              </Space>
            </div>
          }
        />
      )}

      {!partialSyncError && syncCompletedTargets.length > 0 && (
        <Alert
          type="success"
          showIcon
          icon={<CheckCircleOutlined />}
          data-testid="sync-success-alert"
          title={t('syncPage.syncSuccess')}
          description={
            <Space wrap className="mt-2">
              {syncCompletedTargets.map((target) => (
                <Button
                  key={`${target.env}::${target.clusterName}`}
                  size="small"
                  onClick={() =>
                    navigate(
                      `/apps/${encodeURIComponent(appId)}?env=${encodeURIComponent(target.env)}&cluster=${encodeURIComponent(target.clusterName)}&namespace=${encodeURIComponent(target.namespaceName)}`,
                    )
                  }
                >
                  {t('syncPage.openTarget')}: {target.env} / {target.clusterName}
                </Button>
              ))}
            </Space>
          }
        />
      )}

      {envLoading ? (
        <div className="apollo-surface rounded-xl p-6">
          <Skeleton active paragraph={{ rows: 6 }} />
        </div>
      ) : availableTargets.length === 0 ? (
        <div className="apollo-surface rounded-xl py-12">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('syncPage.noOtherClusters')} />
        </div>
      ) : step === 0 ? (
        <div className="apollo-surface rounded-xl p-5 flex flex-col gap-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                {t('syncPage.sourceLabel')}
              </div>
              <Select
                className="w-full"
                value={sourceEnv && sourceCluster ? `${sourceEnv}::${sourceCluster}` : undefined}
                onChange={(val) => {
                  const [env, cluster] = val.split('::');
                  setSourceEnv(env);
                  setSourceCluster(cluster);
                  invalidatePreview();
                }}
                options={clusterPairs.map((p) => ({ value: p.key, label: p.label }))}
                data-testid="sync-source-cluster"
              />
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                {t('workbench.namespaces')}
              </div>
              <Select
                className="w-full"
                value={sourceNs || undefined}
                onChange={(ns) => {
                  setSourceNs(ns);
                  invalidatePreview();
                }}
                options={namespacesMeta.map((n) => ({
                  value: n.namespaceName,
                  label: n.namespaceName,
                }))}
                data-testid="sync-source-namespace"
              />
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
                {t('syncPage.targetsLabel')}
              </div>
              <Select
                mode="multiple"
                className="w-full"
                value={targetPairs}
                onChange={(vals) => {
                  setTargetPairs(vals);
                  invalidatePreview();
                }}
                placeholder={t('syncPage.targetsPlaceholder')}
                options={availableTargets.map((p) => ({ value: p.key, label: p.label }))}
                data-testid="sync-targets-select"
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <Typography.Text strong className="text-xs">
              {t('syncPage.selectItemsLabel', {
                selected: selectedKeys.length,
                total: activeSourceItems.length,
              })}
            </Typography.Text>

            <Button
              type="primary"
              icon={<DiffOutlined />}
              disabled={targetPairs.length === 0 || selectedKeys.length === 0}
              loading={previewMutation.isPending}
              onClick={() => previewMutation.mutate()}
              data-testid="sync-preview-btn"
            >
              {t('syncPage.previewDiffBtn')}
            </Button>
          </div>

          <Table<OpenItemDTO>
            rowKey="key"
            loading={sourceLoading}
            columns={itemColumns}
            dataSource={activeSourceItems}
            size="small"
            pagination={{ pageSize: 30, hideOnSinglePage: activeSourceItems.length <= 30 }}
            rowSelection={{
              selectedRowKeys: selectedKeys,
              onChange: (keys) => setSelectedKeys(keys.map(String)),
            }}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="apollo-surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <Space wrap size={12}>
              <Checkbox
                checked={skipOverwrites}
                onChange={(e) => {
                  setSkipOverwrites(e.target.checked);
                  setSyncCompletedTargets([]);
                }}
                data-testid="sync-skip-overwrites"
              >
                {t('syncPage.skipOverwrites')}
              </Checkbox>
              <Typography.Text type="secondary" className="text-xs">
                {t('syncPage.draftReminder')}
              </Typography.Text>
            </Space>

            <Space>
              <Button onClick={invalidatePreview}>{t('syncPage.backBtn')}</Button>
              <Button
                type="primary"
                icon={<SyncOutlined />}
                disabled={
                  !previewSnapshot ||
                  diffResults.reduce(
                    (acc, d) =>
                      acc +
                      (d.createItems?.length ?? 0) +
                      (skipOverwrites ? 0 : (d.updateItems?.length ?? 0)),
                    0,
                  ) === 0
                }
                loading={syncMutation.isPending}
                onClick={() => syncMutation.mutate()}
                data-testid="sync-confirm-btn"
              >
                {t('syncPage.confirmSyncBtn')}
              </Button>
            </Space>
          </div>

          {diffResults.map((diff) => {
            const createList = diff.createItems ?? [];
            const updateList = skipOverwrites ? [] : (diff.updateItems ?? []);
            const rows = [
              ...createList.map((item) => ({ ...item, _action: 'create' as const })),
              ...updateList.map((item) => ({ ...item, _action: 'update' as const })),
            ];

            return (
              <Card
                key={`${diff.namespace.env}::${diff.namespace.clusterName}`}
                className="apollo-surface"
                size="small"
                title={
                  <Space>
                    <span className="apollo-mono font-semibold text-xs">
                      {diff.namespace.env} / {diff.namespace.clusterName} /{' '}
                      {diff.namespace.namespaceName}
                    </span>
                    <Tag color="success" className="apollo-mono m-0 text-xs">
                      {t('syncPage.willCreate', { count: createList.length })}
                    </Tag>
                    <Tag color="warning" className="apollo-mono m-0 text-xs">
                      {t('syncPage.willUpdate', { count: updateList.length })}
                    </Tag>
                  </Space>
                }
              >
                {diff.message && (
                  <Alert
                    type="warning"
                    showIcon
                    className="mb-3"
                    title={t('syncPage.permissionWarning', { message: diff.message })}
                  />
                )}
                {rows.length === 0 ? (
                  <Typography.Text type="secondary" className="text-xs">
                    {t('syncPage.noChangesForTarget')}
                  </Typography.Text>
                ) : (
                  <Table
                    rowKey="key"
                    size="small"
                    pagination={false}
                    dataSource={rows}
                    columns={[
                      {
                        title: t('common.status'),
                        dataIndex: '_action',
                        width: 96,
                        render: (action: 'create' | 'update') =>
                          action === 'create' ? (
                            <Tag color="success">{t('configTable.statusNew')}</Tag>
                          ) : (
                            <Tag color="warning">{t('configTable.statusModified')}</Tag>
                          ),
                      },
                      {
                        title: t('configTable.key'),
                        dataIndex: 'key',
                        width: '30%',
                        render: (k: string) => (
                          <span className="apollo-mono text-xs font-semibold">{k}</span>
                        ),
                      },
                      {
                        title: t('configTable.value'),
                        dataIndex: 'value',
                        render: (v: string) => (
                          <pre className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap">
                            {v === '' ? t('configTable.emptyValue') : v}
                          </pre>
                        ),
                      },
                    ]}
                  />
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
