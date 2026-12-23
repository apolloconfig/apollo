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
  CloseOutlined,
  DiffOutlined,
  SyncOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Empty,
  Select,
  Skeleton,
  Space,
  Steps,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useRef, useState } from 'react';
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
  OpenEnvClusterInfo,
  OpenItemDiffDTO,
  OpenItemDTO,
  OpenNamespaceDTO,
  OpenNamespaceIdentifier,
  OpenNamespaceSyncDTO,
} from '@/api/types';

const EMPTY_ENV_CLUSTERS: OpenEnvClusterInfo[] = [];
const EMPTY_NAMESPACES: OpenNamespaceDTO[] = [];
const EMPTY_ITEMS: OpenItemDTO[] = [];

interface SyncPreviewSnapshot {
  sourceEnv: string;
  sourceCluster: string;
  sourceNs: string;
  syncItems: OpenNamespaceSyncDTO['syncItems'];
  targetOldValues: Record<string, Record<string, string>>;
}

function targetIdKey(target: Pick<OpenNamespaceIdentifier, 'env' | 'clusterName'>): string {
  return `${target.env}::${target.clusterName}`;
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
  const [excludedByTarget, setExcludedByTarget] = useState<Record<string, string[]>>({});
  const [step, setStep] = useState<0 | 1>(0);
  const [diffResults, setDiffResults] = useState<OpenItemDiffDTO[]>([]);
  const [previewSnapshot, setPreviewSnapshot] = useState<SyncPreviewSnapshot | null>(null);
  const [syncCompletedTargets, setSyncCompletedTargets] = useState<OpenNamespaceIdentifier[]>([]);
  const [partialSyncError, setPartialSyncError] = useState<string | null>(null);
  const previewRequestIdRef = useRef(0);

  const { data: envClusters = EMPTY_ENV_CLUSTERS, isLoading: envLoading } = useQuery({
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

  const { data: namespacesMeta = EMPTY_NAMESPACES } = useQuery({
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

  const isSourceConfigHidden = Boolean(sourceDetail?.extendInfo?.isConfigHidden);

  const activeSourceItems = useMemo(() => {
    if (isSourceConfigHidden || !sourceDetail?.items) return EMPTY_ITEMS;
    return sourceDetail.items.filter((item) => item.key !== '' && !item.extendInfo?.isDeleted);
  }, [isSourceConfigHidden, sourceDetail?.items]);

  // Default select all active items when source changes
  useEffect(() => {
    previewRequestIdRef.current += 1;
    const nextKeys = activeSourceItems.map((i) => i.key);
    setSelectedKeys((prev) =>
      prev.length === nextKeys.length && prev.every((k, idx) => k === nextKeys[idx])
        ? prev
        : nextKeys,
    );
    setExcludedByTarget((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    setStep(0);
    setDiffResults((prev) => (prev.length === 0 ? prev : []));
    setPreviewSnapshot(null);
    setSyncCompletedTargets((prev) => (prev.length === 0 ? prev : []));
    setPartialSyncError(null);
  }, [activeSourceItems]);

  const invalidatePreview = () => {
    previewRequestIdRef.current += 1;
    setExcludedByTarget({});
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
    setTargetPairs((prev) => {
      const next = prev.filter((k) => validSet.has(k));
      return next.length === prev.length ? prev : next;
    });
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
    mutationFn: async (vars: { requestId: number }) => {
      const payload = buildPayload();
      const [diffs, targetDetails] = await Promise.all([
        diffSyncItems({
          env: sourceEnv,
          appId,
          clusterName: sourceCluster,
          namespaceName: sourceNs,
          payload,
        }),
        Promise.all(
          payload.syncToNamespaces.map(async (target) => {
            try {
              const ns = await fetchSingleNamespace({
                env: target.env,
                appId,
                clusterName: target.clusterName,
                namespaceName: target.namespaceName,
              });
              const valueMap: Record<string, string> = {};
              if (!ns.extendInfo?.isConfigHidden) {
                for (const item of ns.items ?? []) {
                  if (item.key && !item.extendInfo?.isDeleted) {
                    valueMap[item.key] = item.value ?? '';
                  }
                }
              }
              return [targetIdKey(target), valueMap] as const;
            } catch {
              return [targetIdKey(target), {} as Record<string, string>] as const;
            }
          }),
        ),
      ]);
      const targetOldValues = Object.fromEntries(targetDetails);
      const snapshot: SyncPreviewSnapshot = {
        sourceEnv,
        sourceCluster,
        sourceNs,
        syncItems: payload.syncItems,
        targetOldValues,
      };
      return { diffs: diffs ?? [], snapshot, requestId: vars.requestId };
    },
    onSuccess: ({ diffs, snapshot, requestId }) => {
      if (requestId !== previewRequestIdRef.current) return;
      setExcludedByTarget({});
      setDiffResults(diffs);
      setPreviewSnapshot(snapshot);
      setStep(1);
      setSyncCompletedTargets([]);
      setPartialSyncError(null);
    },
    onError: (err: Error, vars) => {
      if (vars.requestId !== previewRequestIdRef.current) return;
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const syncMutation = useMutation({
    mutationFn: async (vars: {
      snapshot: SyncPreviewSnapshot;
      diffs: OpenItemDiffDTO[];
      excluded: Record<string, string[]>;
    }) => {
      const { snapshot, diffs, excluded } = vars;
      const syncedTargets: OpenNamespaceIdentifier[] = [];

      // Always sync target-by-target so per-target exclusions are exact and any
      // partial progress before an error is preserved and reported accurately.
      for (const diff of diffs) {
        const excludedSet = new Set(excluded[targetIdKey(diff.namespace)] ?? []);
        const createKeys = new Set((diff.createItems ?? []).map((item) => item.key));
        const updateKeys = new Set((diff.updateItems ?? []).map((item) => item.key));
        const perTargetItems = snapshot.syncItems.filter(
          (item) =>
            !excludedSet.has(item.key) && (createKeys.has(item.key) || updateKeys.has(item.key)),
        );
        if (perTargetItems.length === 0) continue;
        try {
          await syncNamespaceItems({
            env: snapshot.sourceEnv,
            appId,
            clusterName: snapshot.sourceCluster,
            namespaceName: snapshot.sourceNs,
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

      return syncedTargets;
    },
    onSuccess: (targets) => {
      message.success(t('syncPage.syncSuccess'));
      setPartialSyncError(null);
      setSyncCompletedTargets(targets);
      setPreviewSnapshot(null);
    },
    onError: (err: Error, vars) => {
      if (err instanceof PartialSyncError) {
        setSyncCompletedTargets(err.completedTargets);
        setPartialSyncError(err.message);
        setPreviewSnapshot((prev) => (prev === vars.snapshot ? null : prev));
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
                <Button
                  size="small"
                  type="primary"
                  disabled={syncMutation.isPending}
                  onClick={invalidatePreview}
                >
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
              disabled={
                isSourceConfigHidden ||
                targetPairs.length === 0 ||
                selectedKeys.length === 0 ||
                syncMutation.isPending
              }
              loading={previewMutation.isPending}
              onClick={() => {
                previewRequestIdRef.current += 1;
                previewMutation.mutate({ requestId: previewRequestIdRef.current });
              }}
              data-testid="sync-preview-btn"
            >
              {t('syncPage.previewDiffBtn')}
            </Button>
          </div>

          {isSourceConfigHidden ? (
            <Alert
              type="warning"
              showIcon
              title={t('workbench.configHiddenTitle')}
              description={t('workbench.configHiddenDesc')}
              data-testid="sync-config-hidden-alert"
            />
          ) : (
            <Table<OpenItemDTO>
              rowKey="key"
              loading={sourceLoading}
              columns={itemColumns}
              dataSource={activeSourceItems}
              size="small"
              pagination={{ pageSize: 30, hideOnSinglePage: activeSourceItems.length <= 30 }}
              rowSelection={{
                selectedRowKeys: selectedKeys,
                onChange: (keys) => {
                  previewRequestIdRef.current += 1;
                  setSelectedKeys(keys.map(String));
                },
              }}
            />
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Alert
            type="warning"
            showIcon
            data-testid="sync-concurrency-warning"
            title={t('syncPage.concurrencyWarning')}
          />

          <div className="apollo-surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <Typography.Text type="secondary" className="text-xs">
              {t('syncPage.draftReminder')}
            </Typography.Text>

            <Space>
              <Button disabled={syncMutation.isPending} onClick={invalidatePreview}>
                {t('syncPage.backBtn')}
              </Button>
              <Button
                type="primary"
                icon={<SyncOutlined />}
                disabled={
                  !previewSnapshot ||
                  diffResults.reduce((acc, d) => {
                    const excludedSet = new Set(excludedByTarget[targetIdKey(d.namespace)] ?? []);
                    const activeCreates = (d.createItems ?? []).filter(
                      (i) => !excludedSet.has(i.key),
                    ).length;
                    const activeUpdates = (d.updateItems ?? []).filter(
                      (i) => !excludedSet.has(i.key),
                    ).length;
                    return acc + activeCreates + activeUpdates;
                  }, 0) === 0
                }
                loading={syncMutation.isPending}
                onClick={() => {
                  if (!previewSnapshot) return;
                  syncMutation.mutate({
                    snapshot: previewSnapshot,
                    diffs: diffResults,
                    excluded: excludedByTarget,
                  });
                }}
                data-testid="sync-confirm-btn"
              >
                {t('syncPage.confirmSyncBtn')}
              </Button>
            </Space>
          </div>

          {diffResults.map((diff) => {
            const tKey = targetIdKey(diff.namespace);
            const excludedKeys = excludedByTarget[tKey] ?? [];
            const excludedSet = new Set(excludedKeys);
            const createList = (diff.createItems ?? []).filter((i) => !excludedSet.has(i.key));
            const updateList = (diff.updateItems ?? []).filter((i) => !excludedSet.has(i.key));
            const targetOldMap = previewSnapshot?.targetOldValues[tKey] ?? {};
            const rows = [
              ...createList.map((item) => ({
                ...item,
                _action: 'create' as const,
                _oldValue: undefined as string | undefined,
              })),
              ...updateList.map((item) => ({
                ...item,
                _action: 'update' as const,
                _oldValue:
                  item.extendInfo?.oldValue !== undefined
                    ? item.extendInfo.oldValue
                    : targetOldMap[item.key],
              })),
            ];

            return (
              <Card
                key={tKey}
                className="apollo-surface"
                size="small"
                title={
                  <Space wrap>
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
                    {excludedKeys.length > 0 && (
                      <Space size={4}>
                        <Tag className="apollo-mono m-0 text-xs">
                          {t('syncPage.excludedCount', { count: excludedKeys.length })}
                        </Tag>
                        <Button
                          size="small"
                          type="link"
                          className="px-1 text-xs"
                          icon={<UndoOutlined />}
                          disabled={
                            !previewSnapshot || Boolean(partialSyncError) || syncMutation.isPending
                          }
                          onClick={() =>
                            setExcludedByTarget((prev) => {
                              const next = { ...prev };
                              delete next[tKey];
                              return next;
                            })
                          }
                          data-testid={`sync-restore-${diff.namespace.env}-${diff.namespace.clusterName}`}
                        >
                          {t('syncPage.restoreExcludedBtn')}
                        </Button>
                      </Space>
                    )}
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
                    tableLayout="fixed"
                    pagination={false}
                    dataSource={rows}
                    columns={[
                      {
                        title: t('common.status'),
                        dataIndex: '_action',
                        width: 92,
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
                        width: '22%',
                        render: (k: string) => (
                          <span className="apollo-mono text-xs font-semibold break-all">{k}</span>
                        ),
                      },
                      {
                        title: t('syncPage.targetOldValue'),
                        dataIndex: '_oldValue',
                        width: '28%',
                        render: (oldVal: string | undefined, row) =>
                          row._action === 'create' || oldVal === undefined ? (
                            <span className="text-xs opacity-45">—</span>
                          ) : (
                            <pre
                              className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap opacity-75"
                              data-testid={`sync-old-value-${row.key}`}
                            >
                              {oldVal === '' ? t('configTable.emptyValue') : oldVal}
                            </pre>
                          ),
                      },
                      {
                        title: t('syncPage.sourceNewValue'),
                        dataIndex: 'value',
                        render: (v: string, row) => (
                          <pre
                            className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap"
                            data-testid={`sync-new-value-${row.key}`}
                          >
                            {v === '' ? t('configTable.emptyValue') : v}
                          </pre>
                        ),
                      },
                      {
                        title: t('common.actions'),
                        key: 'exclude',
                        width: 84,
                        render: (_, row) => (
                          <Tooltip title={t('syncPage.excludeKeyTooltip')}>
                            <Button
                              type="text"
                              size="small"
                              danger
                              icon={<CloseOutlined />}
                              disabled={
                                !previewSnapshot ||
                                Boolean(partialSyncError) ||
                                syncMutation.isPending
                              }
                              onClick={() =>
                                setExcludedByTarget((prev) => ({
                                  ...prev,
                                  [tKey]: [...(prev[tKey] ?? []), row.key],
                                }))
                              }
                              data-testid={`sync-exclude-${diff.namespace.env}-${diff.namespace.clusterName}-${row.key}`}
                            >
                              {t('syncPage.excludeKeyBtn')}
                            </Button>
                          </Tooltip>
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
