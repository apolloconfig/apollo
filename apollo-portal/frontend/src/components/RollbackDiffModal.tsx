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
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, App as AntdApp, Modal, Skeleton, Space, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import { fetchReleaseById, rollbackRelease } from '@/api/releases';
import type { ConfigFormat, OpenReleaseDTO } from '@/api/types';
import { MonacoDiffViewer } from '@/components/MonacoConfigEditor';
import type { ThemePreset } from '@/theme/presets';
import { formatToMonacoLanguage, serializeConfigurationsToText } from '@/utils/format';

interface RollbackDiffModalProps {
  open: boolean;
  onClose: () => void;
  env: string;
  format: ConfigFormat;
  currentActiveRelease?: OpenReleaseDTO;
  targetReleaseId?: number;
  targetReleaseTitle?: string;
  themePreset: ThemePreset;
  onRolledBack: () => void;
}

export function RollbackDiffModal({
  open,
  onClose,
  env,
  format,
  currentActiveRelease,
  targetReleaseId,
  targetReleaseTitle,
  themePreset,
  onRolledBack,
}: RollbackDiffModalProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();

  const { data: targetRelease, isLoading } = useQuery({
    queryKey: ['release', env, targetReleaseId],
    queryFn: () => fetchReleaseById(env, targetReleaseId!),
    enabled: open && Boolean(targetReleaseId),
  });

  const mutation = useMutation({
    mutationFn: () => {
      if (!currentActiveRelease?.id) {
        throw new Error('No active release found');
      }
      return rollbackRelease({
        env,
        currentActiveReleaseId: currentActiveRelease.id,
        toReleaseId: targetReleaseId,
      });
    },
    onSuccess: () => {
      message.success(t('history.rollbackSuccess'));
      onClose();
      onRolledBack();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const originalText = serializeConfigurationsToText(currentActiveRelease?.configurations, format);
  const modifiedText = serializeConfigurationsToText(targetRelease?.configurations, format);

  return (
    <Modal
      open={open}
      title={
        <Space>
          <RollbackOutlined style={{ color: '#faad14' }} />
          <span>{t('history.rollbackModalTitle')}</span>
          {targetReleaseTitle && <Tag className="apollo-mono m-0">{targetReleaseTitle}</Tag>}
        </Space>
      }
      width={1040}
      okText={t('history.confirmRollback')}
      okButtonProps={{
        danger: true,
        disabled: !currentActiveRelease?.id || !targetRelease || isLoading,
      }}
      cancelText={t('common.cancel')}
      confirmLoading={mutation.isPending}
      onCancel={onClose}
      onOk={() => mutation.mutate()}
      destroyOnHidden
    >
      <div className="flex flex-col gap-4 mt-3">
        <Alert
          type="warning"
          showIcon
          title={t('history.rollbackWarning', {
            current: currentActiveRelease?.name ?? '-',
            target: targetRelease?.name ?? targetReleaseTitle ?? '-',
          })}
        />

        {isLoading ? (
          <Skeleton active paragraph={{ rows: 8 }} />
        ) : (
          <div
            className="rounded-lg overflow-hidden"
            style={{ border: '1px solid var(--apollo-border)' }}
          >
            <MonacoDiffViewer
              original={originalText}
              modified={modifiedText}
              language={formatToMonacoLanguage(format)}
              themePreset={themePreset}
              height="400px"
            />
          </div>
        )}
      </div>
    </Modal>
  );
}
