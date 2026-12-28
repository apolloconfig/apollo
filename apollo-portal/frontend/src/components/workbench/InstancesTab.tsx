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
import { DesktopOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Empty, Input, Segmented, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  fetchInstancesByNamespace,
  fetchInstancesByRelease,
  fetchInstancesNotInReleases,
  fetchNamespaceInstanceCount,
} from '@/api/instances';
import { queryKeys } from '@/api/queryKeys';
import { fetchActiveReleases } from '@/api/releases';
import type { OpenInstanceDTO, OpenReleaseDTO } from '@/api/types';

const EMPTY_RELEASES: OpenReleaseDTO[] = [];
const EMPTY_INSTANCES: OpenInstanceDTO[] = [];

interface InstancesTabProps {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
}

type InstanceScope = 'all' | 'latest' | 'outdated';

interface OutdatedReleaseGroup {
  releaseId: number;
  releaseName: string;
  instances: OpenInstanceDTO[];
}

function matchesInstanceFilter(inst: OpenInstanceDTO, q: string): boolean {
  if (!q) return true;
  return (
    inst.ip.toLowerCase().includes(q) ||
    inst.appId.toLowerCase().includes(q) ||
    (inst.dataCenter ?? '').toLowerCase().includes(q) ||
    (inst.clusterName ?? '').toLowerCase().includes(q)
  );
}

export function InstancesTab({ env, appId, clusterName, namespaceName }: InstancesTabProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<InstanceScope>('all');
  const [pageState, setPageState] = useState<{ page: number; releaseId?: number }>({
    page: 0,
    releaseId: undefined,
  });
  const [pageSize, setPageSize] = useState(20);
  const [filterText, setFilterText] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const { data: activeReleases = EMPTY_RELEASES, refetch: refetchActiveReleases } = useQuery({
    queryKey: queryKeys.activeReleases(env, appId, clusterName, namespaceName, 0, 1),
    queryFn: () =>
      fetchActiveReleases({ env, appId, clusterName, namespaceName, page: 0, size: 1 }),
  });

  const latestRelease = activeReleases[0];
  const latestReleaseId = latestRelease?.id;
  // Reset page to 0 immediately whenever latestReleaseId changes on the Latest Release scope.
  const page = scope === 'latest' && pageState.releaseId !== latestReleaseId ? 0 : pageState.page;

  const { data: totalNamespaceCount = 0, refetch: refetchCount } = useQuery({
    queryKey: queryKeys.instancesCount(env, appId, clusterName, namespaceName),
    queryFn: () => fetchNamespaceInstanceCount({ env, appId, clusterName, namespaceName }),
  });

  const {
    data: allInstancesPage,
    isLoading: allLoading,
    refetch: refetchAll,
  } = useQuery({
    queryKey: queryKeys.instancesByNamespace(
      env,
      appId,
      clusterName,
      namespaceName,
      page,
      pageSize,
    ),
    queryFn: () =>
      fetchInstancesByNamespace({
        env,
        appId,
        clusterName,
        namespaceName,
        page,
        size: pageSize,
      }),
    enabled: scope === 'all',
  });

  const { data: latestInstancesPage, isLoading: latestLoading } = useQuery({
    queryKey: queryKeys.instancesByRelease(env, latestReleaseId, page, pageSize),
    queryFn: () =>
      fetchInstancesByRelease({
        env,
        releaseId: latestReleaseId!,
        page,
        size: pageSize,
      }),
    enabled: scope === 'latest' && Boolean(latestReleaseId),
  });

  const { data: outdatedInstances = EMPTY_INSTANCES, isLoading: outdatedLoading } = useQuery({
    queryKey: queryKeys.instancesNotInReleases(
      env,
      appId,
      clusterName,
      namespaceName,
      String(latestReleaseId ?? ''),
    ),
    queryFn: () =>
      fetchInstancesNotInReleases({
        env,
        appId,
        clusterName,
        namespaceName,
        releaseIds: latestReleaseId ? [latestReleaseId] : [],
      }),
    enabled: scope === 'outdated' && Boolean(latestReleaseId),
  });

  const activePage = scope === 'latest' ? latestInstancesPage : allInstancesPage;
  const instances = activePage?.instances ?? EMPTY_INSTANCES;
  const total = activePage?.total ?? 0;

  // Clamp out-of-range page when online instance count shrinks on refresh.
  useEffect(() => {
    if (scope === 'outdated') return;
    if (page > 0 && instances.length === 0 && total > 0) {
      const lastValidPage = Math.max(0, Math.ceil(total / pageSize) - 1);
      setPageState({
        page: lastValidPage,
        releaseId: scope === 'latest' ? latestReleaseId : undefined,
      });
    }
  }, [scope, page, instances.length, total, pageSize, latestReleaseId]);

  const filteredInstances = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return instances;
    return instances.filter((inst) => matchesInstanceFilter(inst, q));
  }, [instances, filterText]);

  const outdatedGroups = useMemo<OutdatedReleaseGroup[]>(() => {
    const q = filterText.trim().toLowerCase();
    const groups = new Map<number, OutdatedReleaseGroup>();
    for (const inst of outdatedInstances) {
      if (!matchesInstanceFilter(inst, q)) continue;
      const configsWithRelease = (inst.configs ?? []).filter((c) => Boolean(c.release));
      if (configsWithRelease.length === 0) continue;
      for (const cfg of configsWithRelease) {
        const rel = cfg.release!;
        let group = groups.get(rel.id);
        if (!group) {
          group = { releaseId: rel.id, releaseName: rel.name, instances: [] };
          groups.set(rel.id, group);
        }
        group.instances.push(inst);
      }
    }
    return Array.from(groups.values()).sort((a, b) => b.releaseId - a.releaseId);
  }, [outdatedInstances, filterText]);

  const columns: ColumnsType<OpenInstanceDTO> = [
    {
      title: t('instances.ip'),
      dataIndex: 'ip',
      key: 'ip',
      render: (ip: string) => (
        <Space size={6}>
          <DesktopOutlined className="opacity-55" />
          <span className="apollo-mono font-semibold text-xs">{ip}</span>
        </Space>
      ),
    },
    {
      title: t('instances.appId'),
      dataIndex: 'appId',
      key: 'appId',
      render: (id: string) => <span className="apollo-mono text-xs">{id}</span>,
    },
    {
      title: t('instances.cluster'),
      dataIndex: 'clusterName',
      key: 'clusterName',
      render: (c: string) => <Tag className="m-0 apollo-mono text-xs">{c}</Tag>,
    },
    {
      title: t('instances.datacenter'),
      dataIndex: 'dataCenter',
      key: 'dataCenter',
      render: (dc?: string) => <span className="text-xs opacity-75">{dc || '—'}</span>,
    },
    {
      title: t('instances.release'),
      key: 'release',
      render: (_, inst) => {
        const matchedRel =
          inst.configs?.find((c) => Boolean(c.release?.name))?.release ??
          inst.configs?.[0]?.release;
        const releaseName =
          matchedRel?.name || (scope === 'latest' ? latestRelease?.name : undefined);
        return releaseName ? (
          <Tag color="blue" className="m-0 apollo-mono text-xs" data-testid="instance-release-name">
            {releaseName}
          </Tag>
        ) : (
          <span className="text-xs opacity-50">—</span>
        );
      },
    },
    {
      title: t('instances.heartbeat'),
      key: 'heartbeat',
      width: 180,
      render: (_, inst) => {
        // Never fall back to `inst.dataChangeCreatedTime` (instance first-registration time).
        // Show `releaseDeliveryTime` only when returned by the backend; otherwise explicit Unknown.
        const deliveryTime = inst.configs?.find((c) =>
          Boolean(c.releaseDeliveryTime),
        )?.releaseDeliveryTime;
        return (
          <span className="apollo-mono text-xs opacity-75" data-testid="instance-fetch-time">
            {deliveryTime
              ? dayjs(deliveryTime).format('YYYY-MM-DD HH:mm:ss')
              : t('instances.unknownFetchTime')}
          </span>
        );
      },
    },
  ];

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      // Refresh latest active release ID FIRST so Latest Release & Outdated queries use the updated release ID.
      const latestRes = await refetchActiveReleases();
      const freshReleaseId = latestRes.data?.[0]?.id;
      const releaseChanged = scope === 'latest' && freshReleaseId !== latestReleaseId;
      const targetPage = releaseChanged ? 0 : page;
      if (releaseChanged) {
        setPageState({ page: 0, releaseId: freshReleaseId });
      }
      await Promise.all([
        refetchCount(),
        scope === 'all'
          ? refetchAll()
          : freshReleaseId
            ? scope === 'latest'
              ? queryClient
                  .fetchQuery({
                    queryKey: queryKeys.instancesByRelease(
                      env,
                      freshReleaseId,
                      targetPage,
                      pageSize,
                    ),
                    queryFn: () =>
                      fetchInstancesByRelease({
                        env,
                        releaseId: freshReleaseId,
                        page: targetPage,
                        size: pageSize,
                      }),
                    staleTime: 0,
                  })
                  .catch(() => undefined)
              : queryClient
                  .fetchQuery({
                    queryKey: queryKeys.instancesNotInReleases(
                      env,
                      appId,
                      clusterName,
                      namespaceName,
                      String(freshReleaseId),
                    ),
                    queryFn: () =>
                      fetchInstancesNotInReleases({
                        env,
                        appId,
                        clusterName,
                        namespaceName,
                        releaseIds: [freshReleaseId],
                      }),
                    staleTime: 0,
                  })
                  .catch(() => undefined)
            : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const hasFilter = filterText.trim().length > 0;
  const pagedEmptyDescription =
    hasFilter && instances.length > 0 ? t('instances.emptyFilteredPage') : t('instances.empty');

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Space wrap>
          <Segmented
            value={scope}
            onChange={(val) => {
              const nextScope = val as InstanceScope;
              setScope(nextScope);
              setPageState({
                page: 0,
                releaseId: nextScope === 'latest' ? latestReleaseId : undefined,
              });
            }}
            options={[
              {
                label: (
                  <span data-testid="instances-scope-all">
                    {`${t('instances.allByNamespaceTab')} (${totalNamespaceCount})`}
                  </span>
                ),
                value: 'all',
              },
              {
                label: (
                  <span data-testid="instances-scope-latest">
                    {t('instances.latestReleaseTab')}
                  </span>
                ),
                value: 'latest',
                disabled: !latestReleaseId,
              },
              {
                label: (
                  <span data-testid="instances-scope-outdated">
                    {t('instances.outdatedReleasesTab')}
                  </span>
                ),
                value: 'outdated',
                disabled: !latestReleaseId,
              },
            ]}
          />
          <Input
            allowClear
            prefix={<SearchOutlined className="opacity-50" />}
            placeholder={t('instances.searchPlaceholder')}
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            style={{ width: 280, maxWidth: '100%' }}
            data-testid="instances-filter-input"
          />
        </Space>

        <Space size={8}>
          {scope === 'latest' && latestRelease && (
            <Tag
              color="blue"
              className="apollo-mono m-0 text-xs"
              data-testid="instances-latest-release-tag"
            >
              {latestRelease.name}
            </Tag>
          )}
          <Button
            icon={<ReloadOutlined />}
            loading={refreshing}
            onClick={() => void handleRefresh()}
            data-testid="instances-refresh-btn"
          >
            {t('common.refresh')}
          </Button>
        </Space>
      </div>

      {scope === 'outdated' ? (
        <div className="flex flex-col gap-3" data-testid="instances-outdated-view">
          {outdatedLoading ? (
            <Table<OpenInstanceDTO> loading columns={columns} dataSource={[]} pagination={false} />
          ) : outdatedGroups.length === 0 ? (
            <div className="py-8">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  hasFilter && outdatedInstances.length > 0
                    ? t('instances.emptyFilteredPage')
                    : t('instances.emptyOutdated')
                }
              />
            </div>
          ) : (
            outdatedGroups.map((group) => (
              <Card
                key={group.releaseId}
                size="small"
                className="apollo-surface"
                data-testid={`outdated-release-group-${group.releaseId}`}
                title={
                  <Space wrap>
                    <Typography.Text strong className="apollo-mono text-xs">
                      {t('instances.outdatedReleaseGroupTitle', {
                        name: group.releaseName,
                        id: group.releaseId,
                      })}
                    </Typography.Text>
                    <Tag color="warning" className="m-0 text-xs">
                      {t('instances.outdatedClientCount', { count: group.instances.length })}
                    </Tag>
                  </Space>
                }
              >
                <Table<OpenInstanceDTO>
                  rowKey={(row) => `${group.releaseId}-${row.id}-${row.ip}`}
                  columns={columns}
                  dataSource={group.instances}
                  size="small"
                  pagination={{
                    pageSize: 20,
                    hideOnSinglePage: group.instances.length <= 20,
                  }}
                />
              </Card>
            ))
          )}
        </div>
      ) : (
        <Table<OpenInstanceDTO>
          rowKey={(row) => `${row.id}-${row.ip}`}
          loading={scope === 'latest' ? latestLoading : allLoading}
          columns={columns}
          dataSource={filteredInstances}
          size="middle"
          pagination={{
            current: page + 1,
            pageSize,
            total,
            showSizeChanger: true,
            onChange: (nextPage, nextSize) => {
              setPageState({
                page: nextPage - 1,
                releaseId: scope === 'latest' ? latestReleaseId : undefined,
              });
              setPageSize(nextSize);
            },
          }}
          locale={{
            emptyText: (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={pagedEmptyDescription} />
            ),
          }}
        />
      )}
    </div>
  );
}
