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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.common.entity.App;
import com.ctrip.framework.apollo.common.entity.AppNamespace;
import com.ctrip.framework.apollo.openapi.model.OpenAppNamespaceDTO;
import com.ctrip.framework.apollo.openapi.server.service.NamespaceOpenApiService;
import com.ctrip.framework.apollo.portal.component.UnifiedPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserIdentityContextHolder;
import com.ctrip.framework.apollo.portal.component.UserPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserTokenPermissionValidator;
import com.ctrip.framework.apollo.portal.component.config.PortalConfig;
import com.ctrip.framework.apollo.portal.constant.PermissionType;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.entity.po.Permission;
import com.ctrip.framework.apollo.portal.entity.po.UserToken;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenNamespaceScope;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenOperation;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenScope;
import com.ctrip.framework.apollo.portal.service.AppNamespaceService;
import com.ctrip.framework.apollo.portal.service.AppService;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.service.SystemRoleManagerService;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.UserService;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import java.util.Collections;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * Tests that {@link NamespaceController#canCreateAppNamespace} checks a user token scope
 * against the namespace name that will actually be persisted: a non-properties namespace
 * gains a {@code .<format>} suffix and a public namespace gains the {@code <orgId>.}
 * prefix (see {@code AppNamespaceService.createAppNamespaceInLocal}).
 */
class CanCreateAppNamespaceTest {

  private final UserService userService = mock(UserService.class);
  private final UserInfoHolder userInfoHolder = mock(UserInfoHolder.class);
  private final NamespaceOpenApiService namespaceOpenApiService =
      mock(NamespaceOpenApiService.class);
  private final AppService appService = mock(AppService.class);

  @AfterEach
  void tearDown() {
    UserIdentityContextHolder.clear();
  }

  @Test
  void yamlNamespaceIsCheckedAgainstEffectiveName() {
    UnifiedPermissionValidator unifiedPermissionValidator = mock(UnifiedPermissionValidator.class);
    when(unifiedPermissionValidator.hasCreateAppNamespacePermission(eq("app"),
        any(AppNamespace.class))).thenReturn(true);
    NamespaceController controller = newController(unifiedPermissionValidator);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);

    OpenAppNamespaceDTO dto = appNamespaceDto("app", "safe", "yaml", false, null);
    assertTrue(controller.canCreateAppNamespace("app", dto));

    ArgumentCaptor<AppNamespace> captor = ArgumentCaptor.forClass(AppNamespace.class);
    verify(unifiedPermissionValidator).hasCreateAppNamespacePermission(eq("app"), captor.capture());
    assertEquals("safe.yaml", captor.getValue().getName());
  }

  @Test
  void tokenScopedToEffectiveYamlNameIsAllowed() {
    NamespaceController controller =
        newControllerWithRealValidators(namespaceScope("app", "*", "*", "safe.yaml"));

    assertTrue(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "yaml", false, null)));
  }

  @Test
  void tokenScopedToRawNameCannotCreateYamlNamespace() {
    NamespaceController controller =
        newControllerWithRealValidators(namespaceScope("app", "*", "*", "safe"));

    assertFalse(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "yaml", false, null)));
  }

  @Test
  void tokenScopedToEffectivePublicNameIsAllowed() {
    when(appService.load("app")).thenReturn(app("app", "org1"));
    NamespaceController controller =
        newControllerWithRealValidators(namespaceScope("app", "*", "*", "org1.safe"));

    assertTrue(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "properties", true, null)));
  }

  @Test
  void tokenScopedToRawNameCannotCreatePublicNamespace() {
    when(appService.load("app")).thenReturn(app("app", "org1"));
    NamespaceController controller =
        newControllerWithRealValidators(namespaceScope("app", "*", "*", "safe"));

    assertFalse(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "properties", true, null)));
  }

  @Test
  void publicNamespaceWithoutPrefixFlagIsCheckedAgainstRawName() {
    when(appService.load("app")).thenReturn(app("app", "org1"));
    NamespaceController controller =
        newControllerWithRealValidators(namespaceScope("app", "*", "*", "safe"));

    assertTrue(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "properties", true, false)));
  }

  @Test
  void missingAppFallsBackToRawName() {
    when(appService.load("app")).thenReturn(null);
    NamespaceController controller =
        newControllerWithRealValidators(namespaceScope("app", "*", "*", "safe"));

    assertTrue(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "properties", true, null)));
  }

  @Test
  void propertiesNamespaceIsCheckedAgainstRawName() {
    NamespaceController controller =
        newControllerWithRealValidators(namespaceScope("app", "*", "*", "safe"));

    assertTrue(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "properties", false, null)));
  }

  @Test
  void nullFormatIsCheckedAgainstRawName() {
    NamespaceController controller =
        newControllerWithRealValidators(namespaceScope("app", "*", "*", "safe"));

    assertTrue(
        controller.canCreateAppNamespace("app", appNamespaceDto("app", "safe", null, false, null)));
  }

  @Test
  void unrestrictedTokenPrivateNamespaceAllowedWhenAppAdminSwitchEnabled() {
    NamespaceController controller = newControllerWithRealOwnerValidator(true, false);

    assertTrue(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "properties", false, null)));
  }

  @Test
  void unrestrictedTokenPrivateNamespaceDeniedWhenAppAdminSwitchDisabled() {
    // The token scope is unrestricted, but creating a private namespace still follows the
    // owner's Portal policy: with admin.createPrivateNamespace.switch=false an app admin who
    // is not a super admin may not create one, through a token or otherwise.
    NamespaceController controller = newControllerWithRealOwnerValidator(false, false);

    assertFalse(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "properties", false, null)));
  }

  @Test
  void unrestrictedTokenPrivateNamespaceAllowedForSuperAdminWhenSwitchDisabled() {
    NamespaceController controller = newControllerWithRealOwnerValidator(false, true);

    assertTrue(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "properties", false, null)));
  }

  @Test
  void nonUserTokenAuthKeepsRawName() {
    UnifiedPermissionValidator unifiedPermissionValidator = mock(UnifiedPermissionValidator.class);
    when(unifiedPermissionValidator.hasCreateAppNamespacePermission(eq("app"),
        any(AppNamespace.class))).thenReturn(true);
    NamespaceController controller = newController(unifiedPermissionValidator);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);

    assertTrue(controller.canCreateAppNamespace("app",
        appNamespaceDto("app", "safe", "yaml", false, null)));

    ArgumentCaptor<AppNamespace> captor = ArgumentCaptor.forClass(AppNamespace.class);
    verify(unifiedPermissionValidator).hasCreateAppNamespacePermission(eq("app"), captor.capture());
    assertEquals("safe", captor.getValue().getName());
  }

  private NamespaceController newController(UnifiedPermissionValidator unifiedPermissionValidator) {
    return new NamespaceController(userService, userInfoHolder, unifiedPermissionValidator,
        namespaceOpenApiService, appService, mock(PortalConfig.class));
  }

  private NamespaceController newControllerWithRealValidators(
      UserTokenNamespaceScope namespaceScope) {
    UserPermissionValidator userPermissionValidator = mock(UserPermissionValidator.class);
    UserTokenService userTokenService = mock(UserTokenService.class);
    UserTokenAuthUtil userTokenAuthUtil = mock(UserTokenAuthUtil.class);
    UserToken userToken = new UserToken();
    UserTokenScope scope = new UserTokenScope();
    scope.setOperations(Collections.singleton(UserTokenOperation.NAMESPACE_CREATE));
    scope.setAppIds(Collections.singleton("app"));
    scope.setNamespaces(Collections.singletonList(namespaceScope));
    when(userTokenAuthUtil.retrieveUserTokenFromCtx()).thenReturn(userToken);
    when(userTokenService.parseScope(userToken)).thenReturn(scope);
    when(
        userPermissionValidator.hasCreateAppNamespacePermission(eq("app"), any(AppNamespace.class)))
        .thenReturn(true);
    UserTokenPermissionValidator userTokenPermissionValidator =
        new UserTokenPermissionValidator(userPermissionValidator, userTokenService,
            userTokenAuthUtil, mock(RolePermissionService.class), mock(UserInfoHolder.class));
    UnifiedPermissionValidator unifiedPermissionValidator =
        new UnifiedPermissionValidator(userPermissionValidator, userTokenPermissionValidator,
            mock(com.ctrip.framework.apollo.openapi.auth.ConsumerPermissionValidator.class));
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    return newController(unifiedPermissionValidator);
  }

  /**
   * Controller wired with the real owner ({@link UserPermissionValidator}) and user-token
   * validators, mocking only leaf services. The owner is an app admin (create-namespace
   * permission on {@code app}); the token scope is unrestricted apart from the
   * namespace-create operation.
   */
  private NamespaceController newControllerWithRealOwnerValidator(
      boolean canAppAdminCreatePrivateNamespace, boolean ownerIsSuperAdmin) {
    UserInfo owner = new UserInfo();
    owner.setUserId("token-user");
    UserInfoHolder ownerInfoHolder = mock(UserInfoHolder.class);
    when(ownerInfoHolder.getUser()).thenReturn(owner);
    RolePermissionService rolePermissionService = mock(RolePermissionService.class);
    when(rolePermissionService.hasAnyPermission(eq("token-user"),
        eq(Collections.singletonList(new Permission(PermissionType.CREATE_NAMESPACE, "app")))))
        .thenReturn(true);
    when(rolePermissionService.isSuperAdmin("token-user")).thenReturn(ownerIsSuperAdmin);
    PortalConfig portalConfig = mock(PortalConfig.class);
    when(portalConfig.canAppAdminCreatePrivateNamespace())
        .thenReturn(canAppAdminCreatePrivateNamespace);
    UserPermissionValidator realOwnerValidator =
        new UserPermissionValidator(ownerInfoHolder, rolePermissionService, portalConfig,
            mock(AppNamespaceService.class), mock(SystemRoleManagerService.class));

    UserToken userToken = new UserToken();
    UserTokenScope scope = new UserTokenScope();
    scope.setOperations(Collections.singleton(UserTokenOperation.NAMESPACE_CREATE));
    UserTokenService userTokenService = mock(UserTokenService.class);
    UserTokenAuthUtil userTokenAuthUtil = mock(UserTokenAuthUtil.class);
    when(userTokenAuthUtil.retrieveUserTokenFromCtx()).thenReturn(userToken);
    when(userTokenService.parseScope(userToken)).thenReturn(scope);
    UserTokenPermissionValidator userTokenPermissionValidator =
        new UserTokenPermissionValidator(realOwnerValidator, userTokenService, userTokenAuthUtil,
            rolePermissionService, ownerInfoHolder);
    UnifiedPermissionValidator unifiedPermissionValidator =
        new UnifiedPermissionValidator(realOwnerValidator, userTokenPermissionValidator,
            mock(com.ctrip.framework.apollo.openapi.auth.ConsumerPermissionValidator.class));
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    return newController(unifiedPermissionValidator);
  }

  private OpenAppNamespaceDTO appNamespaceDto(String appId, String name, String format,
      boolean isPublic, Boolean appendNamespacePrefix) {
    OpenAppNamespaceDTO dto = new OpenAppNamespaceDTO();
    dto.setAppId(appId);
    dto.setName(name);
    dto.setFormat(format);
    dto.setIsPublic(isPublic);
    dto.setAppendNamespacePrefix(appendNamespacePrefix);
    return dto;
  }

  private App app(String appId, String orgId) {
    App app = new App();
    app.setAppId(appId);
    app.setOrgId(orgId);
    return app;
  }

  private UserTokenNamespaceScope namespaceScope(String appId, String env, String clusterName,
      String namespaceName) {
    UserTokenNamespaceScope namespaceScope = new UserTokenNamespaceScope();
    namespaceScope.setAppId(appId);
    namespaceScope.setEnv(env);
    namespaceScope.setClusterName(clusterName);
    namespaceScope.setNamespaceName(namespaceName);
    return namespaceScope;
  }
}
