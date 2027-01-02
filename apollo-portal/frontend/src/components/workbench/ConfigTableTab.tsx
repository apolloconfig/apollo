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
  CodeOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  ExpandAltOutlined,
  LinkOutlined,
  PlusOutlined,
  RollbackOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { createItem, deleteItem, updateItem } from '@/api/config';
import { fetchAssociatedPublicNamespace } from '@/api/phase2';
import { queryKeys } from '@/api/queryKeys';
import type { ItemType, OpenItemDTO, OpenNamespaceDTO, OpenUserInfoDTO } from '@/api/types';
import { getVisibleTableItems, isPropertiesFormat } from '@/utils/format';

interface ConfigTableTabProps {
  env: string;
  appId: string;
  clusterName: string;
  namespace: OpenNamespaceDTO;
  currentUser?: OpenUserInfoDTO;
  canModify?: boolean;
  lockedByOther: boolean;
  initialFilter?: string;
  onChanged: () => void;
  onSwitchToSource: () => void;
}

interface TableRowItem extends OpenItemDTO {
  _inherited?: boolean;
  _parentValue?: string;
}

interface ItemFormValues {
  key: string;
  value: string;
  type: ItemType;
  comment: string;
}

function tryPrettyJson(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return null;
  }
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return null;
  }
}

function isLongValue(val: string): boolean {
  return val.length > 110 || val.split('\n').length > 3;
}

export function ConfigTableTab({
  env,
  appId,
  clusterName,
  namespace,
  currentUser,
  canModify = true,
  lockedByOther,
  initialFilter = '',
  onChanged,
  onSwitchToSource,
}: ConfigTableTabProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const editDisabled = lockedByOther || !canModify;
  const editDisabledTip = !canModify
    ? t('workbench.noModifyPermission')
    : lockedByOther
      ? t('workbench.lockedReadOnlyHint')
      : undefined;

  const [filterText, setFilterText] = useState(initialFilter);
  const [draftsOnly, setDraftsOnly] = useState(false);
  const [showInherited, setShowInherited] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<OpenItemDTO | null>(null);
  const [overrideCreateKey, setOverrideCreateKey] = useState<string | null>(null);
  const [inspectItem, setInspectItem] = useState<OpenItemDTO | null>(null);
  const [inspectFormat, setInspectFormat] = useState<'pretty' | 'raw'>('pretty');
  const [form] = Form.useForm<ItemFormValues>();
  const watchedType = (Form.useWatch('type', form) ?? 0) as ItemType;
  const modalSessionRef = useRef(0);

  useEffect(() => {
    if (initialFilter) {
      setFilterText(initialFilter);
    }
  }, [initialFilter]);

  const isProps = isPropertiesFormat(namespace.format);
  const parentAppId = namespace.extendInfo?.parentAppId;
  const isLinkedNamespace = Boolean(namespace.isPublic && parentAppId && parentAppId !== appId);

  const { data: parentNamespace } = useQuery({
    queryKey: queryKeys.associatedPublicNs(env, appId, clusterName, namespace.namespaceName),
    queryFn: () =>
      fetchAssociatedPublicNamespace({
        env,
        appId,
        clusterName,
        namespaceName: namespace.namespaceName,
      }),
    enabled: isLinkedNamespace,
  });

  const allVisibleItems = useMemo(() => getVisibleTableItems(namespace.items), [namespace.items]);

  // Linked namespaces inherit ONLY the parent public namespace's PUBLISHED items:
  // exclude unpublished additions (isNewlyAdded) and use oldValue for unpublished edits/deletions.
  const { publishedParentItems, parentUnpublishedCount } = useMemo(() => {
    if (!isLinkedNamespace || !parentNamespace) {
      return { publishedParentItems: [] as OpenItemDTO[], parentUnpublishedCount: 0 };
    }
    const rawParent = getVisibleTableItems(parentNamespace.items);
    const published: OpenItemDTO[] = [];
    let unpublished = 0;
    for (const p of rawParent) {
      const ext = p.extendInfo;
      if (ext?.isModified || ext?.isDeleted || ext?.isNewlyAdded) {
        unpublished += 1;
      }
      if (ext?.isNewlyAdded) {
        continue;
      }
      const effectiveValue =
        ext?.isModified || ext?.isDeleted ? (ext.oldValue ?? '') : (p.value ?? '');
      published.push({
        ...p,
        value: effectiveValue,
        extendInfo: undefined,
      });
    }
    return { publishedParentItems: published, parentUnpublishedCount: unpublished };
  }, [isLinkedNamespace, parentNamespace]);

  const mergedRows = useMemo<TableRowItem[]>(() => {
    if (!isLinkedNamespace || !parentNamespace) {
      return allVisibleItems;
    }
    const parentValueMap = new Map<string, string>();
    for (const p of publishedParentItems) {
      parentValueMap.set(p.key, p.value ?? '');
    }

    const childKeySet = new Set<string>();
    const rows: TableRowItem[] = allVisibleItems.map((item) => {
      childKeySet.add(item.key);
      return {
        ...item,
        _parentValue: parentValueMap.get(item.key),
      };
    });

    if (showInherited) {
      for (const p of publishedParentItems) {
        if (!childKeySet.has(p.key)) {
          rows.push({
            ...p,
            extendInfo: undefined,
            _inherited: true,
            _parentValue: p.value ?? '',
          });
        }
      }
    }
    return rows;
  }, [isLinkedNamespace, parentNamespace, publishedParentItems, allVisibleItems, showInherited]);

  const draftCount = useMemo(
    () =>
      allVisibleItems.filter((item) => item.extendInfo?.isModified || item.extendInfo?.isDeleted)
        .length,
    [allVisibleItems],
  );

  const filteredItems = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return mergedRows.filter((item) => {
      if (draftsOnly && !item.extendInfo?.isModified && !item.extendInfo?.isDeleted) {
        return false;
      }
      if (!q) return true;
      return (
        item.key.toLowerCase().includes(q) ||
        (item.value ?? '').toLowerCase().includes(q) ||
        (item.comment ?? '').toLowerCase().includes(q)
      );
    });
  }, [mergedRows, filterText, draftsOnly]);

  const saveMutation = useMutation({
    mutationFn: async ({
      values,
      sessionId,
      isEdit,
    }: {
      values: ItemFormValues;
      sessionId: number;
      isEdit: boolean;
    }) => {
      const payload = {
        env,
        appId,
        clusterName,
        namespaceName: namespace.namespaceName,
        key: values.key.trim(),
        value: values.value ?? '',
        type: values.type ?? 0,
        comment: values.comment ?? '',
      };
      if (isEdit) {
        await updateItem(payload);
        return { mode: 'updated' as const, sessionId };
      }
      await createItem(payload);
      return { mode: 'created' as const, sessionId };
    },
    onSuccess: ({ mode, sessionId }) => {
      message.success(
        mode === 'created' ? t('configTable.itemCreated') : t('configTable.itemUpdated'),
      );
      if (sessionId === modalSessionRef.current) {
        setModalOpen(false);
        setEditingItem(null);
        setOverrideCreateKey(null);
        form.resetFields();
      }
      onChanged();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (key: string) =>
      deleteItem({
        env,
        appId,
        clusterName,
        namespaceName: namespace.namespaceName,
        key,
        operator: currentUser?.userId || 'portal-user',
      }),
    onSuccess: () => {
      message.success(t('configTable.itemDeleted'));
      onChanged();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const openAddModal = () => {
    modalSessionRef.current += 1;
    setEditingItem(null);
    setOverrideCreateKey(null);
    form.resetFields();
    form.setFieldsValue({ key: '', value: '', type: 0, comment: '' });
    setModalOpen(true);
  };

  const openOverrideCreateModal = (parentItem: TableRowItem) => {
    modalSessionRef.current += 1;
    setEditingItem(null);
    setOverrideCreateKey(parentItem.key);
    form.resetFields();
    form.setFieldsValue({
      key: parentItem.key,
      value: parentItem.value ?? '',
      type: parentItem.type ?? 0,
      comment: parentItem.comment ?? '',
    });
    setModalOpen(true);
  };

  const openEditModal = (item: OpenItemDTO) => {
    modalSessionRef.current += 1;
    setEditingItem(item);
    setOverrideCreateKey(null);
    form.setFieldsValue({
      key: item.key,
      value: item.value ?? '',
      type: item.type ?? 0,
      comment: item.comment ?? '',
    });
    setModalOpen(true);
  };

  const openInspector = (item: OpenItemDTO) => {
    setInspectFormat('pretty');
    setInspectItem(item);
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success(t('common.copied'));
    } catch {
      // Clipboard API may be unavailable in non-HTTPS contexts
    }
  };

  const typeLabelMap: Record<ItemType, string> = {
    0: t('configTable.typeString'),
    1: t('configTable.typeNumber'),
    2: t('configTable.typeBoolean'),
    3: t('configTable.typeJson'),
  };

  if (!isProps) {
    return (
      <div className="p-6">
        <Alert
          type="info"
          showIcon
          title={t('configTable.nonPropertiesNotice', { format: namespace.format })}
          action={
            <Button type="primary" size="small" icon={<CodeOutlined />} onClick={onSwitchToSource}>
              {t('configTable.switchToSource')}
            </Button>
          }
        />
      </div>
    );
  }

  const columns: ColumnsType<TableRowItem> = [
    {
      title: t('common.status'),
      key: 'status',
      width: 96,
      render: (_, item) => {
        if (item._inherited) {
          return (
            <Tag color="geekblue" className="m-0 text-xs">
              {t('workbench.statusInherited')}
            </Tag>
          );
        }
        const ext = item.extendInfo;
        const isOverride = isLinkedNamespace && item._parentValue !== undefined && !ext?.isDeleted;
        const statusTag = ext?.isNewlyAdded ? (
          <Tag color="success" className="m-0 text-xs">
            {t('configTable.statusNew')}
          </Tag>
        ) : ext?.isDeleted ? (
          <Tag color="error" className="m-0 text-xs">
            {t('configTable.statusDeleted')}
          </Tag>
        ) : ext?.isModified ? (
          <Tag color="warning" className="m-0 text-xs">
            {t('configTable.statusModified')}
          </Tag>
        ) : (
          <Tag className="m-0 text-xs opacity-70">{t('configTable.statusPublished')}</Tag>
        );
        if (!isOverride) return statusTag;
        return (
          <div className="flex flex-col gap-1 items-start">
            <Tag color="cyan" className="m-0 text-xs">
              {t('workbench.statusOverridden')}
            </Tag>
            {statusTag}
          </div>
        );
      },
    },
    {
      title: t('configTable.key'),
      dataIndex: 'key',
      key: 'key',
      width: '24%',
      render: (key: string, item) => (
        <div className="flex items-start justify-between gap-1.5 group">
          {/* Strictly plain text rendering — zero dangerouslySetInnerHTML */}
          <span
            className={`apollo-mono apollo-key-text text-xs font-semibold ${
              item.extendInfo?.isDeleted ? 'line-through opacity-60' : ''
            }`}
          >
            {key}
          </span>
          <Tooltip title={t('common.copy')}>
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined />}
              className="opacity-0 group-hover:opacity-100 shrink-0"
              onClick={() => void handleCopy(key)}
            />
          </Tooltip>
        </div>
      ),
    },
    {
      title: t('configTable.value'),
      dataIndex: 'value',
      key: 'value',
      width: '33%',
      render: (val: string, item) => {
        const ext = item.extendInfo;
        const isModifiedDraft = Boolean(
          ext?.isModified && !ext?.isNewlyAdded && !ext?.isDeleted && ext?.oldValue !== undefined,
        );
        const displayVal = ext?.isDeleted ? (ext.oldValue ?? val ?? '') : (val ?? '');
        const needsExpand =
          isLongValue(displayVal) || (isModifiedDraft && isLongValue(ext?.oldValue ?? ''));

        if (isModifiedDraft) {
          const oldText = ext?.oldValue ?? '';
          const newText = val ?? '';
          return (
            <div className="flex flex-col gap-1 group">
              <div
                className="flex flex-col gap-1 rounded-md p-1.5 cursor-pointer"
                style={{ border: '1px solid var(--apollo-border)' }}
                onClick={() => openInspector(item)}
              >
                <div
                  className="flex items-start gap-1.5 px-1.5 py-0.5 rounded text-xs apollo-mono"
                  style={{
                    background: 'var(--apollo-diff-del-bg)',
                    color: 'var(--apollo-diff-del-text)',
                  }}
                >
                  <span className="select-none font-bold shrink-0">−</span>
                  <span className="apollo-diff-line line-through">
                    {oldText === '' ? t('configTable.emptyValue') : oldText}
                  </span>
                </div>
                <div
                  className="flex items-start gap-1.5 px-1.5 py-0.5 rounded text-xs apollo-mono"
                  style={{
                    background: 'var(--apollo-diff-add-bg)',
                    color: 'var(--apollo-diff-add-text)',
                  }}
                >
                  <span className="select-none font-bold shrink-0">+</span>
                  <span className="apollo-diff-line">
                    {newText === '' ? t('configTable.emptyValue') : newText}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {needsExpand && (
                  <button
                    type="button"
                    onClick={() => openInspector(item)}
                    className="inline-flex items-center gap-1 bg-transparent border-0 p-0 text-[11px] cursor-pointer hover:underline"
                    style={{ color: 'var(--apollo-primary)' }}
                  >
                    <ExpandAltOutlined />
                    {t('configTable.expandValue')}
                  </button>
                )}
                <Tooltip title={t('common.copy')}>
                  <Button
                    type="text"
                    size="small"
                    icon={<CopyOutlined />}
                    className="opacity-0 group-hover:opacity-100"
                    onClick={() => void handleCopy(newText)}
                  />
                </Tooltip>
              </div>
            </div>
          );
        }

        if (displayVal === '') {
          return (
            <span
              className="apollo-mono text-[11px] px-1.5 py-0.5 rounded opacity-65"
              style={{
                background: 'var(--apollo-bg-subtle)',
                border: '1px solid var(--apollo-border)',
              }}
            >
              {t('configTable.emptyValue')}
            </span>
          );
        }

        return (
          <div className="flex flex-col gap-1 group">
            <div className="flex items-start justify-between gap-1.5">
              <pre
                className={`apollo-mono apollo-value-clamp text-xs m-0 whitespace-pre-wrap font-normal ${
                  ext?.isDeleted ? 'line-through opacity-60' : ''
                }`}
              >
                {displayVal}
              </pre>
              <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                {needsExpand && (
                  <Tooltip title={t('configTable.expandValue')}>
                    <Button
                      type="text"
                      size="small"
                      icon={<ExpandAltOutlined />}
                      onClick={() => openInspector(item)}
                    />
                  </Tooltip>
                )}
                <Tooltip title={t('common.copy')}>
                  <Button
                    type="text"
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => void handleCopy(displayVal)}
                  />
                </Tooltip>
              </div>
            </div>
            {needsExpand && (
              <button
                type="button"
                onClick={() => openInspector(item)}
                className="self-start inline-flex items-center gap-1 bg-transparent border-0 p-0 text-[11px] cursor-pointer hover:underline"
                style={{ color: 'var(--apollo-primary)' }}
              >
                <ExpandAltOutlined />
                {t('configTable.expandValue')}
              </button>
            )}
            {isLinkedNamespace &&
              !item._inherited &&
              item._parentValue !== undefined &&
              !ext?.isDeleted && (
                <div
                  className="text-[11px] opacity-65 apollo-mono truncate"
                  title={item._parentValue}
                >
                  {t('workbench.parentValueLabel')}:{' '}
                  {item._parentValue || t('configTable.emptyValue')}
                </div>
              )}
          </div>
        );
      },
    },
    {
      title: t('configTable.comment'),
      dataIndex: 'comment',
      key: 'comment',
      width: '17%',
      render: (comment?: string) => (
        <span className="text-xs opacity-75 break-words">{comment || '—'}</span>
      ),
    },
    {
      title: t('common.updatedAt'),
      key: 'updated',
      width: 148,
      render: (_, item) => {
        const username = item.dataChangeLastModifiedBy || item.dataChangeCreatedBy || '';
        const displayName =
          item.dataChangeLastModifiedByDisplayName || item.dataChangeCreatedByDisplayName || '';
        const actorLabel =
          displayName && username && displayName !== username
            ? `${displayName} (${username})`
            : displayName || username || '—';
        const modifiedTime = item.dataChangeLastModifiedTime || item.dataChangeCreatedTime;
        return (
          <div className="text-xs opacity-75">
            <div className="truncate" title={actorLabel}>
              {actorLabel}
            </div>
            {modifiedTime && (
              <div
                className="text-[11px] opacity-75 apollo-mono"
                title={dayjs(modifiedTime).format('YYYY-MM-DD HH:mm:ss')}
              >
                {dayjs(modifiedTime).format('YYYY-MM-DD HH:mm:ss')}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 96,
      render: (_, item) => {
        if (item._inherited) {
          return (
            <Tooltip title={editDisabledTip}>
              <Button
                size="small"
                type="link"
                className="px-0 text-xs"
                disabled={editDisabled}
                onClick={() => openOverrideCreateModal(item)}
                data-testid={`override-item-${item.key}`}
              >
                {t('workbench.overrideAction')}
              </Button>
            </Tooltip>
          );
        }
        if (item.extendInfo?.isDeleted) {
          return <span className="text-xs opacity-40">—</span>;
        }
        const isOverride = isLinkedNamespace && item._parentValue !== undefined;
        return (
          <Space size={4}>
            <Tooltip title={editDisabledTip || t('common.edit')}>
              <Button
                type="text"
                size="small"
                icon={<EditOutlined />}
                disabled={editDisabled}
                onClick={() => openEditModal(item)}
                data-testid={`edit-item-${item.key}`}
              />
            </Tooltip>
            <Popconfirm
              title={
                isOverride
                  ? t('workbench.restoreOverrideTitle')
                  : t('configTable.deleteConfirmTitle')
              }
              description={
                isOverride
                  ? t('workbench.restoreOverrideDesc', { key: item.key })
                  : t('configTable.deleteConfirmDesc', { key: item.key })
              }
              okText={isOverride ? t('workbench.restoreOverrideAction') : t('common.delete')}
              cancelText={t('common.cancel')}
              okButtonProps={{ danger: true }}
              onConfirm={() => deleteMutation.mutate(item.key)}
              disabled={editDisabled}
            >
              <Tooltip
                title={
                  editDisabledTip ||
                  (isOverride ? t('workbench.restoreOverrideAction') : t('common.delete'))
                }
              >
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={isOverride ? <RollbackOutlined /> : <DeleteOutlined />}
                  disabled={editDisabled}
                  data-testid={`delete-item-${item.key}`}
                />
              </Tooltip>
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  const inspectValueRaw = inspectItem
    ? inspectItem.extendInfo?.isDeleted
      ? (inspectItem.extendInfo.oldValue ?? inspectItem.value ?? '')
      : (inspectItem.value ?? '')
    : '';
  const inspectOldRaw = inspectItem?.extendInfo?.oldValue;
  const inspectHasDiff = Boolean(
    inspectItem?.extendInfo?.isModified &&
      !inspectItem.extendInfo.isNewlyAdded &&
      !inspectItem.extendInfo.isDeleted &&
      inspectOldRaw !== undefined,
  );
  const inspectPretty = tryPrettyJson(inspectValueRaw);
  const inspectOldPretty = inspectOldRaw !== undefined ? tryPrettyJson(inspectOldRaw) : null;
  const inspectCanPretty = Boolean(inspectPretty || inspectOldPretty);

  return (
    <div className="flex flex-col gap-3">
      {isLinkedNamespace && parentAppId && (
        <Alert
          type="info"
          showIcon
          icon={<LinkOutlined />}
          data-testid="linked-namespace-banner"
          title={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs flex flex-wrap items-center gap-2">
                <span>
                  {t('workbench.linkedFromBanner')}{' '}
                  <Link
                    to={`/apps/${encodeURIComponent(parentAppId)}?env=${encodeURIComponent(env)}&namespace=${encodeURIComponent(namespace.namespaceName)}`}
                    className="apollo-mono font-semibold hover:underline"
                  >
                    {parentAppId}
                  </Link>
                </span>
                {parentUnpublishedCount > 0 && (
                  <Tag color="warning" className="m-0 text-[11px]">
                    {t('workbench.parentHasUnpublished', { count: parentUnpublishedCount })}
                  </Tag>
                )}
              </span>
              <Space size={6}>
                <Switch size="small" checked={showInherited} onChange={setShowInherited} />
                <span className="text-xs">{t('workbench.showInheritedItems')}</span>
              </Space>
            </div>
          }
        />
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
          <Input
            allowClear
            prefix={<SearchOutlined className="opacity-50" />}
            placeholder={t('configTable.filterPlaceholder')}
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            style={{ width: 300, maxWidth: '100%' }}
            data-testid="config-table-filter"
          />
          <Space size={6}>
            <Switch size="small" checked={draftsOnly} onChange={setDraftsOnly} />
            <Typography.Text type="secondary" className="text-xs">
              {draftCount > 0
                ? t('configTable.showDraftsOnlyCount', { count: draftCount })
                : t('configTable.showDraftsOnly')}
            </Typography.Text>
          </Space>
        </div>

        <Tooltip title={editDisabledTip}>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={editDisabled}
            onClick={openAddModal}
            data-testid="add-item-btn"
          >
            {t('configTable.addItem')}
          </Button>
        </Tooltip>
      </div>

      {/* Table */}
      <Table<TableRowItem>
        className="apollo-config-table"
        tableLayout="fixed"
        rowKey={(item) => `${item._inherited ? 'inh::' : ''}${item.key}::${item.lineNum ?? ''}`}
        columns={columns}
        dataSource={filteredItems}
        size="middle"
        pagination={{
          defaultPageSize: 50,
          showSizeChanger: true,
          hideOnSinglePage: filteredItems.length <= 50,
        }}
        locale={{
          emptyText: (
            <div className="py-8">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  filterText || draftsOnly
                    ? t('configTable.emptyFiltered')
                    : t('configTable.emptyItems')
                }
              >
                {!filterText && !draftsOnly && (
                  <Space size={8}>
                    <Tooltip title={editDisabledTip}>
                      <Button
                        type="primary"
                        icon={<PlusOutlined />}
                        disabled={editDisabled}
                        onClick={openAddModal}
                        data-testid="add-first-item-btn"
                      >
                        {t('configTable.addFirstItem')}
                      </Button>
                    </Tooltip>
                    <Button icon={<CodeOutlined />} onClick={onSwitchToSource}>
                      {t('configTable.switchToSource')}
                    </Button>
                  </Space>
                )}
              </Empty>
            </div>
          ),
        }}
        rowClassName={(item) => {
          if (item.extendInfo?.isNewlyAdded) return 'apollo-row-new';
          if (item.extendInfo?.isDeleted) return 'apollo-row-deleted';
          if (item.extendInfo?.isModified) return 'apollo-row-modified';
          return '';
        }}
      />

      {/* Full Value Inspector Modal */}
      <Modal
        open={Boolean(inspectItem)}
        title={
          <div className="flex items-center gap-2 pr-6 min-w-0">
            <span className="shrink-0">{t('configTable.valueInspectorTitle')}</span>
            {inspectItem && (
              <Tag className="apollo-mono m-0 text-xs truncate">{inspectItem.key}</Tag>
            )}
          </div>
        }
        width={720}
        onCancel={() => setInspectItem(null)}
        footer={
          <Space>
            <Button icon={<CopyOutlined />} onClick={() => void handleCopy(inspectValueRaw)}>
              {t('common.copy')}
            </Button>
            <Button type="primary" onClick={() => setInspectItem(null)}>
              {t('common.close')}
            </Button>
          </Space>
        }
        destroyOnHidden
      >
        <div className="flex flex-col gap-3 mt-3">
          {inspectCanPretty && (
            <div className="flex justify-end">
              <Segmented
                size="small"
                value={inspectFormat}
                onChange={(v) => setInspectFormat(v as 'pretty' | 'raw')}
                options={[
                  { label: t('configTable.prettyJson'), value: 'pretty' },
                  { label: t('configTable.rawValue'), value: 'raw' },
                ]}
              />
            </div>
          )}

          {inspectHasDiff && inspectOldRaw !== undefined && (
            <div>
              <div className="text-xs font-semibold mb-1.5 opacity-70">
                {t('configTable.publishedLabel')}
              </div>
              <pre
                className="apollo-mono text-xs p-3 rounded-lg m-0 whitespace-pre-wrap break-words max-h-56 overflow-y-auto"
                style={{
                  background: 'var(--apollo-diff-del-bg)',
                  color: 'var(--apollo-diff-del-text)',
                  border: '1px solid var(--apollo-border)',
                }}
              >
                {inspectFormat === 'pretty' && inspectOldPretty ? inspectOldPretty : inspectOldRaw}
              </pre>
            </div>
          )}

          <div>
            {inspectHasDiff && (
              <div className="text-xs font-semibold mb-1.5 opacity-70">
                {t('configTable.draftLabel')}
              </div>
            )}
            <pre
              className="apollo-mono text-xs p-3 rounded-lg m-0 whitespace-pre-wrap break-words max-h-80 overflow-y-auto"
              style={{
                background: inspectHasDiff
                  ? 'var(--apollo-diff-add-bg)'
                  : 'var(--apollo-bg-subtle)',
                color: inspectHasDiff
                  ? 'var(--apollo-diff-add-text)'
                  : 'var(--apollo-text-primary)',
                border: '1px solid var(--apollo-border)',
              }}
            >
              {inspectFormat === 'pretty' && inspectPretty ? inspectPretty : inspectValueRaw}
            </pre>
          </div>
        </div>
      </Modal>

      {/* Add / Edit Item Modal */}
      <Modal
        open={modalOpen}
        title={editingItem ? t('configTable.editModalTitle') : t('configTable.addModalTitle')}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saveMutation.isPending}
        onCancel={() => {
          modalSessionRef.current += 1;
          setModalOpen(false);
          setEditingItem(null);
          setOverrideCreateKey(null);
        }}
        onOk={() => form.submit()}
        width={620}
        destroyOnHidden
      >
        <Form
          form={form}
          layout="vertical"
          className="mt-4"
          initialValues={{ type: 0, value: '', comment: '' }}
          onFinish={(values) =>
            saveMutation.mutate({
              values,
              sessionId: modalSessionRef.current,
              isEdit: Boolean(editingItem),
            })
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-3">
            <Form.Item
              name="key"
              label={t('configTable.key')}
              className="sm:col-span-2"
              rules={[
                { required: true, whitespace: true },
                { max: 128 },
                {
                  validator: (_, val: string) => {
                    if (editingItem) return Promise.resolve();
                    const trimmed = (val ?? '').trim();
                    const duplicate = allVisibleItems.some(
                      (i) => !i.extendInfo?.isDeleted && i.key === trimmed,
                    );
                    if (duplicate) {
                      return Promise.reject(
                        new Error(t('configTable.duplicateKey', { key: trimmed })),
                      );
                    }
                    return Promise.resolve();
                  },
                },
              ]}
            >
              <Input
                className="apollo-mono"
                disabled={Boolean(editingItem || overrideCreateKey)}
                placeholder={t('configTable.keyPlaceholder')}
                data-testid="item-key-input"
              />
            </Form.Item>

            <Form.Item name="type" label={t('configTable.type')}>
              <Select
                options={([0, 1, 2, 3] as ItemType[]).map((itemType) => ({
                  value: itemType,
                  label: typeLabelMap[itemType],
                }))}
              />
            </Form.Item>
          </div>

          <Form.Item
            name="value"
            label={t('configTable.value')}
            rules={[
              {
                validator: (_, val: string | undefined) => {
                  const str = val ?? '';
                  if (watchedType === 1) {
                    if (!str.trim() || !Number.isFinite(Number(str))) {
                      return Promise.reject(new Error(t('configTable.invalidNumber')));
                    }
                  } else if (watchedType === 2) {
                    if (str !== 'true' && str !== 'false') {
                      return Promise.reject(new Error(t('configTable.invalidBoolean')));
                    }
                  } else if (watchedType === 3) {
                    try {
                      JSON.parse(str);
                    } catch {
                      return Promise.reject(new Error(t('configTable.invalidJson')));
                    }
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <Input.TextArea
              className="apollo-mono"
              rows={5}
              placeholder={t('configTable.valuePlaceholder')}
              data-testid="item-value-input"
            />
          </Form.Item>

          <Form.Item name="comment" label={t('configTable.comment')}>
            <Input
              maxLength={256}
              showCount
              placeholder={t('configTable.commentPlaceholder')}
              data-testid="item-comment-input"
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
