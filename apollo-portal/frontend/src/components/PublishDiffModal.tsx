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
import { CloudUploadOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Checkbox,
  Form,
  Input,
  Modal,
  Skeleton,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchNamespaceLock } from '@/api/config';
import { fetchSingleNamespace } from '@/api/phase2';
import { invalidateNamespaceData, queryKeys } from '@/api/queryKeys';
import { publishRelease } from '@/api/releases';
import type { OpenNamespaceDTO, OpenNamespaceLockDTO, OpenUserInfoDTO } from '@/api/types';
import { MonacoDiffViewer } from '@/components/MonacoConfigEditor';
import { useVerifiedActionPreview } from '@/hooks/useVerifiedActionPreview';
import type { ThemePreset } from '@/theme/presets';
import { buildPrePublishDiffTexts, formatToMonacoLanguage } from '@/utils/format';

interface PublishDiffModalProps {
  open: boolean;
  onClose: () => void;
  env: string;
  appId: string;
  clusterName: string;
  namespace?: OpenNamespaceDTO;
  lock?: OpenNamespaceLockDTO;
  currentUser?: OpenUserInfoDTO;
  themePreset: ThemePreset;
  onPublished: () => void;
}

interface PublishFormValues {
  releaseTitle: string;
  releaseComment: string;
  isEmergencyPublish: boolean;
}

interface PublishPreviewSnapshot {
  namespace: OpenNamespaceDTO;
  lock: OpenNamespaceLockDTO | null;
}

function buildPublishSnapshotFingerprint(snapshot: PublishPreviewSnapshot): string {
  const ns = snapshot.namespace;
  const diff = buildPrePublishDiffTexts(ns);
  const itemsSig = (ns.items ?? [])
    .map((i) => ({
      k: i.key,
      v: i.value ?? '',
      c: i.comment ?? '',
      m: Boolean(i.extendInfo?.isModified),
      d: Boolean(i.extendInfo?.isDeleted),
      n: Boolean(i.extendInfo?.isNewlyAdded),
      o: i.extendInfo?.oldValue ?? '',
    }))
    .sort((a, b) => a.k.localeCompare(b.k));
  return JSON.stringify({
    cnt: ns.extendInfo?.itemModifiedCnt ?? 0,
    orig: diff.original,
    mod: diff.modified,
    items: itemsSig,
    lock: {
      isLocked: Boolean(snapshot.lock?.isLocked),
      lockedBy: snapshot.lock?.lockedBy ?? '',
      emergency: Boolean(snapshot.lock?.isEmergencyPublishAllowed),
    },
  });
}

export function PublishDiffModal({
  open,
  onClose,
  env,
  appId,
  clusterName,
  namespace,
  currentUser,
  themePreset,
  onPublished,
}: PublishDiffModalProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<PublishFormValues>();
  const watchedEmergency = Form.useWatch('isEmergencyPublish', form) ?? false;

  const namespaceName = namespace?.namespaceName ?? '';
  const hasTarget = Boolean(env && appId && clusterName && namespaceName);

  const fetchSnapshot = useCallback(async (): Promise<PublishPreviewSnapshot> => {
    const [freshNs, freshLock] = await Promise.all([
      fetchSingleNamespace({ env, appId, clusterName, namespaceName }),
      fetchNamespaceLock(env, appId, clusterName, namespaceName),
    ]);
    return {
      namespace: freshNs,
      lock: freshLock ?? null,
    };
  }, [env, appId, clusterName, namespaceName]);

  const preview = useVerifiedActionPreview<PublishPreviewSnapshot, PublishFormValues, unknown>({
    open: open && hasTarget,
    queryKeyBase: queryKeys.publishPreview(env, appId, clusterName, namespaceName),
    fetchSnapshot,
    fingerprint: buildPublishSnapshotFingerprint,
    commit: async (values) =>
      publishRelease({
        env,
        appId,
        clusterName,
        namespaceName,
        releaseTitle: values.releaseTitle.trim(),
        releaseComment: values.releaseComment?.trim() ?? '',
        isEmergencyPublish: values.isEmergencyPublish,
      }),
    onCommitted: () => {
      message.success(t('publish.publishSuccess'));
      onClose();
      onPublished();
    },
    onDrift: () => {
      void invalidateNamespaceData(queryClient, {
        env,
        appId,
        clusterName,
        namespaceName,
        includeReleases: false,
      });
    },
    onCommitError: (err) => {
      message.error(err instanceof Error ? err.message : t('errors.requestFailed'));
    },
  });

  const previewNamespace = preview.snapshot?.namespace;
  const previewLock = preview.snapshot?.lock ?? null;

  const diffData = useMemo(() => buildPrePublishDiffTexts(previewNamespace), [previewNamespace]);
  const pendingChangedItems = useMemo(
    () =>
      (previewNamespace?.items ?? [])
        .filter(
          (i) =>
            i.key !== '' &&
            Boolean(
              i.extendInfo?.isNewlyAdded || i.extendInfo?.isModified || i.extendInfo?.isDeleted,
            ),
        )
        .sort((a, b) => a.key.localeCompare(b.key)),
    [previewNamespace?.items],
  );
  const hasPendingDrafts =
    (previewNamespace?.extendInfo?.itemModifiedCnt ?? 0) > 0 ||
    diffData.added > 0 ||
    diffData.modifiedCount > 0 ||
    diffData.deleted > 0;

  const isSelfLocked = Boolean(
    previewLock?.isLocked &&
      previewLock.lockedBy &&
      currentUser?.userId &&
      previewLock.lockedBy === currentUser.userId,
  );
  const selfPublishBlocked = Boolean(
    isSelfLocked && (!previewLock?.isEmergencyPublishAllowed || !watchedEmergency),
  );

  useEffect(() => {
    if (open) {
      form.setFieldsValue({
        releaseTitle: `${dayjs().format('YYYYMMDDHHmmss')}-release`,
        releaseComment: '',
        isEmergencyPublish: false,
      });
    }
  }, [open, form]);

  return (
    <Modal
      open={open}
      title={
        <Space>
          <CloudUploadOutlined style={{ color: 'var(--apollo-primary)' }} />
          <span>{t('publish.modalTitle')}</span>
          {namespaceName && (
            <Tag className="apollo-mono m-0">
              {env} / {clusterName} / {namespaceName}
            </Tag>
          )}
        </Space>
      }
      width={1040}
      okText={t('publish.confirmPublish')}
      okButtonProps={{
        disabled: !preview.isReady || !hasPendingDrafts || selfPublishBlocked,
        'data-testid': 'publish-confirm-btn',
      }}
      cancelText={t('common.cancel')}
      confirmLoading={preview.isCommitting}
      onCancel={onClose}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <div className="flex flex-col gap-4 mt-3">
        {preview.driftDetected && (
          <Alert
            type="warning"
            showIcon
            data-testid="publish-draft-changed-alert"
            title={t('publish.draftChangedTitle')}
            description={t('publish.draftChangedDesc')}
          />
        )}

        {isSelfLocked && <Alert type="warning" showIcon title={t('publish.lockedSelfWarning')} />}

        {preview.isInitialLoading ? (
          <div className="py-4" data-testid="publish-preview-loading">
            <Typography.Text type="secondary" className="text-xs block mb-2">
              {t('publish.previewLoading')}
            </Typography.Text>
            <Skeleton active paragraph={{ rows: 6 }} />
          </div>
        ) : preview.isError ? (
          <Alert
            type="error"
            showIcon
            data-testid="publish-preview-error"
            title={t('errors.requestFailed')}
            description={preview.error instanceof Error ? preview.error.message : undefined}
            action={
              <Button size="small" onClick={preview.retry} data-testid="publish-preview-retry-btn">
                {t('errors.retryBtn')}
              </Button>
            }
          />
        ) : (
          <Spin spinning={preview.isFetching}>
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Typography.Text type="secondary" className="text-xs">
                  {t('publish.diffSummary')}
                </Typography.Text>
                <Space size={6}>
                  {diffData.added > 0 && (
                    <Tag
                      color="success"
                      className="m-0 apollo-mono"
                      data-testid="publish-diff-added"
                    >
                      {t('publish.addedCount', { count: diffData.added })}
                    </Tag>
                  )}
                  {diffData.modifiedCount > 0 && (
                    <Tag
                      color="warning"
                      className="m-0 apollo-mono"
                      data-testid="publish-diff-modified"
                    >
                      {t('publish.modifiedCount', { count: diffData.modifiedCount })}
                    </Tag>
                  )}
                  {diffData.deleted > 0 && (
                    <Tag
                      color="error"
                      className="m-0 apollo-mono"
                      data-testid="publish-diff-deleted"
                    >
                      {t('publish.deletedCount', { count: diffData.deleted })}
                    </Tag>
                  )}
                </Space>
              </div>

              {!hasPendingDrafts && (
                <Alert
                  type="info"
                  showIcon
                  data-testid="publish-no-diff-alert"
                  title={t('publish.noDiffDetected')}
                />
              )}

              {pendingChangedItems.length > 0 && (
                <div
                  className="rounded-lg px-3 py-2 max-h-32 overflow-y-auto flex flex-col gap-1"
                  style={{
                    background: 'var(--apollo-bg-subtle)',
                    border: '1px solid var(--apollo-border)',
                  }}
                  data-testid="publish-change-actors"
                >
                  <Typography.Text type="secondary" className="text-[11px] font-medium">
                    {t('publish.pendingChangesActorsTitle', { count: pendingChangedItems.length })}
                  </Typography.Text>
                  {pendingChangedItems.map((item) => {
                    const ext = item.extendInfo;
                    const statusTag = ext?.isDeleted ? (
                      <Tag color="error" className="m-0 text-[10px]">
                        {t('configTable.statusDeleted')}
                      </Tag>
                    ) : ext?.isNewlyAdded ? (
                      <Tag color="success" className="m-0 text-[10px]">
                        {t('configTable.statusNew')}
                      </Tag>
                    ) : (
                      <Tag color="warning" className="m-0 text-[10px]">
                        {t('configTable.statusModified')}
                      </Tag>
                    );
                    const username =
                      item.dataChangeLastModifiedBy || item.dataChangeCreatedBy || '';
                    const displayName =
                      item.dataChangeLastModifiedByDisplayName ||
                      item.dataChangeCreatedByDisplayName ||
                      '';
                    const actor =
                      displayName && username && displayName !== username
                        ? `${displayName} (${username})`
                        : displayName || username || '—';
                    const ts = item.dataChangeLastModifiedTime || item.dataChangeCreatedTime;
                    return (
                      <div
                        key={`${item.key}::${item.lineNum ?? ''}`}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <Space size={6} className="min-w-0">
                          {statusTag}
                          <span className="apollo-mono font-medium truncate">{item.key}</span>
                        </Space>
                        <Space size={8} className="shrink-0 text-[11px] opacity-75">
                          <span>{actor}</span>
                          {ts && (
                            <span className="apollo-mono">
                              {dayjs(ts).format('YYYY-MM-DD HH:mm:ss')}
                            </span>
                          )}
                        </Space>
                      </div>
                    );
                  })}
                </div>
              )}

              <div
                className="rounded-lg overflow-hidden"
                style={{ border: '1px solid var(--apollo-border)' }}
                data-testid="publish-diff-viewer"
              >
                <MonacoDiffViewer
                  original={diffData.original}
                  modified={diffData.modified}
                  language={formatToMonacoLanguage(previewNamespace?.format ?? namespace?.format)}
                  themePreset={themePreset}
                  height="360px"
                />
              </div>
            </div>
          </Spin>
        )}

        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => preview.verifyAndCommit(values)}
          className="grid grid-cols-1 md:grid-cols-2 gap-x-4"
        >
          <Form.Item
            name="releaseTitle"
            label={t('publish.releaseTitle')}
            rules={[{ required: true }]}
          >
            <Input
              className="apollo-mono"
              placeholder={t('publish.releaseTitlePlaceholder')}
              maxLength={64}
              data-testid="publish-title-input"
            />
          </Form.Item>

          <Form.Item name="releaseComment" label={t('publish.releaseComment')}>
            <Input
              placeholder={t('publish.releaseCommentPlaceholder')}
              maxLength={256}
              data-testid="publish-comment-input"
            />
          </Form.Item>

          {previewLock?.isEmergencyPublishAllowed && isSelfLocked && (
            <Form.Item
              name="isEmergencyPublish"
              valuePropName="checked"
              className="md:col-span-2 mb-0"
            >
              <Checkbox>{t('publish.emergencyPublish')}</Checkbox>
            </Form.Item>
          )}
        </Form>
      </div>
    </Modal>
  );
}
