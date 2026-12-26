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
import { RollbackOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App as AntdApp, Button, Modal, Skeleton, Space, Spin, Tag, theme } from 'antd';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { invalidateNamespaceData, queryKeys } from '@/api/queryKeys';
import { fetchActiveReleases, fetchReleaseById, rollbackRelease } from '@/api/releases';
import type { ConfigFormat, OpenReleaseDTO } from '@/api/types';
import { MonacoDiffViewer } from '@/components/MonacoConfigEditor';
import { useVerifiedActionPreview } from '@/hooks/useVerifiedActionPreview';
import type { ThemePreset } from '@/theme/presets';
import { formatToMonacoLanguage, serializeConfigurationsToText } from '@/utils/format';

interface RollbackDiffModalProps {
  open: boolean;
  onClose: () => void;
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  format: ConfigFormat;
  currentActiveRelease?: OpenReleaseDTO;
  targetReleaseId?: number;
  targetReleaseTitle?: string;
  themePreset: ThemePreset;
  onRolledBack: () => void;
}

interface RollbackPreviewSnapshot {
  activeRelease: OpenReleaseDTO | null;
  targetRelease: OpenReleaseDTO;
}

export function RollbackDiffModal({
  open,
  onClose,
  env,
  appId,
  clusterName,
  namespaceName,
  format,
  currentActiveRelease,
  targetReleaseId,
  targetReleaseTitle,
  themePreset,
  onRolledBack,
}: RollbackDiffModalProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const queryClient = useQueryClient();

  const hasTarget = Boolean(env && appId && clusterName && namespaceName && targetReleaseId);

  const fetchSnapshot = useCallback(async (): Promise<RollbackPreviewSnapshot> => {
    const [activeReleases, targetRelease] = await Promise.all([
      fetchActiveReleases({ env, appId, clusterName, namespaceName, page: 0, size: 1 }),
      fetchReleaseById(env, targetReleaseId!),
    ]);
    return {
      activeRelease: activeReleases[0] ?? null,
      targetRelease,
    };
  }, [env, appId, clusterName, namespaceName, targetReleaseId]);

  const buildFingerprint = useCallback(
    (snapshot: RollbackPreviewSnapshot) =>
      JSON.stringify({
        activeId: snapshot.activeRelease?.id ?? null,
        activeName: snapshot.activeRelease?.name ?? '',
        activeConfig: serializeConfigurationsToText(snapshot.activeRelease?.configurations, format),
        targetId: snapshot.targetRelease.id,
        targetName: snapshot.targetRelease.name,
        targetConfig: serializeConfigurationsToText(snapshot.targetRelease.configurations, format),
      }),
    [format],
  );

  const preview = useVerifiedActionPreview<RollbackPreviewSnapshot, void, void>({
    open: open && hasTarget,
    queryKeyBase: queryKeys.rollbackPreview(
      env,
      appId,
      clusterName,
      namespaceName,
      targetReleaseId,
    ),
    fetchSnapshot,
    fingerprint: buildFingerprint,
    commit: async (_payload, verifiedSnapshot) => {
      if (!verifiedSnapshot.activeRelease?.id) {
        throw new Error('No active release found');
      }
      await rollbackRelease({
        env,
        currentActiveReleaseId: verifiedSnapshot.activeRelease.id,
        toReleaseId: verifiedSnapshot.targetRelease.id,
      });
    },
    onCommitted: () => {
      message.success(t('history.rollbackSuccess'));
      onClose();
      onRolledBack();
    },
    onDrift: () => {
      void invalidateNamespaceData(queryClient, {
        env,
        appId,
        clusterName,
        namespaceName,
      });
    },
    onCommitError: (err) => {
      message.error(err instanceof Error ? err.message : t('errors.requestFailed'));
    },
  });

  const activeRelease = preview.snapshot?.activeRelease ?? currentActiveRelease;
  const targetRelease = preview.snapshot?.targetRelease;

  const originalText = useMemo(
    () => serializeConfigurationsToText(activeRelease?.configurations, format),
    [activeRelease?.configurations, format],
  );
  const modifiedText = useMemo(
    () => serializeConfigurationsToText(targetRelease?.configurations, format),
    [targetRelease?.configurations, format],
  );

  const canConfirm = Boolean(
    preview.isReady &&
      preview.snapshot?.activeRelease?.id &&
      preview.snapshot.activeRelease.id !== preview.snapshot.targetRelease.id,
  );

  return (
    <Modal
      open={open}
      title={
        <Space>
          <RollbackOutlined style={{ color: token.colorWarning }} />
          <span>{t('history.rollbackModalTitle')}</span>
          {targetReleaseTitle && <Tag className="apollo-mono m-0">{targetReleaseTitle}</Tag>}
        </Space>
      }
      width={1040}
      okText={t('history.confirmRollback')}
      okButtonProps={{
        danger: true,
        disabled: !canConfirm,
        'data-testid': 'rollback-confirm-btn',
      }}
      cancelText={t('common.cancel')}
      confirmLoading={preview.isCommitting}
      onCancel={onClose}
      onOk={() => preview.verifyAndCommit()}
      destroyOnHidden
    >
      <div className="flex flex-col gap-4 mt-3">
        {preview.driftDetected && (
          <Alert
            type="warning"
            showIcon
            data-testid="rollback-drift-alert"
            title={t('history.rollbackDriftTitle')}
            description={t('history.rollbackDriftDesc')}
          />
        )}

        <Alert
          type="warning"
          showIcon
          title={t('history.rollbackWarning', {
            current: activeRelease?.name ?? '-',
            target: targetRelease?.name ?? targetReleaseTitle ?? '-',
          })}
        />

        {preview.isInitialLoading ? (
          <div data-testid="rollback-preview-loading">
            <Skeleton active paragraph={{ rows: 8 }} />
          </div>
        ) : preview.isError ? (
          <Alert
            type="error"
            showIcon
            data-testid="rollback-preview-error-alert"
            title={t('history.rollbackPreviewError')}
            description={preview.error instanceof Error ? preview.error.message : undefined}
            action={
              <Button size="small" onClick={preview.retry} data-testid="rollback-preview-retry-btn">
                {t('errors.retryBtn')}
              </Button>
            }
          />
        ) : (
          <Spin spinning={preview.isFetching}>
            <div
              className="rounded-lg overflow-hidden"
              style={{ border: '1px solid var(--apollo-border)' }}
              data-testid="rollback-diff-viewer"
            >
              <MonacoDiffViewer
                original={originalText}
                modified={modifiedText}
                language={formatToMonacoLanguage(format)}
                themePreset={themePreset}
                height="400px"
              />
            </div>
          </Spin>
        )}
      </div>
    </Modal>
  );
}
