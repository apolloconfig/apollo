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

export type ConfigFormat = 'properties' | 'yaml' | 'yml' | 'json' | 'xml' | 'txt';
export type ItemType = 0 | 1 | 2 | 3; // 0=String, 1=Number, 2=Boolean, 3=JSON

export interface OpenUserInfoDTO {
  userId: string;
  name: string;
  email: string;
  enabled?: number;
}

export interface PageSettingDTO {
  wikiAddress: string;
  canAppAdminCreatePrivateNamespace: boolean;
}

export interface OrganizationDTO {
  orgId: string;
  orgName: string;
}

export interface OpenAppDTO {
  appId: string;
  name: string;
  orgId: string;
  orgName: string;
  ownerName: string;
  ownerDisplayName?: string;
  ownerEmail?: string;
  dataChangeCreatedBy?: string;
  dataChangeCreatedTime?: string;
  dataChangeLastModifiedBy?: string;
  dataChangeLastModifiedTime?: string;
}

export interface OpenCreateAppDTO {
  app: {
    appId: string;
    name: string;
    orgId: string;
    orgName: string;
    ownerName: string;
    ownerEmail?: string;
  };
  admins?: string[];
  assignAppRoleToSelf: boolean;
}

export interface PageDTO<T> {
  page: number;
  size: number;
  total: number;
  content: T[];
}

export interface FavoriteDTO {
  id: number;
  appId: string;
  userId: string;
  position: number;
  dataChangeCreatedTime?: string;
}

export interface OpenClusterDTO {
  id?: number;
  name: string;
  appId: string;
  parentClusterId?: number;
  comment?: string;
  dataChangeCreatedBy?: string;
  dataChangeCreatedTime?: string;
}

export interface OpenEnvClusterInfo {
  code: number;
  message?: string;
  env: string;
  clusters: OpenClusterDTO[];
}

export interface OpenItemExtendInfo {
  namespaceId?: number;
  isModified: boolean;
  isDeleted: boolean;
  isNewlyAdded: boolean;
  oldValue?: string;
  newValue?: string;
}

export interface OpenItemDTO {
  key: string;
  value: string;
  type: ItemType;
  comment?: string;
  lineNum?: number;
  dataChangeCreatedBy?: string;
  dataChangeCreatedByDisplayName?: string;
  dataChangeLastModifiedBy?: string;
  dataChangeLastModifiedByDisplayName?: string;
  dataChangeCreatedTime?: string;
  dataChangeLastModifiedTime?: string;
  extendInfo?: OpenItemExtendInfo;
}

export interface OpenNamespaceExtendInfo {
  isConfigHidden: boolean;
  parentAppId?: string;
  itemModifiedCnt: number;
}

export interface OpenNamespaceDTO {
  appId: string;
  clusterName: string;
  namespaceName: string;
  comment?: string;
  format: ConfigFormat;
  isPublic: boolean;
  items: OpenItemDTO[];
  extendInfo?: OpenNamespaceExtendInfo;
  dataChangeCreatedBy?: string;
  dataChangeLastModifiedBy?: string;
  dataChangeCreatedTime?: string;
  dataChangeLastModifiedTime?: string;
}

export interface OpenAppNamespaceDTO {
  id?: number;
  appId: string;
  name: string;
  format: ConfigFormat;
  isPublic: boolean;
  appendNamespacePrefix?: boolean;
  comment?: string;
  dataChangeCreatedBy?: string;
  dataChangeLastModifiedBy?: string;
  dataChangeCreatedTime?: string;
  dataChangeLastModifiedTime?: string;
}

export interface OpenNamespaceUsageDTO {
  namespaceName: string;
  appId: string;
  clusterName: string;
  envName: string;
  instanceCount: number;
  branchInstanceCount: number;
  linkedNamespaceCount: number;
}

export interface OpenNamespaceLockDTO {
  namespaceName: string;
  isLocked: boolean;
  lockedBy?: string;
  isEmergencyPublishAllowed: boolean;
}

export interface OpenReleaseDTO {
  id: number;
  appId: string;
  clusterName: string;
  namespaceName: string;
  name: string;
  comment?: string;
  configurations: Record<string, string>;
  dataChangeCreatedBy?: string;
  dataChangeCreatedTime?: string;
  dataChangeLastModifiedBy?: string;
  dataChangeLastModifiedTime?: string;
}

export interface OpenReleaseChangeDTO {
  changeType: 'ADDED' | 'MODIFIED' | 'DELETED';
  key: string;
  oldValue: string | null;
  newValue: string | null;
}

export interface OpenReleaseDiffDTO {
  changes: OpenReleaseChangeDTO[];
}

export interface ReleaseHistoryBO {
  id: number;
  appId: string;
  clusterName: string;
  namespaceName: string;
  branchName: string;
  operator: string;
  operatorDisplayName?: string;
  releaseId: number;
  previousReleaseId: number;
  releaseTitle: string;
  releaseComment?: string;
  releaseTime: string;
  releaseTimeFormatted: string;
  isReleaseAbandoned: boolean;
  operation: number;
  operationContext?: Record<string, unknown>;
  configuration: Array<{ firstEntity: string; secondEntity: string }>;
}

export interface OpenInstanceConfigDTO {
  release?: OpenReleaseDTO;
  releaseDeliveryTime?: string;
  dataChangeLastModifiedTime?: string;
}

export interface OpenInstanceDTO {
  id: number;
  appId: string;
  clusterName: string;
  dataCenter?: string;
  ip: string;
  dataChangeCreatedTime: string;
  configs?: OpenInstanceConfigDTO[];
}

export interface OpenInstancePageDTO {
  page: number;
  size: number;
  total: number;
  instances: OpenInstanceDTO[];
}

export interface PermissionResultDTO {
  hasPermission: boolean;
}

export interface ApiErrorPayload {
  status?: number;
  message?: string;
  timestamp?: string;
  exception?: string;
}

export interface OpenGrayReleaseRuleItemDTO {
  clientAppId: string;
  clientIpList: string[];
  clientLabelList: string[];
}

export interface OpenGrayReleaseRuleDTO {
  appId: string;
  clusterName: string;
  namespaceName: string;
  branchName: string;
  ruleItems: OpenGrayReleaseRuleItemDTO[];
  dataChangeCreatedBy?: string;
  dataChangeLastModifiedBy?: string;
  dataChangeCreatedTime?: string;
  dataChangeLastModifiedTime?: string;
}

export interface OpenNamespaceIdentifier {
  appId: string;
  env: string;
  clusterName: string;
  namespaceName: string;
}

export interface OpenNamespaceSyncDTO {
  syncToNamespaces: OpenNamespaceIdentifier[];
  syncItems: Array<{
    key: string;
    value: string;
    type?: ItemType;
    comment?: string;
    lineNum?: number;
  }>;
}

export interface OpenItemDiffDTO {
  code: number;
  message?: string;
  namespace: OpenNamespaceIdentifier;
  createItems: OpenItemDTO[];
  updateItems: OpenItemDTO[];
  deleteItems: OpenItemDTO[];
}

export interface ItemInfo {
  appId: string;
  envName: string;
  clusterName: string;
  namespaceName: string;
  key: string;
  value: string;
}

export interface SearchResponseEntity<T> {
  code: number;
  message: string;
  hasMoreData: boolean;
  body: T;
}

export type ConflictAction = 'ignore' | 'cover';

export interface CommitDTO {
  changeSets: string;
  appId: string;
  clusterName: string;
  namespaceName: string;
  comment?: string;
  dataChangeCreatedBy?: string;
  dataChangeCreatedByDisplayName?: string;
  dataChangeCreatedTime?: string;
  dataChangeLastModifiedBy?: string;
  dataChangeLastModifiedTime?: string;
}

export interface CommitChangeSets {
  createItems?: OpenItemDTO[];
  updateItems?: Array<{
    oldItem?: OpenItemDTO;
    newItem?: OpenItemDTO;
  }>;
  deleteItems?: OpenItemDTO[];
}
