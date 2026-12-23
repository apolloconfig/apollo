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
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { App as AntdApp, Empty, Form, Modal, Select, Tag } from 'antd';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  associatePublicNamespaces,
  fetchNamespacesMeta,
  fetchPublicAppNamespaces,
} from '@/api/phase2';
import type { OpenAppNamespaceDTO, OpenEnvClusterInfo, OpenNamespaceDTO } from '@/api/types';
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

const EMPTY_PUBLIC_NS: OpenAppNamespaceDTO[] = [];
const EMPTY_TARGETS: string[] = [];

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
  const queryClient = useQueryClient();
  const [form] = Form.useForm<AssociateFormValues>();
  const watchedTargets = Form.useWatch('targets', form) ?? EMPTY_TARGETS;

  const { data: publicNamespaces = EMPTY_PUBLIC_NS, isLoading } = useQuery({
    queryKey: ['public-appnamespaces'],
    queryFn: fetchPublicAppNamespaces,
    enabled: open,
  });

  const parsedTargets = useMemo(
    () =>
      watchedTargets
        .map((pair) => {
          const [env, clusterName] = pair.split('::');
          return env && clusterName ? { env, clusterName, key: pair } : null;
        })
        .filter((item): item is { env: string; clusterName: string; key: string } => Boolean(item)),
    [watchedTargets],
  );

  // Dynamically inspect namespaces in each currently selected target cluster instead of
  // relying on the originating cluster's `existingNamespaces` prop.
  const targetNamespaceQueries = useQueries({
    queries: parsedTargets.map((target) => ({
      queryKey: ['ns-meta', target.env, appId, target.clusterName],
      queryFn: () => fetchNamespacesMeta(target.env, appId, target.clusterName),
      enabled: open && Boolean(appId && target.env && target.clusterName),
    })),
  });

  const targetQueriesLoading = targetNamespaceQueries.some((q) => q.isPending || q.isFetching);
  const targetQueriesReady =
    parsedTargets.length > 0 && targetNamespaceQueries.every((q) => q.isSuccess);

  const fallbackOriginNames = useMemo(
    () => new Set(existingNamespaces.map((n) => n.namespaceName)),
    [existingNamespaces],
  );

  const availablePublicNamespaces = useMemo(() => {
    const candidates = publicNamespaces.filter((ns) => ns.isPublic && ns.appId !== appId);
    if (parsedTargets.length === 0) {
      return candidates;
    }
    if (!targetQueriesReady) {
      // While target cluster queries are loading, avoid hiding candidates from other clusters;
      // fall back to originating cluster names only when targeting the originating cluster alone.
      const onlyOriginSelected =
        parsedTargets.length === 1 &&
        parsedTargets[0].env === selectedEnv &&
        parsedTargets[0].clusterName === selectedCluster;
      return onlyOriginSelected
        ? candidates.filter((ns) => !fallbackOriginNames.has(ns.name))
        : candidates;
    }
    const targetSets = targetNamespaceQueries.map(
      (q) => new Set((q.data ?? []).map((n) => n.namespaceName)),
    );
    // Exclude a public namespace ONLY if it is already linked in EVERY selected target cluster.
    return candidates.filter((ns) => !targetSets.every((set) => set.has(ns.name)));
  }, [
    publicNamespaces,
    appId,
    parsedTargets,
    targetQueriesReady,
    targetNamespaceQueries,
    selectedEnv,
    selectedCluster,
    fallbackOriginNames,
  ]);

  // Clear any previously picked public namespace if changing targets makes it already linked everywhere.
  useEffect(() => {
    if (!open || !targetQueriesReady) return;
    const currentNs = form.getFieldValue('appNamespaceName') as string | undefined;
    if (currentNs && !availablePublicNamespaces.some((ns) => ns.name === currentNs)) {
      form.setFieldValue('appNamespaceName', undefined);
    }
  }, [open, targetQueriesReady, availablePublicNamespaces, form]);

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
      return { nsName: values.appNamespaceName, entries };
    },
    onSuccess: ({ nsName, entries }) => {
      message.success(t('workbench.associateSuccess'));
      for (const entry of entries) {
        void queryClient.invalidateQueries({
          queryKey: ['ns-meta', entry.env, appId, entry.clusterName],
        });
        void queryClient.invalidateQueries({
          queryKey: ['namespaces', entry.env, appId, entry.clusterName],
        });
      }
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
      okButtonProps={{
        disabled:
          isLoading ||
          targetQueriesLoading ||
          parsedTargets.length === 0 ||
          availablePublicNamespaces.length === 0,
      }}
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

        <Form.Item
          name="appNamespaceName"
          label={t('workbench.associateSelectNamespace')}
          rules={[{ required: true }]}
        >
          <Select
            loading={isLoading || targetQueriesLoading}
            showSearch
            optionFilterProp="searchLabel"
            placeholder={t('workbench.associateSelectPlaceholder')}
            data-testid="associate-ns-select"
            notFoundContent={
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('workbench.associateEmpty')}
              />
            }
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
      </Form>
    </Modal>
  );
}
