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
import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Input, Segmented, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  fetchInstancesByNamespace,
  fetchInstancesByRelease,
  fetchNamespaceInstanceCount,
} from '@/api/instances';
import { fetchActiveReleases } from '@/api/releases';
import type { OpenInstanceDTO } from '@/api/types';

interface InstancesTabProps {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
}

type InstanceScope = 'all' | 'latest';

export function InstancesTab({ env, appId, clusterName, namespaceName }: InstancesTabProps) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<InstanceScope>('all');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [filterText, setFilterText] = useState('');

  const { data: activeReleases = [] } = useQuery({
    queryKey: ['active-releases', env, appId, clusterName, namespaceName],
    queryFn: () =>
      fetchActiveReleases({ env, appId, clusterName, namespaceName, page: 0, size: 1 }),
  });

  const latestReleaseId = activeReleases[0]?.id;

  const { data: totalNamespaceCount = 0, refetch: refetchCount } = useQuery({
    queryKey: ['instances-count', env, appId, clusterName, namespaceName],
    queryFn: () => fetchNamespaceInstanceCount({ env, appId, clusterName, namespaceName }),
  });

  const {
    data: allInstancesPage,
    isLoading: allLoading,
    refetch: refetchAll,
  } = useQuery({
    queryKey: ['instances-by-namespace', env, appId, clusterName, namespaceName, page, pageSize],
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

  const {
    data: latestInstancesPage,
    isLoading: latestLoading,
    refetch: refetchLatest,
  } = useQuery({
    queryKey: ['instances-by-release', env, latestReleaseId, page, pageSize],
    queryFn: () =>
      fetchInstancesByRelease({
        env,
        releaseId: latestReleaseId!,
        page,
        size: pageSize,
      }),
    enabled: scope === 'latest' && Boolean(latestReleaseId),
  });

  const activePage = scope === 'latest' ? latestInstancesPage : allInstancesPage;
  const instances = activePage?.instances ?? [];
  const total = activePage?.total ?? 0;

  const filteredInstances = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return instances;
    return instances.filter(
      (inst) =>
        inst.ip.toLowerCase().includes(q) ||
        inst.appId.toLowerCase().includes(q) ||
        (inst.dataCenter ?? '').toLowerCase().includes(q) ||
        (inst.clusterName ?? '').toLowerCase().includes(q),
    );
  }, [instances, filterText]);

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
        const rel = inst.configs?.[0]?.release;
        return rel ? (
          <Tag color="blue" className="m-0 apollo-mono text-xs">
            {rel.name}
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
        const ts =
          inst.configs?.[0]?.releaseDeliveryTime ||
          inst.configs?.[0]?.dataChangeLastModifiedTime ||
          inst.dataChangeCreatedTime;
        return (
          <span className="apollo-mono text-xs opacity-75">
            {ts ? dayjs(ts).format('YYYY-MM-DD HH:mm:ss') : '—'}
          </span>
        );
      },
    },
  ];

  const handleRefresh = () => {
    void refetchCount();
    if (scope === 'latest') {
      void refetchLatest();
    } else {
      void refetchAll();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Space wrap>
          <Segmented
            value={scope}
            onChange={(val) => {
              setScope(val as InstanceScope);
              setPage(0);
            }}
            options={[
              {
                label: `${t('instances.allByNamespaceTab')} (${totalNamespaceCount})`,
                value: 'all',
              },
              {
                label: t('instances.latestReleaseTab'),
                value: 'latest',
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
            style={{ width: 260, maxWidth: '100%' }}
          />
        </Space>

        <Button
          icon={<ReloadOutlined />}
          onClick={handleRefresh}
          data-testid="instances-refresh-btn"
        >
          {t('common.refresh')}
        </Button>
      </div>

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
            setPage(nextPage - 1);
            setPageSize(nextSize);
          },
        }}
        locale={{
          emptyText: (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('instances.empty')} />
          ),
        }}
      />
    </div>
  );
}
