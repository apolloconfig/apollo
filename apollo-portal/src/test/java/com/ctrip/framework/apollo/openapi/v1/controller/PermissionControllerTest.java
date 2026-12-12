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

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.openapi.model.OpenAppRoleUserDTO;
import com.ctrip.framework.apollo.openapi.model.OpenPermissionConditionDTO;
import com.ctrip.framework.apollo.openapi.server.service.PermissionOpenApiService;
import com.ctrip.framework.apollo.portal.component.UnifiedPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserIdentityContextHolder;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import java.util.Collections;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;

/**
 * Unit tests for OpenAPI permission controller user-token authorization gates.
 */
@ExtendWith(MockitoExtension.class)
class PermissionControllerTest {

  private static final String APP_ID = "sample-app";
  private static final String ENV = "DEV";
  private static final String CLUSTER = "default";
  private static final String NAMESPACE = "application";

  @Mock
  private PermissionOpenApiService permissionOpenApiService;

  @Mock
  private OpenApiOperatorResolver operatorResolver;

  @Mock
  private UnifiedPermissionValidator unifiedPermissionValidator;

  private PermissionController controller;

  @BeforeEach
  void setUp() {
    controller = new PermissionController(permissionOpenApiService, operatorResolver,
        unifiedPermissionValidator);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
  }

  @AfterEach
  void tearDown() {
    UserIdentityContextHolder.clear();
  }

  @Test
  void getAppRolesShouldRejectUserTokenWithoutAppManageRole() {
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID)).thenReturn(false);

    assertThatThrownBy(() -> controller.getAppRoles(APP_ID))
        .isInstanceOf(AccessDeniedException.class);

    verifyNoInteractions(permissionOpenApiService);
  }

  @Test
  void getAppRolesShouldAllowUserTokenWithAppManageRole() {
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID)).thenReturn(true);
    OpenAppRoleUserDTO response = new OpenAppRoleUserDTO();
    when(permissionOpenApiService.getAppRoles(APP_ID)).thenReturn(response);

    controller.getAppRoles(APP_ID);

    verify(permissionOpenApiService).getAppRoles(APP_ID);
  }

  @Test
  void hasAppPermissionShouldRejectUserTokenWithoutAppManageRole() {
    when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID)).thenReturn(false);

    assertThatThrownBy(() -> controller.hasAppPermission(APP_ID, "AssignRole", "apollo"))
        .isInstanceOf(AccessDeniedException.class);

    verify(permissionOpenApiService, never()).hasAppPermission(anyString(), anyString(),
        anyString());
  }

  @Test
  void getNamespaceEnvRoleUsersShouldRejectUserTokenWithoutNamespaceScope() {
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID, ENV, null, NAMESPACE))
        .thenReturn(false);

    assertThatThrownBy(() -> controller.getNamespaceEnvRoleUsers(APP_ID, ENV, NAMESPACE))
        .isInstanceOf(AccessDeniedException.class);

    verify(permissionOpenApiService, never()).getNamespaceEnvRoleUsers(anyString(), anyString(),
        anyString());
  }

  @Test
  void assignClusterNamespaceRoleShouldRejectUserTokenWithoutClusterScope() {
    when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID, ENV, CLUSTER, null))
        .thenReturn(false);

    assertThatThrownBy(() -> controller.assignClusterNamespaceRoleToUser(APP_ID, ENV, CLUSTER,
        "ModifyNamespace", "apollo", null)).isInstanceOf(AccessDeniedException.class);

    verify(permissionOpenApiService, never()).assignClusterNamespaceRoleToUser(anyString(),
        anyString(), anyString(), anyString(), anyString(), anyString());
  }

  @Test
  void hasRootPermissionShouldRejectUserTokenWithoutSystemAdmin() {
    when(unifiedPermissionValidator.isSuperAdmin()).thenReturn(false);

    assertThatThrownBy(() -> controller.hasRootPermission("apollo"))
        .isInstanceOf(AccessDeniedException.class);

    verify(permissionOpenApiService, never()).hasRootPermission(anyString());
  }

  @Test
  void hasRootPermissionShouldAllowUserTokenWithSystemAdmin() {
    when(unifiedPermissionValidator.isSuperAdmin()).thenReturn(true);
    when(permissionOpenApiService.hasRootPermission("apollo"))
        .thenReturn(new OpenPermissionConditionDTO());

    controller.hasRootPermission("apollo");

    verify(permissionOpenApiService).hasRootPermission("apollo");
  }

  @Test
  void hasCreateApplicationPermissionShouldRejectUserTokenWithoutSystemAdmin() {
    when(unifiedPermissionValidator.isSuperAdmin()).thenReturn(false);

    assertThatThrownBy(() -> controller.hasCreateApplicationPermission("apollo"))
        .isInstanceOf(AccessDeniedException.class);

    verify(permissionOpenApiService, never()).hasCreateApplicationPermission(anyString());
  }

  @Test
  void initAppPermissionShouldAllowUserTokenWithAppManageRole() {
    when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID, null, null, NAMESPACE))
        .thenReturn(true);
    when(operatorResolver.resolve(null)).thenReturn("token-user");

    controller.initAppPermission(APP_ID, NAMESPACE, null);

    verify(permissionOpenApiService).initAppPermission(APP_ID, NAMESPACE, "token-user");
  }

  @Test
  void isManageAppMasterPermissionEnabledShouldRejectUserTokenWithoutSystemAdmin() {
    when(unifiedPermissionValidator.isSuperAdmin()).thenReturn(false);

    assertThatThrownBy(() -> controller.isManageAppMasterPermissionEnabled())
        .isInstanceOf(AccessDeniedException.class);

    verify(permissionOpenApiService, never()).isManageAppMasterPermissionEnabled();
  }

  @Test
  void roleUserReadsShouldRejectPortalUserWithoutAssignOrMemberPermission() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID)).thenReturn(false);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID, ENV, CLUSTER, null))
        .thenReturn(false);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID, ENV, null, NAMESPACE))
        .thenReturn(false);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID, null, null, NAMESPACE))
        .thenReturn(false);

    assertThatThrownBy(() -> controller.getAppRoles(APP_ID))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> controller.getClusterNamespaceRoles(APP_ID, ENV, CLUSTER))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> controller.getNamespaceEnvRoleUsers(APP_ID, ENV, NAMESPACE))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> controller.getNamespaceRoles(APP_ID, NAMESPACE))
        .isInstanceOf(AccessDeniedException.class);

    verifyNoInteractions(permissionOpenApiService);
  }

  @Test
  void roleUserReadsShouldAllowPortalUserWithAssignOrMemberPermission() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID)).thenReturn(true);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID, ENV, CLUSTER, null))
        .thenReturn(true);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID, ENV, null, NAMESPACE))
        .thenReturn(true);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID, null, null, NAMESPACE))
        .thenReturn(true);
    OpenAppRoleUserDTO response = new OpenAppRoleUserDTO();
    when(permissionOpenApiService.getAppRoles(APP_ID)).thenReturn(response);

    controller.getAppRoles(APP_ID);
    controller.getClusterNamespaceRoles(APP_ID, ENV, CLUSTER);
    controller.getNamespaceEnvRoleUsers(APP_ID, ENV, NAMESPACE);
    controller.getNamespaceRoles(APP_ID, NAMESPACE);

    verify(permissionOpenApiService).getAppRoles(APP_ID);
    verify(permissionOpenApiService).getClusterNamespaceRoles(APP_ID, ENV, CLUSTER);
    verify(permissionOpenApiService).getNamespaceEnvRoleUsers(APP_ID, ENV, NAMESPACE);
    verify(permissionOpenApiService).getNamespaceRoles(APP_ID, NAMESPACE);
  }

  @Test
  void permissionInitShouldRejectPortalUserWithoutAssignRolePermission() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID)).thenReturn(false);

    assertThatThrownBy(() -> controller.initAppPermission(APP_ID, NAMESPACE, null))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> controller.initClusterNamespacePermission(APP_ID, ENV, CLUSTER, null))
        .isInstanceOf(AccessDeniedException.class);

    verifyNoInteractions(permissionOpenApiService);
  }

  @Test
  void permissionInitShouldAllowPortalUserWithAssignRolePermission() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID)).thenReturn(true);
    when(operatorResolver.resolve(null)).thenReturn("portal-user");

    controller.initAppPermission(APP_ID, NAMESPACE, null);
    controller.initClusterNamespacePermission(APP_ID, ENV, CLUSTER, null);

    verify(permissionOpenApiService).initAppPermission(APP_ID, NAMESPACE, "portal-user");
    verify(permissionOpenApiService).initClusterNamespacePermission(APP_ID, ENV, CLUSTER,
        "portal-user");
  }

  @Test
  void getAppRolesShouldRejectConsumerWithoutAssignRolePermission() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID)).thenReturn(false);

    assertThatThrownBy(() -> controller.getAppRoles(APP_ID))
        .isInstanceOf(AccessDeniedException.class);

    verifyNoInteractions(permissionOpenApiService);
  }

  @Test
  void getAppRolesShouldAllowConsumerWithAssignRolePermission() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(unifiedPermissionValidator.hasRoleUserReadPermission(APP_ID)).thenReturn(true);
    OpenAppRoleUserDTO response = new OpenAppRoleUserDTO();
    when(permissionOpenApiService.getAppRoles(APP_ID)).thenReturn(response);

    controller.getAppRoles(APP_ID);

    verify(permissionOpenApiService).getAppRoles(APP_ID);
  }

  @Test
  void isManageAppMasterPermissionEnabledShouldAllowUserTokenWithSystemAdmin() {
    when(unifiedPermissionValidator.isSuperAdmin()).thenReturn(true);
    when(permissionOpenApiService.isManageAppMasterPermissionEnabled())
        .thenReturn(Collections.emptyMap());

    controller.isManageAppMasterPermissionEnabled();

    verify(permissionOpenApiService).isManageAppMasterPermissionEnabled();
  }

  @Test
  void hasAppPermissionShouldAllowUserTokenWithAssignRole() {
    when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID)).thenReturn(true);
    when(permissionOpenApiService.hasAppPermission(APP_ID, "AssignRole", "apollo"))
        .thenReturn(new OpenPermissionConditionDTO());

    controller.hasAppPermission(APP_ID, "AssignRole", "apollo");

    verify(permissionOpenApiService).hasAppPermission(APP_ID, "AssignRole", "apollo");
  }

  // The has* permission probes intentionally keep their pre-existing authorization model in
  // this fix: only user access tokens are restricted. Portal users and consumer tokens may
  // probe another user, as before; tightening the probes is tracked separately.
  @Test
  void permissionProbeShouldAllowPortalUserProbingOtherUser() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(permissionOpenApiService.hasAppPermission(APP_ID, "AssignRole", "other-user"))
        .thenReturn(new OpenPermissionConditionDTO());

    controller.hasAppPermission(APP_ID, "AssignRole", "other-user");

    verify(permissionOpenApiService).hasAppPermission(APP_ID, "AssignRole", "other-user");
  }

  @Test
  void permissionProbeShouldAllowConsumerWithoutAssignRole() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(permissionOpenApiService.hasAppPermission(APP_ID, "AssignRole", "other-user"))
        .thenReturn(new OpenPermissionConditionDTO());
    when(permissionOpenApiService.hasNamespacePermission(APP_ID, NAMESPACE, "ModifyNamespace",
        "other-user")).thenReturn(new OpenPermissionConditionDTO());

    controller.hasAppPermission(APP_ID, "AssignRole", "other-user");
    controller.hasNamespacePermission(APP_ID, NAMESPACE, "ModifyNamespace", "other-user");

    verify(permissionOpenApiService).hasAppPermission(APP_ID, "AssignRole", "other-user");
    verify(permissionOpenApiService).hasNamespacePermission(APP_ID, NAMESPACE, "ModifyNamespace",
        "other-user");
  }

  @Test
  void systemPermissionProbeShouldAllowConsumer() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(permissionOpenApiService.hasRootPermission("other-user"))
        .thenReturn(new OpenPermissionConditionDTO());
    when(permissionOpenApiService.hasCreateApplicationPermission("other-user"))
        .thenReturn(Collections.singletonMap("hasCreateApplicationPermission", false));

    controller.hasRootPermission("other-user");
    controller.hasCreateApplicationPermission("other-user");

    verify(permissionOpenApiService).hasRootPermission("other-user");
    verify(permissionOpenApiService).hasCreateApplicationPermission("other-user");
  }

  @Test
  void systemPermissionProbeShouldAllowPortalUserProbingOtherUser() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(permissionOpenApiService.hasRootPermission("other-user"))
        .thenReturn(new OpenPermissionConditionDTO());

    controller.hasRootPermission("other-user");

    verify(permissionOpenApiService).hasRootPermission("other-user");
  }

  @Test
  void permissionInitShouldRejectAnonymousWithForbiddenInsteadOfServerError() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.ANONYMOUS);
    // Simulate the delegate lookup throwing for an unknown identity, as the real
    // UnifiedPermissionValidator does; the controller must fail closed with a 403
    // without ever consulting the validator.
    lenient().when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID))
        .thenThrow(new IllegalStateException("Unknown authentication type: ANONYMOUS"));

    assertThatThrownBy(() -> controller.initAppPermission(APP_ID, NAMESPACE, null))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> controller.initClusterNamespacePermission(APP_ID, ENV, CLUSTER, null))
        .isInstanceOf(AccessDeniedException.class);

    verifyNoInteractions(permissionOpenApiService);
  }

  @Test
  void permissionInitShouldRejectNullAuthTypeWithForbiddenInsteadOfServerError() {
    UserIdentityContextHolder.setAuthType(null);
    lenient().when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID))
        .thenThrow(new IllegalStateException("Unknown authentication type: null"));

    assertThatThrownBy(() -> controller.initAppPermission(APP_ID, NAMESPACE, null))
        .isInstanceOf(AccessDeniedException.class);

    verifyNoInteractions(permissionOpenApiService);
  }

  @Test
  void hasClusterNamespacePermissionShouldRejectUserTokenWithoutScopedAssignRole() {
    when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID, ENV, CLUSTER, null))
        .thenReturn(false);

    assertThatThrownBy(() -> controller.hasClusterNamespacePermission(APP_ID, ENV, CLUSTER,
        "ModifyNamespace", "apollo")).isInstanceOf(AccessDeniedException.class);

    verify(permissionOpenApiService, never()).hasClusterNamespacePermission(anyString(),
        anyString(), anyString(), anyString(), anyString());
  }

  @Test
  void hasClusterNamespacePermissionShouldAllowUserTokenWithScopedAssignRole() {
    when(unifiedPermissionValidator.hasAssignRolePermission(APP_ID, ENV, CLUSTER, null))
        .thenReturn(true);
    when(permissionOpenApiService.hasClusterNamespacePermission(APP_ID, ENV, CLUSTER,
        "ModifyNamespace", "apollo")).thenReturn(new OpenPermissionConditionDTO());

    controller.hasClusterNamespacePermission(APP_ID, ENV, CLUSTER, "ModifyNamespace", "apollo");

    verify(permissionOpenApiService).hasClusterNamespacePermission(APP_ID, ENV, CLUSTER,
        "ModifyNamespace", "apollo");
  }

}
