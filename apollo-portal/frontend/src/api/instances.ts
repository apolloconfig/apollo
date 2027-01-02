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
import type { OpenInstanceDTO, OpenInstancePageDTO } from '@/api/types';

export function fetchNamespaceInstanceCount(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
}): Promise<number> {
  const { env, appId, clusterName, namespaceName } = params;
  return apiRequest<number>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/instances`,
  );
}

export function fetchInstancesByRelease(params: {
  env: string;
  releaseId: number;
  page?: number;
  size?: number;
}): Promise<OpenInstancePageDTO> {
  const { env, releaseId, page = 0, size = 20 } = params;
  return apiRequest<OpenInstancePageDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/instances/by-release`,
    {
      query: { releaseId, page, size },
    },
  );
}

export function fetchInstancesByNamespace(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  instanceAppId?: string;
  page?: number;
  size?: number;
}): Promise<OpenInstancePageDTO> {
  const { env, appId, clusterName, namespaceName, instanceAppId, page = 0, size = 20 } = params;
  return apiRequest<OpenInstancePageDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/instances/by-namespace`,
    {
      query: {
        appId,
        clusterName,
        namespaceName,
        instanceAppId: instanceAppId || undefined,
        page,
        size,
      },
    },
  );
}

/**
 * Fetches client instances using releases NOT in `releaseIds` (outdated / stale clients).
 * Backend requires a non-empty `releaseIds` list and returns a plain OpenInstanceDTO array.
 */
export async function fetchInstancesNotInReleases(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  releaseIds: number[];
}): Promise<OpenInstanceDTO[]> {
  const { env, appId, clusterName, namespaceName, releaseIds } = params;
  if (releaseIds.length === 0) return [];
  const res = await apiRequest<OpenInstanceDTO[] | undefined>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/instances/by-namespace-and-releases-not-in`,
    {
      query: {
        appId,
        clusterName,
        namespaceName,
        releaseIds: releaseIds.join(','),
      },
    },
  );
  return res ?? [];
}
