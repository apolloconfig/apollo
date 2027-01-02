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
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Empty,
  Input,
  Modal,
  Skeleton,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { invalidateNamespaceData, queryKeys } from '@/api/queryKeys';
import { fetchActiveReleases, fetchReleaseById, fetchReleaseHistories } from '@/api/releases';
import type { ConfigFormat, OpenReleaseDTO, ReleaseHistoryBO } from '@/api/types';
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
  canRelease?: boolean;
  onRolledBack: () => void;
}

interface HistoryPageCursor {
  page: number;
  parentPage: number;
  branchPage: number;
  parentDone: boolean;
  branchDone: boolean;
  /** When true, the next fetch retries only the failed branch page without advancing parentPage. */
  retryBranchOnly?: boolean;
}

interface HistoryPageResult {
  items: ReleaseHistoryBO[];
  nextCursor?: HistoryPageCursor;
  branchError?: string;
}

const INITIAL_CURSOR: HistoryPageCursor = {
  page: 0,
  parentPage: 0,
  branchPage: 0,
  parentDone: false,
  branchDone: false,
};

const HISTORY_PAGE_SIZE = 50;
const BRANCH_SCAN_PAGES_PER_BATCH = 5;
const EMPTY_RELEASES: OpenReleaseDTO[] = [];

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
    case 5:
      return { label: t('history.opMasterReleaseToGray'), color: 'cyan' };
    case 6:
      return { label: t('history.opMasterRollbackToGray'), color: 'orange' };
    case 7:
      return { label: t('history.opAbandonGray'), color: 'default' };
    case 8:
      return { label: t('history.opDeleteGrayAfterMerge'), color: 'default' };
    default:
      return { label: `OP-${op}`, color: 'default' };
  }
}

async function fetchBranchHistoryBatch(params: {
  env: string;
  appId: string;
  parentClusterName: string;
  branchName: string;
  namespaceName: string;
  cursor: HistoryPageCursor;
}): Promise<HistoryPageResult> {
  const { env, appId, parentClusterName, branchName, namespaceName, cursor } = params;

  let nextBranchPage = cursor.branchPage;
  let branchDone = cursor.branchDone;
  let branchError: string | undefined;
  const branchOwn: ReleaseHistoryBO[] = [];

  // ReleaseService.rollbackTo stores gray rollback records under the branch cluster.
  // Never mark branchDone=true on a transient fetch error; preserve the failed branchPage
  // cursor so the user can explicitly retry the exact failed page without losing records.
  if (!branchDone) {
    try {
      const batch = await fetchReleaseHistories({
        env,
        appId,
        clusterName: branchName,
        namespaceName,
        page: nextBranchPage,
        size: HISTORY_PAGE_SIZE,
      });
      branchOwn.push(...batch);
      nextBranchPage += 1;
      if (batch.length < HISTORY_PAGE_SIZE) {
        branchDone = true;
      }
    } catch (err) {
      branchError = err instanceof Error ? err.message : 'Failed to load branch history';
    }
  }

  // ReleaseService.branchRelease stores gray publish records under the parent cluster.
  // Scan parent cluster pages incrementally per batch with NO hard page cap so users can
  // always load older branch records via "Load More History".
  // Skip parent scanning when retrying a previously failed branch page so parent pagination
  // does not advance unexpectedly on Retry.
  let nextParentPage = cursor.parentPage;
  let parentDone = cursor.parentDone;
  const parentMatched: ReleaseHistoryBO[] = [];

  if (!cursor.retryBranchOnly) {
    for (
      let scanned = 0;
      !parentDone &&
      scanned < BRANCH_SCAN_PAGES_PER_BATCH &&
      parentMatched.length < HISTORY_PAGE_SIZE;
      scanned += 1
    ) {
      const batch = await fetchReleaseHistories({
        env,
        appId,
        clusterName: parentClusterName,
        namespaceName,
        page: nextParentPage,
        size: HISTORY_PAGE_SIZE,
      });
      for (const entry of batch) {
        if (entry.branchName === branchName) {
          parentMatched.push(entry);
        }
      }
      nextParentPage += 1;
      if (batch.length < HISTORY_PAGE_SIZE) {
        parentDone = true;
      }
    }
  }

  const nextCursor: HistoryPageCursor | undefined =
    parentDone && branchDone
      ? undefined
      : {
          page: cursor.page + 1,
          parentPage: nextParentPage,
          branchPage: nextBranchPage,
          parentDone,
          branchDone,
          retryBranchOnly: Boolean(branchError),
        };

  return {
    items: [...parentMatched, ...branchOwn],
    nextCursor,
    branchError,
  };
}

export function ReleaseHistoryTab({
  env,
  appId,
  clusterName,
  branchName,
  namespaceName,
  format,
  themePreset,
  canRelease = true,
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
    data: historyPages,
    isLoading,
    isError: historyError,
    error: historyErrorObj,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  } = useInfiniteQuery({
    queryKey: queryKeys.releaseHistories(env, appId, clusterName, namespaceName, branchName),
    initialPageParam: INITIAL_CURSOR,
    queryFn: async ({ pageParam }): Promise<HistoryPageResult> => {
      if (branchName) {
        return fetchBranchHistoryBatch({
          env,
          appId,
          parentClusterName: clusterName,
          branchName,
          namespaceName,
          cursor: pageParam,
        });
      }
      const batch = await fetchReleaseHistories({
        env,
        appId,
        clusterName,
        namespaceName,
        page: pageParam.page,
        size: HISTORY_PAGE_SIZE,
      });
      return {
        items: batch,
        nextCursor:
          batch.length >= HISTORY_PAGE_SIZE
            ? { ...pageParam, page: pageParam.page + 1 }
            : undefined,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

  const latestBranchError = useMemo(() => {
    const pages = historyPages?.pages;
    if (!pages || pages.length === 0) return undefined;
    return pages[pages.length - 1]?.branchError;
  }, [historyPages]);

  const histories = useMemo(() => {
    const deduped = new Map<string, ReleaseHistoryBO>();
    for (const page of historyPages?.pages ?? []) {
      for (const entry of page.items) {
        const key = entry.id
          ? `id:${entry.id}`
          : `${entry.releaseId}:${entry.operation}:${entry.releaseTime ?? ''}`;
        if (!deduped.has(key)) {
          deduped.set(key, entry);
        }
      }
    }
    return Array.from(deduped.values()).sort((a, b) => {
      const ta = a.releaseTime ? Date.parse(a.releaseTime) : 0;
      const tb = b.releaseTime ? Date.parse(b.releaseTime) : 0;
      if (tb !== ta) return tb - ta;
      return (b.id ?? 0) - (a.id ?? 0);
    });
  }, [historyPages]);

  const { data: activeReleases = EMPTY_RELEASES, refetch: refetchActive } = useQuery({
    queryKey: queryKeys.activeReleases(env, appId, activeCluster, namespaceName, 0, 5),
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
    queryKey: queryKeys.release(env, inspectBaseId),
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
        const isEmergency = row.operationContext?.isEmergencyPublish === true;
        return (
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="apollo-mono font-semibold text-xs">{row.releaseTitle}</span>
              {isCurrentActive && (
                <Tag color="success" className="m-0 text-[10px]">
                  {t('history.latestBadge')}
                </Tag>
              )}
              {isEmergency && (
                <Tag
                  color="error"
                  className="m-0 text-[10px]"
                  data-testid={`emergency-tag-${row.releaseId}`}
                >
                  {t('history.emergencyBadge')}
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
      width: 156,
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
        const isRollbackableOp = branchName
          ? row.operation !== 3 && row.operation !== 7 && row.operation !== 8
          : row.operation === 0 || row.operation === 1 || row.operation === 4;
        const canRollbackToRow = Boolean(
          currentActiveRelease &&
            row.releaseId !== currentActiveRelease.id &&
            !row.isReleaseAbandoned &&
            row.branchName === activeCluster &&
            isRollbackableOp,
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
              <Tooltip title={!canRelease ? t('workbench.noReleasePermission') : undefined}>
                <Button
                  size="small"
                  danger
                  disabled={!canRelease}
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
              </Tooltip>
            )}
          </Space>
        );
      },
    },
  ];

  const handleRefresh = () => {
    void refetch();
    void refetchActive();
    void invalidateNamespaceData(queryClient, {
      env,
      appId,
      clusterName,
      namespaceName,
      branchName,
    });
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
            <Tooltip title={!canRelease ? t('workbench.noReleasePermission') : undefined}>
              <Button
                danger
                disabled={!canRelease}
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
            </Tooltip>
          )}
          <Button icon={<ReloadOutlined />} onClick={handleRefresh}>
            {t('common.refresh')}
          </Button>
        </Space>
      </div>

      {latestBranchError && (
        <Alert
          type="error"
          showIcon
          data-testid="release-history-branch-error-alert"
          title={t('history.branchHistoryReadError')}
          description={latestBranchError}
          action={
            <Button
              size="small"
              loading={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
              data-testid="release-history-branch-retry-btn"
            >
              {t('errors.retryBtn')}
            </Button>
          }
        />
      )}

      {historyError && (
        <Alert
          type="error"
          showIcon
          data-testid="release-history-error-alert"
          title={t('errors.loadDataFailed')}
          description={historyErrorObj instanceof Error ? historyErrorObj.message : undefined}
          action={
            <Button
              size="small"
              loading={isFetchingNextPage}
              onClick={() =>
                void (histories.length > 0 && hasNextPage ? fetchNextPage() : refetch())
              }
              data-testid="release-history-retry-btn"
            >
              {t('errors.retryBtn')}
            </Button>
          }
        />
      )}

      <Table<ReleaseHistoryBO>
        rowKey="id"
        loading={isLoading}
        columns={columns}
        dataSource={filteredHistories}
        size="middle"
        pagination={{
          defaultPageSize: 20,
          showSizeChanger: true,
          hideOnSinglePage: filteredHistories.length <= 20,
        }}
        locale={{
          emptyText:
            histories.length === 0 && hasNextPage && !latestBranchError ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('history.sparseBatchEmpty')}
              >
                <Button
                  type="primary"
                  size="small"
                  loading={isFetchingNextPage}
                  onClick={() => void fetchNextPage()}
                  data-testid="history-load-more-btn"
                >
                  {t('history.loadMoreHistory')}
                </Button>
              </Empty>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('history.empty')} />
            ),
        }}
      />

      {histories.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Typography.Text type="secondary" className="text-xs apollo-mono">
            {t('history.loadedHistoryCount', { count: histories.length })}
          </Typography.Text>
          {hasNextPage && !latestBranchError ? (
            <Button
              size="small"
              loading={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
              data-testid="history-load-more-btn"
            >
              {t('history.loadMoreHistory')}
            </Button>
          ) : !latestBranchError ? (
            <Typography.Text type="secondary" className="text-xs">
              {t('history.allHistoryLoaded')}
            </Typography.Text>
          ) : null}
        </div>
      )}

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
        appId={appId}
        clusterName={activeCluster}
        namespaceName={namespaceName}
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
