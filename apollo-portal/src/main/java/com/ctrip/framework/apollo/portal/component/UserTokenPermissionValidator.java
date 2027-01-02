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
 *
 */
package com.ctrip.framework.apollo.portal.component;

import com.ctrip.framework.apollo.common.entity.AppNamespace;
import com.ctrip.framework.apollo.core.utils.StringUtils;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.entity.po.UserToken;
import com.ctrip.framework.apollo.portal.entity.po.Role;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenOperation;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenScope;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import com.ctrip.framework.apollo.portal.util.RoleUtils;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Permission validator combining portal user permissions with user token scope restrictions.
 */
@Component("userTokenPermissionValidator")
public class UserTokenPermissionValidator implements PermissionValidator {

  private static final Set<String> APP_READ_OPERATIONS =
      new HashSet<>(Arrays.asList(UserTokenOperation.CONFIG_READ, UserTokenOperation.CONFIG_MODIFY,
          UserTokenOperation.CONFIG_RELEASE, UserTokenOperation.NAMESPACE_CREATE,
          UserTokenOperation.NAMESPACE_DELETE, UserTokenOperation.CLUSTER_CREATE,
          UserTokenOperation.APP_MANAGE_ROLE, UserTokenOperation.SYSTEM_ADMIN));

  private final UserPermissionValidator userPermissionValidator;
  private final UserTokenService userTokenService;
  private final UserTokenAuthUtil userTokenAuthUtil;
  private final RolePermissionService rolePermissionService;
  private final UserInfoHolder userInfoHolder;

  public UserTokenPermissionValidator(final UserPermissionValidator userPermissionValidator,
      final UserTokenService userTokenService, final UserTokenAuthUtil userTokenAuthUtil,
      final RolePermissionService rolePermissionService, final UserInfoHolder userInfoHolder) {
    this.userPermissionValidator = userPermissionValidator;
    this.userTokenService = userTokenService;
    this.userTokenAuthUtil = userTokenAuthUtil;
    this.rolePermissionService = rolePermissionService;
    this.userInfoHolder = userInfoHolder;
  }

  @Override
  public boolean hasModifyNamespacePermission(String appId, String env, String clusterName,
      String namespaceName) {
    return userPermissionValidator.hasModifyNamespacePermission(appId, env, clusterName,
        namespaceName) && scope().allowsOperation(UserTokenOperation.CONFIG_MODIFY)
        && scope().allowsNamespace(appId, env, clusterName, namespaceName);
  }

  @Override
  public boolean hasReleaseNamespacePermission(String appId, String env, String clusterName,
      String namespaceName) {
    return userPermissionValidator.hasReleaseNamespacePermission(appId, env, clusterName,
        namespaceName) && scope().allowsOperation(UserTokenOperation.CONFIG_RELEASE)
        && scope().allowsNamespace(appId, env, clusterName, namespaceName);
  }

  @Override
  public boolean hasAssignRolePermission(String appId) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasAssignRolePermission(appId)
        && scope.allowsOperation(UserTokenOperation.APP_MANAGE_ROLE)
        && scope.allowsAppLevelOperation(appId);
  }

  public boolean hasAssignRolePermission(String appId, String env, String clusterName,
      String namespaceName) {
    UserTokenScope scope = scope();
    if (!userPermissionValidator.hasAssignRolePermission(appId)
        || !scope.allowsOperation(UserTokenOperation.APP_MANAGE_ROLE)) {
      return false;
    }
    if (env == null && clusterName == null && namespaceName == null) {
      return scope.allowsAppLevelOperation(appId);
    }
    return scope.allowsNamespace(appId, env, clusterName, namespaceName);
  }

  @Override
  public boolean hasCreateNamespacePermission(String appId) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasCreateNamespacePermission(appId)
        && scope.allowsOperation(UserTokenOperation.NAMESPACE_CREATE)
        && scope.allowsAppLevelOperation(appId);
  }

  public boolean hasCreateNamespacePermission(String appId, String env, String clusterName,
      String namespaceName) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasCreateNamespacePermission(appId)
        && scope.allowsOperation(UserTokenOperation.NAMESPACE_CREATE)
        && scope.allowsNamespace(appId, env, clusterName, namespaceName);
  }

  @Override
  public boolean hasCreateAppNamespacePermission(String appId, AppNamespace appNamespace) {
    String namespaceName = appNamespace == null ? null : appNamespace.getName();
    UserTokenScope scope = scope();
    return userPermissionValidator.hasCreateAppNamespacePermission(appId, appNamespace)
        && scope.allowsOperation(UserTokenOperation.NAMESPACE_CREATE)
        && scope.allowsNamespace(appId, null, null, namespaceName);
  }

  @Override
  public boolean hasCreateClusterPermission(String appId) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasCreateClusterPermission(appId)
        && scope.allowsOperation(UserTokenOperation.CLUSTER_CREATE)
        && scope.allowsAppLevelOperation(appId);
  }

  public boolean hasCreateClusterPermission(String appId, String env, String clusterName) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasCreateClusterPermission(appId)
        && scope.allowsOperation(UserTokenOperation.CLUSTER_CREATE)
        && scope.allowsNamespace(appId, env, clusterName, null);
  }

  @Override
  public boolean isSuperAdmin() {
    UserTokenScope scope = scope();
    return userPermissionValidator.isSuperAdmin()
        && scope.allowsOperation(UserTokenOperation.SYSTEM_ADMIN)
        && scope.allowsSystemLevelOperation();
  }

  @Override
  public boolean hasReadApplicationPermission(String appId) {
    UserTokenScope scope = scope();
    return allowsAnyOperation(scope, APP_READ_OPERATIONS) && scope.allowsApp(appId)
        && currentUserHasReadApplicationPermission(appId);
  }

  @Override
  public boolean shouldHideConfigToCurrentUser(String appId, String env, String clusterName,
      String namespaceName) {
    return shouldHideConfigToCurrentUser(appId, env, clusterName, namespaceName, clusterName);
  }

  boolean shouldHideConfigToCurrentUser(String appId, String env, String clusterName,
      String namespaceName, String scopeClusterName) {
    UserTokenScope tokenScope = scope();
    return !tokenScope.allowsOperation(UserTokenOperation.CONFIG_READ)
        || !tokenScope.allowsNamespace(appId, env, scopeClusterName, namespaceName)
        || userPermissionValidator.shouldHideConfigToCurrentUser(appId, env, clusterName,
            namespaceName);
  }

  /**
   * Branch read authorization that does not depend on the branch's canonical cluster name, so it
   * can run before resolving the branch and exposing lookup errors. The token's read operation
   * and app/env/namespace scope (ignoring cluster) and the owner's parent namespace permission
   * are checked here; the canonical branch cluster scope is checked once the branch is loaded.
   */
  public boolean shouldHideBranchConfigBeforeLookup(String appId, String env, String clusterName,
      String namespaceName) {
    UserTokenScope tokenScope = scope();
    return !tokenScope.allowsOperation(UserTokenOperation.CONFIG_READ)
        || !tokenScope.allowsNamespaceInAnyCluster(appId, env, namespaceName)
        || userPermissionValidator.shouldHideConfigToCurrentUser(appId, env, clusterName,
            namespaceName);
  }

  @Override
  public boolean hasCreateApplicationPermission() {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasCreateApplicationPermission()
        && scope.allowsOperation(UserTokenOperation.APP_CREATE)
        && scope.allowsSystemLevelOperation();
  }

  @Override
  public boolean hasCreateApplicationPermission(String userId) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasCreateApplicationPermission(userId)
        && scope.allowsOperation(UserTokenOperation.APP_CREATE)
        && scope.allowsSystemLevelOperation();
  }

  /**
   * Target-aware variant of {@link #hasCreateApplicationPermission()} for registering an existing
   * app in one environment. Creating a brand-new app remains a system-level operation, but this
   * operation only affects the named app in the named environment, so a token whose scope covers
   * that whole app-env may perform it. A namespace scope entry must therefore cover every cluster
   * and namespace in the environment (wildcard cluster and namespace names); an entry for one
   * namespace is narrower than the target and does not suffice. The owner's create-application
   * permission and the {@code app:create} operation are still required.
   */
  public boolean hasCreateApplicationInEnvPermission(String appId, String env) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasCreateApplicationPermission()
        && scope.allowsOperation(UserTokenOperation.APP_CREATE)
        && scope.allowsNamespace(appId, env, null, null);
  }

  /**
   * Target-aware system-admin check for deleting one cluster. The global {@link #isSuperAdmin()}
   * gate stays strict; here the target is a single cluster, so a token whose scope covers that
   * whole cluster may delete it. A namespace scope entry must cover every namespace in the
   * cluster (wildcard namespace name); an entry for one namespace in the cluster does not
   * suffice. The owner must still be a super admin and the token must carry the
   * {@code system:admin} operation.
   */
  public boolean hasDeleteClusterPermission(String appId, String env, String clusterName) {
    UserTokenScope scope = scope();
    return userPermissionValidator.isSuperAdmin()
        && scope.allowsOperation(UserTokenOperation.SYSTEM_ADMIN)
        && scope.allowsNamespace(appId, env, clusterName, null);
  }

  /**
   * Updating an app is an app-level operation. It remains available through the
   * {@code app:manage-role} path ({@link #hasAssignRolePermission(String)}), and a
   * {@code system:admin} token may also perform it when its scope covers the whole app. An
   * env-scoped or single-namespace-scoped token covers only part of the app and is denied on
   * both paths.
   */
  public boolean hasUpdateApplicationPermission(String appId) {
    return hasAssignRolePermission(appId) || hasSystemAdminPermissionForApp(appId);
  }

  /**
   * Deleting an app is an app-level operation: a {@code system:admin} token may perform it only
   * when its scope covers the whole app (see {@link #hasSystemAdminPermissionForApp(String)}).
   */
  public boolean hasDeleteApplicationPermission(String appId) {
    return hasSystemAdminPermissionForApp(appId);
  }

  /**
   * Whether a {@code system:admin} token may act on the whole named app: the owner must be a
   * super admin, the token must carry the {@code system:admin} operation, and the scope must
   * cover the app without an environment restriction (a namespace scope entry must match the
   * app with wildcard env, cluster and namespace names). This does not relax the global
   * {@link #isSuperAdmin()} gate.
   */
  private boolean hasSystemAdminPermissionForApp(String appId) {
    UserTokenScope scope = scope();
    return userPermissionValidator.isSuperAdmin()
        && scope.allowsOperation(UserTokenOperation.SYSTEM_ADMIN)
        && scope.allowsAppLevelOperation(appId);
  }

  @Override
  public boolean hasManageUsersPermission() {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasManageUsersPermission()
        && scope.allowsOperation(UserTokenOperation.USER_MANAGE)
        && scope.allowsSystemLevelOperation();
  }

  @Override
  public boolean hasDeleteNamespacePermission(String appId) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasDeleteNamespacePermission(appId)
        && scope.allowsOperation(UserTokenOperation.NAMESPACE_DELETE)
        && scope.allowsAppLevelOperation(appId);
  }

  /**
   * Deleting an app namespace cascades across every environment and cluster, so the token scope
   * must cover that namespace without an environment or cluster restriction.
   */
  public boolean hasDeleteAppNamespacePermission(String appId, String namespaceName) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasDeleteNamespacePermission(appId)
        && scope.allowsOperation(UserTokenOperation.NAMESPACE_DELETE)
        && scope.allowsNamespace(appId, null, null, namespaceName);
  }

  public boolean hasDeleteNamespacePermission(String appId, String env, String clusterName,
      String namespaceName) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasDeleteNamespacePermission(appId)
        && scope.allowsOperation(UserTokenOperation.NAMESPACE_DELETE)
        && scope.allowsNamespace(appId, env, clusterName, namespaceName);
  }

  @Override
  public boolean hasManageAppMasterPermission(String appId) {
    UserTokenScope scope = scope();
    return userPermissionValidator.hasManageAppMasterPermission(appId)
        && scope.allowsOperation(UserTokenOperation.APP_MANAGE_ROLE)
        && scope.allowsAppLevelOperation(appId);
  }

  public boolean hasAnyOperation(Collection<String> operations) {
    return allowsAnyOperation(scope(), operations);
  }

  private UserTokenScope scope() {
    UserToken userToken = userTokenAuthUtil.retrieveUserTokenFromCtx();
    return userTokenService.parseScope(userToken);
  }

  private boolean currentUserHasReadApplicationPermission(String appId) {
    UserInfo userInfo = userInfoHolder.getUser();
    if (userInfo == null || StringUtils.isBlank(userInfo.getUserId())) {
      return false;
    }
    String userId = userInfo.getUserId();
    if (rolePermissionService.isSuperAdmin(userId)) {
      return true;
    }
    List<Role> userRoles = rolePermissionService.findUserRoles(userId);
    if (userRoles == null) {
      return false;
    }
    for (Role role : userRoles) {
      if (role != null && appId.equals(RoleUtils.extractAppIdFromRoleName(role.getRoleName()))) {
        return true;
      }
    }
    return false;
  }

  private boolean allowsAnyOperation(UserTokenScope scope, Collection<String> operations) {
    for (String operation : operations) {
      if (scope.allowsOperation(operation)) {
        return true;
      }
    }
    return false;
  }
}
