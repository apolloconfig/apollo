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

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.common.entity.AppNamespace;
import com.ctrip.framework.apollo.openapi.auth.ConsumerPermissionValidator;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import com.ctrip.framework.apollo.portal.entity.po.UserToken;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenOperation;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenScope;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import java.util.Collections;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
public class UnifiedPermissionValidatorTest {

  @Mock
  private UserPermissionValidator userPermissionValidator;

  @Mock
  private UserTokenPermissionValidator userTokenPermissionValidator;

  @Mock
  private ConsumerPermissionValidator consumerPermissionValidator;

  @InjectMocks
  private UnifiedPermissionValidator unifiedPermissionValidator;

  @AfterEach
  public void tearDown() {
    UserIdentityContextHolder.clear();
  }

  @Test
  public void hasManageAppMasterPermission_UserAuthType_DelegatesToUserValidator() {
    final String appId = "testAppId";
    final boolean expectedPermission = true;

    // Set authentication type to USER
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(userPermissionValidator.hasManageAppMasterPermission(appId))
        .thenReturn(expectedPermission);

    boolean result = unifiedPermissionValidator.hasManageAppMasterPermission(appId);

    assertTrue(result);
  }

  @Test
  public void hasManageAppMasterPermission_ConsumerAuthType_DelegatesToConsumerValidator() {
    final String appId = "testAppId";
    final boolean expectedPermission = false;

    // Set authentication type to CONSUMER
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(consumerPermissionValidator.hasManageAppMasterPermission(appId))
        .thenReturn(expectedPermission);

    boolean result = unifiedPermissionValidator.hasManageAppMasterPermission(appId);

    assertFalse(result);
  }

  @Test
  public void hasManageAppMasterPermission_UserTokenAuthType_DelegatesToUserTokenValidator() {
    final String appId = "testAppId";
    final boolean expectedPermission = true;

    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    when(userTokenPermissionValidator.hasManageAppMasterPermission(appId))
        .thenReturn(expectedPermission);

    boolean result = unifiedPermissionValidator.hasManageAppMasterPermission(appId);

    assertTrue(result);
  }

  @Test
  public void hasManageAppMasterPermission_UnknownAuthType_ThrowsException() {
    final String appId = "testAppId";

    UserIdentityContextHolder.setAuthType("UNKNOWN");

    assertThrows(IllegalStateException.class,
        () -> unifiedPermissionValidator.hasManageAppMasterPermission(appId));
  }

  @Test
  public void hasCreateNamespacePermission_UserAuthType_UsesUserPermissionValidator() {
    final String appId = "testAppId";
    final boolean expectedPermission = true;

    // Set authentication type to USER
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(userPermissionValidator.hasCreateNamespacePermission(appId))
        .thenReturn(expectedPermission);

    boolean result = unifiedPermissionValidator.hasCreateNamespacePermission(appId);

    assertTrue(result);
  }

  @Test
  public void hasCreateNamespacePermission_ConsumerAuthType_UsesConsumerPermissionValidator() {
    final String appId = "testAppId";
    final boolean expectedPermission = true;

    // Set authentication type to CONSUMER
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(consumerPermissionValidator.hasCreateNamespacePermission(appId))
        .thenReturn(expectedPermission);

    boolean result = unifiedPermissionValidator.hasCreateNamespacePermission(appId);

    assertTrue(result);
  }

  @Test
  public void hasCreateNamespacePermission_UserTokenAuthType_UsesUserTokenPermissionValidator() {
    final String appId = "testAppId";
    final boolean expectedPermission = true;

    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    when(userTokenPermissionValidator.hasCreateNamespacePermission(appId))
        .thenReturn(expectedPermission);

    boolean result = unifiedPermissionValidator.hasCreateNamespacePermission(appId);

    assertTrue(result);
  }

  @Test
  public void hasCreateNamespacePermission_NoAuthType_ThrowsIllegalStateException() {
    final String appId = "testAppId";

    assertThrows(IllegalStateException.class,
        () -> unifiedPermissionValidator.hasCreateNamespacePermission(appId));
  }

  @Test
  public void namespacePermissionMethods_UserAuthType_DelegateToUserValidator() {
    String appId = "testAppId";
    String env = "DEV";
    String clusterName = "default";
    String namespaceName = "application";
    AppNamespace appNamespace = new AppNamespace();

    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(userPermissionValidator.hasModifyNamespacePermission(appId, env, clusterName,
        namespaceName)).thenReturn(true);
    when(userPermissionValidator.hasReleaseNamespacePermission(appId, env, clusterName,
        namespaceName)).thenReturn(false);
    when(userPermissionValidator.hasCreateAppNamespacePermission(appId, appNamespace))
        .thenReturn(true);
    when(userPermissionValidator.hasCreateClusterPermission(appId)).thenReturn(true);
    when(userPermissionValidator.hasDeleteNamespacePermission(appId)).thenReturn(false);
    when(userPermissionValidator.shouldHideConfigToCurrentUser(appId, env, clusterName,
        namespaceName)).thenReturn(true);

    assertTrue(unifiedPermissionValidator.hasModifyNamespacePermission(appId, env, clusterName,
        namespaceName));
    assertFalse(unifiedPermissionValidator.hasReleaseNamespacePermission(appId, env, clusterName,
        namespaceName));
    assertTrue(unifiedPermissionValidator.hasCreateAppNamespacePermission(appId, appNamespace));
    assertTrue(unifiedPermissionValidator.hasCreateClusterPermission(appId));
    assertFalse(unifiedPermissionValidator.hasDeleteNamespacePermission(appId));
    assertTrue(unifiedPermissionValidator.shouldHideConfigToCurrentUser(appId, env, clusterName,
        namespaceName));
  }

  @Test
  public void namespacePermissionMethods_ConsumerAuthType_DelegateToConsumerValidator() {
    String appId = "testAppId";
    String env = "DEV";
    String clusterName = "default";
    String namespaceName = "application";
    AppNamespace appNamespace = new AppNamespace();

    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(consumerPermissionValidator.hasModifyNamespacePermission(appId, env, clusterName,
        namespaceName)).thenReturn(false);
    when(consumerPermissionValidator.hasReleaseNamespacePermission(appId, env, clusterName,
        namespaceName)).thenReturn(true);
    when(consumerPermissionValidator.hasCreateAppNamespacePermission(appId, appNamespace))
        .thenReturn(false);
    when(consumerPermissionValidator.hasCreateClusterPermission(appId)).thenReturn(true);
    when(consumerPermissionValidator.hasDeleteNamespacePermission(appId)).thenReturn(true);
    when(consumerPermissionValidator.shouldHideConfigToCurrentUser(appId, env, clusterName,
        namespaceName)).thenReturn(false);

    assertFalse(unifiedPermissionValidator.hasModifyNamespacePermission(appId, env, clusterName,
        namespaceName));
    assertTrue(unifiedPermissionValidator.hasReleaseNamespacePermission(appId, env, clusterName,
        namespaceName));
    assertFalse(unifiedPermissionValidator.hasCreateAppNamespacePermission(appId, appNamespace));
    assertTrue(unifiedPermissionValidator.hasCreateClusterPermission(appId));
    assertTrue(unifiedPermissionValidator.hasDeleteNamespacePermission(appId));
    assertFalse(unifiedPermissionValidator.shouldHideConfigToCurrentUser(appId, env, clusterName,
        namespaceName));
  }

  @Test
  public void applicationPermissionMethods_UserAuthType_DelegateToUserValidator() {
    String appId = "testAppId";
    String userId = "apollo";

    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(userPermissionValidator.hasAssignRolePermission(appId)).thenReturn(true);
    when(userPermissionValidator.isSuperAdmin()).thenReturn(false);
    when(userPermissionValidator.hasCreateApplicationPermission()).thenReturn(true);
    when(userPermissionValidator.hasCreateApplicationPermission(userId)).thenReturn(false);
    when(userPermissionValidator.hasManageUsersPermission()).thenReturn(true);

    assertTrue(unifiedPermissionValidator.hasAssignRolePermission(appId));
    assertFalse(unifiedPermissionValidator.isSuperAdmin());
    assertTrue(unifiedPermissionValidator.hasCreateApplicationPermission());
    assertFalse(unifiedPermissionValidator.hasCreateApplicationPermission(userId));
    assertTrue(unifiedPermissionValidator.hasManageUsersPermission());
  }

  @Test
  public void applicationPermissionMethods_ConsumerAuthType_DelegateToConsumerValidator() {
    String appId = "testAppId";
    String userId = "apollo";

    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(consumerPermissionValidator.hasAssignRolePermission(appId)).thenReturn(false);
    when(consumerPermissionValidator.isSuperAdmin()).thenReturn(true);
    when(consumerPermissionValidator.hasCreateApplicationPermission()).thenReturn(false);
    when(consumerPermissionValidator.hasCreateApplicationPermission(userId)).thenReturn(true);
    when(consumerPermissionValidator.hasManageUsersPermission()).thenReturn(false);

    assertFalse(unifiedPermissionValidator.hasAssignRolePermission(appId));
    assertTrue(unifiedPermissionValidator.isSuperAdmin());
    assertFalse(unifiedPermissionValidator.hasCreateApplicationPermission());
    assertTrue(unifiedPermissionValidator.hasCreateApplicationPermission(userId));
    assertFalse(unifiedPermissionValidator.hasManageUsersPermission());
  }

  @Test
  public void isAppAdmin_UserTokenAuthType_EnvScopedTokenAllowedInAllowedEnvDeniedInOthers() {
    // Regression test for the AccessKeyController gate: the old app-level
    // isAppAdmin(appId) rejects every env-scoped token, so an env-scoped PAT could
    // never reach the endpoint's own env-level check. The env-aware overload must
    // allow the token inside its allowed environment and deny it outside.
    UserTokenScope scope = new UserTokenScope();
    scope.setOperations(Collections.singleton(UserTokenOperation.APP_MANAGE_ROLE));
    scope.setAppIds(Collections.singleton("testAppId"));
    scope.setEnvs(Collections.singleton("DEV"));
    UnifiedPermissionValidator validatorWithRealUserTokenValidator =
        unifiedWithRealUserTokenValidator(scope);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);

    assertFalse(validatorWithRealUserTokenValidator.isAppAdmin("testAppId"));
    assertTrue(validatorWithRealUserTokenValidator.isAppAdmin("testAppId", "DEV"));
    assertFalse(validatorWithRealUserTokenValidator.isAppAdmin("testAppId", "PROD"));
  }

  @Test
  public void isAppAdmin_UserTokenAuthType_UnrestrictedTokenAllowed() {
    UserTokenScope scope = new UserTokenScope();
    scope.setOperations(Collections.singleton(UserTokenOperation.APP_MANAGE_ROLE));
    scope.setAppIds(Collections.singleton("testAppId"));
    UnifiedPermissionValidator validatorWithRealUserTokenValidator =
        unifiedWithRealUserTokenValidator(scope);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);

    assertTrue(validatorWithRealUserTokenValidator.isAppAdmin("testAppId", "DEV"));
    assertTrue(validatorWithRealUserTokenValidator.isAppAdmin("testAppId", "PROD"));
  }

  @Test
  public void isAppAdmin_UserTokenAuthType_DeniedWithoutManageRoleOperation() {
    UserTokenScope scope = new UserTokenScope();
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_READ));
    scope.setAppIds(Collections.singleton("testAppId"));
    scope.setEnvs(Collections.singleton("DEV"));
    UnifiedPermissionValidator validatorWithRealUserTokenValidator =
        unifiedWithRealUserTokenValidator(scope);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);

    assertFalse(validatorWithRealUserTokenValidator.isAppAdmin("testAppId", "DEV"));
  }

  @Test
  public void isAppAdmin_UserAuthType_DelegatesToUserValidator() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(userPermissionValidator.isAppAdmin("testAppId")).thenReturn(true);

    assertTrue(unifiedPermissionValidator.isAppAdmin("testAppId", "DEV"));
  }

  @Test
  public void isAppAdmin_ConsumerAuthType_DelegatesToConsumerValidator() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(consumerPermissionValidator.isAppAdmin("testAppId")).thenReturn(false);

    assertFalse(unifiedPermissionValidator.isAppAdmin("testAppId", "DEV"));
  }

  @Test
  public void hasDeleteAppNamespacePermission_UserTokenAuthType_DelegatesToUserTokenValidator() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    when(userTokenPermissionValidator.hasDeleteAppNamespacePermission("testAppId", "safe"))
        .thenReturn(true);

    assertTrue(unifiedPermissionValidator.hasDeleteAppNamespacePermission("testAppId", "safe"));
  }

  @Test
  public void hasDeleteAppNamespacePermission_UserAuthType_DelegatesToUserValidator() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(userPermissionValidator.hasDeleteNamespacePermission("testAppId")).thenReturn(false);

    assertFalse(unifiedPermissionValidator.hasDeleteAppNamespacePermission("testAppId", "safe"));
  }

  @Test
  public void hasDeleteAppNamespacePermission_ConsumerAuthType_DelegatesToConsumerValidator() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(consumerPermissionValidator.hasDeleteNamespacePermission("testAppId")).thenReturn(true);

    assertTrue(unifiedPermissionValidator.hasDeleteAppNamespacePermission("testAppId", "safe"));
  }

  @Test
  public void targetAwareMethods_UserTokenAuthType_DelegateToUserTokenValidator() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    when(userTokenPermissionValidator.hasCreateApplicationInEnvPermission("testAppId", "DEV"))
        .thenReturn(true);
    when(userTokenPermissionValidator.hasDeleteClusterPermission("testAppId", "DEV", "blue"))
        .thenReturn(true);
    when(userTokenPermissionValidator.hasUpdateApplicationPermission("testAppId")).thenReturn(true);
    when(userTokenPermissionValidator.hasDeleteApplicationPermission("testAppId"))
        .thenReturn(false);

    assertTrue(unifiedPermissionValidator.hasCreateApplicationInEnvPermission("testAppId", "DEV"));
    assertTrue(unifiedPermissionValidator.hasDeleteClusterPermission("testAppId", "DEV", "blue"));
    assertTrue(unifiedPermissionValidator.hasUpdateApplicationPermission("testAppId"));
    assertFalse(unifiedPermissionValidator.hasDeleteApplicationPermission("testAppId"));
  }

  @Test
  public void targetAwareMethods_UserAuthType_KeepLegacyChecks() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(userPermissionValidator.hasCreateApplicationPermission()).thenReturn(true);
    when(userPermissionValidator.isSuperAdmin()).thenReturn(true);
    when(userPermissionValidator.isAppAdmin("testAppId")).thenReturn(true);

    assertTrue(unifiedPermissionValidator.hasCreateApplicationInEnvPermission("testAppId", "DEV"));
    assertTrue(unifiedPermissionValidator.hasDeleteClusterPermission("testAppId", "DEV", "blue"));
    assertTrue(unifiedPermissionValidator.hasUpdateApplicationPermission("testAppId"));
    assertTrue(unifiedPermissionValidator.hasDeleteApplicationPermission("testAppId"));
  }

  @Test
  public void targetAwareMethods_ConsumerAuthType_KeepLegacyChecks() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(consumerPermissionValidator.hasCreateApplicationPermission()).thenReturn(true);
    when(consumerPermissionValidator.isAppAdmin("testAppId")).thenReturn(true);
    when(consumerPermissionValidator.isSuperAdmin()).thenReturn(false);

    assertTrue(unifiedPermissionValidator.hasCreateApplicationInEnvPermission("testAppId", "DEV"));
    // Consumers keep the app-admin boundary for cluster deletion.
    assertTrue(unifiedPermissionValidator.hasDeleteClusterPermission("testAppId", "DEV", "blue"));
    assertTrue(unifiedPermissionValidator.hasUpdateApplicationPermission("testAppId"));
    assertFalse(unifiedPermissionValidator.hasDeleteApplicationPermission("testAppId"));
  }

  /**
   * Build a {@link UnifiedPermissionValidator} wired with a real
   * {@link UserTokenPermissionValidator} (mocked leaves) so the env-aware
   * {@code isAppAdmin(appId, env)} delegation is exercised end to end instead of
   * against a stubbed validator.
   */
  private UnifiedPermissionValidator unifiedWithRealUserTokenValidator(UserTokenScope scope) {
    UserToken userToken = new UserToken();
    UserTokenService userTokenService = mock(UserTokenService.class);
    UserTokenAuthUtil userTokenAuthUtil = mock(UserTokenAuthUtil.class);
    when(userTokenAuthUtil.retrieveUserTokenFromCtx()).thenReturn(userToken);
    when(userTokenService.parseScope(userToken)).thenReturn(scope);
    when(userPermissionValidator.hasAssignRolePermission("testAppId")).thenReturn(true);
    UserTokenPermissionValidator realUserTokenValidator =
        new UserTokenPermissionValidator(userPermissionValidator, userTokenService,
            userTokenAuthUtil, mock(RolePermissionService.class), mock(UserInfoHolder.class));
    return new UnifiedPermissionValidator(userPermissionValidator, realUserTokenValidator,
        consumerPermissionValidator);
  }
}
