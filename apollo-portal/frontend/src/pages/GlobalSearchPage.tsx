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
import { ArrowRightOutlined, LockOutlined, SearchOutlined } from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Empty,
  Input,
  Result,
  Table,
  Tag,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { Fragment, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { checkRootPermission } from '@/api/auth';
import { globalSearchItems } from '@/api/phase2';
import { queryKeys } from '@/api/queryKeys';
import type { ItemInfo, OpenUserInfoDTO } from '@/api/types';

interface GlobalSearchPageProps {
  currentUser?: OpenUserInfoDTO;
}

/**
 * Strictly XSS-safe React node highlighter — NEVER uses dangerouslySetInnerHTML.
 */
function HighlightText({
  text,
  keyword,
  markBg,
}: {
  text: string;
  keyword: string;
  markBg: string;
}): ReactNode {
  const q = keyword.trim();
  if (!q || !text) return text;

  const lowerText = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let matchIdx = lowerText.indexOf(lowerQ, cursor);

  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      parts.push(<Fragment key={`t-${cursor}`}>{text.slice(cursor, matchIdx)}</Fragment>);
    }
    parts.push(
      <mark
        key={`m-${matchIdx}`}
        style={{ background: markBg, color: 'inherit', padding: '0 2px', borderRadius: 3 }}
      >
        {text.slice(matchIdx, matchIdx + q.length)}
      </mark>,
    );
    cursor = matchIdx + q.length;
    matchIdx = lowerText.indexOf(lowerQ, cursor);
  }

  if (cursor < text.length) {
    parts.push(<Fragment key={`t-${cursor}`}>{text.slice(cursor)}</Fragment>);
  }
  return parts;
}

export function GlobalSearchPage({ currentUser }: GlobalSearchPageProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();

  const [keyInput, setKeyInput] = useState('');
  const [valueInput, setValueInput] = useState('');
  const [submittedKey, setSubmittedKey] = useState('');
  const [submittedValue, setSubmittedValue] = useState('');
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<ItemInfo[]>([]);
  const [hasMoreData, setHasMoreData] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const { data: rootPerm, isLoading: permLoading } = useQuery({
    queryKey: queryKeys.permRoot(currentUser?.userId),
    queryFn: () => checkRootPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
  });

  const searchMutation = useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) =>
      globalSearchItems({ key, value }),
    onSuccess: (res) => {
      setResults(res?.body ?? []);
      setHasMoreData(Boolean(res?.hasMoreData));
      setHasSearched(true);
    },
    onError: (err: Error) => {
      setResults([]);
      setHasMoreData(false);
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const handleSearch = () => {
    const k = keyInput.trim();
    const v = valueInput.trim();
    if (!k && !v) {
      message.warning(t('globalSearch.requireInput'));
      return;
    }
    setSubmittedKey(k);
    setSubmittedValue(v);
    setCurrentPage(1);
    searchMutation.mutate({ key: k, value: v });
  };

  const openItemInWorkbench = (row: ItemInfo) => {
    navigate(
      `/apps/${encodeURIComponent(row.appId)}?env=${encodeURIComponent(row.envName)}&cluster=${encodeURIComponent(row.clusterName)}&namespace=${encodeURIComponent(row.namespaceName)}&search=${encodeURIComponent(row.key)}`,
    );
  };

  if (!permLoading && rootPerm && !rootPerm.hasPermission) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-12">
        <div className="apollo-surface rounded-xl p-6">
          <Result
            icon={<LockOutlined />}
            title={t('globalSearch.adminRequiredTitle')}
            subTitle={t('globalSearch.adminRequiredDesc')}
          />
        </div>
      </div>
    );
  }

  const columns: ColumnsType<ItemInfo> = [
    {
      title: t('apps.appId'),
      dataIndex: 'appId',
      key: 'appId',
      width: 170,
      render: (id: string) => <span className="apollo-mono font-semibold text-xs">{id}</span>,
    },
    {
      title: `${t('workbench.environment')} / ${t('workbench.cluster')}`,
      key: 'location',
      width: 220,
      render: (_, row) => (
        <div className="flex flex-wrap items-center gap-1">
          <Tag color="blue" className="m-0 apollo-mono text-xs">
            {row.envName}
          </Tag>
          <Tag className="m-0 apollo-mono text-xs">{row.clusterName}</Tag>
          <Tag className="m-0 apollo-mono text-xs">{row.namespaceName}</Tag>
        </div>
      ),
    },
    {
      title: t('configTable.key'),
      dataIndex: 'key',
      key: 'key',
      width: '24%',
      render: (key: string) => (
        <span className="apollo-mono apollo-key-text text-xs font-semibold">
          <HighlightText text={key} keyword={submittedKey} markBg={token.colorWarningBg} />
        </span>
      ),
    },
    {
      title: t('configTable.value'),
      dataIndex: 'value',
      key: 'value',
      render: (val: string) => (
        <pre className="apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap">
          <HighlightText text={val ?? ''} keyword={submittedValue} markBg={token.colorWarningBg} />
        </pre>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 90,
      render: (_, row) => (
        <Button
          type="link"
          size="small"
          icon={<ArrowRightOutlined />}
          iconPlacement="end"
          onClick={() => openItemInWorkbench(row)}
          data-testid={`search-open-${row.appId}-${row.key}`}
        >
          {t('globalSearch.openInWorkbench')}
        </Button>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 flex flex-col gap-4">
      <div>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('globalSearch.title')}
        </Typography.Title>
        <Typography.Text type="secondary" className="text-sm block mt-1">
          {t('globalSearch.subtitle')}
        </Typography.Text>
      </div>

      {/* Search Form */}
      <div className="apollo-surface rounded-xl p-4 flex flex-wrap items-center gap-3">
        <Input
          allowClear
          prefix={<SearchOutlined className="opacity-50" />}
          placeholder={t('globalSearch.keyPlaceholder')}
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)}
          onPressEnter={handleSearch}
          style={{ width: 320, maxWidth: '100%' }}
          data-testid="global-search-key-input"
        />
        <Input
          allowClear
          prefix={<SearchOutlined className="opacity-50" />}
          placeholder={t('globalSearch.valuePlaceholder')}
          value={valueInput}
          onChange={(e) => setValueInput(e.target.value)}
          onPressEnter={handleSearch}
          style={{ width: 320, maxWidth: '100%' }}
          data-testid="global-search-value-input"
        />
        <Button
          type="primary"
          icon={<SearchOutlined />}
          loading={searchMutation.isPending}
          onClick={handleSearch}
          data-testid="global-search-submit-btn"
        >
          {t('globalSearch.searchBtn')}
        </Button>

        {hasSearched && (
          <Tag className="apollo-mono m-0 ml-auto" data-testid="global-search-count">
            {t('globalSearch.resultCount', { count: results.length })}
          </Tag>
        )}
      </div>

      {hasMoreData && <Alert type="warning" showIcon title={t('globalSearch.hasMoreWarning')} />}

      {/* Results Table */}
      <div className="apollo-surface rounded-xl p-4">
        <Table<ItemInfo>
          className="apollo-config-table"
          tableLayout="fixed"
          rowKey={(r, idx) =>
            `${r.appId}::${r.envName}::${r.clusterName}::${r.namespaceName}::${r.key}::${idx}`
          }
          loading={searchMutation.isPending}
          columns={columns}
          dataSource={results}
          size="middle"
          pagination={{
            current: currentPage,
            pageSize,
            showSizeChanger: true,
            pageSizeOptions: ['10', '20', '50', '100'],
            onChange: (nextPage, nextPageSize) => {
              if (nextPageSize !== pageSize) {
                setPageSize(nextPageSize);
                setCurrentPage(1);
              } else {
                setCurrentPage(nextPage);
              }
            },
          }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  hasSearched ? t('globalSearch.emptyResults') : t('globalSearch.emptyPrompt')
                }
              />
            ),
          }}
        />
      </div>
    </div>
  );
}
