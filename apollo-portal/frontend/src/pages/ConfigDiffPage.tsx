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
  CodeOutlined,
  SearchOutlined,
  SwapOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Empty,
  Input,
  Segmented,
  Select,
  Skeleton,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { fetchEnvClusterInfo } from '@/api/config';
import { fetchNamespacesMeta, fetchSingleNamespace } from '@/api/phase2';
import { queryKeys } from '@/api/queryKeys';
import type { OpenEnvClusterInfo, OpenNamespaceDTO } from '@/api/types';
import { MonacoDiffViewer } from '@/components/MonacoConfigEditor';
import type { ThemePreset } from '@/theme/presets';
import {
  escapePropertiesDiffValue,
  extractNamespaceSourceText,
  formatToMonacoLanguage,
  isPropertiesFormat,
} from '@/utils/format';

interface ConfigDiffPageProps {
  themePreset: ThemePreset;
}

const EMPTY_ENV_CLUSTERS: OpenEnvClusterInfo[] = [];
const EMPTY_NAMESPACES: OpenNamespaceDTO[] = [];

interface DiffTarget {
  env: string;
  cluster: string;
  namespace: string;
}

interface KeyDiffRow {
  key: string;
  status: 'same' | 'modified' | 'only-left' | 'only-right';
  leftValue?: string;
  rightValue?: string;
  leftComment?: string;
  rightComment?: string;
}

function buildTargetDiffText(ns?: OpenNamespaceDTO): string {
  if (!ns) return '';
  if (!isPropertiesFormat(ns.format)) {
    return extractNamespaceSourceText(ns);
  }
  return (ns.items ?? [])
    .filter((i) => i.key !== '' && !i.extendInfo?.isDeleted)
    .slice()
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((i) => `${i.key} = ${escapePropertiesDiffValue(i.value ?? '')}`)
    .join('\n');
}

export function ConfigDiffPage({ themePreset }: ConfigDiffPageProps) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const { appId: rawAppId = '' } = useParams();
  const appId = decodeURIComponent(rawAppId);
  const [searchParams] = useSearchParams();

  const initialEnv = searchParams.get('env') ?? '';
  const initialCluster = searchParams.get('cluster') ?? '';
  const initialNs = searchParams.get('namespace') ?? 'application';

  const [left, setLeft] = useState<DiffTarget>({
    env: initialEnv,
    cluster: initialCluster,
    namespace: initialNs,
  });
  const [right, setRight] = useState<DiffTarget>({
    env: initialEnv,
    cluster: '',
    namespace: initialNs,
  });

  const [viewMode, setViewMode] = useState<'table' | 'monaco'>('table');
  const [onlyDiff, setOnlyDiff] = useState(true);
  const [showComments, setShowComments] = useState(false);
  const [keyFilter, setKeyFilter] = useState('');

  const {
    data: envClusters = EMPTY_ENV_CLUSTERS,
    isLoading: envLoading,
    isFetching: envFetching,
    isError: envError,
    error: envErrObj,
    refetch: refetchEnvClusters,
  } = useQuery({
    queryKey: queryKeys.envClusterInfo(appId),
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

  const unhealthyEnvs = useMemo(() => envClusters.filter((ec) => ec.code !== 200), [envClusters]);
  const unhealthyEnvSet = useMemo(
    () => new Set(unhealthyEnvs.map((ec) => ec.env)),
    [unhealthyEnvs],
  );

  // Populate sensible defaults once cluster list loads (never clobber while fetching or during outage)
  useEffect(() => {
    if (envLoading || envFetching || envError) return;
    if (clusterPairs.length === 0) return;
    setLeft((prev) => {
      if (prev.env && (prev.cluster || unhealthyEnvSet.has(prev.env))) return prev;
      const first =
        clusterPairs.find((p) => p.env === initialEnv && p.cluster === initialCluster) ??
        clusterPairs[0];
      return { ...prev, env: first.env, cluster: first.cluster };
    });
    setRight((prev) => {
      if (prev.env && (prev.cluster || unhealthyEnvSet.has(prev.env))) return prev;
      const second =
        clusterPairs.find(
          (p) =>
            !(
              p.env === (initialEnv || clusterPairs[0].env) &&
              p.cluster === (initialCluster || clusterPairs[0].cluster)
            ),
        ) ?? clusterPairs[0];
      return { ...prev, env: second.env, cluster: second.cluster };
    });
  }, [
    clusterPairs,
    unhealthyEnvSet,
    initialEnv,
    initialCluster,
    envLoading,
    envFetching,
    envError,
  ]);

  const leftNamespacesQuery = useQuery({
    queryKey: queryKeys.nsMeta(left.env, appId, left.cluster),
    queryFn: () => fetchNamespacesMeta(left.env, appId, left.cluster),
    enabled: Boolean(appId && left.env && left.cluster),
  });
  const leftNamespaces = leftNamespacesQuery.data ?? EMPTY_NAMESPACES;

  const rightNamespacesQuery = useQuery({
    queryKey: queryKeys.nsMeta(right.env, appId, right.cluster),
    queryFn: () => fetchNamespacesMeta(right.env, appId, right.cluster),
    enabled: Boolean(appId && right.env && right.cluster),
  });
  const rightNamespaces = rightNamespacesQuery.data ?? EMPTY_NAMESPACES;

  useEffect(() => {
    if (
      leftNamespacesQuery.isPending ||
      leftNamespacesQuery.isFetching ||
      leftNamespacesQuery.isError
    ) {
      return;
    }
    if (
      leftNamespaces.length > 0 &&
      !leftNamespaces.some((n) => n.namespaceName === left.namespace)
    ) {
      setLeft((prev) => ({ ...prev, namespace: leftNamespaces[0].namespaceName }));
    }
  }, [
    leftNamespaces,
    left.namespace,
    leftNamespacesQuery.isPending,
    leftNamespacesQuery.isFetching,
    leftNamespacesQuery.isError,
  ]);

  useEffect(() => {
    if (
      rightNamespacesQuery.isPending ||
      rightNamespacesQuery.isFetching ||
      rightNamespacesQuery.isError
    ) {
      return;
    }
    if (
      rightNamespaces.length > 0 &&
      !rightNamespaces.some((n) => n.namespaceName === right.namespace)
    ) {
      const sameAsLeft = rightNamespaces.find((n) => n.namespaceName === left.namespace);
      setRight((prev) => ({
        ...prev,
        namespace: sameAsLeft?.namespaceName ?? rightNamespaces[0].namespaceName,
      }));
    }
  }, [
    rightNamespaces,
    right.namespace,
    left.namespace,
    rightNamespacesQuery.isPending,
    rightNamespacesQuery.isFetching,
    rightNamespacesQuery.isError,
  ]);

  const leftNsDetailQuery = useQuery({
    queryKey: queryKeys.singleNs(left.env, appId, left.cluster, left.namespace),
    queryFn: () =>
      fetchSingleNamespace({
        env: left.env,
        appId,
        clusterName: left.cluster,
        namespaceName: left.namespace,
      }),
    enabled: Boolean(appId && left.env && left.cluster && left.namespace),
  });
  const leftNsDetail = leftNsDetailQuery.data;

  const rightNsDetailQuery = useQuery({
    queryKey: queryKeys.singleNs(right.env, appId, right.cluster, right.namespace),
    queryFn: () =>
      fetchSingleNamespace({
        env: right.env,
        appId,
        clusterName: right.cluster,
        namespaceName: right.namespace,
      }),
    enabled: Boolean(appId && right.env && right.cluster && right.namespace),
  });
  const rightNsDetail = rightNsDetailQuery.data;

  const allDiffRows = useMemo<KeyDiffRow[]>(() => {
    const leftMap = new Map<string, { value: string; comment?: string }>();
    for (const item of leftNsDetail?.items ?? []) {
      if (item.key && !item.extendInfo?.isDeleted) {
        leftMap.set(item.key, { value: item.value ?? '', comment: item.comment });
      }
    }
    const rightMap = new Map<string, { value: string; comment?: string }>();
    for (const item of rightNsDetail?.items ?? []) {
      if (item.key && !item.extendInfo?.isDeleted) {
        rightMap.set(item.key, { value: item.value ?? '', comment: item.comment });
      }
    }

    const keys = Array.from(new Set([...leftMap.keys(), ...rightMap.keys()])).sort((a, b) =>
      a.localeCompare(b),
    );
    return keys.map((key) => {
      const l = leftMap.get(key);
      const r = rightMap.get(key);
      let status: KeyDiffRow['status'] = 'same';
      if (l && !r) status = 'only-left';
      else if (!l && r) status = 'only-right';
      else if (
        l &&
        r &&
        (l.value !== r.value || (showComments && (l.comment ?? '') !== (r.comment ?? '')))
      ) {
        status = 'modified';
      }
      return {
        key,
        status,
        leftValue: l?.value,
        rightValue: r?.value,
        leftComment: l?.comment,
        rightComment: r?.comment,
      };
    });
  }, [leftNsDetail, rightNsDetail, showComments]);

  const diffCount = useMemo(
    () => allDiffRows.filter((r) => r.status !== 'same').length,
    [allDiffRows],
  );

  const visibleRows = useMemo(() => {
    const q = keyFilter.trim().toLowerCase();
    return allDiffRows.filter((r) => {
      if (onlyDiff && r.status === 'same') return false;
      if (!q) return true;
      return (
        r.key.toLowerCase().includes(q) ||
        (r.leftValue ?? '').toLowerCase().includes(q) ||
        (r.rightValue ?? '').toLowerCase().includes(q)
      );
    });
  }, [allDiffRows, onlyDiff, keyFilter]);

  const columns: ColumnsType<KeyDiffRow> = [
    {
      title: t('common.status'),
      dataIndex: 'status',
      key: 'status',
      width: 112,
      render: (status: KeyDiffRow['status']) => {
        if (status === 'modified') return <Tag color="warning">{t('diffPage.statusModified')}</Tag>;
        if (status === 'only-left') return <Tag color="error">{t('diffPage.statusOnlyLeft')}</Tag>;
        if (status === 'only-right')
          return <Tag color="success">{t('diffPage.statusOnlyRight')}</Tag>;
        return <Tag className="opacity-70">{t('diffPage.statusSame')}</Tag>;
      },
    },
    {
      title: t('configTable.key'),
      dataIndex: 'key',
      key: 'key',
      width: '24%',
      render: (key: string) => (
        <span className="apollo-mono apollo-key-text text-xs font-semibold">{key}</span>
      ),
    },
    {
      title: `${left.env}/${left.cluster}/${left.namespace}`,
      key: 'leftValue',
      width: '33%',
      render: (_, row) =>
        row.leftValue === undefined ? (
          <span className="text-xs opacity-40">—</span>
        ) : (
          <div className="flex flex-col gap-0.5">
            <pre className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap">
              {row.leftValue === '' ? t('configTable.emptyValue') : row.leftValue}
            </pre>
            {showComments && row.leftComment && (
              <span className="text-[11px] opacity-60"># {row.leftComment}</span>
            )}
          </div>
        ),
    },
    {
      title: `${right.env}/${right.cluster}/${right.namespace}`,
      key: 'rightValue',
      width: '33%',
      render: (_, row) =>
        row.rightValue === undefined ? (
          <span className="text-xs opacity-40">—</span>
        ) : (
          <div className="flex flex-col gap-0.5">
            <pre className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap">
              {row.rightValue === '' ? t('configTable.emptyValue') : row.rightValue}
            </pre>
            {showComments && row.rightComment && (
              <span className="text-[11px] opacity-60"># {row.rightComment}</span>
            )}
          </div>
        ),
    },
  ];

  const isLoading =
    envLoading ||
    leftNamespacesQuery.isFetching ||
    rightNamespacesQuery.isFetching ||
    leftNsDetailQuery.isLoading ||
    leftNsDetailQuery.isFetching ||
    rightNsDetailQuery.isLoading ||
    rightNsDetailQuery.isFetching;

  const leftReadFailed = leftNamespacesQuery.isError || leftNsDetailQuery.isError;
  const rightReadFailed = rightNamespacesQuery.isError || rightNsDetailQuery.isError;
  const failedSideLabels: string[] = [];
  if (leftReadFailed) {
    failedSideLabels.push(
      `${t('diffPage.leftTarget')} (${left.env || '-'}/${left.cluster || '-'}/${left.namespace || '-'})`,
    );
  }
  if (rightReadFailed) {
    failedSideLabels.push(
      `${t('diffPage.rightTarget')} (${right.env || '-'}/${right.cluster || '-'}/${right.namespace || '-'})`,
    );
  }
  const hasReadError = failedSideLabels.length > 0;
  const readErrorDetails = [
    leftNamespacesQuery.error,
    leftNsDetailQuery.error,
    rightNamespacesQuery.error,
    rightNsDetailQuery.error,
  ]
    .filter((err): err is Error => err instanceof Error && Boolean(err.message))
    .map((err) => err.message)
    .join('; ');

  const isAnyConfigHidden = Boolean(
    leftNsDetail?.extendInfo?.isConfigHidden || rightNsDetail?.extendInfo?.isConfigHidden,
  );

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
                  `/apps/${encodeURIComponent(appId)}?env=${encodeURIComponent(left.env)}&cluster=${encodeURIComponent(left.cluster)}&namespace=${encodeURIComponent(left.namespace)}`,
                )
              }
            >
              {t('nav.workbench')}
            </Button>
            <Tag className="apollo-mono m-0">{appId}</Tag>
          </Space>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {t('diffPage.title')}
          </Typography.Title>
          <Typography.Text type="secondary" className="text-xs">
            {t('diffPage.subtitle')}
          </Typography.Text>
        </div>

        {!isAnyConfigHidden && !hasReadError && (
          <Space>
            <Tag className="apollo-mono m-0">
              {t('diffPage.summaryTotal', { count: allDiffRows.length })}
            </Tag>
            <Tag color={diffCount > 0 ? 'warning' : 'success'} className="apollo-mono m-0">
              {t('diffPage.summaryDiff', { count: diffCount })}
            </Tag>
          </Space>
        )}
      </div>

      {/* Target Selectors */}
      <div className="apollo-surface rounded-xl p-4 grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-3 items-end">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
              {t('diffPage.leftTarget')}
            </div>
            <Select
              className="w-full"
              value={left.env && left.cluster ? `${left.env}::${left.cluster}` : undefined}
              onChange={(val) => {
                const [env, cluster] = val.split('::');
                setLeft((prev) => ({ ...prev, env, cluster }));
              }}
              options={clusterPairs.map((p) => ({ value: p.key, label: p.label }))}
              data-testid="diff-left-cluster"
            />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
              {t('workbench.namespaces')}
            </div>
            <Select
              className="w-full"
              value={left.namespace || undefined}
              onChange={(ns) => setLeft((prev) => ({ ...prev, namespace: ns }))}
              options={leftNamespaces.map((n) => ({
                value: n.namespaceName,
                label: n.namespaceName,
              }))}
              data-testid="diff-left-namespace"
            />
          </div>
        </div>

        <Button
          icon={<SwapOutlined />}
          onClick={() => {
            const prevLeft = left;
            setLeft(right);
            setRight(prevLeft);
          }}
          data-testid="diff-swap-btn"
        >
          {t('diffPage.swapTargets')}
        </Button>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
              {t('diffPage.rightTarget')}
            </div>
            <Select
              className="w-full"
              value={right.env && right.cluster ? `${right.env}::${right.cluster}` : undefined}
              onChange={(val) => {
                const [env, cluster] = val.split('::');
                setRight((prev) => ({ ...prev, env, cluster }));
              }}
              options={clusterPairs.map((p) => ({ value: p.key, label: p.label }))}
              data-testid="diff-right-cluster"
            />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60 mb-1">
              {t('workbench.namespaces')}
            </div>
            <Select
              className="w-full"
              value={right.namespace || undefined}
              onChange={(ns) => setRight((prev) => ({ ...prev, namespace: ns }))}
              options={rightNamespaces.map((n) => ({
                value: n.namespaceName,
                label: n.namespaceName,
              }))}
              data-testid="diff-right-namespace"
            />
          </div>
        </div>
      </div>

      {/* Controls & Diff Output */}
      <div className="apollo-surface rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Space wrap size={12}>
            <Segmented
              value={viewMode}
              onChange={(v) => setViewMode(v as 'table' | 'monaco')}
              options={[
                {
                  label: (
                    <span className="flex items-center gap-1.5">
                      <TableOutlined />
                      {t('diffPage.viewTable')}
                    </span>
                  ),
                  value: 'table',
                },
                {
                  label: (
                    <span className="flex items-center gap-1.5">
                      <CodeOutlined />
                      {t('diffPage.viewMonaco')}
                    </span>
                  ),
                  value: 'monaco',
                },
              ]}
              data-testid="diff-view-mode"
            />

            {viewMode === 'table' && (
              <>
                <Input
                  allowClear
                  prefix={<SearchOutlined className="opacity-50" />}
                  placeholder={t('configTable.filterPlaceholder')}
                  value={keyFilter}
                  onChange={(e) => setKeyFilter(e.target.value)}
                  style={{ width: 260 }}
                />
                <Space size={6}>
                  <Switch size="small" checked={onlyDiff} onChange={setOnlyDiff} />
                  <Typography.Text type="secondary" className="text-xs">
                    {t('diffPage.onlyDifferences')}
                  </Typography.Text>
                </Space>
                <Space size={6}>
                  <Switch size="small" checked={showComments} onChange={setShowComments} />
                  <Typography.Text type="secondary" className="text-xs">
                    {t('diffPage.showComments')}
                  </Typography.Text>
                </Space>
              </>
            )}
          </Space>
        </div>

        {unhealthyEnvs.length > 0 && (
          <Alert
            type="warning"
            showIcon
            title={t('errors.loadDataFailed')}
            description={unhealthyEnvs
              .map((ec) => `${ec.env}: ${ec.message || `HTTP ${ec.code}`}`)
              .join('; ')}
            action={
              <Button
                size="small"
                onClick={() => void refetchEnvClusters()}
                data-testid="diff-env-outage-retry-btn"
              >
                {t('errors.retryBtn')}
              </Button>
            }
            data-testid="diff-env-outage-alert"
          />
        )}

        {envError && clusterPairs.length > 0 && (
          <Alert
            type="error"
            showIcon
            title={t('errors.loadDataFailed')}
            description={envErrObj instanceof Error ? envErrObj.message : t('errors.requestFailed')}
            action={
              <Button size="small" onClick={() => void refetchEnvClusters()}>
                {t('errors.retryBtn')}
              </Button>
            }
            data-testid="diff-env-error-alert"
          />
        )}

        {envError && clusterPairs.length === 0 ? (
          <Alert
            type="error"
            showIcon
            title={t('errors.loadDataFailed')}
            description={envErrObj instanceof Error ? envErrObj.message : t('errors.requestFailed')}
            action={
              <Button size="small" onClick={() => void refetchEnvClusters()}>
                {t('errors.retryBtn')}
              </Button>
            }
            data-testid="diff-env-error-alert"
          />
        ) : hasReadError ? (
          <Alert
            type="error"
            showIcon
            data-testid="diff-read-error"
            title={t('diffPage.readErrorTitle', { targets: failedSideLabels.join(', ') })}
            description={
              readErrorDetails
                ? `${t('diffPage.readErrorDesc')} (${readErrorDetails})`
                : t('diffPage.readErrorDesc')
            }
            action={
              <Button
                size="small"
                data-testid="diff-retry-btn"
                onClick={() => {
                  if (leftNamespacesQuery.isError) void leftNamespacesQuery.refetch();
                  if (rightNamespacesQuery.isError) void rightNamespacesQuery.refetch();
                  if (leftNsDetailQuery.isError) void leftNsDetailQuery.refetch();
                  if (rightNsDetailQuery.isError) void rightNsDetailQuery.refetch();
                }}
              >
                {t('errors.retryBtn')}
              </Button>
            }
          />
        ) : isAnyConfigHidden ? (
          <Alert type="warning" showIcon title={t('workbench.configHiddenDesc')} />
        ) : isLoading ? (
          <Skeleton active paragraph={{ rows: 6 }} />
        ) : viewMode === 'monaco' ? (
          <div
            className="rounded-lg overflow-hidden"
            style={{ border: `1px solid ${token.colorBorderSecondary}` }}
            data-testid="diff-monaco-container"
          >
            <MonacoDiffViewer
              original={buildTargetDiffText(leftNsDetail)}
              modified={buildTargetDiffText(rightNsDetail)}
              language={formatToMonacoLanguage(leftNsDetail?.format ?? rightNsDetail?.format)}
              themePreset={themePreset}
              height="480px"
            />
          </div>
        ) : (
          <Table<KeyDiffRow>
            className="apollo-config-table"
            tableLayout="fixed"
            rowKey="key"
            columns={columns}
            dataSource={visibleRows}
            size="middle"
            pagination={{ pageSize: 50, hideOnSinglePage: visibleRows.length <= 50 }}
            rowClassName={(row) => {
              if (row.status === 'only-right') return 'apollo-row-new';
              if (row.status === 'only-left') return 'apollo-row-deleted';
              if (row.status === 'modified') return 'apollo-row-modified';
              return '';
            }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    diffCount === 0 ? t('diffPage.noDiff') : t('configTable.emptyFiltered')
                  }
                />
              ),
            }}
          />
        )}
      </div>
    </div>
  );
}
