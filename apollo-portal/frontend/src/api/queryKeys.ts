/*
 * Copyright 2026 Apollo Authors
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
import type { QueryClient } from '@tanstack/react-query';

export const queryKeys = {
  // Session, portal settings & permissions
  currentUser: () => ['current-user'] as const,
  pageSettings: () => ['page-settings'] as const,
  envs: () => ['envs'] as const,
  organizations: () => ['organizations'] as const,
  auditProperties: () => ['audit-properties'] as const,
  permRoot: (userId?: string) => ['perm-root', userId] as const,
  permCreateApp: (userId?: string) => ['perm-create-app', userId] as const,
  permApp: (appId: string, permissionType: string, userId?: string) =>
    ['perm-app', appId, permissionType, userId] as const,
  workbenchAppPerms: (appId: string, userId?: string) =>
    ['app-workbench-perms', appId, userId] as const,
  nsEffectivePerms: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    userId?: string,
  ) => ['ns-effective-perms', env, appId, clusterName, namespaceName, userId] as const,
  manageAppMasterEnabled: () => ['system-manage-app-master-enabled'] as const,

  // Apps, favorites & public app namespaces
  appsRoot: () => ['apps'] as const,
  appsAll: () => ['apps', 'all'] as const,
  appsMine: () => ['apps', 'mine'] as const,
  app: (appId: string) => ['app', appId] as const,
  favoritesRoot: () => ['favorites'] as const,
  favorites: (userId?: string) => ['favorites', userId] as const,
  favoritesInfiniteRoot: () => ['favorites-infinite'] as const,
  favoritesInfinite: (userId?: string) => ['favorites-infinite', userId] as const,
  publicAppNamespaces: () => ['public-appnamespaces'] as const,
  appNamespaces: (appId: string) => ['app-namespaces', appId] as const,

  // App topology
  envClusterInfoRoot: () => ['env-cluster-info'] as const,
  envClusterInfo: (appId: string) => ['env-cluster-info', appId] as const,
  clusterReleaseStatusRoot: () => ['cluster-release-status'] as const,
  clusterReleaseStatus: (appId: string) => ['cluster-release-status', appId] as const,
  missEnvsRoot: () => ['miss-envs'] as const,
  missEnvs: (appId: string) => ['miss-envs', appId] as const,
  missingNamespacesRoot: (appId?: string) =>
    appId ? (['missing-namespaces', appId] as const) : (['missing-namespaces'] as const),
  missingNamespaces: (appId: string, env: string, clusterName: string) =>
    ['missing-namespaces', appId, env, clusterName] as const,

  // Namespace contents, locks & usage
  namespacesRoot: () => ['namespaces'] as const,
  namespaces: (env: string, appId: string, clusterName: string) =>
    ['namespaces', env, appId, clusterName] as const,
  nsMetaRoot: () => ['ns-meta'] as const,
  nsMeta: (env: string, appId: string, clusterName: string) =>
    ['ns-meta', env, appId, clusterName] as const,
  singleNsRoot: () => ['single-ns'] as const,
  singleNs: (env: string, appId: string, clusterName: string, namespaceName: string) =>
    ['single-ns', env, appId, clusterName, namespaceName] as const,
  namespaceLockRoot: () => ['namespace-lock'] as const,
  namespaceLock: (env: string, appId: string, clusterName: string, namespaceName: string) =>
    ['namespace-lock', env, appId, clusterName, namespaceName] as const,
  associatedPublicNs: (env: string, appId: string, clusterName: string, namespaceName: string) =>
    ['associated-public-ns', env, appId, clusterName, namespaceName] as const,
  namespaceUsage: (
    openSeq: number,
    scope: string,
    appId: string,
    env: string,
    clusterName: string,
    namespaceName: string,
  ) => ['namespace-usage', openSeq, scope, appId, env, clusterName, namespaceName] as const,
  namespaceUsageLinks: (openSeq: number, appId: string, namespaceName: string) =>
    ['namespace-usage-links', openSeq, appId, namespaceName] as const,

  // Grayscale branches & rules
  branch: (env: string, appId: string, clusterName: string, namespaceName: string) =>
    ['branch', env, appId, clusterName, namespaceName] as const,
  branchRules: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    branchName?: string,
  ) => ['branch-rules', env, appId, clusterName, namespaceName, branchName] as const,

  // Releases, history, commits & instances
  activeReleasesRoot: (env: string, appId: string, clusterName: string, namespaceName: string) =>
    ['active-releases', env, appId, clusterName, namespaceName] as const,
  activeReleases: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    page: number,
    size: number,
  ) => ['active-releases', env, appId, clusterName, namespaceName, page, size] as const,
  release: (env: string, releaseId?: number) => ['release', env, releaseId] as const,
  releaseHistoriesRoot: (env: string, appId: string, clusterName: string, namespaceName: string) =>
    ['release-histories', env, appId, clusterName, namespaceName] as const,
  releaseHistories: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    branchKey?: string,
  ) =>
    ['release-histories', env, appId, clusterName, namespaceName, branchKey ?? 'master'] as const,
  namespaceCommitsRoot: (env: string, appId: string, clusterName: string, namespaceName: string) =>
    ['namespace-commits', env, appId, clusterName, namespaceName] as const,
  namespaceCommits: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    keyFilter: string,
    page: number,
  ) => ['namespace-commits', env, appId, clusterName, namespaceName, keyFilter, page] as const,
  instancesCount: (env: string, appId: string, clusterName: string, namespaceName: string) =>
    ['instances-count', env, appId, clusterName, namespaceName] as const,
  instancesByNamespace: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    page: number,
    size: number,
  ) => ['instances-by-namespace', env, appId, clusterName, namespaceName, page, size] as const,
  instancesByRelease: (env: string, releaseId?: number, page?: number, size?: number) =>
    ['instances-by-release', env, releaseId, page, size] as const,
  instancesNotInReleases: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    releaseIdsKey: string,
  ) =>
    ['instances-not-in-releases', env, appId, clusterName, namespaceName, releaseIdsKey] as const,

  // Verified action preview snapshots
  publishPreview: (env: string, appId: string, clusterName: string, namespaceName: string) =>
    ['preview', 'publish', env, appId, clusterName, namespaceName] as const,
  grayPublishPreview: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    branchName: string,
  ) => ['preview', 'gray-publish', env, appId, clusterName, namespaceName, branchName] as const,
  grayMergePreview: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    branchName: string,
  ) => ['preview', 'gray-merge', env, appId, clusterName, namespaceName, branchName] as const,
  rollbackPreview: (
    env: string,
    appId: string,
    clusterName: string,
    namespaceName: string,
    targetReleaseId?: number,
  ) => ['preview', 'rollback', env, appId, clusterName, namespaceName, targetReleaseId] as const,

  // Governance, roles, access keys, tokens, audit & system admin
  appRoleUsers: (appId: string) => ['app-role-users', appId] as const,
  nsRoleUsers: (appId: string, namespaceName: string) =>
    ['ns-role-users', appId, namespaceName] as const,
  envNsRoleUsers: (appId: string, env: string, namespaceName: string) =>
    ['env-ns-role-users', appId, env, namespaceName] as const,
  clusterRoleUsers: (appId: string, env: string, clusterName: string) =>
    ['cluster-role-users', appId, env, clusterName] as const,
  accessKeys: (appId: string, env: string) => ['access-keys', appId, env] as const,
  userTokenCapabilities: () => ['user-token-capabilities'] as const,
  userTokensRoot: () => ['user-tokens'] as const,
  userTokensMy: () => ['user-tokens', 'my'] as const,
  userTokensAdmin: (filter: unknown) => ['user-tokens', 'admin', filter] as const,
  auditLogs: (query: unknown) => ['audit-logs', query] as const,
  auditEntityInfluences: (query: unknown) => ['audit-entity-influences', query] as const,
  auditTrace: (traceId?: string) => ['audit-trace', traceId] as const,
  auditFieldHistory: (target: unknown) => ['audit-field-history', target] as const,
  systemAdminUsers: () => ['system-admin', 'users'] as const,
  systemAdminUserSearch: (keyword: string) => ['system-admin', 'user-search', keyword] as const,
  systemAdminCreateAppRoleUsers: () => ['system-admin', 'roles', 'create-application'] as const,
  systemAdminManageAppMasterLimit: () =>
    ['system-admin', 'roles', 'manage-app-master-limit'] as const,
  systemAdminPortalDbConfigs: () => ['system-admin', 'server-config', 'portal-db'] as const,
  systemAdminConfigDbConfigs: (env: string) =>
    ['system-admin', 'server-config', 'config-db', env] as const,
  systemAdminSystemInfo: () => ['system-admin', 'system-info'] as const,
  systemAdminDeleteInspectApp: (appId: string) =>
    ['system-admin', 'delete-inspect', 'app', appId] as const,
  systemAdminDeleteInspectCluster: (env: string, appId: string, clusterName: string) =>
    ['system-admin', 'delete-inspect', 'cluster', env, appId, clusterName] as const,
  systemAdminDeleteInspectAppNs: (appId: string, namespaceName: string) =>
    ['system-admin', 'delete-inspect', 'app-ns', appId, namespaceName] as const,
  systemAdminDeleteInspectAppNsCheck: (appId: string, namespaceName: string) =>
    ['system-admin', 'delete-inspect', 'app-ns-check', appId, namespaceName] as const,
} as const;

export interface InvalidateNamespaceDataParams {
  env: string;
  appId: string;
  clusterName: string;
  namespaceName?: string;
  branchName?: string;
  includeReleases?: boolean;
}

export async function invalidateNamespaceData(
  queryClient: QueryClient,
  params: InvalidateNamespaceDataParams,
): Promise<void> {
  const { env, appId, clusterName, namespaceName, branchName, includeReleases = true } = params;
  const tasks: Array<Promise<void>> = [
    queryClient.invalidateQueries({ queryKey: queryKeys.namespaces(env, appId, clusterName) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.nsMeta(env, appId, clusterName) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.clusterReleaseStatus(appId) }),
  ];

  if (namespaceName) {
    tasks.push(
      queryClient.invalidateQueries({
        queryKey: queryKeys.singleNs(env, appId, clusterName, namespaceName),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.namespaceLock(env, appId, clusterName, namespaceName),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.namespaceCommitsRoot(env, appId, clusterName, namespaceName),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.associatedPublicNs(env, appId, clusterName, namespaceName),
      }),
    );

    if (includeReleases) {
      tasks.push(
        queryClient.invalidateQueries({
          queryKey: queryKeys.activeReleasesRoot(env, appId, clusterName, namespaceName),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.releaseHistoriesRoot(env, appId, clusterName, namespaceName),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.instancesCount(env, appId, clusterName, namespaceName),
        }),
      );
    }

    if (branchName) {
      tasks.push(
        queryClient.invalidateQueries({
          queryKey: queryKeys.branch(env, appId, clusterName, namespaceName),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.branchRules(env, appId, clusterName, namespaceName, branchName),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.namespaceLock(env, appId, branchName, namespaceName),
        }),
      );
      if (includeReleases) {
        tasks.push(
          queryClient.invalidateQueries({
            queryKey: queryKeys.activeReleasesRoot(env, appId, branchName, namespaceName),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.releaseHistoriesRoot(env, appId, branchName, namespaceName),
          }),
        );
      }
    }
  }

  await Promise.all(tasks);
}

export interface InvalidateAppTopologyParams {
  appId: string;
  env?: string;
  clusterName?: string;
}

export async function invalidateAppTopology(
  queryClient: QueryClient,
  params: InvalidateAppTopologyParams,
): Promise<void> {
  const { appId, env, clusterName } = params;
  const tasks: Array<Promise<void>> = [
    queryClient.invalidateQueries({ queryKey: queryKeys.envClusterInfo(appId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.clusterReleaseStatus(appId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.missEnvs(appId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.missingNamespacesRoot(appId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.appNamespaces(appId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.publicAppNamespaces() }),
  ];

  if (env && clusterName) {
    tasks.push(
      queryClient.invalidateQueries({ queryKey: queryKeys.namespaces(env, appId, clusterName) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.nsMeta(env, appId, clusterName) }),
      queryClient.invalidateQueries({
        predicate: (q) =>
          q.queryKey[0] === 'single-ns' &&
          q.queryKey[1] === env &&
          q.queryKey[2] === appId &&
          q.queryKey[3] === clusterName,
      }),
    );
  } else {
    tasks.push(
      queryClient.invalidateQueries({
        predicate: (q) =>
          (q.queryKey[0] === 'namespaces' ||
            q.queryKey[0] === 'ns-meta' ||
            q.queryKey[0] === 'single-ns' ||
            q.queryKey[0] === 'namespace-lock') &&
          q.queryKey[2] === appId,
      }),
    );
  }

  await Promise.all(tasks);
}

export async function invalidateAppMetadata(
  queryClient: QueryClient,
  appId: string,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.app(appId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.appsRoot() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.publicAppNamespaces() }),
  ]);
}

export async function invalidateFavorites(
  queryClient: QueryClient,
  userId?: string,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: userId ? queryKeys.favorites(userId) : queryKeys.favoritesRoot(),
    }),
    queryClient.invalidateQueries({
      queryKey: userId ? queryKeys.favoritesInfinite(userId) : queryKeys.favoritesInfiniteRoot(),
    }),
  ]);
}

export async function invalidateAfterImport(
  queryClient: QueryClient,
  params?: { appId?: string; env?: string; clusterName?: string },
): Promise<void> {
  if (params?.appId && params?.env && params?.clusterName) {
    await Promise.all([
      invalidateNamespaceData(queryClient, {
        appId: params.appId,
        env: params.env,
        clusterName: params.clusterName,
      }),
      invalidateAppTopology(queryClient, {
        appId: params.appId,
        env: params.env,
        clusterName: params.clusterName,
      }),
    ]);
    return;
  }

  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.appsRoot() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.publicAppNamespaces() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.envClusterInfoRoot() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.clusterReleaseStatusRoot() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.missEnvsRoot() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.missingNamespacesRoot() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.namespacesRoot() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.nsMetaRoot() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.singleNsRoot() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.namespaceLockRoot() }),
  ]);
}
