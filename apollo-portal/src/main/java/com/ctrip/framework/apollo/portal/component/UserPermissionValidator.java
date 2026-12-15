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
import com.ctrip.framework.apollo.portal.component.config.PortalConfig;
import com.ctrip.framework.apollo.portal.constant.PermissionType;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.entity.po.Permission;
import com.ctrip.framework.apollo.portal.entity.po.Role;
import com.ctrip.framework.apollo.portal.environment.Env;
import com.ctrip.framework.apollo.portal.service.AppNamespaceService;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.service.SystemRoleManagerService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.util.RoleUtils;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.springframework.stereotype.Component;

@Component("userPermissionValidator")
public class UserPermissionValidator extends AbstractPermissionValidator
    implements PermissionValidator {

  private final UserInfoHolder userInfoHolder;
  private final RolePermissionService rolePermissionService;
  private final PortalConfig portalConfig;
  private final AppNamespaceService appNamespaceService;
  private final SystemRoleManagerService systemRoleManagerService;

  public UserPermissionValidator(final UserInfoHolder userInfoHolder,
      final RolePermissionService rolePermissionService, final PortalConfig portalConfig,
      final AppNamespaceService appNamespaceService,
      final SystemRoleManagerService systemRoleManagerService) {
    this.userInfoHolder = userInfoHolder;
    this.rolePermissionService = rolePermissionService;
    this.portalConfig = portalConfig;
    this.appNamespaceService = appNamespaceService;
    this.systemRoleManagerService = systemRoleManagerService;
  }


  @Override
  public boolean hasCreateAppNamespacePermission(String appId, AppNamespace appNamespace) {

    boolean isPublicAppNamespace = appNamespace.isPublic();

    if (portalConfig.canAppAdminCreatePrivateNamespace() || isPublicAppNamespace) {
      return hasCreateNamespacePermission(appId);
    }

    return isSuperAdmin();
  }


  @Override
  public boolean isSuperAdmin() {
    return rolePermissionService.isSuperAdmin(userInfoHolder.getUser().getUserId());
  }

  @Override
  public boolean shouldHideConfigToCurrentUser(String appId, String env, String clusterName,
      String namespaceName) {
    // Normalize env to ensure consistency with permission checks
    String normalizedEnv = normalizeEnv(env);

    // 1. check whether the current environment enables member only function
    if (!portalConfig.isConfigViewMemberOnly(normalizedEnv)) {
      return false;
    }

    // 2. public namespace is open to every one
    AppNamespace appNamespace = appNamespaceService.findByAppIdAndName(appId, namespaceName);
    if (appNamespace != null && appNamespace.isPublic()) {
      return false;
    }

    // 3. check app admin and operate permissions
    return !isAppAdmin(appId)
        && !hasOperateNamespacePermission(appId, normalizedEnv, clusterName, namespaceName);
  }

  @Override
  public boolean hasCreateApplicationPermission() {
    return systemRoleManagerService
        .hasCreateApplicationPermission(userInfoHolder.getUser().getUserId());
  }

  @Override
  public boolean hasCreateApplicationPermission(String userId) {
    return systemRoleManagerService.hasCreateApplicationPermission(userId);
  }

  @Override
  public boolean hasManageUsersPermission() {
    return systemRoleManagerService.hasManageUsersPermission(userInfoHolder.getUser().getUserId());
  }

  @Override
  public boolean hasManageAppMasterPermission(String appId) {
    // the manage app master permission might not be initialized, so we need to check isSuperAdmin
    // first
    return isSuperAdmin() || (hasAssignRolePermission(appId) && systemRoleManagerService
        .hasManageAppMasterPermission(userInfoHolder.getUser().getUserId(), appId));
  }

  /**
   * Whether the current user holds any role in the given app, i.e. is a member of the app.
   */
  public boolean isAppMember(String appId) {
    if (appId == null) {
      return false;
    }
    UserInfo user = userInfoHolder.getUser();
    if (user == null || user.getUserId() == null) {
      return false;
    }
    List<Role> userRoles = rolePermissionService.findUserRoles(user.getUserId());
    if (userRoles == null) {
      return false;
    }
    for (Role role : userRoles) {
      if (role != null && role.getRoleName() != null
          && appId.equals(RoleUtils.extractAppIdFromRoleName(role.getRoleName()))) {
        return true;
      }
    }
    return false;
  }

  /**
   * Whether the current user can operate (modify or release) the namespace in any env, either via
   * the env-independent namespace permission or via an env-specific one for a supported env. The
   * env-specific target ids use the env name string, matching how the env roles are created (see
   * DefaultRoleInitializationService, which passes env.toString()).
   */
  public boolean hasOperateNamespacePermissionInAnyEnv(String appId, String namespaceName) {
    List<Permission> requiredPermissions = new ArrayList<>();
    String targetId = RoleUtils.buildNamespaceTargetId(appId, namespaceName);
    requiredPermissions.add(new Permission(PermissionType.MODIFY_NAMESPACE, targetId));
    requiredPermissions.add(new Permission(PermissionType.RELEASE_NAMESPACE, targetId));
    List<Env> envs = portalConfig.portalSupportedEnvs();
    if (envs != null) {
      for (Env env : envs) {
        if (env == null) {
          continue;
        }
        String envTargetId = RoleUtils.buildNamespaceTargetId(appId, namespaceName, env.toString());
        requiredPermissions.add(new Permission(PermissionType.MODIFY_NAMESPACE, envTargetId));
        requiredPermissions.add(new Permission(PermissionType.RELEASE_NAMESPACE, envTargetId));
      }
    }
    return hasPermissions(requiredPermissions);
  }

  /**
   * Whether the current user can operate (modify or release) the namespace in the given env,
   * either via the env-independent namespace permission or via an env-specific one. Unlike
   * {@link PermissionValidator#hasOperateNamespacePermission(String, String, String, String)},
   * this does not consult any cluster permission: the env-namespace role-user endpoints pass no
   * cluster, so a cluster-only permission (e.g. on the {@code default} cluster) must not grant
   * access to arbitrary namespaces in the app.
   */
  public boolean hasOperateNamespacePermissionInEnv(String appId, String env,
      String namespaceName) {
    String normalizedEnv = normalizeEnv(env);
    List<Permission> requiredPermissions = Arrays.asList(
        new Permission(PermissionType.MODIFY_NAMESPACE,
            RoleUtils.buildNamespaceTargetId(appId, namespaceName)),
        new Permission(PermissionType.MODIFY_NAMESPACE,
            RoleUtils.buildNamespaceTargetId(appId, namespaceName, normalizedEnv)),
        new Permission(PermissionType.RELEASE_NAMESPACE,
            RoleUtils.buildNamespaceTargetId(appId, namespaceName)),
        new Permission(PermissionType.RELEASE_NAMESPACE,
            RoleUtils.buildNamespaceTargetId(appId, namespaceName, normalizedEnv)));
    return hasPermissions(requiredPermissions);
  }

  @Override
  protected boolean hasPermissions(List<Permission> requiredPerms) {
    if (requiredPerms == null || requiredPerms.isEmpty()) {
      return false;
    }
    String userId = userInfoHolder.getUser().getUserId();
    return rolePermissionService.hasAnyPermission(userId, requiredPerms);
  }
}
