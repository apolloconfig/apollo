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

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.openapi.auth.ConsumerPermissionValidator;
import com.ctrip.framework.apollo.openapi.model.OpenAppDTO;
import com.ctrip.framework.apollo.openapi.server.service.AppOpenApiService;
import com.ctrip.framework.apollo.openapi.server.service.ClusterOpenApiService;
import com.ctrip.framework.apollo.openapi.service.ConsumerService;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuthUtil;
import com.ctrip.framework.apollo.portal.component.UnifiedPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserIdentityContextHolder;
import com.ctrip.framework.apollo.portal.component.UserPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserTokenPermissionValidator;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.entity.po.UserToken;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenNamespaceScope;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenOperation;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenScope;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.UserService;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import java.util.Collections;
import java.util.Set;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.context.SecurityContextHolder;

/**
 * Controller-level compatibility tests for operations whose target is a specific app, app-env or
 * cluster. The token owner holds the underlying permission throughout; only the token operation
 * and resource scope vary. Global system-level gates remain strict, but a token whose scope
 * covers the whole target must be able to perform these target-specific operations.
 */
class TargetAwareUserTokenPermissionControllerTest {

  private static final String APP_ID = "app";
  private static final String ENV = "DEV";
  private static final String CLUSTER = "blue";

  private final UserPermissionValidator ownerValidator = mock(UserPermissionValidator.class);
  private final AppOpenApiService appOpenApiService = mock(AppOpenApiService.class);
  private final ClusterOpenApiService clusterOpenApiService = mock(ClusterOpenApiService.class);
  private final UserInfoHolder userInfoHolder = mock(UserInfoHolder.class);
  private UserTokenScope scope;
  private AppController appController;
  private ClusterController clusterController;
  private AnnotationConfigApplicationContext context;

  @BeforeEach
  void setUp() {
    scope = new UserTokenScope();
    UserToken userToken = new UserToken();
    UserTokenService userTokenService = mock(UserTokenService.class);
    UserTokenAuthUtil userTokenAuthUtil = mock(UserTokenAuthUtil.class);
    when(userTokenAuthUtil.retrieveUserTokenFromCtx()).thenReturn(userToken);
    when(userTokenService.parseScope(userToken)).thenAnswer(invocation -> scope);
    when(ownerValidator.hasCreateApplicationPermission()).thenReturn(true);
    when(ownerValidator.isSuperAdmin()).thenReturn(true);
    when(ownerValidator.hasAssignRolePermission(APP_ID)).thenReturn(true);
    UserInfo userInfo = new UserInfo();
    userInfo.setUserId("token-user");
    when(userInfoHolder.getUser()).thenReturn(userInfo);

    UserTokenPermissionValidator userTokenValidator =
        new UserTokenPermissionValidator(ownerValidator, userTokenService, userTokenAuthUtil,
            mock(RolePermissionService.class), userInfoHolder);
    UnifiedPermissionValidator unifiedValidator = new UnifiedPermissionValidator(ownerValidator,
        userTokenValidator, mock(ConsumerPermissionValidator.class));
    AppController rawAppController = new AppController(mock(ConsumerAuthUtil.class),
        mock(ConsumerService.class), appOpenApiService, mock(UserService.class), userInfoHolder,
        mock(RolePermissionService.class), unifiedValidator);
    clusterController = new ClusterController(mock(UserService.class), clusterOpenApiService,
        userInfoHolder, unifiedValidator);

    SecurityContextHolder.getContext().setAuthentication(
        new UsernamePasswordAuthenticationToken("token-user", "N/A", Collections.emptyList()));
    context = new AnnotationConfigApplicationContext();
    context.registerBean("unifiedPermissionValidator", UnifiedPermissionValidator.class,
        () -> unifiedValidator);
    context.registerBean(AppController.class, () -> rawAppController);
    context.register(MethodSecurityTestConfiguration.class);
    context.refresh();
    appController = context.getBean(AppController.class);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
  }

  @AfterEach
  void tearDown() {
    if (context != null) {
      context.close();
    }
    SecurityContextHolder.clearContext();
    UserIdentityContextHolder.clear();
  }

  @Test
  void createAppInEnvAllowsMatchingAppEnvScopeAndUnrestrictedToken() {
    scope.setOperations(Set.of(UserTokenOperation.APP_CREATE));
    scope.setAppIds(Set.of(APP_ID));
    scope.setEnvs(Set.of(ENV));

    appController.createAppInEnv(ENV, appDto(), null);
    verify(appOpenApiService).createAppInEnv(anyString(), any(OpenAppDTO.class), anyString());

    clearInvocations(appOpenApiService);
    scope.setAppIds(null);
    scope.setEnvs(null);
    scope.setNamespaces(Collections.singletonList(namespaceScope(APP_ID, ENV, "*", "*")));
    appController.createAppInEnv(ENV, appDto(), null);
    verify(appOpenApiService).createAppInEnv(anyString(), any(OpenAppDTO.class), anyString());

    clearInvocations(appOpenApiService);
    scope.setNamespaces(null);
    appController.createAppInEnv(ENV, appDto(), null);
    verify(appOpenApiService).createAppInEnv(anyString(), any(OpenAppDTO.class), anyString());
  }

  @Test
  void createAppInEnvDeniesNonMatchingOrNarrowerScope() {
    scope.setOperations(Set.of(UserTokenOperation.APP_CREATE));
    scope.setAppIds(Set.of("other-app"));
    scope.setEnvs(Set.of(ENV));
    assertThrows(AccessDeniedException.class,
        () -> appController.createAppInEnv(ENV, appDto(), null));

    scope.setAppIds(Set.of(APP_ID));
    scope.setEnvs(Set.of("PRO"));
    assertThrows(AccessDeniedException.class,
        () -> appController.createAppInEnv(ENV, appDto(), null));

    scope.setEnvs(null);
    scope.setNamespaces(Collections.singletonList(namespaceScope(APP_ID, ENV, "default", "safe")));
    assertThrows(AccessDeniedException.class,
        () -> appController.createAppInEnv(ENV, appDto(), null));

    verify(appOpenApiService, never()).createAppInEnv(anyString(), any(OpenAppDTO.class),
        anyString());
  }

  @Test
  void deleteClusterAllowsMatchingClusterScopeAndUnrestrictedToken() {
    scope.setOperations(Set.of(UserTokenOperation.SYSTEM_ADMIN));
    scope.setAppIds(Set.of(APP_ID));
    scope.setEnvs(Set.of(ENV));

    clusterController.deleteCluster(ENV, APP_ID, CLUSTER, null);
    verify(clusterOpenApiService).deleteCluster(ENV, APP_ID, CLUSTER, "token-user");

    clearInvocations(clusterOpenApiService);
    scope.setAppIds(null);
    scope.setEnvs(null);
    scope.setNamespaces(Collections.singletonList(namespaceScope(APP_ID, ENV, CLUSTER, "*")));
    clusterController.deleteCluster(ENV, APP_ID, CLUSTER, null);
    verify(clusterOpenApiService).deleteCluster(ENV, APP_ID, CLUSTER, "token-user");

    clearInvocations(clusterOpenApiService);
    scope.setNamespaces(null);
    clusterController.deleteCluster(ENV, APP_ID, CLUSTER, null);
    verify(clusterOpenApiService).deleteCluster(ENV, APP_ID, CLUSTER, "token-user");
  }

  @Test
  void deleteClusterDeniesNonMatchingOrNamespaceOnlyScope() {
    scope.setOperations(Set.of(UserTokenOperation.SYSTEM_ADMIN));
    scope.setAppIds(Set.of("other-app"));
    scope.setEnvs(Set.of(ENV));
    assertThrows(AccessDeniedException.class,
        () -> clusterController.deleteCluster(ENV, APP_ID, CLUSTER, null));

    scope.setAppIds(Set.of(APP_ID));
    scope.setEnvs(Set.of("PRO"));
    assertThrows(AccessDeniedException.class,
        () -> clusterController.deleteCluster(ENV, APP_ID, CLUSTER, null));

    scope.setEnvs(null);
    scope.setNamespaces(Collections.singletonList(namespaceScope(APP_ID, ENV, CLUSTER, "safe")));
    assertThrows(AccessDeniedException.class,
        () -> clusterController.deleteCluster(ENV, APP_ID, CLUSTER, null));

    scope.setNamespaces(Collections.singletonList(namespaceScope(APP_ID, ENV, "green", "*")));
    assertThrows(AccessDeniedException.class,
        () -> clusterController.deleteCluster(ENV, APP_ID, CLUSTER, null));

    verify(clusterOpenApiService, never()).deleteCluster(anyString(), anyString(), anyString(),
        anyString());
  }

  @Test
  void updateAndDeleteAppAllowWholeAppScopeAndUnrestrictedToken() {
    scope.setOperations(Set.of(UserTokenOperation.SYSTEM_ADMIN));
    scope.setAppIds(Set.of(APP_ID));

    appController.updateApp(APP_ID, appDto(), null);
    appController.deleteApp(APP_ID, null);
    verify(appOpenApiService).updateApp(any(OpenAppDTO.class), anyString());
    verify(appOpenApiService).deleteApp(APP_ID, "token-user");

    clearInvocations(appOpenApiService);
    scope.setAppIds(null);
    scope.setNamespaces(Collections.singletonList(namespaceScope(APP_ID, "*", "*", "*")));
    appController.updateApp(APP_ID, appDto(), null);
    appController.deleteApp(APP_ID, null);
    verify(appOpenApiService).updateApp(any(OpenAppDTO.class), anyString());
    verify(appOpenApiService).deleteApp(APP_ID, "token-user");

    clearInvocations(appOpenApiService);
    scope.setNamespaces(null);
    appController.updateApp(APP_ID, appDto(), null);
    appController.deleteApp(APP_ID, null);
    verify(appOpenApiService).updateApp(any(OpenAppDTO.class), anyString());
    verify(appOpenApiService).deleteApp(APP_ID, "token-user");
  }

  @Test
  void updateAppStillAllowsManageRoleOperationForWholeAppScope() {
    scope.setOperations(Set.of(UserTokenOperation.APP_MANAGE_ROLE));
    scope.setAppIds(Set.of(APP_ID));

    appController.updateApp(APP_ID, appDto(), null);

    verify(appOpenApiService).updateApp(any(OpenAppDTO.class), anyString());
  }

  @Test
  void updateAndDeleteAppDenyNonMatchingEnvOrNamespaceScope() {
    scope.setOperations(Set.of(UserTokenOperation.SYSTEM_ADMIN));
    scope.setAppIds(Set.of("other-app"));
    assertThrows(AccessDeniedException.class,
        () -> appController.updateApp(APP_ID, appDto(), null));
    assertThrows(AccessDeniedException.class, () -> appController.deleteApp(APP_ID, null));

    scope.setAppIds(Set.of(APP_ID));
    scope.setEnvs(Set.of(ENV));
    assertThrows(AccessDeniedException.class,
        () -> appController.updateApp(APP_ID, appDto(), null));
    assertThrows(AccessDeniedException.class, () -> appController.deleteApp(APP_ID, null));

    scope.setEnvs(null);
    scope.setNamespaces(Collections.singletonList(namespaceScope(APP_ID, ENV, "default", "safe")));
    assertThrows(AccessDeniedException.class,
        () -> appController.updateApp(APP_ID, appDto(), null));
    assertThrows(AccessDeniedException.class, () -> appController.deleteApp(APP_ID, null));

    verify(appOpenApiService, never()).updateApp(any(OpenAppDTO.class), anyString());
    verify(appOpenApiService, never()).deleteApp(anyString(), anyString());
  }

  private OpenAppDTO appDto() {
    OpenAppDTO dto = new OpenAppDTO();
    dto.setAppId(APP_ID);
    return dto;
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

  @Configuration(proxyBeanMethods = false)
  @EnableMethodSecurity(proxyTargetClass = true)
  static class MethodSecurityTestConfiguration {
  }
}
