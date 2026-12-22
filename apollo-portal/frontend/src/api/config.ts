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
import { apiRequest, encodeBase64UrlKey } from '@/api/client';
import type {
  ConfigFormat,
  ItemType,
  OpenAppNamespaceDTO,
  OpenClusterDTO,
  OpenEnvClusterInfo,
  OpenItemDTO,
  OpenNamespaceDTO,
  OpenNamespaceLockDTO,
} from '@/api/types';

export function fetchEnvs(): Promise<string[]> {
  return apiRequest<string[]>('/openapi/v1/envs');
}

export function fetchEnvClusterInfo(appId: string): Promise<OpenEnvClusterInfo[]> {
  return apiRequest<OpenEnvClusterInfo[]>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/env-cluster-info`,
  );
}

export function fetchClusterReleaseStatus(
  appId: string,
): Promise<Record<string, Record<string, boolean>>> {
  return apiRequest<Record<string, Record<string, boolean>>>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/namespaces/releases/status`,
  );
}

export function createCluster(
  env: string,
  appId: string,
  payload: { name: string; appId: string; comment?: string },
): Promise<OpenClusterDTO> {
  return apiRequest<OpenClusterDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export function fetchNamespaces(
  env: string,
  appId: string,
  clusterName: string,
): Promise<OpenNamespaceDTO[]> {
  return apiRequest<OpenNamespaceDTO[]>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces`,
    {
      query: { fillItemDetail: true, extendInfo: true },
    },
  );
}

export function createAppNamespace(
  appId: string,
  payload: {
    appId: string;
    name: string;
    format: ConfigFormat;
    isPublic: boolean;
    appendNamespacePrefix: boolean;
    comment?: string;
  },
): Promise<OpenAppNamespaceDTO> {
  return apiRequest<OpenAppNamespaceDTO>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/appnamespaces`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export function fetchNamespaceLock(
  env: string,
  appId: string,
  clusterName: string,
  namespaceName: string,
): Promise<OpenNamespaceLockDTO | undefined> {
  return apiRequest<OpenNamespaceLockDTO | undefined>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/lock`,
  );
}

export function createItem(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  key: string;
  value: string;
  type: ItemType;
  comment?: string;
}): Promise<OpenItemDTO> {
  const { env, appId, clusterName, namespaceName, key, value, type, comment } = params;
  return apiRequest<OpenItemDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/items`,
    {
      method: 'POST',
      body: {
        key,
        value: value ?? '',
        type,
        comment: comment ?? '',
      },
    },
  );
}

export function updateItem(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  key: string;
  value: string;
  type: ItemType;
  comment?: string;
}): Promise<void> {
  const { env, appId, clusterName, namespaceName, key, value, type, comment } = params;
  const encodedKey = encodeBase64UrlKey(key);
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/encodedItems/${encodedKey}`,
    {
      method: 'PUT',
      query: { createIfNotExists: false },
      body: {
        key,
        value: value ?? '',
        type,
        comment: comment ?? '',
      },
    },
  );
}

export function deleteItem(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  key: string;
  operator: string;
}): Promise<void> {
  const { env, appId, clusterName, namespaceName, key, operator } = params;
  const encodedKey = encodeBase64UrlKey(key);
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/encodedItems/${encodedKey}`,
    {
      method: 'DELETE',
      query: { operator: operator || 'portal-user' },
    },
  );
}

export function saveNamespaceText(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  configText: string;
  format: ConfigFormat;
}): Promise<void> {
  const { env, appId, clusterName, namespaceName, configText, format } = params;
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/items`,
    {
      method: 'PUT',
      body: {
        configText,
        format,
      },
    },
  );
}

export function validateNamespaceSyntax(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  configText: string;
  format: ConfigFormat;
}): Promise<void> {
  const { env, appId, clusterName, namespaceName, configText, format } = params;
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/items/validation`,
    {
      method: 'POST',
      body: {
        configText,
        format,
      },
    },
  );
}

export function revokeNamespaceChanges(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
}): Promise<void> {
  const { env, appId, clusterName, namespaceName } = params;
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/items/revocation`,
    {
      method: 'POST',
      body: {},
    },
  );
}
