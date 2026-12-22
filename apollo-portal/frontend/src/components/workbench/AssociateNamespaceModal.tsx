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
import { App as AntdApp, Empty, Form, Modal, Select, Tag } from 'antd';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { associatePublicNamespaces, fetchPublicAppNamespaces } from '@/api/phase2';
import type { OpenEnvClusterInfo, OpenNamespaceDTO } from '@/api/types';
import { getFormatBadgeColor } from '@/utils/format';

interface AssociateNamespaceModalProps {
  open: boolean;
  onClose: () => void;
  appId: string;
  envClusters: OpenEnvClusterInfo[];
  selectedEnv: string;
  selectedCluster: string;
  existingNamespaces: OpenNamespaceDTO[];
  onAssociated: (namespaceName: string) => void;
}

interface AssociateFormValues {
  appNamespaceName: string;
  targets: string[];
}

export function AssociateNamespaceModal({
  open,
  onClose,
  appId,
  envClusters,
  selectedEnv,
  selectedCluster,
  existingNamespaces,
  onAssociated,
}: AssociateNamespaceModalProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<AssociateFormValues>();

  const { data: publicNamespaces = [], isLoading } = useQuery({
    queryKey: ['public-appnamespaces'],
    queryFn: fetchPublicAppNamespaces,
    enabled: open,
  });

  const existingNames = useMemo(
    () => new Set(existingNamespaces.map((n) => n.namespaceName)),
    [existingNamespaces],
  );

  const availablePublicNamespaces = useMemo(
    () =>
      publicNamespaces.filter(
        (ns) => ns.isPublic && ns.appId !== appId && !existingNames.has(ns.name),
      ),
    [publicNamespaces, appId, existingNames],
  );

  const clusterOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [];
    for (const ec of envClusters) {
      if (ec.code !== 200) continue;
      for (const c of ec.clusters ?? []) {
        opts.push({
          value: `${ec.env}::${c.name}`,
          label: `${ec.env} / ${c.name}`,
        });
      }
    }
    return opts;
  }, [envClusters]);

  useEffect(() => {
    if (open) {
      form.resetFields();
      if (selectedEnv && selectedCluster) {
        form.setFieldsValue({
          targets: [`${selectedEnv}::${selectedCluster}`],
        });
      }
    }
  }, [open, selectedEnv, selectedCluster, form]);

  const mutation = useMutation({
    mutationFn: async (values: AssociateFormValues) => {
      const entries = values.targets.map((pair) => {
        const [env, clusterName] = pair.split('::');
        return {
          appId,
          env,
          clusterName,
          appNamespaceName: values.appNamespaceName,
        };
      });
      await associatePublicNamespaces(entries);
      return values.appNamespaceName;
    },
    onSuccess: (nsName) => {
      message.success(t('workbench.associateSuccess'));
      onClose();
      onAssociated(nsName);
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  return (
    <Modal
      open={open}
      title={t('workbench.associateTitle')}
      okText={t('common.confirm')}
      cancelText={t('common.cancel')}
      confirmLoading={mutation.isPending}
      okButtonProps={{ disabled: availablePublicNamespaces.length === 0 }}
      onCancel={onClose}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      {!isLoading && availablePublicNamespaces.length === 0 ? (
        <div className="py-6">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('workbench.associateEmpty')} />
        </div>
      ) : (
        <Form
          form={form}
          layout="vertical"
          className="mt-4"
          onFinish={(values) => mutation.mutate(values)}
        >
          <Form.Item
            name="appNamespaceName"
            label={t('workbench.associateSelectNamespace')}
            rules={[{ required: true }]}
          >
            <Select
              loading={isLoading}
              showSearch
              optionFilterProp="searchLabel"
              placeholder={t('workbench.associateSelectPlaceholder')}
              data-testid="associate-ns-select"
              options={availablePublicNamespaces.map((ns) => ({
                value: ns.name,
                searchLabel: `${ns.name} ${ns.appId}`,
                label: (
                  <div className="flex items-center justify-between gap-2">
                    <span className="apollo-mono text-xs font-medium">{ns.name}</span>
                    <span className="flex items-center gap-1.5">
                      <Tag
                        color={getFormatBadgeColor(ns.format)}
                        className="m-0 text-[10px] apollo-mono"
                      >
                        {ns.format || 'properties'}
                      </Tag>
                      <span className="text-[11px] opacity-60">{ns.appId}</span>
                    </span>
                  </div>
                ),
              }))}
            />
          </Form.Item>

          <Form.Item
            name="targets"
            label={t('workbench.associateSelectClusters')}
            rules={[{ required: true }]}
          >
            <Select
              mode="multiple"
              options={clusterOptions}
              data-testid="associate-clusters-select"
            />
          </Form.Item>
        </Form>
      )}
    </Modal>
  );
}
