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
import type { OpenReleaseDiffDTO, OpenReleaseDTO, ReleaseHistoryBO } from '@/api/types';

export function publishRelease(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  releaseTitle: string;
  releaseComment?: string;
  isEmergencyPublish?: boolean;
}): Promise<OpenReleaseDTO> {
  const {
    env,
    appId,
    clusterName,
    namespaceName,
    releaseTitle,
    releaseComment,
    isEmergencyPublish,
  } = params;
  return apiRequest<OpenReleaseDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/releases`,
    {
      method: 'POST',
      body: {
        releaseTitle,
        releaseComment: releaseComment ?? '',
        isEmergencyPublish: Boolean(isEmergencyPublish),
      },
    },
  );
}

export function fetchActiveReleases(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  page?: number;
  size?: number;
}): Promise<OpenReleaseDTO[]> {
  const { env, appId, clusterName, namespaceName, page = 0, size = 5 } = params;
  return apiRequest<OpenReleaseDTO[]>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/releases/active`,
    { query: { page, size } },
  );
}

export function fetchReleaseById(env: string, releaseId: number): Promise<OpenReleaseDTO> {
  return apiRequest<OpenReleaseDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/releases/${releaseId}`,
  );
}

export function compareReleases(
  env: string,
  baseReleaseId: number,
  toCompareReleaseId: number,
): Promise<OpenReleaseDiffDTO> {
  return apiRequest<OpenReleaseDiffDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/releases/comparison`,
    {
      query: { baseReleaseId, toCompareReleaseId },
    },
  );
}

export function fetchReleaseHistories(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  page?: number;
  size?: number;
}): Promise<ReleaseHistoryBO[]> {
  const { env, appId, clusterName, namespaceName, page = 0, size = 20 } = params;
  return apiRequest<ReleaseHistoryBO[]>(
    `/openapi/v1/apps/${encodeURIComponent(appId)}/envs/${encodeURIComponent(env)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/releases/histories`,
    {
      query: { page, size },
    },
  );
}

export function rollbackRelease(params: {
  env: string;
  currentActiveReleaseId: number;
  toReleaseId?: number;
}): Promise<void> {
  const { env, currentActiveReleaseId, toReleaseId } = params;
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/releases/${currentActiveReleaseId}/rollback`,
    {
      method: 'PUT',
      query: toReleaseId ? { toReleaseId } : undefined,
      body: {},
    },
  );
}
