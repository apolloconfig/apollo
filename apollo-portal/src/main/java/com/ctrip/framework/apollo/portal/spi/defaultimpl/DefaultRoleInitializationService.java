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
package com.ctrip.framework.apollo.portal.spi.defaultimpl;

import com.ctrip.framework.apollo.common.entity.App;
import com.ctrip.framework.apollo.common.entity.BaseEntity;
import com.ctrip.framework.apollo.core.ConfigConsts;
import com.ctrip.framework.apollo.portal.environment.Env;
import com.ctrip.framework.apollo.portal.component.config.PortalConfig;
import com.ctrip.framework.apollo.portal.constant.PermissionType;
import com.ctrip.framework.apollo.portal.constant.RoleType;
import com.ctrip.framework.apollo.portal.entity.po.Permission;
import com.ctrip.framework.apollo.portal.entity.po.Role;
import com.ctrip.framework.apollo.portal.repository.PermissionRepository;
import com.ctrip.framework.apollo.portal.service.RoleInitializationService;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.service.SystemRoleManagerService;
import com.ctrip.framework.apollo.portal.util.RoleUtils;
import com.google.common.collect.Sets;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Created by timothy on 2017/4/26.
 */
public class DefaultRoleInitializationService implements RoleInitializationService {

  private final RolePermissionService rolePermissionService;
  private final PortalConfig portalConfig;
  private final PermissionRepository permissionRepository;

  public DefaultRoleInitializationService(final RolePermissionService rolePermissionService,
      final PortalConfig portalConfig, final PermissionRepository permissionRepository) {
    this.rolePermissionService = rolePermissionService;
    this.portalConfig = portalConfig;
    this.permissionRepository = permissionRepository;
  }

  @Transactional
  @Override
  public void initAppRoles(App app) {
    String appId = app.getAppId();

    String appMasterRoleName = RoleUtils.buildAppMasterRoleName(appId);

    // has created before
    if (rolePermissionService.findRoleByRoleName(appMasterRoleName) != null) {
      return;
    }
    String operator = app.getDataChangeCreatedBy();
    // create app permissions
    createAppMasterRole(appId, operator);
    // create manageAppMaster permission
    createManageAppMasterRole(appId, operator);

    // assign master role to user
    rolePermissionService.assignRoleToUsers(RoleUtils.buildAppMasterRoleName(appId),
        Sets.newHashSet(app.getOwnerName()), operator);

    initNamespaceRoles(appId, ConfigConsts.NAMESPACE_APPLICATION, operator);
    initNamespaceEnvRoles(appId, ConfigConsts.NAMESPACE_APPLICATION, operator);

    // assign modify、release namespace role to user
    rolePermissionService.assignRoleToUsers(RoleUtils.buildNamespaceRoleName(appId,
        ConfigConsts.NAMESPACE_APPLICATION, RoleType.MODIFY_NAMESPACE),
        Sets.newHashSet(app.getOwnerName()), operator);
    rolePermissionService.assignRoleToUsers(RoleUtils.buildNamespaceRoleName(appId,
        ConfigConsts.NAMESPACE_APPLICATION, RoleType.RELEASE_NAMESPACE),
        Sets.newHashSet(app.getOwnerName()), operator);

  }

  @Transactional
  @Override
  public void initNamespaceRoles(String appId, String namespaceName, String operator) {

    String modifyNamespaceRoleName = RoleUtils.buildModifyNamespaceRoleName(appId, namespaceName);
    if (rolePermissionService.findRoleByRoleName(modifyNamespaceRoleName) == null) {
      createNamespaceRole(appId, namespaceName, PermissionType.MODIFY_NAMESPACE,
          modifyNamespaceRoleName, operator);
    }

    String releaseNamespaceRoleName = RoleUtils.buildReleaseNamespaceRoleName(appId, namespaceName);
    if (rolePermissionService.findRoleByRoleName(releaseNamespaceRoleName) == null) {
      createNamespaceRole(appId, namespaceName, PermissionType.RELEASE_NAMESPACE,
          releaseNamespaceRoleName, operator);
    }
  }

  @Transactional
  @Override
  public void initNamespaceEnvRoles(String appId, String namespaceName, String operator) {
    List<Env> portalEnvs = portalConfig.portalSupportedEnvs();

    for (Env env : portalEnvs) {
      initNamespaceSpecificEnvRoles(appId, namespaceName, env.toString(), operator);
    }
  }

  @Transactional
  @Override
  public void initNamespaceSpecificEnvRoles(String appId, String namespaceName, String env,
      String operator) {
    String normalizedEnv = normalizeEnv(env);
    String modifyNamespaceEnvRoleName =
        RoleUtils.buildModifyNamespaceRoleName(appId, namespaceName, normalizedEnv);
    if (rolePermissionService.findRoleByRoleName(modifyNamespaceEnvRoleName) == null) {
      createNamespaceEnvRole(appId, namespaceName, PermissionType.MODIFY_NAMESPACE, normalizedEnv,
          modifyNamespaceEnvRoleName, operator);
    }

    String releaseNamespaceEnvRoleName =
        RoleUtils.buildReleaseNamespaceRoleName(appId, namespaceName, normalizedEnv);
    if (rolePermissionService.findRoleByRoleName(releaseNamespaceEnvRoleName) == null) {
      createNamespaceEnvRole(appId, namespaceName, PermissionType.RELEASE_NAMESPACE, normalizedEnv,
          releaseNamespaceEnvRoleName, operator);
    }
  }

  @Transactional
  @Override
  public void initCreateAppRole() {
    initSystemRole(SystemRoleManagerService.CREATE_APPLICATION_ROLE_NAME,
        PermissionType.CREATE_APPLICATION);
  }

  @Transactional
  @Override
  public void initManageUsersRole() {
    initSystemRole(SystemRoleManagerService.MANAGE_USERS_ROLE_NAME, PermissionType.MANAGE_USERS);
  }

  private void initSystemRole(String roleName, String permissionType) {
    if (rolePermissionService.findRoleByRoleName(roleName) != null) {
      return;
    }
    Permission permission = permissionRepository.findTopByPermissionTypeAndTargetId(permissionType,
        SystemRoleManagerService.SYSTEM_PERMISSION_TARGET_ID);
    if (permission == null) {
      permission = createPermission(SystemRoleManagerService.SYSTEM_PERMISSION_TARGET_ID,
          permissionType, "apollo");
      rolePermissionService.createPermission(permission);
    }
    Role role = createRole(roleName, "apollo");
    rolePermissionService.createRoleWithPermissions(role, Sets.newHashSet(permission.getId()));
  }

  @Transactional
  public void createManageAppMasterRole(String appId, String operator) {
    Permission permission = createPermission(appId, PermissionType.MANAGE_APP_MASTER, operator);
    rolePermissionService.createPermission(permission);
    Role role =
        createRole(RoleUtils.buildAppRoleName(appId, PermissionType.MANAGE_APP_MASTER), operator);
    Set<Long> permissionIds = new HashSet<>();
    permissionIds.add(permission.getId());
    rolePermissionService.createRoleWithPermissions(role, permissionIds);
  }

  // fix historical data
  @Transactional
  @Override
  public void initManageAppMasterRole(String appId, String operator) {
    String manageAppMasterRoleName =
        RoleUtils.buildAppRoleName(appId, PermissionType.MANAGE_APP_MASTER);
    if (rolePermissionService.findRoleByRoleName(manageAppMasterRoleName) != null) {
      return;
    }
    synchronized (DefaultRoleInitializationService.class) {
      createManageAppMasterRole(appId, operator);
    }
  }

  @Transactional
  @Override
  public void initClusterNamespaceRoles(String appId, String env, String clusterName,
      String operator) {
    String normalizedEnv = normalizeEnv(env);
    String modifyNamespacesInClusterRoleName =
        RoleUtils.buildModifyNamespacesInClusterRoleName(appId, normalizedEnv, clusterName);
    if (rolePermissionService.findRoleByRoleName(modifyNamespacesInClusterRoleName) == null) {
      createClusterRole(appId, normalizedEnv, clusterName,
          PermissionType.MODIFY_NAMESPACES_IN_CLUSTER, modifyNamespacesInClusterRoleName, operator);
    }

    String releaseNamespacesInClusterRoleName =
        RoleUtils.buildReleaseNamespacesInClusterRoleName(appId, normalizedEnv, clusterName);
    if (rolePermissionService.findRoleByRoleName(releaseNamespacesInClusterRoleName) == null) {
      createClusterRole(appId, normalizedEnv, clusterName,
          PermissionType.RELEASE_NAMESPACES_IN_CLUSTER, releaseNamespacesInClusterRoleName,
          operator);
    }
  }

  private String normalizeEnv(String env) {
    Env transformed = Env.transformEnv(env);
    return Env.UNKNOWN.equals(transformed) ? env : transformed.getName();
  }

  private void createAppMasterRole(String appId, String operator) {
    Set<Permission> appPermissions = Stream
        .of(PermissionType.CREATE_CLUSTER, PermissionType.CREATE_NAMESPACE,
            PermissionType.ASSIGN_ROLE)
        .map(permissionType -> createPermission(appId, permissionType, operator))
        .collect(Collectors.toSet());
    Set<Permission> createdAppPermissions = rolePermissionService.createPermissions(appPermissions);
    Set<Long> appPermissionIds =
        createdAppPermissions.stream().map(BaseEntity::getId).collect(Collectors.toSet());

    // create app master role
    Role appMasterRole = createRole(RoleUtils.buildAppMasterRoleName(appId), operator);

    rolePermissionService.createRoleWithPermissions(appMasterRole, appPermissionIds);
  }

  private Permission createPermission(String targetId, String permissionType, String operator) {
    Permission permission = new Permission();
    permission.setPermissionType(permissionType);
    permission.setTargetId(targetId);
    permission.setDataChangeCreatedBy(operator);
    permission.setDataChangeLastModifiedBy(operator);
    return permission;
  }

  private Role createRole(String roleName, String operator) {
    Role role = new Role();
    role.setRoleName(roleName);
    role.setDataChangeCreatedBy(operator);
    role.setDataChangeLastModifiedBy(operator);
    return role;
  }

  private void createNamespaceRole(String appId, String namespaceName, String permissionType,
      String roleName, String operator) {

    Permission permission = createPermission(RoleUtils.buildNamespaceTargetId(appId, namespaceName),
        permissionType, operator);
    Permission createdPermission = rolePermissionService.createPermission(permission);

    Role role = createRole(roleName, operator);
    rolePermissionService.createRoleWithPermissions(role,
        Sets.newHashSet(createdPermission.getId()));
  }

  private void createNamespaceEnvRole(String appId, String namespaceName, String permissionType,
      String env, String roleName, String operator) {
    Permission permission = createPermission(
        RoleUtils.buildNamespaceTargetId(appId, namespaceName, env), permissionType, operator);
    Permission createdPermission = rolePermissionService.createPermission(permission);

    Role role = createRole(roleName, operator);
    rolePermissionService.createRoleWithPermissions(role,
        Sets.newHashSet(createdPermission.getId()));
  }

  private void createClusterRole(String appId, String env, String clusterName,
      String permissionType, String roleName, String operator) {
    Permission permission = createPermission(
        RoleUtils.buildClusterTargetId(appId, env, clusterName), permissionType, operator);
    Permission createdPermission = rolePermissionService.createPermission(permission);

    Role role = createRole(roleName, operator);
    rolePermissionService.createRoleWithPermissions(role,
        Sets.newHashSet(createdPermission.getId()));
  }
}
