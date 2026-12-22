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
  DiffOutlined,
  HistoryOutlined,
  ReloadOutlined,
  RollbackOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Empty, Input, Modal, Skeleton, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchActiveReleases, fetchReleaseById, fetchReleaseHistories } from '@/api/releases';
import type { ConfigFormat, ReleaseHistoryBO } from '@/api/types';
import { MonacoDiffViewer } from '@/components/MonacoConfigEditor';
import { RollbackDiffModal } from '@/components/RollbackDiffModal';
import type { ThemePreset } from '@/theme/presets';
import {
  formatToMonacoLanguage,
  releaseHistoryConfigToRecord,
  serializeConfigurationsToText,
} from '@/utils/format';

interface ReleaseHistoryTabProps {
  env: string;
  appId: string;
  clusterName: string;
  /** Optional gray branch cluster name; queries history under parent `clusterName` and filters to this branch. */
  branchName?: string;
  namespaceName: string;
  format: ConfigFormat;
  themePreset: ThemePreset;
  onRolledBack: () => void;
}

function getOperationMeta(
  op: number,
  t: (key: string) => string,
): { label: string; color: string } {
  switch (op) {
    case 0:
      return { label: t('history.opNormalRelease'), color: 'blue' };
    case 1:
      return { label: t('history.opRollback'), color: 'orange' };
    case 2:
      return { label: t('history.opGrayRelease'), color: 'cyan' };
    case 3:
      return { label: t('history.opApplyGray'), color: 'geekblue' };
    case 4:
      return { label: t('history.opMergeGray'), color: 'green' };
    case 7:
      return { label: t('history.opAbandonGray'), color: 'default' };
    default:
      return { label: `OP-${op}`, color: 'default' };
  }
}

const HISTORY_PAGE_SIZE = 50;
const MAX_PARENT_SCAN_PAGES = 10;

async function fetchMergedBranchHistories(params: {
  env: string;
  appId: string;
  parentClusterName: string;
  branchName: string;
  namespaceName: string;
}): Promise<ReleaseHistoryBO[]> {
  const { env, appId, parentClusterName, branchName, namespaceName } = params;

  // ReleaseService.rollbackTo stores gray rollback records under the branch cluster,
  // while ReleaseService.branchRelease stores gray publish records under the parent cluster.
  const branchOwnPromise = fetchReleaseHistories({
    env,
    appId,
    clusterName: branchName,
    namespaceName,
    page: 0,
    size: HISTORY_PAGE_SIZE,
  }).catch(() => [] as ReleaseHistoryBO[]);

  // Scan parent cluster pages beyond page 0 so branch releases are still found
  // even when the master cluster has >50 releases.
  const parentMatched: ReleaseHistoryBO[] = [];
  for (let page = 0; page < MAX_PARENT_SCAN_PAGES; page++) {
    const batch = await fetchReleaseHistories({
      env,
      appId,
      clusterName: parentClusterName,
      namespaceName,
      page,
      size: HISTORY_PAGE_SIZE,
    });
    for (const entry of batch) {
      if (entry.branchName === branchName) {
        parentMatched.push(entry);
      }
    }
    if (batch.length < HISTORY_PAGE_SIZE || parentMatched.length >= HISTORY_PAGE_SIZE) {
      break;
    }
  }

  const branchOwn = await branchOwnPromise;
  const deduped = new Map<string, ReleaseHistoryBO>();
  for (const entry of [...parentMatched, ...branchOwn]) {
    const key = entry.id
      ? `id:${entry.id}`
      : `${entry.releaseId}:${entry.operation}:${entry.releaseTime ?? ''}`;
    if (!deduped.has(key)) {
      deduped.set(key, entry);
    }
  }

  return Array.from(deduped.values()).sort((a, b) => {
    const ta = a.releaseTime ? Date.parse(a.releaseTime) : 0;
    const tb = b.releaseTime ? Date.parse(b.releaseTime) : 0;
    if (tb !== ta) return tb - ta;
    return (b.id ?? 0) - (a.id ?? 0);
  });
}

export function ReleaseHistoryTab({
  env,
  appId,
  clusterName,
  branchName,
  namespaceName,
  format,
  themePreset,
  onRolledBack,
}: ReleaseHistoryTabProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [searchText, setSearchText] = useState('');
  const [inspectTarget, setInspectTarget] = useState<ReleaseHistoryBO | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<{
    releaseId: number;
    releaseTitle: string;
  } | null>(null);

  const activeCluster = branchName || clusterName;

  const {
    data: histories = [],
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['release-histories', env, appId, clusterName, namespaceName, branchName ?? 'master'],
    queryFn: () =>
      branchName
        ? fetchMergedBranchHistories({
            env,
            appId,
            parentClusterName: clusterName,
            branchName,
            namespaceName,
          })
        : fetchReleaseHistories({
            env,
            appId,
            clusterName,
            namespaceName,
            page: 0,
            size: HISTORY_PAGE_SIZE,
          }),
  });

  const { data: activeReleases = [], refetch: refetchActive } = useQuery({
    queryKey: ['active-releases', env, appId, activeCluster, namespaceName, 0, 5],
    queryFn: () =>
      fetchActiveReleases({
        env,
        appId,
        clusterName: activeCluster,
        namespaceName,
        page: 0,
        size: 5,
      }),
  });

  const currentActiveRelease = activeReleases[0];

  // Resolve previous release ID for history Diff inspection
  const inspectBaseId = useMemo(() => {
    if (!inspectTarget) return 0;
    if (inspectTarget.operation === 2 && inspectTarget.previousReleaseId === 0) {
      const baseId = Number(inspectTarget.operationContext?.baseReleaseId ?? 0);
      if (Number.isFinite(baseId) && baseId > 0) {
        return baseId;
      }
    }
    return inspectTarget.previousReleaseId || 0;
  }, [inspectTarget]);

  const { data: baseRelease, isLoading: baseReleaseLoading } = useQuery({
    queryKey: ['release', env, inspectBaseId],
    queryFn: () => fetchReleaseById(env, inspectBaseId),
    enabled: Boolean(inspectTarget && inspectBaseId > 0),
  });

  const filteredHistories = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return histories;
    return histories.filter(
      (h) =>
        (h.releaseTitle ?? '').toLowerCase().includes(q) ||
        (h.releaseComment ?? '').toLowerCase().includes(q) ||
        (h.operator ?? '').toLowerCase().includes(q) ||
        (h.operatorDisplayName ?? '').toLowerCase().includes(q),
    );
  }, [histories, searchText]);

  const inspectOriginalText = useMemo(() => {
    if (!inspectTarget || inspectBaseId === 0) return '';
    return serializeConfigurationsToText(baseRelease?.configurations, format);
  }, [inspectTarget, inspectBaseId, baseRelease?.configurations, format]);

  const inspectModifiedText = useMemo(() => {
    if (!inspectTarget) return '';
    return serializeConfigurationsToText(
      releaseHistoryConfigToRecord(inspectTarget.configuration),
      format,
    );
  }, [inspectTarget, format]);

  const columns: ColumnsType<ReleaseHistoryBO> = [
    {
      title: t('history.releaseName'),
      key: 'releaseTitle',
      render: (_, row) => {
        const isCurrentActive =
          currentActiveRelease &&
          row.releaseId === currentActiveRelease.id &&
          !row.isReleaseAbandoned;
        return (
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="apollo-mono font-semibold text-xs">{row.releaseTitle}</span>
              {isCurrentActive && (
                <Tag color="success" className="m-0 text-[10px]">
                  {t('history.latestBadge')}
                </Tag>
              )}
              {row.isReleaseAbandoned && (
                <Tag color="default" className="m-0 text-[10px]">
                  {t('history.abandonedBadge')}
                </Tag>
              )}
            </div>
            <span className="text-[11px] opacity-55 apollo-mono">ID #{row.releaseId}</span>
          </div>
        );
      },
    },
    {
      title: t('history.operation'),
      dataIndex: 'operation',
      key: 'operation',
      width: 108,
      render: (op: number) => {
        const meta = getOperationMeta(op, t);
        return (
          <Tag color={meta.color} className="m-0 text-xs">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: t('history.comment'),
      dataIndex: 'releaseComment',
      key: 'releaseComment',
      render: (comment?: string) => (
        <span className="text-xs opacity-80 break-words">{comment || '—'}</span>
      ),
    },
    {
      title: t('common.operator'),
      key: 'operator',
      width: 96,
      render: (_, row) => (
        <span className="text-xs truncate block">
          {row.operatorDisplayName || row.operator || '—'}
        </span>
      ),
    },
    {
      title: t('history.time'),
      key: 'time',
      width: 156,
      render: (_, row) => (
        <span className="apollo-mono text-xs opacity-75">
          {row.releaseTime
            ? dayjs(row.releaseTime).format('YYYY-MM-DD HH:mm:ss')
            : row.releaseTimeFormatted}
        </span>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 216,
      render: (_, row) => {
        const canRollbackToRow = Boolean(
          currentActiveRelease &&
            row.releaseId !== currentActiveRelease.id &&
            !row.isReleaseAbandoned &&
            row.branchName === activeCluster,
        );
        return (
          <Space size={6}>
            <Button
              size="small"
              icon={<DiffOutlined />}
              onClick={() => setInspectTarget(row)}
              data-testid={`inspect-diff-${row.releaseId}`}
            >
              {t('history.inspectDiff')}
            </Button>
            {canRollbackToRow && (
              <Button
                size="small"
                danger
                icon={<RollbackOutlined />}
                onClick={() =>
                  setRollbackTarget({
                    releaseId: row.releaseId,
                    releaseTitle: row.releaseTitle,
                  })
                }
                data-testid={`rollback-to-${row.releaseId}`}
              >
                {t('history.rollback')}
              </Button>
            )}
          </Space>
        );
      },
    },
  ];

  const handleRefresh = () => {
    void refetch();
    void refetchActive();
    void queryClient.invalidateQueries({
      queryKey: ['active-releases', env, appId, activeCluster, namespaceName],
    });
    void queryClient.invalidateQueries({
      queryKey: ['release-histories', env, appId, clusterName, namespaceName],
    });
    if (branchName) {
      void queryClient.invalidateQueries({
        queryKey: ['release-histories', env, appId, branchName, namespaceName],
      });
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          allowClear
          prefix={<SearchOutlined className="opacity-50" />}
          placeholder={t('history.searchPlaceholder')}
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          style={{ width: 300, maxWidth: '100%' }}
          data-testid="history-search-input"
        />

        <Space>
          {activeReleases.length >= 2 && (
            <Button
              danger
              icon={<RollbackOutlined />}
              onClick={() =>
                setRollbackTarget({
                  releaseId: activeReleases[1].id,
                  releaseTitle: activeReleases[1].name,
                })
              }
              data-testid="quick-rollback-btn"
            >
              {t('history.rollback')}
            </Button>
          )}
          <Button icon={<ReloadOutlined />} onClick={handleRefresh}>
            {t('common.refresh')}
          </Button>
        </Space>
      </div>

      <Table<ReleaseHistoryBO>
        rowKey="id"
        loading={isLoading}
        columns={columns}
        dataSource={filteredHistories}
        size="middle"
        pagination={{ pageSize: 15, hideOnSinglePage: filteredHistories.length <= 15 }}
        locale={{
          emptyText: (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('history.empty')} />
          ),
        }}
      />

      {/* History Diff Modal */}
      <Modal
        open={Boolean(inspectTarget)}
        title={
          <Space>
            <HistoryOutlined style={{ color: 'var(--apollo-primary)' }} />
            <span>{t('history.diffModalTitle', { name: inspectTarget?.releaseTitle ?? '' })}</span>
          </Space>
        }
        width={1040}
        footer={<Button onClick={() => setInspectTarget(null)}>{t('common.close')}</Button>}
        onCancel={() => setInspectTarget(null)}
        destroyOnHidden
      >
        <div className="mt-3 flex flex-col gap-3">
          {inspectTarget?.releaseComment && (
            <Typography.Text type="secondary" className="text-xs">
              {t('history.comment')}: {inspectTarget.releaseComment}
            </Typography.Text>
          )}
          {baseReleaseLoading ? (
            <Skeleton active paragraph={{ rows: 8 }} />
          ) : (
            <div
              className="rounded-lg overflow-hidden"
              style={{ border: '1px solid var(--apollo-border)' }}
            >
              <MonacoDiffViewer
                original={inspectOriginalText}
                modified={inspectModifiedText}
                language={formatToMonacoLanguage(format)}
                themePreset={themePreset}
                height="440px"
              />
            </div>
          )}
        </div>
      </Modal>

      {/* Rollback Diff Confirmation Modal */}
      <RollbackDiffModal
        open={Boolean(rollbackTarget)}
        onClose={() => setRollbackTarget(null)}
        env={env}
        format={format}
        currentActiveRelease={currentActiveRelease}
        targetReleaseId={rollbackTarget?.releaseId}
        targetReleaseTitle={rollbackTarget?.releaseTitle}
        themePreset={themePreset}
        onRolledBack={() => {
          handleRefresh();
          onRolledBack();
        }}
      />
    </div>
  );
}
