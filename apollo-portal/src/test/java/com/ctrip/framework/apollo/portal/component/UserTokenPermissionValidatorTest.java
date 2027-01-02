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
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.portal.entity.po.UserToken;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.entity.po.Role;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenNamespaceScope;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenOperation;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenScope;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.util.RoleUtils;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class UserTokenPermissionValidatorTest {

  @Mock
  private UserPermissionValidator userPermissionValidator;

  @Mock
  private UserTokenService userTokenService;

  @Mock
  private UserTokenAuthUtil userTokenAuthUtil;

  @Mock
  private RolePermissionService rolePermissionService;

  @Mock
  private UserInfoHolder userInfoHolder;

  private UserTokenPermissionValidator validator;
  private UserToken userToken;
  private UserTokenScope scope;

  @BeforeEach
  void setUp() {
    validator = new UserTokenPermissionValidator(userPermissionValidator, userTokenService,
        userTokenAuthUtil, rolePermissionService, userInfoHolder);
    userToken = new UserToken();
    scope = new UserTokenScope();
    when(userTokenAuthUtil.retrieveUserTokenFromCtx()).thenReturn(userToken);
    when(userTokenService.parseScope(userToken)).thenReturn(scope);
  }

  @Test
  void hasModifyNamespacePermissionReturnsTrueWhenUserAndScopeAllow() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_MODIFY));
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));
    when(userPermissionValidator.hasModifyNamespacePermission("app", "DEV", "default",
        "application")).thenReturn(true);

    assertTrue(validator.hasModifyNamespacePermission("app", "DEV", "default", "application"));
  }

  @Test
  void hasModifyNamespacePermissionReturnsFalseWhenScopeDeniesOperation() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_READ));
    when(userPermissionValidator.hasModifyNamespacePermission("app", "DEV", "default",
        "application")).thenReturn(true);

    assertFalse(validator.hasModifyNamespacePermission("app", "DEV", "default", "application"));
  }

  @Test
  void shouldHideConfigWhenReadScopeMissing() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_MODIFY));

    assertTrue(validator.shouldHideConfigToCurrentUser("app", "DEV", "default", "application"));
  }

  @Test
  void shouldHideConfigWhenAppScopeDenies() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_READ));
    scope.setAppIds(Collections.singleton("app"));

    assertTrue(
        validator.shouldHideConfigToCurrentUser("other-app", "DEV", "default", "application"));
  }

  @Test
  void branchReadRequiresBranchScopeAndParentPermission() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_READ));
    scope.setNamespaces(
        Collections.singletonList(namespaceScope("app", "DEV", "default", "application")));
    assertTrue(
        validator.shouldHideConfigToCurrentUser("app", "DEV", "default", "application", "gray"));

    scope.setNamespaces(
        Collections.singletonList(namespaceScope("app", "DEV", "gray", "application")));
    when(userPermissionValidator.shouldHideConfigToCurrentUser("app", "DEV", "default",
        "application")).thenReturn(false, true);
    assertFalse(
        validator.shouldHideConfigToCurrentUser("app", "DEV", "default", "application", "gray"));
    assertTrue(
        validator.shouldHideConfigToCurrentUser("app", "DEV", "default", "application", "gray"));
  }

  @Test
  void branchPreLookupRequiresOperationScopeNamespaceScopeAndParentPermission() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_READ));
    scope.setAppIds(Collections.singleton("app"));
    scope.setNamespaces(
        Collections.singletonList(namespaceScope("app", "DEV", "gray", "application")));
    when(userPermissionValidator.shouldHideConfigToCurrentUser("app", "DEV", "default",
        "application")).thenReturn(false, true);

    assertFalse(
        validator.shouldHideBranchConfigBeforeLookup("app", "DEV", "default", "application"));
    assertTrue(
        validator.shouldHideBranchConfigBeforeLookup("other-app", "DEV", "default", "application"));
    assertTrue(
        validator.shouldHideBranchConfigBeforeLookup("app", "PRO", "default", "application"));
    assertTrue(
        validator.shouldHideBranchConfigBeforeLookup("app", "DEV", "default", "other-namespace"));
    assertTrue(
        validator.shouldHideBranchConfigBeforeLookup("app", "DEV", "default", "application"));
  }

  @Test
  void branchPreLookupDeniesMissingReadOperation() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_MODIFY));

    assertTrue(
        validator.shouldHideBranchConfigBeforeLookup("app", "DEV", "default", "application"));
  }

  @Test
  void hasReadApplicationPermissionRespectsAppScope() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_READ));
    scope.setAppIds(Collections.singleton("app"));
    allowCurrentUserApp("app");

    assertTrue(validator.hasReadApplicationPermission("app"));
    assertFalse(validator.hasReadApplicationPermission("other-app"));
  }

  @Test
  void hasReadApplicationPermissionReturnsFalseWhenCurrentUserPermissionDenies() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_READ));
    scope.setAppIds(Collections.singleton("app"));
    denyCurrentUserApps();

    assertFalse(validator.hasReadApplicationPermission("app"));
  }

  @Test
  void hasReadApplicationPermissionIntersectsUnboundedAppScopeWithCurrentUserApps() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CONFIG_READ));
    allowCurrentUserApp("app");

    assertTrue(validator.hasReadApplicationPermission("app"));
    assertFalse(validator.hasReadApplicationPermission("secret-app"));
  }

  @Test
  void hasAssignRolePermissionReturnsFalseWhenEnvScopeDenies() {
    scope.setOperations(Collections.singleton(UserTokenOperation.APP_MANAGE_ROLE));
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));
    when(userPermissionValidator.hasAssignRolePermission("app")).thenReturn(true);

    assertFalse(validator.hasAssignRolePermission("app", "PROD", null, null));
  }

  @Test
  void hasAssignRolePermissionReturnsTrueWhenEnvScopeAllows() {
    scope.setOperations(Collections.singleton(UserTokenOperation.APP_MANAGE_ROLE));
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));
    when(userPermissionValidator.hasAssignRolePermission("app")).thenReturn(true);

    // The env-scoped assign-role check is what the env-aware isAppAdmin gate delegates
    // to, so an env-scoped token must pass it inside its allowed environment.
    assertTrue(validator.hasAssignRolePermission("app", "DEV", null, null));
  }

  @Test
  void hasAssignRolePermissionReturnsFalseWhenNamespaceScopeDenies() {
    scope.setOperations(Collections.singleton(UserTokenOperation.APP_MANAGE_ROLE));
    scope.setNamespaces(
        Collections.singletonList(namespaceScope("app", "DEV", "default", "application")));
    when(userPermissionValidator.hasAssignRolePermission("app")).thenReturn(true);

    assertFalse(validator.hasAssignRolePermission("app", "DEV", "default", "secret"));
  }

  @Test
  void hasCreateNamespacePermissionReturnsFalseWhenEnvScopeDenies() {
    scope.setOperations(Collections.singleton(UserTokenOperation.NAMESPACE_CREATE));
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));
    when(userPermissionValidator.hasCreateNamespacePermission("app")).thenReturn(true);

    assertFalse(validator.hasCreateNamespacePermission("app", "PROD", "default", "application"));
  }

  @Test
  void hasDeleteNamespacePermissionReturnsFalseWhenNamespaceScopeDenies() {
    scope.setOperations(Collections.singleton(UserTokenOperation.NAMESPACE_DELETE));
    scope.setNamespaces(
        Collections.singletonList(namespaceScope("app", "DEV", "default", "application")));
    when(userPermissionValidator.hasDeleteNamespacePermission("app")).thenReturn(true);

    assertFalse(validator.hasDeleteNamespacePermission("app", "DEV", "default", "secret"));
  }

  @Test
  void hasCreateClusterPermissionReturnsFalseWhenClusterScopeDenies() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CLUSTER_CREATE));
    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "DEV", "default", "*")));
    when(userPermissionValidator.hasCreateClusterPermission("app")).thenReturn(true);

    assertFalse(validator.hasCreateClusterPermission("app", "DEV", "gray"));
  }

  @Test
  void hasCreateClusterPermissionReturnsTrueWhenClusterScopeAllowsWildcardNamespace() {
    scope.setOperations(Collections.singleton(UserTokenOperation.CLUSTER_CREATE));
    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "DEV", "default", "*")));
    when(userPermissionValidator.hasCreateClusterPermission("app")).thenReturn(true);

    assertTrue(validator.hasCreateClusterPermission("app", "DEV", "default"));
  }

  @Test
  void appLevelPermissionsDeniedWhenNamespaceAndEnvScoped() {
    allowOwnerAppLevelPermissions();
    allowOwnerCreateAndSuperAdminPermissions();
    scopeToSingleNamespace();

    assertFalse(validator.hasDeleteNamespacePermission("app"));
    assertFalse(validator.hasManageAppMasterPermission("app"));
    assertFalse(validator.hasAssignRolePermission("app"));
    assertFalse(validator.hasCreateNamespacePermission("app"));
    assertFalse(validator.hasCreateClusterPermission("app"));
    assertFalse(validator.isSuperAdmin());
  }

  @Test
  void appLevelPermissionsDeniedWhenOnlyEnvScoped() {
    allowOwnerAppLevelPermissions();
    allowAllOperations();
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));

    assertFalse(validator.hasDeleteNamespacePermission("app"));
    assertFalse(validator.hasManageAppMasterPermission("app"));
    assertFalse(validator.hasAssignRolePermission("app"));
  }

  @Test
  void appLevelPermissionsDeniedWhenOnlyNamespaceScoped() {
    allowOwnerAppLevelPermissions();
    allowAllOperations();
    scope.setAppIds(Collections.singleton("app"));
    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "DEV", "default", "safe")));

    assertFalse(validator.hasDeleteNamespacePermission("app"));
    assertFalse(validator.hasManageAppMasterPermission("app"));
    assertFalse(validator.hasAssignRolePermission("app"));
  }

  @Test
  void appLevelPermissionsAllowedWhenNamespaceAndEnvUnrestricted() {
    allowOwnerAppLevelPermissions();
    allowOwnerCreateAndSuperAdminPermissions();
    allowAllOperations();
    scope.setAppIds(Collections.singleton("app"));

    assertTrue(validator.hasDeleteNamespacePermission("app"));
    assertTrue(validator.hasManageAppMasterPermission("app"));
    assertTrue(validator.hasAssignRolePermission("app"));
    assertTrue(validator.hasCreateNamespacePermission("app"));
    assertTrue(validator.hasCreateClusterPermission("app"));
    // App-level operations within the appIds scope are unaffected, but a token restricted to
    // one app must not pass system-level gates.
    assertFalse(validator.isSuperAdmin());
    assertFalse(validator.hasDeleteNamespacePermission("other-app"));
    assertFalse(validator.hasManageAppMasterPermission("other-app"));
  }

  @Test
  void appLevelPermissionsAllowedWhenNamespaceScopeCoversWholeApp() {
    allowOwnerAppLevelPermissions();
    when(userPermissionValidator.isSuperAdmin()).thenReturn(true);
    allowAllOperations();
    scope.setAppIds(Collections.singleton("app"));
    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "*", "*", "*")));

    assertTrue(validator.hasDeleteNamespacePermission("app"));
    assertTrue(validator.hasManageAppMasterPermission("app"));
    assertTrue(validator.hasAssignRolePermission("app"));
    // A scope limited to one app is still not a system-level scope.
    assertFalse(validator.isSuperAdmin());
  }

  @Test
  void systemLevelPermissionsDeniedWhenOnlyAppIdScoped() {
    allowOwnerSystemLevelPermissions();
    allowAllOperations();
    scope.setAppIds(Collections.singleton("app"));

    assertFalse(validator.isSuperAdmin());
    assertFalse(validator.hasCreateApplicationPermission());
    assertFalse(validator.hasCreateApplicationPermission("token-user"));
    assertFalse(validator.hasManageUsersPermission());
  }

  @Test
  void systemLevelPermissionsAllowedWhenUnrestricted() {
    allowOwnerSystemLevelPermissions();
    allowAllOperations();

    assertTrue(validator.isSuperAdmin());
    assertTrue(validator.hasCreateApplicationPermission());
    assertTrue(validator.hasCreateApplicationPermission("token-user"));
    assertTrue(validator.hasManageUsersPermission());
  }

  @Test
  void systemLevelPermissionsDeniedWhenEnvOrNamespaceScoped() {
    allowOwnerSystemLevelPermissions();
    allowAllOperations();
    scope.setEnvs(Collections.singleton("DEV"));

    assertFalse(validator.isSuperAdmin());
    assertFalse(validator.hasCreateApplicationPermission());
    assertFalse(validator.hasCreateApplicationPermission("token-user"));
    assertFalse(validator.hasManageUsersPermission());

    scope.setEnvs(null);
    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "DEV", "default", "safe")));

    assertFalse(validator.isSuperAdmin());
    assertFalse(validator.hasCreateApplicationPermission());
    assertFalse(validator.hasCreateApplicationPermission("token-user"));
    assertFalse(validator.hasManageUsersPermission());
  }

  @Test
  void namespaceScopedTokenStillAllowedInScopeAndDeniedOutOfScope() {
    scopeToSingleNamespace();
    when(userPermissionValidator.hasDeleteNamespacePermission("app")).thenReturn(true);
    when(userPermissionValidator.hasModifyNamespacePermission("app", "DEV", "default", "safe"))
        .thenReturn(true);
    when(userPermissionValidator.hasModifyNamespacePermission("app", "DEV", "default", "secret"))
        .thenReturn(true);
    when(userPermissionValidator.hasReleaseNamespacePermission("app", "DEV", "default", "safe"))
        .thenReturn(true);
    when(userPermissionValidator.hasReleaseNamespacePermission("app", "DEV", "default", "secret"))
        .thenReturn(true);

    assertTrue(validator.hasDeleteNamespacePermission("app", "DEV", "default", "safe"));
    assertFalse(validator.hasDeleteNamespacePermission("app", "DEV", "default", "secret"));
    assertFalse(validator.hasDeleteNamespacePermission("app", "PROD", "default", "safe"));
    assertTrue(validator.hasModifyNamespacePermission("app", "DEV", "default", "safe"));
    assertFalse(validator.hasModifyNamespacePermission("app", "DEV", "default", "secret"));
    assertTrue(validator.hasReleaseNamespacePermission("app", "DEV", "default", "safe"));
    assertFalse(validator.hasReleaseNamespacePermission("app", "DEV", "default", "secret"));
  }

  @Test
  void deleteAppNamespaceDeniedForEnvOrNamespaceScopedToken() {
    when(userPermissionValidator.hasDeleteNamespacePermission("app")).thenReturn(true);
    scopeToSingleNamespace();

    // Deleting an app namespace cascades across all environments, so a token scoped to
    // DEV/default/safe must not delete even "safe", let alone an out-of-scope namespace.
    assertFalse(validator.hasDeleteAppNamespacePermission("app", "safe"));
    assertFalse(validator.hasDeleteAppNamespacePermission("app", "secret"));
  }

  @Test
  void deleteAppNamespaceAllowedOnlyForNamespaceCoveredWithoutEnvRestriction() {
    when(userPermissionValidator.hasDeleteNamespacePermission("app")).thenReturn(true);
    allowAllOperations();
    scope.setAppIds(Collections.singleton("app"));
    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "*", "*", "safe")));

    assertTrue(validator.hasDeleteAppNamespacePermission("app", "safe"));
    assertFalse(validator.hasDeleteAppNamespacePermission("app", "secret"));
  }

  @Test
  void deleteAppNamespaceAllowedWhenUnrestricted() {
    when(userPermissionValidator.hasDeleteNamespacePermission("app")).thenReturn(true);
    allowAllOperations();
    scope.setAppIds(Collections.singleton("app"));

    assertTrue(validator.hasDeleteAppNamespacePermission("app", "safe"));
    assertTrue(validator.hasDeleteAppNamespacePermission("app", "secret"));
  }

  @Test
  void createApplicationInEnvAllowedForMatchingAppEnvScope() {
    when(userPermissionValidator.hasCreateApplicationPermission()).thenReturn(true);
    scope.setOperations(Collections.singleton(UserTokenOperation.APP_CREATE));
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));

    assertTrue(validator.hasCreateApplicationInEnvPermission("app", "DEV"));
    assertFalse(validator.hasCreateApplicationInEnvPermission("other-app", "DEV"));
    assertFalse(validator.hasCreateApplicationInEnvPermission("app", "PRO"));
    // The global create-application gate remains strict for the same token.
    assertFalse(validator.hasCreateApplicationPermission());
  }

  @Test
  void createApplicationInEnvRequiresWholeAppEnvNamespaceCoverage() {
    when(userPermissionValidator.hasCreateApplicationPermission()).thenReturn(true);
    scope.setOperations(Collections.singleton(UserTokenOperation.APP_CREATE));
    scope.setNamespaces(
        Collections.singletonList(namespaceScope("app", "DEV", "default", "safe")));

    // One namespace is narrower than registering the whole app in the environment.
    assertFalse(validator.hasCreateApplicationInEnvPermission("app", "DEV"));

    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "DEV", "*", "*")));
    assertTrue(validator.hasCreateApplicationInEnvPermission("app", "DEV"));

    scope.setNamespaces(null);
    assertTrue(validator.hasCreateApplicationInEnvPermission("app", "DEV"));
  }

  @Test
  void createApplicationInEnvRequiresOwnerPermissionAndOperation() {
    scope.setOperations(Collections.singleton(UserTokenOperation.APP_CREATE));
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));
    when(userPermissionValidator.hasCreateApplicationPermission()).thenReturn(false);
    assertFalse(validator.hasCreateApplicationInEnvPermission("app", "DEV"));

    when(userPermissionValidator.hasCreateApplicationPermission()).thenReturn(true);
    scope.setOperations(Collections.singleton(UserTokenOperation.SYSTEM_ADMIN));
    assertFalse(validator.hasCreateApplicationInEnvPermission("app", "DEV"));
  }

  @Test
  void deleteClusterAllowedForMatchingClusterScope() {
    when(userPermissionValidator.isSuperAdmin()).thenReturn(true);
    scope.setOperations(Collections.singleton(UserTokenOperation.SYSTEM_ADMIN));
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));

    assertTrue(validator.hasDeleteClusterPermission("app", "DEV", "blue"));
    assertFalse(validator.hasDeleteClusterPermission("other-app", "DEV", "blue"));
    assertFalse(validator.hasDeleteClusterPermission("app", "PRO", "blue"));
    // The global super-admin gate remains strict for the same token.
    assertFalse(validator.isSuperAdmin());
  }

  @Test
  void deleteClusterRequiresWholeClusterNamespaceCoverage() {
    when(userPermissionValidator.isSuperAdmin()).thenReturn(true);
    scope.setOperations(Collections.singleton(UserTokenOperation.SYSTEM_ADMIN));
    scope.setNamespaces(
        Collections.singletonList(namespaceScope("app", "DEV", "blue", "safe")));

    // One namespace in the cluster is narrower than deleting the whole cluster.
    assertFalse(validator.hasDeleteClusterPermission("app", "DEV", "blue"));

    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "DEV", "blue", "*")));
    assertTrue(validator.hasDeleteClusterPermission("app", "DEV", "blue"));
    assertFalse(validator.hasDeleteClusterPermission("app", "DEV", "green"));

    scope.setNamespaces(null);
    assertTrue(validator.hasDeleteClusterPermission("app", "DEV", "blue"));
  }

  @Test
  void deleteClusterRequiresSuperAdminOwnerAndSystemAdminOperation() {
    scope.setOperations(Collections.singleton(UserTokenOperation.SYSTEM_ADMIN));
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));
    when(userPermissionValidator.isSuperAdmin()).thenReturn(false);
    assertFalse(validator.hasDeleteClusterPermission("app", "DEV", "blue"));

    when(userPermissionValidator.isSuperAdmin()).thenReturn(true);
    scope.setOperations(Collections.singleton(UserTokenOperation.CLUSTER_CREATE));
    assertFalse(validator.hasDeleteClusterPermission("app", "DEV", "blue"));
  }

  @Test
  void updateAndDeleteApplicationAllowedForWholeAppSystemAdminScope() {
    when(userPermissionValidator.hasAssignRolePermission("app")).thenReturn(true);
    when(userPermissionValidator.isSuperAdmin()).thenReturn(true);
    scope.setOperations(Collections.singleton(UserTokenOperation.SYSTEM_ADMIN));
    scope.setAppIds(Collections.singleton("app"));

    assertTrue(validator.hasUpdateApplicationPermission("app"));
    assertTrue(validator.hasDeleteApplicationPermission("app"));
    assertFalse(validator.hasUpdateApplicationPermission("other-app"));
    assertFalse(validator.hasDeleteApplicationPermission("other-app"));
    // The global super-admin gate remains strict for the same token.
    assertFalse(validator.isSuperAdmin());
  }

  @Test
  void updateAndDeleteApplicationDeniedForEnvOrNamespaceScope() {
    when(userPermissionValidator.hasAssignRolePermission("app")).thenReturn(true);
    when(userPermissionValidator.isSuperAdmin()).thenReturn(true);
    scope.setOperations(new HashSet<>(Arrays.asList(UserTokenOperation.SYSTEM_ADMIN,
        UserTokenOperation.APP_MANAGE_ROLE)));
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));

    assertFalse(validator.hasUpdateApplicationPermission("app"));
    assertFalse(validator.hasDeleteApplicationPermission("app"));

    scope.setEnvs(null);
    scope.setNamespaces(
        Collections.singletonList(namespaceScope("app", "DEV", "default", "safe")));
    assertFalse(validator.hasUpdateApplicationPermission("app"));
    assertFalse(validator.hasDeleteApplicationPermission("app"));

    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "*", "*", "*")));
    assertTrue(validator.hasUpdateApplicationPermission("app"));
    assertTrue(validator.hasDeleteApplicationPermission("app"));
  }

  @Test
  void updateApplicationStillAllowedThroughManageRolePath() {
    when(userPermissionValidator.hasAssignRolePermission("app")).thenReturn(true);
    scope.setOperations(Collections.singleton(UserTokenOperation.APP_MANAGE_ROLE));
    scope.setAppIds(Collections.singleton("app"));

    assertTrue(validator.hasUpdateApplicationPermission("app"));
    // The manage-role operation does not grant app deletion.
    assertFalse(validator.hasDeleteApplicationPermission("app"));
  }

  @Test
  void deleteApplicationRequiresSuperAdminOwner() {
    when(userPermissionValidator.isSuperAdmin()).thenReturn(false);
    scope.setOperations(Collections.singleton(UserTokenOperation.SYSTEM_ADMIN));
    scope.setAppIds(Collections.singleton("app"));

    assertFalse(validator.hasDeleteApplicationPermission("app"));
  }

  private void allowAllOperations() {
    scope.setOperations(new HashSet<>(Arrays.asList(UserTokenOperation.CONFIG_MODIFY,
        UserTokenOperation.CONFIG_RELEASE, UserTokenOperation.NAMESPACE_CREATE,
        UserTokenOperation.NAMESPACE_DELETE, UserTokenOperation.CLUSTER_CREATE,
        UserTokenOperation.APP_MANAGE_ROLE, UserTokenOperation.APP_CREATE,
        UserTokenOperation.USER_MANAGE, UserTokenOperation.SYSTEM_ADMIN)));
  }

  private void scopeToSingleNamespace() {
    allowAllOperations();
    scope.setAppIds(Collections.singleton("app"));
    scope.setEnvs(Collections.singleton("DEV"));
    scope.setNamespaces(Collections.singletonList(namespaceScope("app", "DEV", "default", "safe")));
  }

  private void allowOwnerAppLevelPermissions() {
    when(userPermissionValidator.hasDeleteNamespacePermission("app")).thenReturn(true);
    when(userPermissionValidator.hasManageAppMasterPermission("app")).thenReturn(true);
    when(userPermissionValidator.hasAssignRolePermission("app")).thenReturn(true);
  }

  private void allowOwnerSystemLevelPermissions() {
    when(userPermissionValidator.isSuperAdmin()).thenReturn(true);
    when(userPermissionValidator.hasCreateApplicationPermission()).thenReturn(true);
    when(userPermissionValidator.hasCreateApplicationPermission("token-user")).thenReturn(true);
    when(userPermissionValidator.hasManageUsersPermission()).thenReturn(true);
  }

  private void allowOwnerCreateAndSuperAdminPermissions() {
    when(userPermissionValidator.hasCreateNamespacePermission("app")).thenReturn(true);
    when(userPermissionValidator.hasCreateClusterPermission("app")).thenReturn(true);
    when(userPermissionValidator.isSuperAdmin()).thenReturn(true);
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

  private void allowCurrentUserApp(String appId) {
    UserInfo userInfo = new UserInfo();
    userInfo.setUserId("token-user");
    Role role = new Role();
    role.setRoleName(RoleUtils.buildAppMasterRoleName(appId));
    when(userInfoHolder.getUser()).thenReturn(userInfo);
    when(rolePermissionService.isSuperAdmin(userInfo.getUserId())).thenReturn(false);
    when(rolePermissionService.findUserRoles(userInfo.getUserId()))
        .thenReturn(Collections.singletonList(role));
  }

  private void denyCurrentUserApps() {
    UserInfo userInfo = new UserInfo();
    userInfo.setUserId("token-user");
    when(userInfoHolder.getUser()).thenReturn(userInfo);
    when(rolePermissionService.isSuperAdmin(userInfo.getUserId())).thenReturn(false);
    when(rolePermissionService.findUserRoles(userInfo.getUserId()))
        .thenReturn(Collections.emptyList());
  }
}
