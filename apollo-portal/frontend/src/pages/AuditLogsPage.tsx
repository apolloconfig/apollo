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
  ApartmentOutlined,
  CheckOutlined,
  CopyOutlined,
  HistoryOutlined,
  LeftOutlined,
  LockOutlined,
  ReloadOutlined,
  RightOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Modal,
  Result,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Tree,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { DataNode } from 'antd/es/tree';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { checkRootPermission } from '@/api/auth';
import { queryKeys } from '@/api/queryKeys';
import {
  type ApolloAuditLogDataInfluenceDTO,
  type ApolloAuditLogDetailsDTO,
  type ApolloAuditLogDTO,
  fetchAuditDataInfluencesByField,
  fetchAuditLogs,
  fetchAuditLogsByOpName,
  fetchAuditProperties,
  fetchAuditTraceDetails,
  formatAuditDateParam,
  getDetailInfluences,
  searchAuditLogs,
} from '@/api/tokensAudit';
import type { OpenUserInfoDTO } from '@/api/types';

export interface AuditLogsPageProps {
  currentUser?: OpenUserInfoDTO;
}

type AuditFilterMode = 'all' | 'search' | 'opName' | 'entityField';

interface ActiveAuditQuery {
  mode: AuditFilterMode;
  page: number;
  size: number;
  searchQuery: string;
  opName: string;
  startDate?: string;
  endDate?: string;
  entityName: string;
  entityId: string;
  fieldName: string;
}

interface FieldHistoryTarget {
  entityName: string;
  entityId: string;
  fieldName: string;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

function formatHappenedTime(val?: string | null): string {
  if (!val) return '-';
  const d = dayjs(val);
  return d.isValid() ? d.format('YYYY-MM-DD HH:mm:ss') : val;
}

function getOpTypeColor(opType?: string): string {
  switch ((opType ?? '').toUpperCase()) {
    case 'CREATE':
      return 'success';
    case 'UPDATE':
      return 'processing';
    case 'DELETE':
      return 'error';
    case 'RPC':
      return 'cyan';
    default:
      return 'default';
  }
}

interface SpanTreeBuildResult {
  treeData: DataNode[];
  bySpanId: Map<string, ApolloAuditLogDetailsDTO>;
  orderedSpanIds: string[];
}

/**
 * Reconstructs a cycle-safe span tree from a flat `ApolloAuditLogDetailsDTO[]` list
 * using `logDTO.spanId` and `logDTO.parentSpanId`.
 */
function buildSpanTree(
  details: ApolloAuditLogDetailsDTO[],
  formatInfluenceCount: (count: number) => string,
): SpanTreeBuildResult {
  const bySpanId = new Map<string, ApolloAuditLogDetailsDTO>();
  const childrenMap = new Map<string, ApolloAuditLogDetailsDTO[]>();

  const sorted = details.slice().sort((a, b) => {
    const ta = dayjs(a.logDTO?.happenedTime).valueOf() || 0;
    const tb = dayjs(b.logDTO?.happenedTime).valueOf() || 0;
    if (ta !== tb) return ta - tb;
    return (a.logDTO?.id ?? 0) - (b.logDTO?.id ?? 0);
  });

  for (const item of sorted) {
    const spanId = item.logDTO?.spanId;
    if (spanId) {
      bySpanId.set(spanId, item);
    }
  }

  const roots: ApolloAuditLogDetailsDTO[] = [];
  for (const item of sorted) {
    const parentId = item.logDTO?.parentSpanId;
    const spanId = item.logDTO?.spanId;
    if (parentId && parentId !== spanId && bySpanId.has(parentId)) {
      const list = childrenMap.get(parentId) ?? [];
      list.push(item);
      childrenMap.set(parentId, list);
    } else {
      roots.push(item);
    }
  }

  const visited = new Set<string>();
  const orderedSpanIds: string[] = [];

  const toNode = (item: ApolloAuditLogDetailsDTO): DataNode => {
    const log = item.logDTO;
    const spanId = log.spanId;
    visited.add(spanId);
    orderedSpanIds.push(spanId);

    const influences = getDetailInfluences(item);
    const childItems = (childrenMap.get(spanId) ?? []).filter(
      (child) => child.logDTO?.spanId && !visited.has(child.logDTO.spanId),
    );

    return {
      key: spanId,
      title: (
        <div className="inline-flex flex-wrap items-center gap-1.5 py-0.5">
          <Tag color={getOpTypeColor(log.opType)} className="m-0 text-xs">
            {log.opType}
          </Tag>
          <span className="apollo-mono font-semibold text-xs">{log.opName}</span>
          <Typography.Text type="secondary" className="text-xs">
            ({log.operator})
          </Typography.Text>
          {influences.length > 0 && (
            <Tag color="blue" className="m-0 text-xs">
              {formatInfluenceCount(influences.length)}
            </Tag>
          )}
        </div>
      ),
      children: childItems.map(toNode),
    };
  };

  const treeData = roots.map(toNode);

  // Attach any disconnected cycle members safely as top-level roots
  for (const item of sorted) {
    const spanId = item.logDTO?.spanId;
    if (spanId && !visited.has(spanId)) {
      treeData.push(toNode(item));
    }
  }

  return { treeData, bySpanId, orderedSpanIds };
}

export function AuditLogsPage({ currentUser }: AuditLogsPageProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token: designToken } = theme.useToken();

  // Filter form draft states
  const [mode, setMode] = useState<AuditFilterMode>('all');
  const [searchInput, setSearchInput] = useState('');
  const [opNameInput, setOpNameInput] = useState('');
  const [startDateInput, setStartDateInput] = useState<Dayjs | null>(null);
  const [endDateInput, setEndDateInput] = useState<Dayjs | null>(null);
  const [entityNameInput, setEntityNameInput] = useState('');
  const [entityIdInput, setEntityIdInput] = useState('');
  const [fieldNameInput, setFieldNameInput] = useState('');

  // Submitted query state (preserves date/filter params across pagination!)
  const [activeQuery, setActiveQuery] = useState<ActiveAuditQuery>({
    mode: 'all',
    page: 0,
    size: 20,
    searchQuery: '',
    opName: '',
    startDate: undefined,
    endDate: undefined,
    entityName: '',
    entityId: '',
    fieldName: '',
  });

  // Trace Detail Drawer state
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [copiedTrace, setCopiedTrace] = useState<string | null>(null);

  // Field History modal state
  const [historyTarget, setHistoryTarget] = useState<FieldHistoryTarget | null>(null);

  // Step 1: Always check audit properties FIRST
  const {
    data: auditProps,
    isLoading: auditPropsLoading,
    isError: auditPropsError,
    error: auditPropsErrObj,
    refetch: refetchAuditProps,
  } = useQuery({
    queryKey: queryKeys.auditProperties(),
    queryFn: fetchAuditProperties,
    enabled: Boolean(currentUser?.userId),
  });

  const { data: rootPerm, isLoading: permLoading } = useQuery({
    queryKey: queryKeys.permRoot(currentUser?.userId),
    queryFn: () => checkRootPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
  });

  const isAuditEnabled = Boolean(auditProps?.enabled);
  const isSuperAdmin = Boolean(rootPerm?.hasPermission);
  const canQueryLogs = isAuditEnabled && isSuperAdmin;

  const isEntityMode = activeQuery.mode === 'entityField';

  const {
    data: auditLogs = [],
    isLoading: logsLoading,
    isFetching: logsFetching,
    isError: logsError,
    error: logsErrObj,
    refetch: refetchLogs,
  } = useQuery({
    queryKey: queryKeys.auditLogs(activeQuery),
    queryFn: async () => {
      if (activeQuery.mode === 'search') {
        return searchAuditLogs(activeQuery.searchQuery, activeQuery.page, activeQuery.size);
      }
      if (activeQuery.mode === 'opName') {
        return fetchAuditLogsByOpName({
          opName: activeQuery.opName,
          page: activeQuery.page,
          size: activeQuery.size,
          startDate: activeQuery.startDate,
          endDate: activeQuery.endDate,
        });
      }
      return fetchAuditLogs(activeQuery.page, activeQuery.size);
    },
    enabled:
      canQueryLogs &&
      !isEntityMode &&
      (activeQuery.mode === 'all' ||
        (activeQuery.mode === 'search' && Boolean(activeQuery.searchQuery)) ||
        (activeQuery.mode === 'opName' && Boolean(activeQuery.opName))),
  });

  const {
    data: entityInfluences = [],
    isLoading: entityInfluencesLoading,
    isFetching: entityInfluencesFetching,
    isError: entityInfluencesError,
    error: entityInfluencesErrObj,
    refetch: refetchEntityInfluences,
  } = useQuery({
    queryKey: queryKeys.auditEntityInfluences(activeQuery),
    queryFn: () =>
      fetchAuditDataInfluencesByField({
        entityName: activeQuery.entityName,
        entityId: activeQuery.entityId,
        fieldName: activeQuery.fieldName,
        page: activeQuery.page,
        size: activeQuery.size,
      }),
    enabled:
      canQueryLogs &&
      isEntityMode &&
      Boolean(activeQuery.entityName && activeQuery.entityId && activeQuery.fieldName),
  });

  const { data: traceDetails = [], isLoading: traceLoading } = useQuery({
    queryKey: queryKeys.auditTrace(selectedTraceId ?? undefined),
    queryFn: () => fetchAuditTraceDetails(selectedTraceId!),
    enabled: canQueryLogs && Boolean(selectedTraceId),
  });

  const { data: fieldHistory = [], isLoading: fieldHistoryLoading } = useQuery({
    queryKey: queryKeys.auditFieldHistory(historyTarget),
    queryFn: () =>
      fetchAuditDataInfluencesByField({
        entityName: historyTarget!.entityName,
        entityId: historyTarget!.entityId,
        fieldName: historyTarget!.fieldName,
        page: 0,
        size: 50,
      }),
    enabled: canQueryLogs && Boolean(historyTarget) && historyTarget?.entityId !== 'AnyMatched',
  });

  const { treeData, bySpanId, orderedSpanIds } = useMemo(
    () =>
      buildSpanTree(traceDetails, (count) => t('tokensAudit.auditLogs.influenceCount', { count })),
    [traceDetails, t],
  );

  // Select root/first span automatically when trace details load
  useEffect(() => {
    if (!selectedTraceId) {
      setSelectedSpanId(null);
      return;
    }
    if (orderedSpanIds.length > 0 && (!selectedSpanId || !bySpanId.has(selectedSpanId))) {
      setSelectedSpanId(orderedSpanIds[0]);
    }
  }, [selectedTraceId, orderedSpanIds, selectedSpanId, bySpanId]);

  const selectedSpanDetail = selectedSpanId ? bySpanId.get(selectedSpanId) : undefined;
  const selectedSpanInfluences = useMemo(
    () => getDetailInfluences(selectedSpanDetail),
    [selectedSpanDetail],
  );

  const handleModeChange = (nextMode: AuditFilterMode) => {
    setMode(nextMode);
    if (nextMode === 'all') {
      setActiveQuery((prev) => ({
        ...prev,
        mode: 'all',
        page: 0,
      }));
    }
  };

  const handleSearch = () => {
    if (mode === 'all') {
      setActiveQuery((prev) => ({
        ...prev,
        mode: 'all',
        page: 0,
      }));
      return;
    }
    if (mode === 'search') {
      const q = searchInput.trim();
      if (!q) {
        message.warning(t('tokensAudit.auditLogs.searchQueryRequired'));
        return;
      }
      setActiveQuery((prev) => ({
        ...prev,
        mode: 'search',
        page: 0,
        searchQuery: q,
      }));
      return;
    }
    if (mode === 'opName') {
      const op = opNameInput.trim();
      if (!op) {
        message.warning(t('tokensAudit.auditLogs.opNameRequired'));
        return;
      }
      // CRITICAL: Format strictly as yyyy-MM-dd HH:mm:ss.S and omit when cleared!
      const formattedStart = formatAuditDateParam(startDateInput);
      const formattedEnd = formatAuditDateParam(endDateInput);
      setActiveQuery((prev) => ({
        ...prev,
        mode: 'opName',
        page: 0,
        opName: op,
        startDate: formattedStart,
        endDate: formattedEnd,
      }));
      return;
    }
    if (mode === 'entityField') {
      const en = entityNameInput.trim();
      const eid = entityIdInput.trim();
      const fn = fieldNameInput.trim();
      if (!en || !eid || !fn) {
        message.warning(t('tokensAudit.auditLogs.entityFieldsRequired'));
        return;
      }
      setActiveQuery((prev) => ({
        ...prev,
        mode: 'entityField',
        page: 0,
        entityName: en,
        entityId: eid,
        fieldName: fn,
      }));
    }
  };

  const handleReset = () => {
    setMode('all');
    setSearchInput('');
    setOpNameInput('');
    setStartDateInput(null);
    setEndDateInput(null);
    setEntityNameInput('');
    setEntityIdInput('');
    setFieldNameInput('');
    setActiveQuery((prev) => ({
      mode: 'all',
      page: 0,
      size: prev.size,
      searchQuery: '',
      opName: '',
      startDate: undefined,
      endDate: undefined,
      entityName: '',
      entityId: '',
      fieldName: '',
    }));
  };

  const handleCopyTrace = async (traceId: string) => {
    const ok = await copyText(traceId);
    if (ok) {
      setCopiedTrace(traceId);
      message.success(t('tokensAudit.common.copySuccess'));
      window.setTimeout(() => {
        setCopiedTrace((prev) => (prev === traceId ? null : prev));
      }, 1800);
    } else {
      message.error(t('tokensAudit.common.copyFailed'));
    }
  };

  // Audit disabled guard (checked FIRST, visible to any portal user)
  if (!auditPropsLoading && auditProps && !auditProps.enabled) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-12" data-testid="audit-disabled-notice">
        <div className="apollo-surface rounded-xl p-6 flex flex-col gap-4">
          <Alert
            type="info"
            showIcon
            title={t('tokensAudit.auditLogs.disabledTitle')}
            description={t('tokensAudit.auditLogs.disabledDesc')}
          />
          <Result
            status="info"
            title={t('tokensAudit.auditLogs.disabledTitle')}
            subTitle={t('tokensAudit.auditLogs.disabledDesc')}
          />
        </div>
      </div>
    );
  }

  // Super-admin guard
  if (!permLoading && rootPerm && !rootPerm.hasPermission) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-12" data-testid="audit-unauthorized">
        <div className="apollo-surface rounded-xl p-6 flex flex-col gap-4">
          <Alert
            type="warning"
            showIcon
            title={t('tokensAudit.common.superAdminRequiredTitle')}
            description={t('tokensAudit.common.superAdminRequiredDesc')}
          />
          <Result
            icon={<LockOutlined />}
            title={t('tokensAudit.common.superAdminRequiredTitle')}
            subTitle={t('tokensAudit.common.superAdminRequiredDesc')}
          />
        </div>
      </div>
    );
  }

  const logColumns: ColumnsType<ApolloAuditLogDTO> = [
    {
      title: t('tokensAudit.auditLogs.colTime'),
      dataIndex: 'happenedTime',
      key: 'happenedTime',
      width: 170,
      render: (val: string) => (
        <span className="apollo-mono text-xs">{formatHappenedTime(val)}</span>
      ),
    },
    {
      title: t('tokensAudit.auditLogs.colOperator'),
      dataIndex: 'operator',
      key: 'operator',
      width: 120,
      render: (op: string) => <span className="apollo-mono text-xs font-medium">{op}</span>,
    },
    {
      title: t('tokensAudit.auditLogs.colOpType'),
      dataIndex: 'opType',
      key: 'opType',
      width: 100,
      render: (opType: string) => (
        <Tag color={getOpTypeColor(opType)} className="m-0 apollo-mono text-xs">
          {opType}
        </Tag>
      ),
    },
    {
      title: t('tokensAudit.auditLogs.colOpName'),
      dataIndex: 'opName',
      key: 'opName',
      width: 240,
      render: (opName: string) => (
        <span className="apollo-mono font-semibold text-xs apollo-key-text">{opName}</span>
      ),
    },
    {
      title: t('tokensAudit.auditLogs.colDescription'),
      dataIndex: 'description',
      key: 'description',
      render: (desc?: string | null) =>
        desc ? (
          <Tooltip title={desc}>
            <span className="apollo-diff-line text-xs">{desc}</span>
          </Tooltip>
        ) : (
          <Typography.Text type="secondary" className="text-xs">
            {t('tokensAudit.common.none')}
          </Typography.Text>
        ),
    },
    {
      title: t('tokensAudit.auditLogs.colTraceId'),
      dataIndex: 'traceId',
      key: 'traceId',
      width: 185,
      render: (traceId: string) => (
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <Tooltip title={traceId}>
            <code
              className="apollo-mono text-xs px-1.5 py-0.5 rounded truncate max-w-[130px]"
              style={{
                background: designToken.colorFillAlter,
                border: `1px solid ${designToken.colorBorderSecondary}`,
              }}
            >
              {traceId}
            </code>
          </Tooltip>
          <Button
            type="text"
            size="small"
            icon={copiedTrace === traceId ? <CheckOutlined /> : <CopyOutlined />}
            onClick={() => void handleCopyTrace(traceId)}
          />
        </div>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 105,
      render: (_, row) => (
        <Button
          type="link"
          size="small"
          icon={<ApartmentOutlined />}
          onClick={(e) => {
            e.stopPropagation();
            setSelectedTraceId(row.traceId);
            setSelectedSpanId(row.spanId);
          }}
          data-testid={`audit-view-trace-${row.id}`}
        >
          {t('tokensAudit.auditLogs.viewTraceBtn')}
        </Button>
      ),
    },
  ];

  const buildInfluenceColumns = (
    showHistoryAction: boolean,
  ): ColumnsType<ApolloAuditLogDataInfluenceDTO> => {
    const cols: ColumnsType<ApolloAuditLogDataInfluenceDTO> = [
      {
        title: t('tokensAudit.auditLogs.colEntity'),
        dataIndex: 'influenceEntityName',
        key: 'influenceEntityName',
        width: 130,
        render: (name: string, record) => (
          <div className="flex flex-col">
            <span className="apollo-mono font-semibold text-xs">{name}</span>
            <Typography.Text type="secondary" className="apollo-mono text-xs">
              #{record.influenceEntityId}
            </Typography.Text>
          </div>
        ),
      },
      {
        title: t('tokensAudit.auditLogs.colFieldName'),
        dataIndex: 'fieldName',
        key: 'fieldName',
        width: 130,
        render: (field: string) => (
          <span className="apollo-mono font-semibold text-xs">{field}</span>
        ),
      },
      {
        title: t('tokensAudit.auditLogs.colOldValue'),
        dataIndex: 'fieldOldValue',
        key: 'fieldOldValue',
        render: (val?: string | null) =>
          val !== undefined && val !== null && val !== '' ? (
            <pre
              className="apollo-mono text-xs m-0 px-2 py-1 rounded whitespace-pre-wrap break-all"
              style={{
                background: designToken.colorErrorBg,
                color: designToken.colorErrorText,
                border: `1px solid ${designToken.colorErrorBorder}`,
              }}
            >
              {val}
            </pre>
          ) : (
            <Typography.Text type="secondary" className="text-xs">
              {t('tokensAudit.common.none')}
            </Typography.Text>
          ),
      },
      {
        title: t('tokensAudit.auditLogs.colNewValue'),
        dataIndex: 'fieldNewValue',
        key: 'fieldNewValue',
        render: (val?: string | null) =>
          val !== undefined && val !== null && val !== '' ? (
            <pre
              className="apollo-mono text-xs m-0 px-2 py-1 rounded whitespace-pre-wrap break-all"
              style={{
                background: designToken.colorSuccessBg,
                color: designToken.colorSuccessText,
                border: `1px solid ${designToken.colorSuccessBorder}`,
              }}
            >
              {val}
            </pre>
          ) : (
            <Typography.Text type="secondary" className="text-xs">
              {t('tokensAudit.common.none')}
            </Typography.Text>
          ),
      },
      {
        title: t('tokensAudit.auditLogs.colTime'),
        dataIndex: 'happenedTime',
        key: 'happenedTime',
        width: 155,
        render: (val: string) => (
          <span className="apollo-mono text-xs">{formatHappenedTime(val)}</span>
        ),
      },
    ];

    if (showHistoryAction) {
      cols.push({
        title: t('common.actions'),
        key: 'history',
        width: 90,
        render: (_, row) => {
          const isAnyMatched = row.influenceEntityId === 'AnyMatched';
          return (
            <Tooltip
              title={
                isAnyMatched ? t('tokensAudit.auditLogs.fieldHistoryAnyMatchedTooltip') : undefined
              }
            >
              <Button
                size="small"
                icon={<HistoryOutlined />}
                disabled={isAnyMatched}
                onClick={() =>
                  setHistoryTarget({
                    entityName: row.influenceEntityName,
                    entityId: row.influenceEntityId,
                    fieldName: row.fieldName,
                  })
                }
                data-testid={`audit-field-history-btn-${row.id}`}
              >
                {t('tokensAudit.auditLogs.fieldHistoryBtn')}
              </Button>
            </Tooltip>
          );
        },
      });
    }

    return cols;
  };

  const currentRowCount = isEntityMode ? entityInfluences.length : auditLogs.length;
  const isBusy = auditPropsLoading || permLoading || logsLoading || entityInfluencesLoading;
  const isFetching = logsFetching || entityInfluencesFetching;
  const hasNextPage = currentRowCount >= activeQuery.size;

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 flex flex-col gap-4" data-testid="audit-logs-page">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            {t('tokensAudit.auditLogs.title')}
          </Typography.Title>
          <Typography.Text type="secondary" className="text-sm block mt-1">
            {t('tokensAudit.auditLogs.subtitle')}
          </Typography.Text>
        </div>

        <Button
          icon={<ReloadOutlined />}
          loading={isFetching}
          onClick={() => {
            if (isEntityMode) {
              void refetchEntityInfluences();
            } else {
              void refetchLogs();
            }
          }}
          data-testid="audit-refresh-btn"
        >
          {t('common.refresh')}
        </Button>
      </div>

      {/* Filter Toolbar */}
      <div
        className="apollo-surface rounded-xl p-4 flex flex-col gap-3"
        data-testid="audit-filter-bar"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented<AuditFilterMode>
            value={mode}
            onChange={(val) => handleModeChange(val)}
            options={[
              { value: 'all', label: t('tokensAudit.auditLogs.modeAll') },
              { value: 'search', label: t('tokensAudit.auditLogs.modeSearch') },
              { value: 'opName', label: t('tokensAudit.auditLogs.modeOpName') },
              { value: 'entityField', label: t('tokensAudit.auditLogs.modeEntityField') },
            ]}
            data-testid="audit-mode-switch"
          />

          <Space size={8}>
            <Typography.Text type="secondary" className="text-xs">
              {t('tokensAudit.auditLogs.pageSizeLabel')}:
            </Typography.Text>
            <Select<number>
              size="small"
              value={activeQuery.size}
              style={{ width: 84 }}
              onChange={(size) => setActiveQuery((prev) => ({ ...prev, size, page: 0 }))}
              options={[
                { value: 10, label: '10' },
                { value: 20, label: '20' },
                { value: 50, label: '50' },
              ]}
              data-testid="audit-page-size-select"
            />
          </Space>
        </div>

        {mode !== 'all' && (
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'search' && (
              <Input
                allowClear
                prefix={<SearchOutlined style={{ color: designToken.colorTextTertiary }} />}
                placeholder={t('tokensAudit.auditLogs.searchPlaceholder')}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onPressEnter={handleSearch}
                style={{ width: 360, maxWidth: '100%' }}
                data-testid="audit-search-input"
              />
            )}

            {mode === 'opName' && (
              <>
                <Input
                  allowClear
                  placeholder={t('tokensAudit.auditLogs.opNamePlaceholder')}
                  value={opNameInput}
                  onChange={(e) => setOpNameInput(e.target.value)}
                  onPressEnter={handleSearch}
                  style={{ width: 250, maxWidth: '100%' }}
                  data-testid="audit-opname-input"
                />
                <DatePicker
                  showTime
                  allowClear
                  placeholder={t('tokensAudit.auditLogs.startDatePlaceholder')}
                  value={startDateInput}
                  onChange={(val) => setStartDateInput(val)}
                  style={{ width: 215 }}
                  data-testid="audit-start-date"
                />
                <DatePicker
                  showTime
                  allowClear
                  placeholder={t('tokensAudit.auditLogs.endDatePlaceholder')}
                  value={endDateInput}
                  onChange={(val) => setEndDateInput(val)}
                  style={{ width: 215 }}
                  data-testid="audit-end-date"
                />
              </>
            )}

            {mode === 'entityField' && (
              <>
                <Input
                  allowClear
                  placeholder={t('tokensAudit.auditLogs.entityNamePlaceholder')}
                  value={entityNameInput}
                  onChange={(e) => setEntityNameInput(e.target.value)}
                  onPressEnter={handleSearch}
                  style={{ width: 180 }}
                  data-testid="audit-entity-name-input"
                />
                <Input
                  allowClear
                  placeholder={t('tokensAudit.auditLogs.entityIdPlaceholder')}
                  value={entityIdInput}
                  onChange={(e) => setEntityIdInput(e.target.value)}
                  onPressEnter={handleSearch}
                  style={{ width: 180 }}
                  data-testid="audit-entity-id-input"
                />
                <Input
                  allowClear
                  placeholder={t('tokensAudit.auditLogs.fieldNamePlaceholder')}
                  value={fieldNameInput}
                  onChange={(e) => setFieldNameInput(e.target.value)}
                  onPressEnter={handleSearch}
                  style={{ width: 180 }}
                  data-testid="audit-field-name-input"
                />
              </>
            )}

            <Button
              type="primary"
              icon={<SearchOutlined />}
              loading={isFetching}
              onClick={handleSearch}
              data-testid="audit-search-submit-btn"
            >
              {t('tokensAudit.auditLogs.searchBtn')}
            </Button>
            <Button onClick={handleReset} data-testid="audit-reset-btn">
              {t('tokensAudit.auditLogs.resetBtn')}
            </Button>
          </div>
        )}
      </div>

      {/* Results Table */}
      {(auditPropsError || (isEntityMode ? entityInfluencesError : logsError)) && (
        <Alert
          type="error"
          showIcon
          title={t('errors.loadDataFailed')}
          description={
            (auditPropsError
              ? auditPropsErrObj
              : isEntityMode
                ? entityInfluencesErrObj
                : logsErrObj) instanceof Error
              ? (
                  (auditPropsError
                    ? auditPropsErrObj
                    : isEntityMode
                      ? entityInfluencesErrObj
                      : logsErrObj) as Error
                ).message
              : t('errors.requestFailed')
          }
          action={
            <Button
              size="small"
              onClick={() => {
                if (auditPropsError) void refetchAuditProps();
                else if (isEntityMode) void refetchEntityInfluences();
                else void refetchLogs();
              }}
              data-testid="audit-load-error-retry-btn"
            >
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="audit-load-error-alert"
        />
      )}

      <div className="apollo-surface rounded-xl p-4 flex flex-col gap-3">
        {isEntityMode ? (
          <Table<ApolloAuditLogDataInfluenceDTO>
            data-testid="audit-entity-influences-table"
            rowKey="id"
            loading={isBusy}
            columns={buildInfluenceColumns(false)}
            dataSource={entityInfluences}
            size="middle"
            pagination={false}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t('tokensAudit.auditLogs.emptyLogs')}
                />
              ),
            }}
          />
        ) : (
          <Table<ApolloAuditLogDTO>
            data-testid="audit-logs-table"
            rowKey={(r) => `${r.id}-${r.spanId}`}
            loading={isBusy}
            columns={logColumns}
            dataSource={auditLogs}
            size="middle"
            scroll={{ x: 1040 }}
            pagination={false}
            onRow={(record) => ({
              onClick: () => {
                setSelectedTraceId(record.traceId);
                setSelectedSpanId(record.spanId);
              },
              style: { cursor: 'pointer' },
            })}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t('tokensAudit.auditLogs.emptyLogs')}
                />
              ),
            }}
          />
        )}

        {/* Server-driven Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <Typography.Text type="secondary" className="text-xs">
            {t('tokensAudit.auditLogs.totalLoaded', { count: currentRowCount })}
          </Typography.Text>

          <Space>
            <Button
              size="small"
              icon={<LeftOutlined />}
              disabled={activeQuery.page === 0 || isFetching}
              onClick={() =>
                setActiveQuery((prev) => ({
                  ...prev,
                  page: Math.max(0, prev.page - 1),
                }))
              }
              data-testid="audit-prev-page-btn"
            >
              {t('tokensAudit.auditLogs.prevPage')}
            </Button>
            <Tag className="m-0 apollo-mono" data-testid="audit-page-indicator">
              {t('tokensAudit.auditLogs.pageIndicator', { page: activeQuery.page + 1 })}
            </Tag>
            <Button
              size="small"
              icon={<RightOutlined />}
              iconPlacement="end"
              disabled={!hasNextPage || isFetching}
              onClick={() =>
                setActiveQuery((prev) => ({
                  ...prev,
                  page: prev.page + 1,
                }))
              }
              data-testid="audit-next-page-btn"
            >
              {t('tokensAudit.auditLogs.nextPage')}
            </Button>
          </Space>
        </div>
      </div>

      {/* Trace Detail Drawer */}
      <Drawer
        open={Boolean(selectedTraceId)}
        title={
          <div className="flex items-center gap-2">
            <ApartmentOutlined />
            <span>{t('tokensAudit.auditLogs.drawerTitle')}</span>
            {selectedTraceId && <Tag className="m-0 apollo-mono text-xs">{selectedTraceId}</Tag>}
          </div>
        }
        size={860}
        destroyOnHidden
        onClose={() => {
          setSelectedTraceId(null);
          setSelectedSpanId(null);
        }}
        data-testid="audit-trace-drawer"
      >
        {traceLoading ? (
          <div className="py-16 flex justify-center">
            <Spin />
          </div>
        ) : traceDetails.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('tokensAudit.auditLogs.noSpans')}
          />
        ) : (
          <div className="flex flex-col gap-5">
            {/* Reconstructed Span Tree */}
            <div>
              <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
                {t('tokensAudit.auditLogs.spanTreeTitle')}
              </Typography.Title>
              <div
                className="rounded-lg p-3 overflow-x-auto"
                style={{
                  background: designToken.colorFillAlter,
                  border: `1px solid ${designToken.colorBorderSecondary}`,
                }}
                data-testid="audit-span-tree-container"
              >
                <Tree
                  showLine
                  defaultExpandAll
                  treeData={treeData}
                  selectedKeys={selectedSpanId ? [selectedSpanId] : []}
                  onSelect={(keys) => {
                    if (keys.length > 0) {
                      setSelectedSpanId(String(keys[0]));
                    }
                  }}
                />
              </div>
            </div>

            {/* Selected Span Metadata */}
            {selectedSpanDetail && (
              <>
                <div>
                  <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
                    {t('tokensAudit.auditLogs.spanDetailTitle')}
                  </Typography.Title>
                  <Descriptions bordered size="small" column={2} data-testid="audit-span-details">
                    <Descriptions.Item label={t('tokensAudit.auditLogs.metaOpName')} span={2}>
                      <span className="apollo-mono font-semibold text-xs">
                        {selectedSpanDetail.logDTO.opName}
                      </span>
                    </Descriptions.Item>
                    <Descriptions.Item label={t('tokensAudit.auditLogs.metaOpType')}>
                      <Tag
                        color={getOpTypeColor(selectedSpanDetail.logDTO.opType)}
                        className="m-0 apollo-mono text-xs"
                      >
                        {selectedSpanDetail.logDTO.opType}
                      </Tag>
                    </Descriptions.Item>
                    <Descriptions.Item label={t('tokensAudit.auditLogs.metaOperator')}>
                      <span className="apollo-mono text-xs">
                        {selectedSpanDetail.logDTO.operator}
                      </span>
                    </Descriptions.Item>
                    <Descriptions.Item label={t('tokensAudit.auditLogs.metaTime')}>
                      <span className="apollo-mono text-xs">
                        {formatHappenedTime(selectedSpanDetail.logDTO.happenedTime)}
                      </span>
                    </Descriptions.Item>
                    <Descriptions.Item label={t('tokensAudit.auditLogs.metaTraceId')}>
                      <span className="apollo-mono text-xs break-all">
                        {selectedSpanDetail.logDTO.traceId}
                      </span>
                    </Descriptions.Item>
                    <Descriptions.Item label={t('tokensAudit.auditLogs.metaSpanId')}>
                      <span className="apollo-mono text-xs break-all">
                        {selectedSpanDetail.logDTO.spanId}
                      </span>
                    </Descriptions.Item>
                    <Descriptions.Item label={t('tokensAudit.auditLogs.metaParentSpanId')}>
                      <span className="apollo-mono text-xs break-all">
                        {selectedSpanDetail.logDTO.parentSpanId || t('tokensAudit.common.none')}
                      </span>
                    </Descriptions.Item>
                    {selectedSpanDetail.logDTO.followsFromSpanId && (
                      <Descriptions.Item
                        label={t('tokensAudit.auditLogs.metaFollowsFrom')}
                        span={2}
                      >
                        <span className="apollo-mono text-xs break-all">
                          {selectedSpanDetail.logDTO.followsFromSpanId}
                        </span>
                      </Descriptions.Item>
                    )}
                    <Descriptions.Item label={t('tokensAudit.auditLogs.metaDescription')} span={2}>
                      <span className="text-xs whitespace-pre-wrap break-words">
                        {selectedSpanDetail.logDTO.description || t('tokensAudit.common.none')}
                      </span>
                    </Descriptions.Item>
                  </Descriptions>
                </div>

                {/* Data Influence Field Diffs */}
                <div>
                  <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
                    {t('tokensAudit.auditLogs.dataInfluencesTitle')}
                  </Typography.Title>
                  <Table<ApolloAuditLogDataInfluenceDTO>
                    data-testid="audit-influence-table"
                    rowKey="id"
                    size="small"
                    columns={buildInfluenceColumns(true)}
                    dataSource={selectedSpanInfluences}
                    pagination={false}
                    locale={{
                      emptyText: (
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description={t('tokensAudit.auditLogs.noInfluences')}
                        />
                      ),
                    }}
                  />
                </div>
              </>
            )}
          </div>
        )}
      </Drawer>

      {/* Related Data Influences by Field History Modal */}
      <Modal
        open={Boolean(historyTarget)}
        title={
          historyTarget
            ? t('tokensAudit.auditLogs.fieldHistoryModalTitle', {
                entity: historyTarget.entityName,
                id: historyTarget.entityId,
                field: historyTarget.fieldName,
              })
            : ''
        }
        footer={null}
        onCancel={() => setHistoryTarget(null)}
        destroyOnHidden
        width={820}
        data-testid="audit-field-history-modal"
      >
        <Table<ApolloAuditLogDataInfluenceDTO>
          className="mt-3"
          rowKey="id"
          size="small"
          loading={fieldHistoryLoading}
          columns={buildInfluenceColumns(false)}
          dataSource={fieldHistory}
          pagination={{ pageSize: 10 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('tokensAudit.auditLogs.fieldHistoryEmpty')}
              />
            ),
          }}
        />
      </Modal>
    </div>
  );
}

export default AuditLogsPage;
