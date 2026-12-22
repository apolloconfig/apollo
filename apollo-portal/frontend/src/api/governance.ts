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
import { apiRequest } from '@/api/client';
import type { OpenAppNamespaceDTO, OpenUserInfoDTO } from '@/api/types';

export interface OpenMissEnvDTO {
  code: number;
  message: string;
}

export interface OpenAppUpdatePayload {
  appId: string;
  name: string;
  orgId: string;
  orgName: string;
  ownerName: string;
  ownerEmail?: string;
}

export interface OpenAppRoleUserDTO {
  appId: string;
  masterUsers: OpenUserInfoDTO[];
}

export interface OpenNamespaceRoleUserDTO {
  appId: string;
  namespaceName: string;
  modifyRoleUsers: OpenUserInfoDTO[];
  releaseRoleUsers: OpenUserInfoDTO[];
}

export interface OpenEnvNamespaceRoleUserDTO {
  appId: string;
  env: string;
  namespaceName: string;
  modifyRoleUsers: OpenUserInfoDTO[];
  releaseRoleUsers: OpenUserInfoDTO[];
}

export interface OpenClusterNamespaceRoleUserDTO {
  appId: string;
  env: string;
  cluster: string;
  modifyRoleUsers: OpenUserInfoDTO[];
  releaseRoleUsers: OpenUserInfoDTO[];
}

export type NamespaceRoleType = 'ModifyNamespace' | 'ReleaseNamespace';
export type ClusterRoleType = 'ModifyNamespacesInCluster' | 'ReleaseNamespacesInCluster';

export interface ManageAppMasterEnabledDTO {
  isManageAppMasterPermissionEnabled: boolean;
}

export type AccessKeyMode = 0 | 1;

export interface OpenAccessKeyDTO {
  id: number;
  appId: string;
  secret: string;
  mode: AccessKeyMode;
  enabled: boolean;
  dataChangeCreatedBy: string;
  dataChangeCreatedByDisplayName?: string;
  dataChangeCreatedTime: string;
  dataChangeLastModifiedBy: string;
  dataChangeLastModifiedByDisplayName?: string;
  dataChangeLastModifiedTime: string;
}

// --- App Settings & Missing Environments ---

export function updateApp(
  appId: string,
  payload: OpenAppUpdatePayload,
  operator?: string,
): Promise<void> {
  return apiRequest<void>(`/openapi/v1/apps/${encodeURIComponent(appId)}`, {
    method: 'PUT',
    query: operator ? { operator } : undefined,
    body: payload,
  });
}

export function fetchMissEnvs(appId: string): Promise<OpenMissEnvDTO[]> {
  return apiRequest<OpenMissEnvDTO[]>(`/openapi/v1/apps/${encodeURIComponent(appId)}/miss-envs`);
}

export function createAppInEnv(
  env: string,
  payload: OpenAppUpdatePayload,
  operator?: string,
): Promise<void> {
  return apiRequest<void>(`/openapi/v1/apps/envs/${encodeURIComponent(env)}`, {
    method: 'POST',
    query: operator ? { operator } : undefined,
    body: payload,
  });
}

export function fetchAppNamespaces(appId: string): Promise<OpenAppNamespaceDTO[]> {
  return apiRequest<OpenAppNamespaceDTO[]>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/appnamespaces`,
  );
}

export function fetchMissingNamespaces(
  appId: string,
  env: string,
  clusterName: string,
): Promise<string[]> {
  return apiRequest<string[]>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/missing-namespaces`,
  );
}

export function createMissingNamespaces(
  appId: string,
  env: string,
  clusterName: string,
): Promise<void> {
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/missing-namespaces`,
    {
      method: 'POST',
      body: {},
    },
  );
}

// --- User Search (1+ char debounced selector) ---

export function searchGovernanceUsers(keyword: string, limit = 50): Promise<OpenUserInfoDTO[]> {
  return apiRequest<OpenUserInfoDTO[]>('/openapi/v1/users', {
    query: { keyword, limit },
  });
}

// --- App Master & Role Permissions ---

export function fetchManageAppMasterEnabled(): Promise<ManageAppMasterEnabledDTO> {
  return apiRequest<ManageAppMasterEnabledDTO>('/openapi/v1/system/role/manage-app-master');
}

export function fetchAppRoleUsers(appId: string): Promise<OpenAppRoleUserDTO> {
  return apiRequest<OpenAppRoleUserDTO>(`/openapi/v1/apps/${encodeURIComponent(appId)}/role-users`);
}

export function assignAppMaster(appId: string, userId: string, operator: string): Promise<void> {
  return apiRequest<void>(`/openapi/v1/apps/${encodeURIComponent(appId)}/roles/Master`, {
    method: 'POST',
    query: { userId, operator },
    body: '',
  });
}

export function removeAppMaster(appId: string, userId: string, operator: string): Promise<void> {
  return apiRequest<void>(`/openapi/v1/apps/${encodeURIComponent(appId)}/roles/Master`, {
    method: 'DELETE',
    query: { userId, operator },
  });
}

// --- Namespace (Global) Permissions ---

export function initNamespaceRoles(
  appId: string,
  namespaceName: string,
  operator: string,
): Promise<void> {
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/namespaces/${encodeURIComponent(namespaceName)}/permission-init`,
    {
      method: 'POST',
      query: { operator },
      body: {},
    },
  );
}

export function fetchNamespaceRoleUsers(
  appId: string,
  namespaceName: string,
): Promise<OpenNamespaceRoleUserDTO> {
  return apiRequest<OpenNamespaceRoleUserDTO>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/namespaces/${encodeURIComponent(namespaceName)}/role-users`,
  );
}

export function assignNamespaceRole(params: {
  appId: string;
  namespaceName: string;
  roleType: NamespaceRoleType;
  userId: string;
  operator: string;
}): Promise<void> {
  const { appId, namespaceName, roleType, userId, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/namespaces/${encodeURIComponent(namespaceName)}/roles/${encodeURIComponent(roleType)}`,
    {
      method: 'POST',
      query: { userId, operator },
      body: {},
    },
  );
}

export function removeNamespaceRole(params: {
  appId: string;
  namespaceName: string;
  roleType: NamespaceRoleType;
  userId: string;
  operator: string;
}): Promise<void> {
  const { appId, namespaceName, roleType, userId, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/namespaces/${encodeURIComponent(namespaceName)}/roles/${encodeURIComponent(roleType)}`,
    {
      method: 'DELETE',
      query: { userId, operator },
    },
  );
}

// --- Namespace (Env-scoped) Permissions ---

export function fetchEnvNamespaceRoleUsers(
  appId: string,
  env: string,
  namespaceName: string,
): Promise<OpenEnvNamespaceRoleUserDTO> {
  return apiRequest<OpenEnvNamespaceRoleUserDTO>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/namespaces/${encodeURIComponent(namespaceName)}/role-users`,
  );
}

export function assignEnvNamespaceRole(params: {
  appId: string;
  env: string;
  namespaceName: string;
  roleType: NamespaceRoleType;
  userId: string;
  operator: string;
}): Promise<void> {
  const { appId, env, namespaceName, roleType, userId, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/namespaces/${encodeURIComponent(namespaceName)}/roles/${encodeURIComponent(roleType)}`,
    {
      method: 'POST',
      query: { userId, operator },
      body: {},
    },
  );
}

export function removeEnvNamespaceRole(params: {
  appId: string;
  env: string;
  namespaceName: string;
  roleType: NamespaceRoleType;
  userId: string;
  operator: string;
}): Promise<void> {
  const { appId, env, namespaceName, roleType, userId, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/namespaces/${encodeURIComponent(namespaceName)}/roles/${encodeURIComponent(roleType)}`,
    {
      method: 'DELETE',
      query: { userId, operator },
    },
  );
}

// --- Cluster-scoped Permissions ---

export function initClusterRoles(
  appId: string,
  env: string,
  clusterName: string,
  operator: string,
): Promise<void> {
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/namespaces/permission-init`,
    {
      method: 'POST',
      query: { operator },
      body: {},
    },
  );
}

export function fetchClusterRoleUsers(
  appId: string,
  env: string,
  clusterName: string,
): Promise<OpenClusterNamespaceRoleUserDTO> {
  return apiRequest<OpenClusterNamespaceRoleUserDTO>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/namespaces/role-users`,
  );
}

export function assignClusterRole(params: {
  appId: string;
  env: string;
  clusterName: string;
  roleType: ClusterRoleType;
  userId: string;
  operator: string;
}): Promise<void> {
  const { appId, env, clusterName, roleType, userId, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/roles/${encodeURIComponent(roleType)}`,
    {
      method: 'POST',
      query: { userId, operator },
      body: {},
    },
  );
}

export function removeClusterRole(params: {
  appId: string;
  env: string;
  clusterName: string;
  roleType: ClusterRoleType;
  userId: string;
  operator: string;
}): Promise<void> {
  const { appId, env, clusterName, roleType, userId, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/roles/${encodeURIComponent(roleType)}`,
    {
      method: 'DELETE',
      query: { userId, operator },
    },
  );
}

// --- AccessKey Management ---

export function fetchAccessKeys(appId: string, env: string): Promise<OpenAccessKeyDTO[]> {
  return apiRequest<OpenAccessKeyDTO[]>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/accesskeys`,
  );
}

export function createAccessKey(
  appId: string,
  env: string,
  operator: string,
): Promise<OpenAccessKeyDTO> {
  return apiRequest<OpenAccessKeyDTO>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/accesskeys`,
    {
      method: 'POST',
      query: { operator },
      body: {},
    },
  );
}

export function enableAccessKey(params: {
  appId: string;
  env: string;
  accessKeyId: number;
  mode: AccessKeyMode;
  operator: string;
}): Promise<void> {
  const { appId, env, accessKeyId, mode, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/accesskeys/${accessKeyId}/activation`,
    {
      method: 'PUT',
      query: { mode, operator },
      body: {},
    },
  );
}

export function disableAccessKey(params: {
  appId: string;
  env: string;
  accessKeyId: number;
  operator: string;
}): Promise<void> {
  const { appId, env, accessKeyId, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/accesskeys/${accessKeyId}/deactivation`,
    {
      method: 'PUT',
      query: { operator },
      body: {},
    },
  );
}

export function deleteAccessKey(params: {
  appId: string;
  env: string;
  accessKeyId: number;
  operator: string;
}): Promise<void> {
  const { appId, env, accessKeyId, operator } = params;
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/accesskeys/${accessKeyId}`,
    {
      method: 'DELETE',
      query: { operator },
    },
  );
}
