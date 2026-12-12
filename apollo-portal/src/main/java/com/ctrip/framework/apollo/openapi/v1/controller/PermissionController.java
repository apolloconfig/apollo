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
package com.ctrip.framework.apollo.openapi.v1.controller;

import com.ctrip.framework.apollo.audit.annotation.ApolloAuditLog;
import com.ctrip.framework.apollo.audit.annotation.OpType;
import com.ctrip.framework.apollo.openapi.api.PermissionManagementApi;
import com.ctrip.framework.apollo.openapi.model.OpenAppRoleUserDTO;
import com.ctrip.framework.apollo.openapi.model.OpenClusterNamespaceRoleUserDTO;
import com.ctrip.framework.apollo.openapi.model.OpenEnvNamespaceRoleUserDTO;
import com.ctrip.framework.apollo.openapi.model.OpenNamespaceRoleUserDTO;
import com.ctrip.framework.apollo.openapi.model.OpenPermissionConditionDTO;
import com.ctrip.framework.apollo.openapi.server.service.PermissionOpenApiService;
import com.ctrip.framework.apollo.portal.component.UnifiedPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserIdentityContextHolder;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.RestController;

/**
 * OpenAPI v1 controller for permission checks and role management.
 */
@RestController("openapiPermissionController")
public class PermissionController implements PermissionManagementApi {

  private final PermissionOpenApiService permissionOpenApiService;
  private final OpenApiOperatorResolver operatorResolver;
  private final UnifiedPermissionValidator unifiedPermissionValidator;

  public PermissionController(PermissionOpenApiService permissionOpenApiService,
      OpenApiOperatorResolver operatorResolver,
      UnifiedPermissionValidator unifiedPermissionValidator) {
    this.permissionOpenApiService = permissionOpenApiService;
    this.operatorResolver = operatorResolver;
    this.unifiedPermissionValidator = unifiedPermissionValidator;
  }

  @Override
  @PreAuthorize(value = "@unifiedPermissionValidator.isSuperAdmin()")
  @ApolloAuditLog(type = OpType.CREATE, name = "Auth.addCreateApplicationRoleToUser")
  public ResponseEntity<Void> addCreateApplicationRoleToUsers(String operator,
      List<String> requestBody) {
    permissionOpenApiService.addCreateApplicationRoleToUsers(requestBody,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(value = "@unifiedPermissionValidator.isSuperAdmin()")
  @ApolloAuditLog(type = OpType.CREATE, name = "Auth.addManageAppMasterRoleToUser")
  public ResponseEntity<Void> addManageAppMasterRoleToUser(String appId, String userId,
      String operator) {
    permissionOpenApiService.addManageAppMasterRoleToUser(appId, userId,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(value = "@unifiedPermissionValidator.hasManageAppMasterPermission(#appId)")
  @ApolloAuditLog(type = OpType.CREATE, name = "Auth.assignAppRoleToUser")
  public ResponseEntity<Void> assignAppRoleToUser(String appId, String roleType, String userId,
      String operator, String body) {
    permissionOpenApiService.assignAppRoleToUser(appId, roleType, userId,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(
      value = "@unifiedPermissionValidator.hasAssignRolePermission(#appId, #env, #clusterName, null)")
  @ApolloAuditLog(type = OpType.CREATE, name = "Auth.assignClusterNamespaceRoleToUser")
  public ResponseEntity<Void> assignClusterNamespaceRoleToUser(String appId, String env,
      String clusterName, String roleType, String userId, String operator) {
    requireAppRoleWritePermission(appId, env, clusterName, null);
    permissionOpenApiService.assignClusterNamespaceRoleToUser(appId, env, clusterName, roleType,
        userId, operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(
      value = "@unifiedPermissionValidator.hasAssignRolePermission(#appId, #env, null, #namespaceName)")
  @ApolloAuditLog(type = OpType.CREATE, name = "Auth.assignNamespaceEnvRoleToUser")
  public ResponseEntity<Void> assignNamespaceEnvRoleToUser(String appId, String env,
      String namespaceName, String roleType, String userId, String operator) {
    requireAppRoleWritePermission(appId, env, null, namespaceName);
    permissionOpenApiService.assignNamespaceEnvRoleToUser(appId, env, namespaceName, roleType,
        userId, operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(
      value = "@unifiedPermissionValidator.hasAssignRolePermission(#appId, null, null, #namespaceName)")
  @ApolloAuditLog(type = OpType.CREATE, name = "Auth.assignNamespaceRoleToUser")
  public ResponseEntity<Void> assignNamespaceRoleToUser(String appId, String namespaceName,
      String roleType, String userId, String operator) {
    requireAppRoleWritePermission(appId, null, null, namespaceName);
    permissionOpenApiService.assignNamespaceRoleToUser(appId, namespaceName, roleType, userId,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(value = "@unifiedPermissionValidator.isSuperAdmin()")
  @ApolloAuditLog(type = OpType.DELETE, name = "Auth.deleteCreateApplicationRoleFromUser")
  public ResponseEntity<Void> deleteCreateApplicationRoleFromUser(String userId, String operator) {
    permissionOpenApiService.deleteCreateApplicationRoleFromUser(userId,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  public ResponseEntity<OpenAppRoleUserDTO> getAppRoles(String appId) {
    requireRoleUserReadPermission(appId);
    return ResponseEntity.ok(permissionOpenApiService.getAppRoles(appId));
  }

  @Override
  public ResponseEntity<OpenClusterNamespaceRoleUserDTO> getClusterNamespaceRoles(String appId,
      String env, String clusterName) {
    requireRoleUserReadPermission(appId, env, clusterName, null);
    return ResponseEntity
        .ok(permissionOpenApiService.getClusterNamespaceRoles(appId, env, clusterName));
  }

  @Override
  @PreAuthorize(value = "@unifiedPermissionValidator.isSuperAdmin()")
  public ResponseEntity<List<String>> getCreateApplicationRoleUsers() {
    return ResponseEntity.ok(permissionOpenApiService.getCreateApplicationRoleUsers());
  }

  @Override
  public ResponseEntity<OpenEnvNamespaceRoleUserDTO> getNamespaceEnvRoleUsers(String appId,
      String env, String namespaceName) {
    requireRoleUserReadPermission(appId, env, null, namespaceName);
    return ResponseEntity
        .ok(permissionOpenApiService.getNamespaceEnvRoleUsers(appId, env, namespaceName));
  }

  @Override
  public ResponseEntity<OpenNamespaceRoleUserDTO> getNamespaceRoles(String appId,
      String namespaceName) {
    requireRoleUserReadPermission(appId, null, null, namespaceName);
    return ResponseEntity.ok(permissionOpenApiService.getNamespaceRoles(appId, namespaceName));
  }

  @Override
  public ResponseEntity<OpenPermissionConditionDTO> hasAppPermission(String appId,
      String permissionType, String userId) {
    requireAppRoleReadPermission(appId);
    return ResponseEntity
        .ok(permissionOpenApiService.hasAppPermission(appId, permissionType, userId));
  }

  @Override
  public ResponseEntity<OpenPermissionConditionDTO> hasClusterNamespacePermission(String appId,
      String env, String clusterName, String permissionType, String userId) {
    requireAppRoleReadPermission(appId, env, clusterName, null);
    return ResponseEntity.ok(permissionOpenApiService.hasClusterNamespacePermission(appId, env,
        clusterName, permissionType, userId));
  }

  @Override
  public ResponseEntity<Map<String, Boolean>> hasCreateApplicationPermission(String userId) {
    requireSystemRoleReadPermission();
    return ResponseEntity.ok(permissionOpenApiService.hasCreateApplicationPermission(userId));
  }

  @Override
  public ResponseEntity<OpenPermissionConditionDTO> hasEnvNamespacePermission(String appId,
      String env, String namespaceName, String permissionType, String userId) {
    requireAppRoleReadPermission(appId, env, null, namespaceName);
    return ResponseEntity.ok(permissionOpenApiService.hasEnvNamespacePermission(appId, env,
        namespaceName, permissionType, userId));
  }

  @Override
  public ResponseEntity<OpenPermissionConditionDTO> hasNamespacePermission(String appId,
      String namespaceName, String permissionType, String userId) {
    requireAppRoleReadPermission(appId, null, null, namespaceName);
    return ResponseEntity.ok(permissionOpenApiService.hasNamespacePermission(appId, namespaceName,
        permissionType, userId));
  }

  @Override
  public ResponseEntity<OpenPermissionConditionDTO> hasRootPermission(String userId) {
    requireSystemRoleReadPermission();
    return ResponseEntity.ok(permissionOpenApiService.hasRootPermission(userId));
  }

  @Override
  @ApolloAuditLog(type = OpType.CREATE, name = "Auth.initAppPermission")
  public ResponseEntity<Void> initAppPermission(String appId, String namespaceName,
      String operator) {
    requireAssignRolePermission(appId, null, null, namespaceName);
    permissionOpenApiService.initAppPermission(appId, namespaceName,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @ApolloAuditLog(type = OpType.CREATE, name = "Auth.initClusterNamespacePermission")
  public ResponseEntity<Void> initClusterNamespacePermission(String appId, String env,
      String clusterName, String operator) {
    requireAssignRolePermission(appId, env, clusterName, null);
    permissionOpenApiService.initClusterNamespacePermission(appId, env, clusterName,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  public ResponseEntity<Map<String, Boolean>> isManageAppMasterPermissionEnabled() {
    requireSystemRoleReadPermission();
    return ResponseEntity.ok(permissionOpenApiService.isManageAppMasterPermissionEnabled());
  }

  @Override
  @PreAuthorize(value = "@unifiedPermissionValidator.hasManageAppMasterPermission(#appId)")
  @ApolloAuditLog(type = OpType.DELETE, name = "Auth.removeAppRoleFromUser")
  public ResponseEntity<Void> removeAppRoleFromUser(String appId, String roleType, String userId,
      String operator) {
    permissionOpenApiService.removeAppRoleFromUser(appId, roleType, userId,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(
      value = "@unifiedPermissionValidator.hasAssignRolePermission(#appId, #env, #clusterName, null)")
  @ApolloAuditLog(type = OpType.DELETE, name = "Auth.removeClusterNamespaceRoleFromUser")
  public ResponseEntity<Void> removeClusterNamespaceRoleFromUser(String appId, String env,
      String clusterName, String roleType, String userId, String operator) {
    requireAppRoleWritePermission(appId, env, clusterName, null);
    permissionOpenApiService.removeClusterNamespaceRoleFromUser(appId, env, clusterName, roleType,
        userId, operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(value = "@unifiedPermissionValidator.isSuperAdmin()")
  @ApolloAuditLog(type = OpType.DELETE, name = "Auth.forbidManageAppMaster")
  public ResponseEntity<Void> removeManageAppMasterRoleFromUser(String appId, String userId,
      String operator) {
    permissionOpenApiService.removeManageAppMasterRoleFromUser(appId, userId,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(
      value = "@unifiedPermissionValidator.hasAssignRolePermission(#appId, #env, null, #namespaceName)")
  @ApolloAuditLog(type = OpType.DELETE, name = "Auth.removeNamespaceEnvRoleFromUser")
  public ResponseEntity<Void> removeNamespaceEnvRoleFromUser(String appId, String env,
      String namespaceName, String roleType, String userId, String operator) {
    requireAppRoleWritePermission(appId, env, null, namespaceName);
    permissionOpenApiService.removeNamespaceEnvRoleFromUser(appId, env, namespaceName, roleType,
        userId, operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  @Override
  @PreAuthorize(
      value = "@unifiedPermissionValidator.hasAssignRolePermission(#appId, null, null, #namespaceName)")
  @ApolloAuditLog(type = OpType.DELETE, name = "Auth.removeNamespaceRoleFromUser")
  public ResponseEntity<Void> removeNamespaceRoleFromUser(String appId, String namespaceName,
      String roleType, String userId, String operator) {
    requireAppRoleWritePermission(appId, null, null, namespaceName);
    permissionOpenApiService.removeNamespaceRoleFromUser(appId, namespaceName, roleType, userId,
        operatorResolver.resolve(operator));
    return ResponseEntity.ok().build();
  }

  /**
   * Permission-init creates role records for an app, so it requires the same assign-role
   * permission as the assign/remove role endpoints, for every identity type; user access tokens
   * are additionally checked against their env/cluster/namespace scope. Role-user reads disclose
   * role holders: assign-role permission always allows them, and a Portal session user who is a
   * member of the app (or can operate the namespace/cluster) may also read them, while consumer
   * and user-token identities keep the assign-role requirement (scoped for tokens). Unknown or
   * anonymous identities are denied with a 403, never escalated to a 500 via the delegate lookup
   * in {@code hasAssignRolePermission}. The has* permission probes intentionally keep their
   * pre-existing authorization model (only user access tokens are restricted, to scoped
   * assign-role permission for app probes and super admin for system probes); tightening them is
   * tracked separately from this fix.
   */
  private void requireAssignRolePermission(String appId, String env, String clusterName,
      String namespaceName) {
    String authType = UserIdentityContextHolder.getAuthType();
    boolean allowed;
    if (UserIdentityConstants.USER_TOKEN.equals(authType)) {
      allowed = unifiedPermissionValidator.hasAssignRolePermission(appId, env, clusterName,
          namespaceName);
    } else if (UserIdentityConstants.USER.equals(authType)
        || UserIdentityConstants.CONSUMER.equals(authType)) {
      allowed = unifiedPermissionValidator.hasAssignRolePermission(appId);
    } else {
      allowed = false;
    }
    if (!allowed) {
      throw new AccessDeniedException("Assign role permission is required");
    }
  }

  private void requireRoleUserReadPermission(String appId) {
    if (!unifiedPermissionValidator.hasRoleUserReadPermission(appId)) {
      throw new AccessDeniedException("Assign role or app member permission is required");
    }
  }

  private void requireRoleUserReadPermission(String appId, String env, String clusterName,
      String namespaceName) {
    if (!unifiedPermissionValidator.hasRoleUserReadPermission(appId, env, clusterName,
        namespaceName)) {
      throw new AccessDeniedException("Assign role or app member permission is required");
    }
  }

  private void requireAppRoleReadPermission(String appId) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        && !unifiedPermissionValidator.hasAssignRolePermission(appId)) {
      throw new AccessDeniedException("Assign role permission is required");
    }
  }

  private void requireAppRoleReadPermission(String appId, String env, String clusterName,
      String namespaceName) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        && !unifiedPermissionValidator.hasAssignRolePermission(appId, env, clusterName,
            namespaceName)) {
      throw new AccessDeniedException("Assign role permission is required");
    }
  }

  private void requireAppRoleWritePermission(String appId, String env, String clusterName,
      String namespaceName) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        && !unifiedPermissionValidator.hasAssignRolePermission(appId, env, clusterName,
            namespaceName)) {
      throw new AccessDeniedException("Assign role permission is required");
    }
  }

  private void requireSystemRoleReadPermission() {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        && !unifiedPermissionValidator.isSuperAdmin()) {
      throw new AccessDeniedException("Super admin permission is required");
    }
  }
}
