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
import { Alert, App as AntdApp, Button, Empty, Form, Modal, Select, Tag } from 'antd';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  associatePublicNamespaces,
  fetchNamespacesMeta,
  fetchPublicAppNamespaces,
} from '@/api/phase2';
import { invalidateAppTopology, queryKeys } from '@/api/queryKeys';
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
  const watchedNamespaceName = Form.useWatch('appNamespaceName', form) as string | undefined;

  const { data: publicNamespaces = EMPTY_PUBLIC_NS, isLoading } = useQuery({
    queryKey: queryKeys.publicAppNamespaces(),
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
      queryKey: queryKeys.nsMeta(target.env, appId, target.clusterName),
      queryFn: () => fetchNamespacesMeta(target.env, appId, target.clusterName),
      enabled: open && Boolean(appId && target.env && target.clusterName),
      staleTime: 0,
    })),
  });

  const targetQueriesLoading = targetNamespaceQueries.some((q) => q.isPending || q.isFetching);
  const failedTargets = useMemo(
    () => parsedTargets.filter((_, idx) => targetNamespaceQueries[idx]?.isError),
    [parsedTargets, targetNamespaceQueries],
  );
  const hasTargetReadError = failedTargets.length > 0;
  const targetQueriesReady =
    parsedTargets.length > 0 &&
    !hasTargetReadError &&
    targetNamespaceQueries.every((q) => q.isSuccess && !q.isFetching);

  const targetExistingSets = useMemo(() => {
    const map = new Map<string, Set<string>>();
    parsedTargets.forEach((target, idx) => {
      const q = targetNamespaceQueries[idx];
      if (q?.isSuccess) {
        map.set(target.key, new Set((q.data ?? []).map((n) => n.namespaceName)));
      }
    });
    return map;
  }, [parsedTargets, targetNamespaceQueries]);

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
    const targetSets = parsedTargets.map((t) => targetExistingSets.get(t.key) ?? new Set<string>());
    // Exclude a public namespace ONLY if it is already linked in EVERY selected target cluster.
    return candidates.filter((ns) => !targetSets.every((set) => set.has(ns.name)));
  }, [
    publicNamespaces,
    appId,
    parsedTargets,
    targetQueriesReady,
    targetExistingSets,
    selectedEnv,
    selectedCluster,
    fallbackOriginNames,
  ]);

  const { alreadyLinkedCount, missingTargetPairs } = useMemo(() => {
    if (!watchedNamespaceName || !targetQueriesReady) {
      return { alreadyLinkedCount: 0, missingTargetPairs: parsedTargets };
    }
    let linked = 0;
    const missing: typeof parsedTargets = [];
    for (const target of parsedTargets) {
      const existing = targetExistingSets.get(target.key);
      if (existing?.has(watchedNamespaceName)) {
        linked += 1;
      } else {
        missing.push(target);
      }
    }
    return { alreadyLinkedCount: linked, missingTargetPairs: missing };
  }, [watchedNamespaceName, targetQueriesReady, parsedTargets, targetExistingSets]);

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

  const invalidateTargetClusters = (targets: Array<{ env: string; clusterName: string }>) => {
    for (const entry of targets) {
      void invalidateAppTopology(queryClient, {
        appId,
        env: entry.env,
        clusterName: entry.clusterName,
      });
    }
  };

  const mutation = useMutation({
    mutationFn: async (values: AssociateFormValues) => {
      if (!targetQueriesReady || hasTargetReadError) {
        throw new Error(
          t('workbench.associateTargetReadError', {
            targets: failedTargets.map((x) => `${x.env} / ${x.clusterName}`).join(', '),
          }),
        );
      }
      const allTargets = values.targets
        .map((pair) => {
          const [env, clusterName] = pair.split('::');
          return env && clusterName ? { env, clusterName, key: pair } : null;
        })
        .filter((item): item is { env: string; clusterName: string; key: string } => Boolean(item));

      // Submit ONLY target clusters that do not already have this namespace linked.
      const missingEntries = allTargets
        .filter((t) => !targetExistingSets.get(t.key)?.has(values.appNamespaceName))
        .map((t) => ({
          appId,
          env: t.env,
          clusterName: t.clusterName,
          appNamespaceName: values.appNamespaceName,
        }));

      if (missingEntries.length > 0) {
        await associatePublicNamespaces(missingEntries);
      }
      return { nsName: values.appNamespaceName, allTargets };
    },
    onSuccess: ({ nsName, allTargets }) => {
      message.success(t('workbench.associateSuccess'));
      invalidateTargetClusters(allTargets);
      onClose();
      onAssociated(nsName);
    },
    onError: (err: Error, values) => {
      // Refresh target cluster namespace state before any retry so partial writes are reflected.
      const allTargets = values.targets
        .map((pair) => {
          const [env, clusterName] = pair.split('::');
          return env && clusterName ? { env, clusterName } : null;
        })
        .filter((item): item is { env: string; clusterName: string } => Boolean(item));
      invalidateTargetClusters(allTargets);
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
          hasTargetReadError ||
          !targetQueriesReady ||
          parsedTargets.length === 0 ||
          availablePublicNamespaces.length === 0 ||
          (Boolean(watchedNamespaceName) && missingTargetPairs.length === 0),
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

        {hasTargetReadError && (
          <Alert
            type="error"
            showIcon
            className="mb-3"
            data-testid="associate-target-read-error"
            title={t('workbench.associateTargetReadError', {
              targets: failedTargets.map((x) => `${x.env} / ${x.clusterName}`).join(', '),
            })}
            action={
              <Button
                size="small"
                data-testid="associate-target-retry-btn"
                onClick={() => {
                  for (const q of targetNamespaceQueries) {
                    if (q.isError) void q.refetch();
                  }
                }}
              >
                {t('errors.retryBtn')}
              </Button>
            }
          />
        )}

        {alreadyLinkedCount > 0 && missingTargetPairs.length > 0 && !hasTargetReadError && (
          <Alert
            type="info"
            showIcon
            data-testid="associate-partial-linked-note"
            title={t('workbench.associatePartialLinkedHint', {
              linked: alreadyLinkedCount,
              remaining: missingTargetPairs.length,
            })}
          />
        )}
      </Form>
    </Modal>
  );
}
