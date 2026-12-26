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
import { ApiError, apiRequest, resetSignInRedirectLatch } from '@/api/client';
import type { OpenUserInfoDTO, PageSettingDTO, PermissionResultDTO } from '@/api/types';

export function isForbiddenError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 401);
}

export async function fetchCurrentUser(): Promise<OpenUserInfoDTO> {
  const user = await apiRequest<OpenUserInfoDTO>('/openapi/v1/user');
  resetSignInRedirectLatch();
  return user;
}

export function searchUsers(keyword: string, limit = 20): Promise<OpenUserInfoDTO[]> {
  return apiRequest<OpenUserInfoDTO[]>('/openapi/v1/users', {
    query: { keyword, includeInactiveUsers: false, offset: 0, limit },
  });
}

export function fetchPageSettings(): Promise<PageSettingDTO> {
  return apiRequest<PageSettingDTO>('/openapi/v1/page-settings');
}

export function checkRootPermission(userId: string): Promise<PermissionResultDTO> {
  return apiRequest<PermissionResultDTO>('/openapi/v1/permissions/root', {
    query: { userId },
  });
}

export function checkCreateApplicationPermission(
  userId: string,
): Promise<{ hasCreateApplicationPermission: boolean }> {
  return apiRequest<{ hasCreateApplicationPermission: boolean }>(
    '/openapi/v1/system/roles/create-application',
    { query: { userId } },
  );
}

export function checkAppPermission(
  appId: string,
  permissionType: 'CreateNamespace' | 'CreateCluster' | 'AssignRole' | 'ManageAppMaster',
  userId: string,
): Promise<PermissionResultDTO> {
  return apiRequest<PermissionResultDTO>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/permissions/${encodeURIComponent(permissionType)}`,
    { query: { userId } },
  );
}

export async function resolveAppPermission(
  appId: string,
  permissionType: 'CreateNamespace' | 'CreateCluster' | 'AssignRole' | 'ManageAppMaster',
  userId: string,
): Promise<boolean> {
  try {
    const res = await checkAppPermission(appId, permissionType, userId);
    return Boolean(res?.hasPermission);
  } catch (err) {
    if (isForbiddenError(err)) {
      return false;
    }
    throw err;
  }
}

export async function checkNamespaceEffectivePermission(params: {
  appId: string;
  env: string;
  clusterName: string;
  namespaceName: string;
  userId: string;
  action: 'modify' | 'release';
}): Promise<boolean> {
  const { appId, env, clusterName, namespaceName, userId, action } = params;
  const nsPerm = action === 'modify' ? 'ModifyNamespace' : 'ReleaseNamespace';
  const clusterPerm =
    action === 'modify' ? 'ModifyNamespacesInCluster' : 'ReleaseNamespacesInCluster';

  const results = await Promise.allSettled([
    apiRequest<PermissionResultDTO>(
      `/openapi/v1/apps/${encodeURIComponent(appId)}/namespaces/${encodeURIComponent(namespaceName)}/permissions/${nsPerm}`,
      { query: { userId } },
    ),
    apiRequest<PermissionResultDTO>(
      `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/namespaces/${encodeURIComponent(namespaceName)}/permissions/${nsPerm}`,
      { query: { userId } },
    ),
    apiRequest<PermissionResultDTO>(
      `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/namespaces/permissions/${clusterPerm}`,
      { query: { userId } },
    ),
  ]);

  if (results.some((r) => r.status === 'fulfilled' && r.value?.hasPermission === true)) {
    return true;
  }

  const transientFailure = results.find(
    (r): r is PromiseRejectedResult => r.status === 'rejected' && !isForbiddenError(r.reason),
  );
  if (transientFailure) {
    throw transientFailure.reason;
  }

  return false;
}
