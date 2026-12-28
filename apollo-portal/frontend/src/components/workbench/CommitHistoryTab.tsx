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
  ClockCircleOutlined,
  ReloadOutlined,
  SearchOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Input, Skeleton, Space, Tag, Typography, theme } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchNamespaceCommits } from '@/api/phase2';
import { queryKeys } from '@/api/queryKeys';
import type { CommitChangeSets, CommitDTO, ConfigFormat } from '@/api/types';
import { isPropertiesFormat } from '@/utils/format';

interface CommitHistoryTabProps {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  format: ConfigFormat;
}

const PAGE_SIZE = 10;

function parseChangeSets(raw?: string): CommitChangeSets {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as CommitChangeSets;
  } catch {
    return {};
  }
}

export function CommitHistoryTab({
  env,
  appId,
  clusterName,
  namespaceName,
  format,
}: CommitHistoryTabProps) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const isProps = isPropertiesFormat(format);

  const [keyInput, setKeyInput] = useState('');
  const [appliedKey, setAppliedKey] = useState('');
  const [loadedPage, setLoadedPage] = useState(0);
  const [extraCommits, setExtraCommits] = useState<CommitDTO[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const generationRef = useRef(0);

  const scopeKey = `${env}::${appId}::${clusterName}::${namespaceName}::${appliedKey}`;

  // Reset pagination whenever target namespace or filter changes
  useEffect(() => {
    if (!scopeKey) return;
    generationRef.current += 1;
    setLoadedPage(0);
    setExtraCommits([]);
    setHasMore(false);
    setLoadMoreError(null);
  }, [scopeKey]);

  const {
    data: firstPageCommits,
    isLoading,
    isFetching,
    isError: commitsError,
    error: commitsErrorObj,
    refetch,
  } = useQuery({
    queryKey: queryKeys.namespaceCommits(env, appId, clusterName, namespaceName, appliedKey, 0),
    queryFn: () =>
      fetchNamespaceCommits({
        appId,
        env,
        clusterName,
        namespaceName,
        key: appliedKey || undefined,
        page: 0,
        size: PAGE_SIZE,
      }),
    enabled: Boolean(env && appId && clusterName && namespaceName),
  });

  useEffect(() => {
    if (!firstPageCommits) return;
    generationRef.current += 1;
    setLoadedPage(0);
    setExtraCommits([]);
    setHasMore(firstPageCommits.length >= PAGE_SIZE);
    setLoadMoreError(null);
  }, [firstPageCommits]);

  // Load More ONLY advances loadedPage on success and ignores stale completions/errors
  // from before a namespace switch or first-page refresh reset.
  const loadMoreMutation = useMutation({
    mutationFn: async (vars: { nextPage: number; scope: string; generation: number }) => {
      const items = await fetchNamespaceCommits({
        appId,
        env,
        clusterName,
        namespaceName,
        key: appliedKey || undefined,
        page: vars.nextPage,
        size: PAGE_SIZE,
      });
      return { items, ...vars };
    },
    onSuccess: ({ items, nextPage, scope, generation }) => {
      if (scope !== scopeKey || generation !== generationRef.current) return;
      setLoadedPage(nextPage);
      setExtraCommits((prev) => [...prev, ...items]);
      setHasMore(items.length >= PAGE_SIZE);
      setLoadMoreError(null);
    },
    onError: (err: Error, vars) => {
      if (vars.scope !== scopeKey || vars.generation !== generationRef.current) return;
      setLoadMoreError(err.message || t('errors.requestFailed'));
    },
  });

  const allCommits = [...(firstPageCommits ?? []), ...extraCommits];

  const handleSearch = () => {
    const trimmed = keyInput.trim();
    if (trimmed === appliedKey) {
      void refetch();
    } else {
      setAppliedKey(trimmed);
    }
  };

  return (
    <div className="flex flex-col gap-3" data-testid="commit-history-tab">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {isProps ? (
          <Space size={8}>
            <Input
              allowClear
              prefix={<SearchOutlined className="opacity-50" />}
              placeholder={t('commits.filterKeyPlaceholder')}
              value={keyInput}
              onChange={(e) => {
                setKeyInput(e.target.value);
                if (!e.target.value) setAppliedKey('');
              }}
              onPressEnter={handleSearch}
              style={{ width: 280, maxWidth: '100%' }}
              data-testid="commit-key-filter"
            />
            <Button onClick={handleSearch} loading={isFetching}>
              {t('common.search')}
            </Button>
          </Space>
        ) : (
          <span />
        )}

        <Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => void refetch()}>
          {t('common.refresh')}
        </Button>
      </div>

      {commitsError && (
        <Alert
          type="error"
          showIcon
          data-testid="commit-history-error-alert"
          title={t('errors.loadDataFailed')}
          description={commitsErrorObj instanceof Error ? commitsErrorObj.message : undefined}
          action={
            <Button size="small" loading={isFetching} onClick={() => void refetch()}>
              {t('errors.retryBtn')}
            </Button>
          }
        />
      )}

      {isLoading ? (
        <Skeleton active paragraph={{ rows: 5 }} />
      ) : allCommits.length === 0 ? (
        commitsError ? null : (
          <div className="py-10">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('commits.empty')} />
          </div>
        )
      ) : (
        <div className="flex flex-col gap-3">
          {allCommits.map((commit) => {
            const parsed = parseChangeSets(commit.changeSets);
            const creates = (parsed.createItems ?? []).filter((i) => i.key !== '');
            const updates = (parsed.updateItems ?? []).filter(
              (u) => (u.newItem?.key ?? u.oldItem?.key ?? '') !== '',
            );
            const deletes = (parsed.deleteItems ?? []).filter((i) => i.key !== '');
            const totalChanges = creates.length + updates.length + deletes.length;
            const commitKey = `${commit.dataChangeCreatedTime ?? 't'}::${commit.dataChangeCreatedBy ?? 'u'}::${commit.changeSets?.slice(0, 64) ?? ''}`;

            return (
              <Card
                key={commitKey}
                size="small"
                styles={{ body: { padding: '12px 14px' } }}
                style={{ borderColor: token.colorBorderSecondary }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <Space size={10} wrap>
                    <Space size={4} className="text-xs font-medium">
                      <UserOutlined style={{ color: token.colorTextTertiary }} />
                      <span>
                        {commit.dataChangeCreatedByDisplayName || commit.dataChangeCreatedBy || '—'}
                      </span>
                    </Space>
                    <Space
                      size={4}
                      className="text-xs apollo-mono"
                      style={{ color: token.colorTextTertiary }}
                    >
                      <ClockCircleOutlined />
                      <span>
                        {commit.dataChangeCreatedTime
                          ? dayjs(commit.dataChangeCreatedTime).format('YYYY-MM-DD HH:mm:ss')
                          : '—'}
                      </span>
                    </Space>
                    {commit.comment && (
                      <Typography.Text type="secondary" className="text-xs">
                        · {commit.comment}
                      </Typography.Text>
                    )}
                  </Space>

                  <Space size={4}>
                    {creates.length > 0 && (
                      <Tag color="success" className="m-0 text-[11px]">
                        +{creates.length} {t('commits.added')}
                      </Tag>
                    )}
                    {updates.length > 0 && (
                      <Tag color="warning" className="m-0 text-[11px]">
                        ~{updates.length} {t('commits.modified')}
                      </Tag>
                    )}
                    {deletes.length > 0 && (
                      <Tag color="error" className="m-0 text-[11px]">
                        -{deletes.length} {t('commits.deleted')}
                      </Tag>
                    )}
                    {totalChanges === 0 && (
                      <Tag className="m-0 text-[11px]">{t('commits.noItemChanges')}</Tag>
                    )}
                  </Space>
                </div>

                {totalChanges > 0 && (
                  <div className="flex flex-col gap-1.5">
                    {creates.map((item) => (
                      <div
                        key={`c-${item.key}-${item.lineNum ?? ''}`}
                        className="rounded px-2.5 py-1.5 text-xs apollo-mono flex flex-col gap-0.5"
                        style={{
                          background: 'var(--apollo-diff-add-bg)',
                          color: 'var(--apollo-diff-add-text)',
                        }}
                      >
                        <div className="font-semibold">+ {item.key}</div>
                        <pre className="m-0 whitespace-pre-wrap break-words opacity-90">
                          {item.value === '' ? t('configTable.emptyValue') : item.value}
                        </pre>
                        {item.comment && (
                          <div className="text-[11px] opacity-75">
                            {t('commits.commentLabel')}: {item.comment}
                          </div>
                        )}
                      </div>
                    ))}

                    {updates.map((pair) => {
                      const k = pair.newItem?.key ?? pair.oldItem?.key ?? '';
                      const oldVal = pair.oldItem?.value ?? '';
                      const newVal = pair.newItem?.value ?? '';
                      const oldComment = pair.oldItem?.comment ?? '';
                      const newComment = pair.newItem?.comment ?? '';
                      return (
                        <div
                          key={`u-${k}-${pair.newItem?.lineNum ?? ''}`}
                          className="rounded p-2 text-xs apollo-mono flex flex-col gap-1"
                          style={{ border: `1px solid ${token.colorBorderSecondary}` }}
                        >
                          <div className="font-semibold">{k}</div>
                          <div
                            className="rounded px-2 py-0.5 line-through"
                            style={{
                              background: 'var(--apollo-diff-del-bg)',
                              color: 'var(--apollo-diff-del-text)',
                            }}
                          >
                            − {oldVal === '' ? t('configTable.emptyValue') : oldVal}
                          </div>
                          <div
                            className="rounded px-2 py-0.5"
                            style={{
                              background: 'var(--apollo-diff-add-bg)',
                              color: 'var(--apollo-diff-add-text)',
                            }}
                          >
                            + {newVal === '' ? t('configTable.emptyValue') : newVal}
                          </div>
                          {(oldComment || newComment) && (
                            <div className="text-[11px] opacity-75 flex flex-col gap-0.5 pt-0.5">
                              {oldComment && (
                                <span className="line-through">
                                  − {t('commits.commentLabel')}: {oldComment}
                                </span>
                              )}
                              {newComment && (
                                <span>
                                  + {t('commits.commentLabel')}: {newComment}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {deletes.map((item) => (
                      <div
                        key={`d-${item.key}-${item.lineNum ?? ''}`}
                        className="rounded px-2.5 py-1.5 text-xs apollo-mono flex flex-col gap-0.5"
                        style={{
                          background: 'var(--apollo-diff-del-bg)',
                          color: 'var(--apollo-diff-del-text)',
                        }}
                      >
                        <div className="font-semibold line-through">− {item.key}</div>
                        <pre className="m-0 whitespace-pre-wrap break-words opacity-90 line-through">
                          {item.value === '' ? t('configTable.emptyValue') : item.value}
                        </pre>
                        {item.comment && (
                          <div className="text-[11px] opacity-75 line-through">
                            {t('commits.commentLabel')}: {item.comment}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}

          {loadMoreError && <Alert type="error" showIcon title={loadMoreError} />}

          <div className="flex justify-center pt-1">
            {hasMore ? (
              <Button
                loading={loadMoreMutation.isPending}
                onClick={() =>
                  loadMoreMutation.mutate({
                    nextPage: loadedPage + 1,
                    scope: scopeKey,
                    generation: generationRef.current,
                  })
                }
                data-testid="commits-load-more-btn"
              >
                {loadMoreError ? t('errors.retryBtn') : t('commits.loadMore')}
              </Button>
            ) : (
              <Typography.Text type="secondary" className="text-xs">
                {t('commits.noMore')}
              </Typography.Text>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
