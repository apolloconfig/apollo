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
import type { Dayjs } from 'dayjs';
import { apiRequest } from '@/api/client';

// ============================================================================
// Section 3: OpenAPI Consumers & Consumer Roles
// ============================================================================

export interface ConsumerInfo {
  consumerId: number;
  appId: string;
  name: string;
  orgId: string;
  orgName: string;
  ownerName: string;
  ownerEmail?: string;
  token?: string;
  allowCreateApplication: boolean;
  allowManageUsers: boolean;
  rateLimit?: number | null;
}

export interface ConsumerToken {
  id: number;
  consumerId: number;
  token: string;
  rateLimit?: number;
  expires?: string;
  dataChangeCreatedBy?: string;
  dataChangeCreatedTime?: string;
  dataChangeLastModifiedBy?: string;
  dataChangeLastModifiedTime?: string;
}

export interface ConsumerCreateRequestVO {
  appId: string;
  name: string;
  orgId: string;
  orgName: string;
  ownerName: string;
  allowCreateApplication: boolean;
  allowManageUsers: boolean;
  rateLimitEnabled: boolean;
  rateLimit: number;
}

export type ConsumerRoleType = 'AppRole' | 'NamespaceRole';

export interface OpenConsumerRoleDTO {
  type: ConsumerRoleType | string;
  appId: string;
  namespaceName?: string | null;
  env?: string | null;
}

export interface ConsumerRole {
  id?: number;
  consumerId: number;
  roleId: number;
}

export function fetchConsumers(page = 0, size = 100): Promise<ConsumerInfo[]> {
  return apiRequest<ConsumerInfo[]>('/openapi/v1/consumers', {
    query: { page, size },
  });
}

export function createConsumer(
  payload: ConsumerCreateRequestVO,
  expires?: string,
): Promise<ConsumerInfo> {
  return apiRequest<ConsumerInfo>('/openapi/v1/consumers', {
    method: 'POST',
    query: expires ? { expires } : undefined,
    body: payload,
  });
}

export function fetchConsumerTokenByAppId(appId: string): Promise<ConsumerToken | null> {
  return apiRequest<ConsumerToken | null>('/openapi/v1/consumer-tokens/by-appId', {
    query: { appId },
  });
}

export function assignConsumerRole(
  token: string,
  params: {
    type: ConsumerRoleType;
    appId: string;
    namespaceName?: string;
    envs?: string[];
  },
): Promise<ConsumerRole[]> {
  const query: Record<string, string | undefined> = {
    type: params.type,
  };
  if (params.type === 'NamespaceRole' && params.envs && params.envs.length > 0) {
    query.envs = params.envs.join(',');
  }

  const body: { appId: string; namespaceName?: string } = {
    appId: params.appId,
  };
  if (params.type === 'NamespaceRole' && params.namespaceName) {
    body.namespaceName = params.namespaceName;
  }

  return apiRequest<ConsumerRole[]>(
    `/openapi/v1/consumers/${encodeURIComponent(token)}/assign-role`,
    {
      method: 'POST',
      query,
      body,
    },
  );
}

export function fetchConsumerRoles(consumerId: number): Promise<OpenConsumerRoleDTO[]> {
  return apiRequest<OpenConsumerRoleDTO[]>(`/openapi/v1/consumers/${consumerId}/roles`);
}

export function revokeConsumerRole(
  consumerId: number,
  params: {
    type: ConsumerRoleType | string;
    appId: string;
    namespaceName?: string | null;
    env?: string | null;
  },
): Promise<void> {
  const query: Record<string, string | undefined> = {
    type: params.type,
    appId: params.appId,
  };
  if (params.type === 'NamespaceRole') {
    if (params.namespaceName) {
      query.namespaceName = params.namespaceName;
    }
    if (params.env) {
      query.env = params.env;
    }
  }
  return apiRequest<void>(`/openapi/v1/consumers/${consumerId}/roles`, {
    method: 'DELETE',
    query,
  });
}

export function deleteConsumerByAppId(appId: string): Promise<void> {
  return apiRequest<void>('/openapi/v1/consumers/by-appId', {
    method: 'DELETE',
    query: { appId },
  });
}

// ============================================================================
// Section 4: User Personal Access Tokens & Admin Token Management
// ============================================================================

export interface OpenUserTokenNamespaceScope {
  appId: string;
  env: string;
  clusterName: string;
  namespaceName: string;
}

export interface OpenUserTokenCapability {
  operations: string[];
  defaultExpireDays: number;
  maxExpireDays: number;
}

export type NormalizedTokenStatus = 'active' | 'revoked' | 'expired' | 'unknown';
export type UserTokenStatusFilter = 'all' | 'active' | 'revoked' | 'expired';

export interface OpenUserTokenSummary {
  id: number;
  userId: string;
  name: string;
  tokenPrefix: string;
  status: string;
  operations: string[];
  appIds: string[];
  envs: string[];
  namespaces: OpenUserTokenNamespaceScope[];
  rateLimit: number;
  expires?: string | null;
  lastUsedTime?: string | null;
  lastUsedIp?: string | null;
  lastUsedUserAgent?: string | null;
  revokedAt?: string | null;
  revokedBy?: string | null;
  dataChangeCreatedTime: string;
}

export interface OpenCreateUserTokenRequest {
  name: string;
  operations: string[];
  appIds: string[];
  envs: string[];
  namespaces: OpenUserTokenNamespaceScope[];
  rateLimit: number;
  expires: string | null;
}

export interface OpenCreateUserTokenResponse extends OpenUserTokenSummary {
  tokenValue: string;
}

export interface OpenRotateUserTokenResponse extends OpenUserTokenSummary {
  tokenValue: string;
}

export function normalizeUserTokenStatus(status?: string | null): NormalizedTokenStatus {
  const normalized = (status ?? '').trim().toLowerCase();
  if (normalized === 'active' || normalized === 'revoked' || normalized === 'expired') {
    return normalized;
  }
  return 'unknown';
}

export function fetchUserTokenCapabilities(): Promise<OpenUserTokenCapability> {
  return apiRequest<OpenUserTokenCapability>('/openapi/v1/user-tokens/capabilities');
}

export function fetchMyUserTokens(): Promise<OpenUserTokenSummary[]> {
  return apiRequest<OpenUserTokenSummary[]>('/openapi/v1/user-tokens');
}

export function createUserToken(
  payload: OpenCreateUserTokenRequest,
): Promise<OpenCreateUserTokenResponse> {
  return apiRequest<OpenCreateUserTokenResponse>('/openapi/v1/user-tokens', {
    method: 'POST',
    body: payload,
  });
}

export function rotateUserToken(tokenId: number): Promise<OpenRotateUserTokenResponse> {
  return apiRequest<OpenRotateUserTokenResponse>(`/openapi/v1/user-tokens/${tokenId}/rotate`, {
    method: 'POST',
    body: {},
  });
}

export function revokeUserToken(tokenId: number): Promise<void> {
  return apiRequest<void>(`/openapi/v1/user-tokens/${tokenId}/revoke`, {
    method: 'POST',
    body: {},
  });
}

export function deleteUserToken(tokenId: number): Promise<void> {
  return apiRequest<void>(`/openapi/v1/user-tokens/${tokenId}`, {
    method: 'DELETE',
  });
}

export function adminFetchUserTokens(params?: {
  userId?: string;
  status?: UserTokenStatusFilter;
}): Promise<OpenUserTokenSummary[]> {
  const trimmedUserId = params?.userId?.trim();
  return apiRequest<OpenUserTokenSummary[]>('/openapi/v1/user-tokens/admin', {
    query: {
      userId: trimmedUserId || undefined,
      status: params?.status ?? 'all',
    },
  });
}

export function adminRevokeUserToken(tokenId: number): Promise<void> {
  return apiRequest<void>(`/openapi/v1/user-tokens/admin/${tokenId}/revoke`, {
    method: 'POST',
    body: {},
  });
}

export function adminDeleteUserToken(tokenId: number): Promise<void> {
  return apiRequest<void>(`/openapi/v1/user-tokens/admin/${tokenId}`, {
    method: 'DELETE',
  });
}

// ============================================================================
// Section 5: Audit Logs & Trace Detail
// ============================================================================

export interface ApolloAuditProperties {
  enabled: boolean;
}

export interface ApolloAuditLogDTO {
  id: number;
  traceId: string;
  spanId: string;
  parentSpanId?: string | null;
  followsFromSpanId?: string | null;
  operator: string;
  opType: 'CREATE' | 'UPDATE' | 'DELETE' | 'RPC' | string;
  opName: string;
  description?: string | null;
  happenedTime: string;
}

export interface ApolloAuditLogDataInfluenceDTO {
  id: number;
  spanId: string;
  influenceEntityName: string;
  influenceEntityId: string;
  fieldName: string;
  fieldOldValue?: string | null;
  fieldNewValue?: string | null;
  happenedTime: string;
}

export interface ApolloAuditLogDetailsDTO {
  logDTO: ApolloAuditLogDTO;
  dataInfluenceDTOList?: ApolloAuditLogDataInfluenceDTO[];
  dataInfluenceEntityList?: ApolloAuditLogDataInfluenceDTO[];
}

/**
 * Formats a Dayjs date strictly to backend `SimpleDateFormat("yyyy-MM-dd HH:mm:ss.S")`.
 * NEVER sends ISO-8601 `T...Z` format to Apollo Audit endpoints.
 */
export function formatAuditDateParam(date: Dayjs | null | undefined): string | undefined {
  if (!date?.isValid()) {
    return undefined;
  }
  return date.format('YYYY-MM-DD HH:mm:ss.0');
}

export function getDetailInfluences(
  detail: ApolloAuditLogDetailsDTO | undefined,
): ApolloAuditLogDataInfluenceDTO[] {
  if (!detail) return [];
  return detail.dataInfluenceDTOList ?? detail.dataInfluenceEntityList ?? [];
}

export function fetchAuditProperties(): Promise<ApolloAuditProperties> {
  return apiRequest<ApolloAuditProperties>('/openapi/v1/apollo/audit/properties');
}

export function fetchAuditLogs(page = 0, size = 20): Promise<ApolloAuditLogDTO[]> {
  return apiRequest<ApolloAuditLogDTO[]>('/openapi/v1/apollo/audit/logs', {
    query: { page, size },
  });
}

export function fetchAuditLogsByOpName(params: {
  opName: string;
  page?: number;
  size?: number;
  startDate?: string;
  endDate?: string;
}): Promise<ApolloAuditLogDTO[]> {
  const query: Record<string, string | number | undefined> = {
    opName: params.opName,
    page: params.page ?? 0,
    size: params.size ?? 20,
  };
  if (params.startDate && params.startDate.trim() !== '') {
    query.startDate = params.startDate.trim();
  }
  if (params.endDate && params.endDate.trim() !== '') {
    query.endDate = params.endDate.trim();
  }
  return apiRequest<ApolloAuditLogDTO[]>('/openapi/v1/apollo/audit/logs/opName', {
    query,
  });
}

export function searchAuditLogs(query: string, page = 0, size = 20): Promise<ApolloAuditLogDTO[]> {
  return apiRequest<ApolloAuditLogDTO[]>(
    '/openapi/v1/apollo/audit/logs/by-name-or-type-or-operator',
    {
      query: { query, page, size },
    },
  );
}

export function fetchAuditTraceDetails(traceId: string): Promise<ApolloAuditLogDetailsDTO[]> {
  return apiRequest<ApolloAuditLogDetailsDTO[]>('/openapi/v1/apollo/audit/trace', {
    query: { traceId },
  });
}

export function fetchAuditDataInfluencesByField(params: {
  entityName: string;
  entityId: string;
  fieldName: string;
  page?: number;
  size?: number;
}): Promise<ApolloAuditLogDataInfluenceDTO[]> {
  return apiRequest<ApolloAuditLogDataInfluenceDTO[]>(
    '/openapi/v1/apollo/audit/logs/dataInfluences/field',
    {
      query: {
        entityName: params.entityName,
        entityId: params.entityId,
        fieldName: params.fieldName,
        page: params.page ?? 0,
        size: params.size ?? 20,
      },
    },
  );
}
