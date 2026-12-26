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
import { ApiError, apiRequest } from '@/api/client';
import type { OpenAppDTO, OpenAppNamespaceDTO, OpenClusterDTO, OpenUserInfoDTO } from '@/api/types';

// --- Types ---

export interface OpenUserDTO {
  username: string;
  userDisplayName?: string;
  password?: string;
  email?: string;
  enabled: 0 | 1;
}

export interface ManageAppMasterLimitDTO {
  isManageAppMasterPermissionEnabled: boolean;
}

export interface AppRoleUsersDTO {
  appId: string;
  masterUsers: OpenUserInfoDTO[];
}

export interface ServerConfigDTO {
  id?: number;
  key: string;
  value: string;
  comment?: string;
  cluster?: string;
  dataChangeCreatedBy?: string;
  dataChangeLastModifiedBy?: string;
  dataChangeCreatedTime?: string;
  dataChangeLastModifiedTime?: string;
}

export interface UpsertPortalDBConfigPayload {
  key: string;
  value: string;
  comment?: string;
}

export interface UpsertConfigDBConfigPayload {
  key: string;
  value: string;
  cluster: string;
  comment?: string;
}

export type AppNamespaceEnvDeletionStatus =
  'REMAINING' | 'ABSENT' | 'UNREACHABLE' | 'SKIPPED' | string;

export interface AppNamespaceDeletionCheckEnvDTO {
  env: string;
  status: AppNamespaceEnvDeletionStatus;
  message?: string;
}

export interface AppNamespaceDeletionCheckDTO {
  appId: string;
  namespaceName: string;
  existsInPortal: boolean;
  environments: AppNamespaceDeletionCheckEnvDTO[];
}

export interface ServiceDTO {
  appName: string;
  instanceId: string;
  homepageUrl: string;
}

export interface EnvironmentInfoDTO {
  env: string;
  active: boolean;
  metaServerAddress: string;
  configServices?: ServiceDTO[];
  adminServices?: ServiceDTO[];
  errorMessage?: string;
}

export interface SystemInfoDTO {
  version?: string;
  environments: EnvironmentInfoDTO[];
}

export interface ServiceHealthDTO {
  status?: {
    code?: string;
    description?: string;
  };
  details?: Record<string, unknown>;
}

/**
 * Detects backend `UnsupportedOperationException` thrown when Portal runs under
 * external authentication modes (LDAP / OIDC / Spring Security non-DB profile).
 */
export function isUnsupportedUserOperationError(error: unknown): boolean {
  if (error instanceof ApiError) {
    const msg = (error.message ?? '').toLowerCase();
    const exc = (error.payload?.exception ?? '').toLowerCase();
    const payloadMsg = (error.payload?.message ?? '').toLowerCase();
    return (
      msg.includes('unsupported') ||
      payloadMsg.includes('unsupported') ||
      exc.includes('unsupportedoperationexception')
    );
  }
  if (error instanceof Error) {
    return error.message.toLowerCase().includes('unsupported');
  }
  return false;
}

// --- 6.1 User Management ---

export function listLocalUsers(params?: {
  keyword?: string;
  includeInactiveUsers?: boolean;
  offset?: number;
  limit?: number;
}): Promise<OpenUserInfoDTO[]> {
  return apiRequest<OpenUserInfoDTO[]>('/openapi/v1/users', {
    query: {
      keyword: params?.keyword ?? '',
      includeInactiveUsers: params?.includeInactiveUsers ?? true,
      offset: params?.offset ?? 0,
      limit: params?.limit ?? 1000,
    },
  });
}

export function createOrUpdateLocalUser(isCreate: boolean, payload: OpenUserDTO): Promise<void> {
  return apiRequest<void>('/openapi/v1/users', {
    method: 'POST',
    query: { isCreate },
    body: payload,
  });
}

export function changeLocalUserEnabled(payload: Omit<OpenUserDTO, 'password'>): Promise<void> {
  return apiRequest<void>('/openapi/v1/users/enabled', {
    method: 'PUT',
    body: payload,
  });
}

// --- 6.2 System Roles Management ---

export function fetchCreateApplicationRoleUsers(): Promise<string[]> {
  return apiRequest<string[]>('/openapi/v1/system/roles/create-application/role-users');
}

export function grantCreateApplicationRole(userIds: string[], operator: string): Promise<void> {
  return apiRequest<void>('/openapi/v1/system/roles/create-application', {
    method: 'POST',
    query: { operator },
    body: userIds,
  });
}

export function revokeCreateApplicationRole(userId: string, operator: string): Promise<void> {
  return apiRequest<void>('/openapi/v1/system/roles/create-application', {
    method: 'DELETE',
    query: { userId, operator },
  });
}

export function fetchManageAppMasterLimitStatus(): Promise<ManageAppMasterLimitDTO> {
  return apiRequest<ManageAppMasterLimitDTO>('/openapi/v1/system/role/manage-app-master');
}

export function fetchAppRoleUsers(appId: string): Promise<AppRoleUsersDTO> {
  return apiRequest<AppRoleUsersDTO>(`/openapi/v1/apps/${encodeURIComponent(appId)}/role-users`);
}

export function allowAppMasterManageRole(
  appId: string,
  userId: string,
  operator: string,
): Promise<void> {
  return apiRequest<void>(`/openapi/v1/apps/${encodeURIComponent(appId)}/roles/master`, {
    method: 'POST',
    query: { userId, operator },
    body: {},
  });
}

export function forbidAppMasterManageRole(
  appId: string,
  userId: string,
  operator: string,
): Promise<void> {
  return apiRequest<void>(`/openapi/v1/apps/${encodeURIComponent(appId)}/roles/master`, {
    method: 'DELETE',
    query: { userId, operator },
  });
}

// --- 6.3 Server Config Management (PortalDB & ConfigDB) ---

export function fetchPortalDBConfigs(): Promise<ServerConfigDTO[]> {
  return apiRequest<ServerConfigDTO[]>('/openapi/v1/server/portal-db/config/find-all-config');
}

export function upsertPortalDBConfig(
  payload: UpsertPortalDBConfigPayload,
): Promise<ServerConfigDTO> {
  return apiRequest<ServerConfigDTO>('/openapi/v1/server/portal-db/config', {
    method: 'POST',
    body: payload,
  });
}

export function deletePortalDBConfig(key: string): Promise<void> {
  return apiRequest<void>('/openapi/v1/server/portal-db/config', {
    method: 'DELETE',
    query: { key },
  });
}

export function fetchConfigDBConfigs(env: string): Promise<ServerConfigDTO[]> {
  return apiRequest<ServerConfigDTO[]>(
    `/openapi/v1/server/envs/${encodeURIComponent(env)}/config-db/config/find-all-config`,
  );
}

export function upsertConfigDBConfig(
  env: string,
  payload: UpsertConfigDBConfigPayload,
): Promise<ServerConfigDTO> {
  return apiRequest<ServerConfigDTO>(
    `/openapi/v1/server/envs/${encodeURIComponent(env)}/config-db/config`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export function deleteConfigDBConfig(env: string, key: string, cluster: string): Promise<void> {
  return apiRequest<void>(`/openapi/v1/server/envs/${encodeURIComponent(env)}/config-db/config`, {
    method: 'DELETE',
    query: { key, cluster },
  });
}

// --- 6.4 Delete App / Cluster / AppNamespace ---

export function lookupAppForDelete(appId: string): Promise<OpenAppDTO> {
  return apiRequest<OpenAppDTO>(`/openapi/v1/apps/${encodeURIComponent(appId)}`);
}

export function deleteAppResource(appId: string, operator: string): Promise<void> {
  return apiRequest<void>(`/openapi/v1/apps/${encodeURIComponent(appId)}`, {
    method: 'DELETE',
    query: { operator },
  });
}

export function lookupClusterForDelete(
  env: string,
  appId: string,
  clusterName: string,
): Promise<OpenClusterDTO> {
  return apiRequest<OpenClusterDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}`,
  );
}

export function deleteClusterResource(
  env: string,
  appId: string,
  clusterName: string,
  operator: string,
): Promise<void> {
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}`,
    {
      method: 'DELETE',
      query: { operator },
    },
  );
}

export function lookupAppNamespaceForDelete(
  appId: string,
  namespaceName: string,
): Promise<OpenAppNamespaceDTO> {
  return apiRequest<OpenAppNamespaceDTO>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/appnamespaces/${encodeURIComponent(namespaceName)}`,
  );
}

export function checkAppNamespaceDeletion(
  appId: string,
  namespaceName: string,
): Promise<AppNamespaceDeletionCheckDTO> {
  return apiRequest<AppNamespaceDeletionCheckDTO>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/appnamespaces/${encodeURIComponent(namespaceName)}/deletion-check`,
  );
}

export function deleteAppNamespaceResource(
  appId: string,
  namespaceName: string,
  operator: string,
  recovery = false,
): Promise<void> {
  return apiRequest<void>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/appnamespaces/${encodeURIComponent(namespaceName)}`,
    {
      method: 'DELETE',
      query: recovery ? { operator, recovery: true } : { operator },
    },
  );
}

// --- 6.5 System Info & Health Check ---

export function fetchSystemInfo(): Promise<SystemInfoDTO> {
  return apiRequest<SystemInfoDTO>('/openapi/v1/system-info');
}

export function checkInstanceHealth(instanceId: string): Promise<ServiceHealthDTO> {
  return apiRequest<ServiceHealthDTO>('/openapi/v1/system-info/health', {
    query: { instanceId },
  });
}
