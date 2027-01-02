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
import com.ctrip.framework.apollo.openapi.auth.ConsumerPermissionValidator;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import java.util.Collection;
import org.springframework.stereotype.Component;

@Component("unifiedPermissionValidator")
public class UnifiedPermissionValidator implements PermissionValidator {

  private final UserPermissionValidator userPermissionValidator;
  private final UserTokenPermissionValidator userTokenPermissionValidator;
  private final ConsumerPermissionValidator consumerPermissionValidator;

  public UnifiedPermissionValidator(UserPermissionValidator userPermissionValidator,
      UserTokenPermissionValidator userTokenPermissionValidator,
      ConsumerPermissionValidator consumerPermissionValidator) {
    this.userPermissionValidator = userPermissionValidator;
    this.userTokenPermissionValidator = userTokenPermissionValidator;
    this.consumerPermissionValidator = consumerPermissionValidator;
  }

  private PermissionValidator getDelegate() {
    String type = UserIdentityContextHolder.getAuthType();
    if (UserIdentityConstants.USER.equals(type)) {
      return userPermissionValidator;
    }
    if (UserIdentityConstants.USER_TOKEN.equals(type)) {
      return userTokenPermissionValidator;
    }
    if (UserIdentityConstants.CONSUMER.equals(type)) {
      return consumerPermissionValidator;
    }
    throw new IllegalStateException("Unknown authentication type: " + type);
  }

  @Override
  public boolean hasModifyNamespacePermission(String appId, String env, String clusterName,
      String namespaceName) {
    return getDelegate().hasModifyNamespacePermission(appId, env, clusterName, namespaceName);
  }

  @Override
  public boolean hasReleaseNamespacePermission(String appId, String env, String clusterName,
      String namespaceName) {
    return getDelegate().hasReleaseNamespacePermission(appId, env, clusterName, namespaceName);
  }

  @Override
  public boolean hasAssignRolePermission(String appId) {
    return getDelegate().hasAssignRolePermission(appId);
  }

  /**
   * Env-aware variant of {@link PermissionValidator#isAppAdmin(String)} for endpoints
   * that operate on a single environment (for example access key management). A user
   * token restricted to one environment must not be rejected by the app-level gate
   * before the endpoint's own env-level check runs, so user tokens are evaluated
   * with the env-scoped assign-role permission; other auth types keep the app-level
   * check.
   */
  public boolean isAppAdmin(String appId, String env) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasAssignRolePermission(appId, env, null, null);
    }
    return getDelegate().isAppAdmin(appId);
  }

  public boolean hasAssignRolePermission(String appId, String env, String clusterName,
      String namespaceName) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasAssignRolePermission(appId, env, clusterName,
          namespaceName);
    }
    return getDelegate().hasAssignRolePermission(appId);
  }

  /**
   * Whether the current identity may read the app's role users. Assign-role permission always
   * allows it; a Portal session user who is a member of the app may also read them. Consumer and
   * user-token identities keep the assign-role requirement. Unknown or anonymous identities are
   * denied instead of failing with an {@link IllegalStateException} from the delegate lookup.
   */
  public boolean hasRoleUserReadPermission(String appId) {
    String authType = UserIdentityContextHolder.getAuthType();
    if (!UserIdentityConstants.USER.equals(authType)
        && !UserIdentityConstants.USER_TOKEN.equals(authType)
        && !UserIdentityConstants.CONSUMER.equals(authType)) {
      return false;
    }
    if (hasAssignRolePermission(appId)) {
      return true;
    }
    return UserIdentityConstants.USER.equals(authType)
        && userPermissionValidator.isAppMember(appId);
  }

  /**
   * Namespace/cluster scoped variant of {@link #hasRoleUserReadPermission(String)}. User access
   * tokens are checked against their env/cluster/namespace scope; a Portal session user may read
   * the role users of a namespace or cluster they can operate. Consumer identities keep the
   * app-level assign-role requirement. Unknown or anonymous identities are denied instead of
   * failing with an {@link IllegalStateException} from the delegate lookup. When no cluster is
   * given, only namespace permissions in the env are consulted, so a cluster-only permission
   * cannot grant access to arbitrary namespaces; the cluster fallback requires both an env and
   * a cluster, otherwise it denies instead of throwing a 400 for a missing env.
   */
  public boolean hasRoleUserReadPermission(String appId, String env, String clusterName,
      String namespaceName) {
    String authType = UserIdentityContextHolder.getAuthType();
    if (UserIdentityConstants.USER_TOKEN.equals(authType)) {
      return userTokenPermissionValidator.hasAssignRolePermission(appId, env, clusterName,
          namespaceName);
    }
    if (!UserIdentityConstants.USER.equals(authType)
        && !UserIdentityConstants.CONSUMER.equals(authType)) {
      return false;
    }
    if (hasAssignRolePermission(appId)) {
      return true;
    }
    if (!UserIdentityConstants.USER.equals(authType)) {
      return false;
    }
    if (namespaceName != null && env != null) {
      if (clusterName != null) {
        return userPermissionValidator.hasOperateNamespacePermission(appId, env, clusterName,
            namespaceName);
      }
      return userPermissionValidator.hasOperateNamespacePermissionInEnv(appId, env, namespaceName);
    }
    if (namespaceName != null) {
      return userPermissionValidator.hasOperateNamespacePermissionInAnyEnv(appId, namespaceName);
    }
    if (env == null || clusterName == null) {
      return false;
    }
    return userPermissionValidator.hasOperateNamespacesInClusterPermission(appId, env, clusterName);
  }

  @Override
  public boolean hasCreateNamespacePermission(String appId) {
    return getDelegate().hasCreateNamespacePermission(appId);
  }

  public boolean hasCreateNamespacePermission(String appId, String env, String clusterName,
      String namespaceName) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasCreateNamespacePermission(appId, env, clusterName,
          namespaceName);
    }
    return getDelegate().hasCreateNamespacePermission(appId);
  }

  @Override
  public boolean hasCreateAppNamespacePermission(String appId, AppNamespace appNamespace) {
    return getDelegate().hasCreateAppNamespacePermission(appId, appNamespace);
  }

  @Override
  public boolean hasCreateClusterPermission(String appId) {
    return getDelegate().hasCreateClusterPermission(appId);
  }

  public boolean hasCreateClusterPermission(String appId, String env, String clusterName) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasCreateClusterPermission(appId, env, clusterName);
    }
    return getDelegate().hasCreateClusterPermission(appId);
  }

  @Override
  public boolean isSuperAdmin() {
    return getDelegate().isSuperAdmin();
  }

  @Override
  public boolean hasReadApplicationPermission(String appId) {
    return getDelegate().hasReadApplicationPermission(appId);
  }

  @Override
  public boolean shouldHideConfigToCurrentUser(String appId, String env, String clusterName,
      String namespaceName) {
    return getDelegate().shouldHideConfigToCurrentUser(appId, env, clusterName, namespaceName);
  }

  public boolean shouldHideBranchConfigFromUserToken(String appId, String env, String clusterName,
      String namespaceName) {
    return UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        && userTokenPermissionValidator.shouldHideBranchConfigBeforeLookup(appId, env, clusterName,
            namespaceName);
  }

  public boolean shouldHideBranchConfigFromUserToken(String appId, String env, String clusterName,
      String namespaceName, String branchName) {
    return UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        && userTokenPermissionValidator.shouldHideConfigToCurrentUser(appId, env, clusterName,
            namespaceName, branchName);
  }

  @Override
  public boolean hasCreateApplicationPermission() {
    return getDelegate().hasCreateApplicationPermission();
  }

  @Override
  public boolean hasCreateApplicationPermission(String userId) {
    return getDelegate().hasCreateApplicationPermission(userId);
  }

  /**
   * Permission to register an existing app in one environment. User tokens are checked against
   * the target app-env scope; other auth types keep the create-application check. Callers that
   * distinguish auth types (for example the Portal user's app-admin recovery allowance) keep
   * their own branches and only route user tokens here.
   */
  public boolean hasCreateApplicationInEnvPermission(String appId, String env) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasCreateApplicationInEnvPermission(appId, env);
    }
    return getDelegate().hasCreateApplicationPermission();
  }

  /**
   * Permission to delete one cluster, preserving each auth type's existing boundary: Portal
   * users need super-admin, consumers need app-admin, and user tokens need a super-admin owner,
   * the {@code system:admin} operation, and a scope covering the whole target cluster.
   */
  public boolean hasDeleteClusterPermission(String appId, String env, String clusterName) {
    String type = UserIdentityContextHolder.getAuthType();
    if (UserIdentityConstants.USER_TOKEN.equals(type)) {
      return userTokenPermissionValidator.hasDeleteClusterPermission(appId, env, clusterName);
    }
    if (UserIdentityConstants.CONSUMER.equals(type)) {
      return getDelegate().isAppAdmin(appId);
    }
    return getDelegate().isSuperAdmin();
  }

  /**
   * Permission to update one app. Other auth types keep the app-admin check; user tokens may use
   * either the {@code app:manage-role} path or a {@code system:admin} token scoped to the whole
   * app.
   */
  public boolean hasUpdateApplicationPermission(String appId) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasUpdateApplicationPermission(appId);
    }
    return getDelegate().isAppAdmin(appId);
  }

  /**
   * Permission to delete one app. Other auth types keep the super-admin check; user tokens need
   * a super-admin owner, the {@code system:admin} operation, and a scope covering the whole app.
   */
  public boolean hasDeleteApplicationPermission(String appId) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasDeleteApplicationPermission(appId);
    }
    return getDelegate().isSuperAdmin();
  }

  @Override
  public boolean hasManageUsersPermission() {
    return getDelegate().hasManageUsersPermission();
  }

  @Override
  public boolean hasDeleteNamespacePermission(String appId) {
    return getDelegate().hasDeleteNamespacePermission(appId);
  }

  public boolean hasDeleteNamespacePermission(String appId, String env, String clusterName,
      String namespaceName) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasDeleteNamespacePermission(appId, env, clusterName,
          namespaceName);
    }
    return getDelegate().hasDeleteNamespacePermission(appId);
  }

  public boolean hasDeleteAppNamespacePermission(String appId, String namespaceName) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasDeleteAppNamespacePermission(appId, namespaceName);
    }
    return getDelegate().hasDeleteNamespacePermission(appId);
  }

  public boolean hasAnyUserTokenOperation(Collection<String> operations) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      return userTokenPermissionValidator.hasAnyOperation(operations);
    }
    return true;
  }

  @Override
  public boolean hasManageAppMasterPermission(String appId) {
    return getDelegate().hasManageAppMasterPermission(appId);
  }
}
