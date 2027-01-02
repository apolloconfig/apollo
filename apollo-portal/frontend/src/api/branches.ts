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
import type { OpenGrayReleaseRuleDTO, OpenNamespaceDTO, OpenReleaseDTO } from '@/api/types';

export async function fetchBranch(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
}): Promise<OpenNamespaceDTO | null> {
  const { env, appId, clusterName, namespaceName } = params;
  const res = await apiRequest<OpenNamespaceDTO | undefined>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/branches`,
    { query: { extendInfo: true } },
  );
  return res?.clusterName ? res : null;
}

export function createBranch(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
}): Promise<OpenNamespaceDTO> {
  const { env, appId, clusterName, namespaceName } = params;
  return apiRequest<OpenNamespaceDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/branches`,
    { method: 'POST', body: {} },
  );
}

export function deleteBranch(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  branchName: string;
}): Promise<void> {
  const { env, appId, clusterName, namespaceName, branchName } = params;
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/branches/${encodeURIComponent(branchName)}`,
    { method: 'DELETE' },
  );
}

export async function fetchGrayRules(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  branchName: string;
}): Promise<OpenGrayReleaseRuleDTO | null> {
  const { env, appId, clusterName, namespaceName, branchName } = params;
  const res = await apiRequest<OpenGrayReleaseRuleDTO | undefined>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/branches/${encodeURIComponent(branchName)}/rules`,
  );
  return res ?? null;
}

export function updateGrayRules(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  branchName: string;
  rules: OpenGrayReleaseRuleDTO;
}): Promise<void> {
  const { env, appId, clusterName, namespaceName, branchName, rules } = params;
  return apiRequest<void>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/branches/${encodeURIComponent(branchName)}/rules`,
    { method: 'PUT', body: rules },
  );
}

export function publishGrayRelease(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  branchName: string;
  releaseTitle: string;
  releaseComment?: string;
  isEmergencyPublish?: boolean;
  grayDelKeys?: string[];
}): Promise<OpenReleaseDTO> {
  const {
    env,
    appId,
    clusterName,
    namespaceName,
    branchName,
    releaseTitle,
    releaseComment,
    isEmergencyPublish,
    grayDelKeys,
  } = params;
  const hasGrayDelKeys = Boolean(grayDelKeys && grayDelKeys.length > 0);
  const endpoint = hasGrayDelKeys ? 'gray-del-releases' : 'releases';
  return apiRequest<OpenReleaseDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/branches/${encodeURIComponent(branchName)}/${endpoint}`,
    {
      method: 'POST',
      body: {
        releaseTitle,
        releaseComment: releaseComment ?? '',
        isEmergencyPublish: Boolean(isEmergencyPublish),
        ...(hasGrayDelKeys ? { grayDelKeys } : {}),
      },
    },
  );
}

export function mergeBranchToMaster(params: {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  branchName: string;
  deleteBranch: boolean;
  releaseTitle: string;
  releaseComment?: string;
  isEmergencyPublish?: boolean;
}): Promise<OpenReleaseDTO> {
  const {
    env,
    appId,
    clusterName,
    namespaceName,
    branchName,
    deleteBranch: shouldDelete,
    releaseTitle,
    releaseComment,
    isEmergencyPublish,
  } = params;
  return apiRequest<OpenReleaseDTO>(
    `/openapi/v1/envs/${encodeURIComponent(env)}/apps/${encodeURIComponent(appId)}/clusters/${encodeURIComponent(clusterName)}/namespaces/${encodeURIComponent(namespaceName)}/branches/${encodeURIComponent(branchName)}/merge`,
    {
      method: 'POST',
      query: { deleteBranch: shouldDelete },
      body: {
        releaseTitle,
        releaseComment: releaseComment ?? '',
        isEmergencyPublish: Boolean(isEmergencyPublish),
      },
    },
  );
}
