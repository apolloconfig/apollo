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
import { useMutation } from '@tanstack/react-query';
import { Alert, App as AntdApp, Checkbox, Form, Input, Modal, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { publishRelease } from '@/api/releases';
import type { OpenNamespaceDTO, OpenNamespaceLockDTO, OpenUserInfoDTO } from '@/api/types';
import { MonacoDiffViewer } from '@/components/MonacoConfigEditor';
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

export function PublishDiffModal({
  open,
  onClose,
  env,
  appId,
  clusterName,
  namespace,
  lock,
  currentUser,
  themePreset,
  onPublished,
}: PublishDiffModalProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<PublishFormValues>();
  const watchedEmergency = Form.useWatch('isEmergencyPublish', form) ?? false;

  const diffData = useMemo(() => buildPrePublishDiffTexts(namespace), [namespace]);
  const isSelfLocked = Boolean(
    lock?.isLocked && lock.lockedBy && currentUser?.userId && lock.lockedBy === currentUser.userId,
  );
  const selfPublishBlocked = Boolean(
    isSelfLocked && (!lock?.isEmergencyPublishAllowed || !watchedEmergency),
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

  const mutation = useMutation({
    mutationFn: (values: PublishFormValues) => {
      if (!namespace) throw new Error('Namespace not selected');
      return publishRelease({
        env,
        appId,
        clusterName,
        namespaceName: namespace.namespaceName,
        releaseTitle: values.releaseTitle.trim(),
        releaseComment: values.releaseComment?.trim() ?? '',
        isEmergencyPublish: values.isEmergencyPublish,
      });
    },
    onSuccess: () => {
      message.success(t('publish.publishSuccess'));
      onClose();
      onPublished();
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  return (
    <Modal
      open={open}
      title={
        <Space>
          <CloudUploadOutlined style={{ color: 'var(--apollo-primary)' }} />
          <span>{t('publish.modalTitle')}</span>
          {namespace && (
            <Tag className="apollo-mono m-0">
              {env} / {clusterName} / {namespace.namespaceName}
            </Tag>
          )}
        </Space>
      }
      width={1040}
      okText={t('publish.confirmPublish')}
      okButtonProps={{ disabled: selfPublishBlocked }}
      cancelText={t('common.cancel')}
      confirmLoading={mutation.isPending}
      onCancel={onClose}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <div className="flex flex-col gap-4 mt-3">
        {isSelfLocked && <Alert type="warning" showIcon title={t('publish.lockedSelfWarning')} />}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Typography.Text type="secondary" className="text-xs">
            {t('publish.diffSummary')}
          </Typography.Text>
          <Space size={6}>
            {diffData.added > 0 && (
              <Tag color="success" className="m-0 apollo-mono">
                {t('publish.addedCount', { count: diffData.added })}
              </Tag>
            )}
            {diffData.modifiedCount > 0 && (
              <Tag color="warning" className="m-0 apollo-mono">
                {t('publish.modifiedCount', { count: diffData.modifiedCount })}
              </Tag>
            )}
            {diffData.deleted > 0 && (
              <Tag color="error" className="m-0 apollo-mono">
                {t('publish.deletedCount', { count: diffData.deleted })}
              </Tag>
            )}
          </Space>
        </div>

        <div
          className="rounded-lg overflow-hidden"
          style={{ border: '1px solid var(--apollo-border)' }}
        >
          <MonacoDiffViewer
            original={diffData.original}
            modified={diffData.modified}
            language={formatToMonacoLanguage(namespace?.format)}
            themePreset={themePreset}
            height="360px"
          />
        </div>

        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => mutation.mutate(values)}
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

          {lock?.isEmergencyPublishAllowed && isSelfLocked && (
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
