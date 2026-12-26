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
import { ApiError, apiRequest, buildUrl } from '@/api/client';
import type {
  ApiErrorPayload,
  CommitDTO,
  ConflictAction,
  ItemInfo,
  OpenAppNamespaceDTO,
  OpenItemDiffDTO,
  OpenNamespaceDTO,
  OpenNamespaceSyncDTO,
  OpenNamespaceUsageDTO,
  SearchResponseEntity,
} from '@/api/types';

// --- Public Namespace Associate & Inherit ---

export async function fetchPublicAppNamespaces(): Promise<OpenAppNamespaceDTO[]> {
  const res = await apiRequest<OpenAppNamespaceDTO[] | undefined>('/openapi/v1/appnamespaces');
  return res ?? [];
}

export function associatePublicNamespaces(
  entries: Array<{
    appId: string;
    env: string;
    clusterName: string;
    appNamespaceName: string;
  }>,
): Promise<void> {
  return apiRequest<void>('/openapi/v1/namespaces', {
    method: 'POST',
    body: entries,
  });
}

export async function fetchAssociatedPublicNamespace(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
}): Promise<OpenNamespaceDTO | null> {
  const { env, appId, clusterName, namespaceName } = params;
  const res = await apiRequest<OpenNamespaceDTO | undefined>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/associated-public-namespace`,
    { query: { extendInfo: true } },
  );
  return res ?? null;
}

// --- Config Diff & Sync ---

export async function fetchNamespacesMeta(
  env: string,
  appId: string,
  clusterName: string,
): Promise<OpenNamespaceDTO[]> {
  const res = await apiRequest<OpenNamespaceDTO[] | undefined>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces`,
    { query: { fillItemDetail: false, extendInfo: false } },
  );
  return res ?? [];
}

export function fetchSingleNamespace(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
}): Promise<OpenNamespaceDTO> {
  const { env, appId, clusterName, namespaceName } = params;
  return apiRequest<OpenNamespaceDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}`,
    { query: { fillItemDetail: true, extendInfo: true } },
  );
}

export function diffSyncItems(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  payload: OpenNamespaceSyncDTO;
}): Promise<OpenItemDiffDTO[]> {
  const { env, appId, clusterName, namespaceName, payload } = params;
  return apiRequest<OpenItemDiffDTO[]>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/items/diff`,
    { method: 'POST', body: payload },
  );
}

export function syncNamespaceItems(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  payload: OpenNamespaceSyncDTO;
}): Promise<void> {
  const { env, appId, clusterName, namespaceName, payload } = params;
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/items/synchronize`,
    { method: 'POST', body: payload },
  );
}

// --- Global Search ---

export function globalSearchItems(params: {
  key?: string;
  value?: string;
}): Promise<SearchResponseEntity<ItemInfo[]>> {
  return apiRequest<SearchResponseEntity<ItemInfo[]>>(
    '/openapi/v1/global-search/item-info/by-key-or-value',
    {
      query: {
        key: params.key ?? '',
        value: params.value ?? '',
      },
    },
  );
}

// --- Config Export & Import ---

async function downloadBinaryFile(url: string, fallbackFilename: string): Promise<string> {
  const response = await fetch(url, {
    credentials: 'same-origin',
  });

  if (!response.ok) {
    let payload: ApiErrorPayload | undefined;
    let message = response.statusText || `HTTP ${response.status}`;
    const raw = await response.text();
    if (raw) {
      try {
        payload = JSON.parse(raw) as ApiErrorPayload;
        if (payload?.message) message = payload.message;
      } catch {
        message = raw.slice(0, 300);
      }
    }
    throw new ApiError(message, response.status, payload);
  }

  const disposition = response.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';\n]+)["']?/i);
  const filename = match ? decodeURIComponent(match[1]) : fallbackFilename;

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  return filename;
}

export function exportEnvConfigsZip(envs: string[]): Promise<string> {
  const qs = new URLSearchParams({ envs: envs.join(',') }).toString();
  return downloadBinaryFile(
    `${buildUrl('/openapi/v1/configs/export')}?${qs}`,
    `apollo-configs-${envs.join('-')}.zip`,
  );
}

export function importEnvConfigsZip(params: {
  envs: string[];
  conflictAction: ConflictAction;
  file: File;
}): Promise<void> {
  const formData = new FormData();
  formData.append('file', params.file);
  return apiRequest<void>('/openapi/v1/configs/import', {
    method: 'POST',
    query: {
      envs: params.envs.join(','),
      conflictAction: params.conflictAction,
    },
    body: formData,
  });
}

export function exportAppClusterConfigsZip(params: {
  appId: string;
  env: string;
  clusterName: string;
}): Promise<string> {
  const { appId, env, clusterName } = params;
  return downloadBinaryFile(
    buildUrl(
      `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/export`,
    ),
    `${appId}+${env}+${clusterName}.zip`,
  );
}

export function importAppClusterConfigsZip(params: {
  appId: string;
  env: string;
  clusterName: string;
  conflictAction: ConflictAction;
  file: File;
}): Promise<void> {
  const { appId, env, clusterName, conflictAction, file } = params;
  const formData = new FormData();
  formData.append('file', file);
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/import`,
    {
      method: 'POST',
      query: { conflictAction },
      body: formData,
    },
  );
}

export function exportNamespaceItemsFile(params: {
  appId: string;
  env: string;
  clusterName: string;
  namespaceName: string;
  format?: string;
}): Promise<string> {
  const { appId, env, clusterName, namespaceName, format = 'properties' } = params;
  return downloadBinaryFile(
    buildUrl(
      `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/items/export`,
    ),
    `${namespaceName}.${format}`,
  );
}

export function importNamespaceItemsFile(params: {
  appId: string;
  env: string;
  clusterName: string;
  namespaceName: string;
  file: File;
}): Promise<void> {
  const { appId, env, clusterName, namespaceName, file } = params;
  const formData = new FormData();
  formData.append('file', file);
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/items/import`,
    {
      method: 'POST',
      body: formData,
    },
  );
}

// --- Namespace Commit (Change) History & Namespace Deletion ---

export async function fetchNamespaceCommits(params: {
  appId: string;
  env: string;
  clusterName: string;
  namespaceName: string;
  key?: string;
  page?: number;
  size?: number;
}): Promise<CommitDTO[]> {
  const { appId, env, clusterName, namespaceName, key, page = 0, size = 10 } = params;
  const res = await apiRequest<CommitDTO[] | undefined>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/commits`,
    {
      query: {
        key: key?.trim() || undefined,
        page,
        size,
      },
    },
  );
  return res ?? [];
}

export function deleteNamespaceInCluster(params: {
  appId: string;
  env: string;
  clusterName: string;
  namespaceName: string;
  operator: string;
}): Promise<void> {
  const { appId, env, clusterName, namespaceName, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}`,
    {
      method: 'DELETE',
      query: { operator: operator || 'portal-user' },
    },
  );
}

export async function fetchNamespaceClusterUsage(params: {
  appId: string;
  env: string;
  clusterName: string;
  namespaceName: string;
}): Promise<OpenNamespaceUsageDTO[]> {
  const { appId, env, clusterName, namespaceName } = params;
  const res = await apiRequest<OpenNamespaceUsageDTO[] | undefined>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/usage`,
  );
  return res ?? [];
}

export async function fetchAppNamespaceUsage(params: {
  appId: string;
  namespaceName: string;
}): Promise<OpenNamespaceUsageDTO[]> {
  const { appId, namespaceName } = params;
  const res = await apiRequest<OpenNamespaceUsageDTO[] | undefined>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/appnamespaces/${encodeURIComponent(namespaceName)}/usage`,
  );
  return res ?? [];
}

export function deleteAppNamespaceWide(params: {
  appId: string;
  namespaceName: string;
  operator: string;
}): Promise<void> {
  const { appId, namespaceName, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/appnamespaces/${encodeURIComponent(namespaceName)}`,
    {
      method: 'DELETE',
      query: { operator: operator || 'portal-user', recovery: false },
    },
  );
}
