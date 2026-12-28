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
import { useMutation, useQuery } from '@tanstack/react-query';
import { App as AntdApp, Form, Input, Modal, Select } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createApp, fetchOrganizations } from '@/api/apps';
import { searchUsers } from '@/api/auth';
import type { OpenUserInfoDTO } from '@/api/types';
import { APOLLO_ID_REGEX } from '@/utils/format';

interface CreateAppModalProps {
  open: boolean;
  onClose: () => void;
  currentUser?: OpenUserInfoDTO;
  onCreated: (appId: string) => void;
}

interface CreateAppFormValues {
  appId: string;
  name: string;
  orgId: string;
  ownerName: string;
}

export function CreateAppModal({ open, onClose, currentUser, onCreated }: CreateAppModalProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<CreateAppFormValues>();
  const [userSearch, setUserSearch] = useState('');

  const { data: organizations = [], isLoading: orgsLoading } = useQuery({
    queryKey: ['organizations'],
    queryFn: fetchOrganizations,
    enabled: open,
  });

  const { data: users = [], isLoading: usersLoading } = useQuery({
    queryKey: ['users', userSearch],
    queryFn: () => searchUsers(userSearch, 25),
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      form.resetFields();
      form.setFieldsValue({
        ownerName: currentUser?.userId ?? '',
      });
    }
  }, [open, currentUser?.userId, form]);

  useEffect(() => {
    if (open && organizations.length > 0 && !form.getFieldValue('orgId')) {
      form.setFieldValue('orgId', organizations[0].orgId);
    }
  }, [open, organizations, form]);

  const mutation = useMutation({
    mutationFn: async (values: CreateAppFormValues) => {
      const org = organizations.find((o) => o.orgId === values.orgId);
      const selectedUser =
        users.find((u) => u.userId === values.ownerName) ??
        (currentUser?.userId === values.ownerName ? currentUser : undefined);

      await createApp({
        app: {
          appId: values.appId.trim(),
          name: values.name.trim(),
          orgId: org?.orgId ?? values.orgId,
          orgName: org?.orgName ?? values.orgId,
          ownerName: values.ownerName.trim(),
          ownerEmail: selectedUser?.email || currentUser?.email || '',
        },
        admins: [],
        assignAppRoleToSelf: false,
      });
      return values.appId.trim();
    },
    onSuccess: (appId) => {
      message.success(t('apps.createSuccess'));
      onClose();
      onCreated(appId);
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const userOptions = (() => {
    const map = new Map<string, OpenUserInfoDTO>();
    if (currentUser?.userId) {
      map.set(currentUser.userId, currentUser);
    }
    for (const u of users) {
      map.set(u.userId, u);
    }
    return Array.from(map.values()).map((u) => ({
      value: u.userId,
      label: u.name && u.name !== u.userId ? `${u.name} (${u.userId})` : u.userId,
    }));
  })();

  return (
    <Modal
      open={open}
      title={t('apps.createModalTitle')}
      okText={t('common.create')}
      cancelText={t('common.cancel')}
      confirmLoading={mutation.isPending}
      onCancel={onClose}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        className="mt-4"
        onFinish={(values) => mutation.mutate(values)}
      >
        <Form.Item name="orgId" label={t('apps.department')} rules={[{ required: true }]}>
          <Select
            loading={orgsLoading}
            placeholder={t('apps.departmentPlaceholder')}
            showSearch
            optionFilterProp="label"
            options={organizations.map((o) => ({
              value: o.orgId,
              label: `${o.orgName} (${o.orgId})`,
            }))}
          />
        </Form.Item>

        <Form.Item
          name="appId"
          label={t('apps.appId')}
          rules={[
            { required: true },
            { max: 64 },
            {
              pattern: APOLLO_ID_REGEX,
              message: t('apps.appIdPlaceholder'),
            },
          ]}
        >
          <Input className="apollo-mono" placeholder={t('apps.appIdPlaceholder')} />
        </Form.Item>

        <Form.Item name="name" label={t('apps.appName')} rules={[{ required: true }, { max: 64 }]}>
          <Input placeholder={t('apps.appNamePlaceholder')} />
        </Form.Item>

        <Form.Item name="ownerName" label={t('apps.owner')} rules={[{ required: true }]}>
          <Select
            showSearch
            loading={usersLoading}
            filterOption={false}
            onSearch={(val) => setUserSearch(val)}
            placeholder={t('apps.ownerPlaceholder')}
            options={userOptions}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
