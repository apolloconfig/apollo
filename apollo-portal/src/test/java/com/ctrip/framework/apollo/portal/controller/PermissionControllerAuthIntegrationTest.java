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
package com.ctrip.framework.apollo.portal.controller;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.ControllableAuthorizationConfiguration;
import com.ctrip.framework.apollo.portal.PortalApplication;
import com.ctrip.framework.apollo.portal.constant.PermissionType;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.entity.po.Permission;
import com.ctrip.framework.apollo.portal.entity.po.Role;
import com.ctrip.framework.apollo.portal.service.RoleInitializationService;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.util.RoleUtils;
import jakarta.annotation.PostConstruct;
import java.util.Collections;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.junit4.SpringJUnit4ClassRunner;
import org.springframework.web.client.DefaultResponseErrorHandler;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestTemplate;

/**
 * End-to-end regression test for GHSA-x588-m447-7527: the legacy role-user read endpoints and
 * permission-init endpoints must enforce their {@code @PreAuthorize} guards with real parameter
 * binding and HTTP 403/200 enforcement, not only via manual SpEL evaluation.
 *
 * <p>The {@code ControllableAuthorizationConfiguration} authenticates every request as a Portal
 * session user, so the identity type resolves to USER. {@code RolePermissionService} is the
 * {@code @Primary} mock from that configuration; each test stubs {@code hasAnyPermission} with
 * an answer that grants exactly one kind of permission, so the test proves which permission
 * actually opens each endpoint. {@code RoleInitializationService} is a {@code @MockitoBean} so
 * the permission-init requests complete without touching role storage; the security-relevant
 * fact is whether the authorization layer blocks the request before the service call.
 */
@RunWith(SpringJUnit4ClassRunner.class)
@SpringBootTest(classes = {PortalApplication.class, ControllableAuthorizationConfiguration.class},
    webEnvironment = WebEnvironment.RANDOM_PORT)
public class PermissionControllerAuthIntegrationTest {

  private final String appId = "victimApp";
  private final String env = "DEV";
  private final String clusterName = "default";
  private final String namespaceName = "application";
  protected RestTemplate restTemplate = new RestTemplate();

  @Value("${local.server.port}")
  int port;

  @Autowired
  private UserInfoHolder userInfoHolder;
  @Autowired
  private RolePermissionService rolePermissionService;
  @MockitoBean
  private RoleInitializationService roleInitializationService;

  @PostConstruct
  private void postConstruct() {
    System.setProperty("spring.profiles.active", "test");
    restTemplate.setErrorHandler(new DefaultResponseErrorHandler());
  }

  protected String url(String path) {
    return "http://localhost:" + port + path;
  }

  void setUserId(String userId) {
    UserInfo userInfo = new UserInfo();
    userInfo.setUserId(userId);
    when(userInfoHolder.getUser()).thenReturn(userInfo);
    when(rolePermissionService.findUserRoles(eq(userId))).thenReturn(Collections.emptyList());
  }

  /**
   * Grants the user exactly the permissions in the given list, and nothing else.
   */
  void stubHasAnyPermission(String userId, List<Permission> grantedPermissions) {
    when(rolePermissionService.hasAnyPermission(eq(userId), anyList()))
        .thenAnswer(invocation -> {
          List<Permission> required = invocation.getArgument(1);
          return required != null && required.stream().anyMatch(grantedPermissions::contains);
        });
  }

  private List<Permission> assignRolePermissions() {
    return Collections.singletonList(new Permission(PermissionType.ASSIGN_ROLE, appId));
  }

  private List<Permission> namespaceOperatePermissions() {
    return List.of(
        new Permission(PermissionType.MODIFY_NAMESPACE,
            RoleUtils.buildNamespaceTargetId(appId, namespaceName)),
        new Permission(PermissionType.MODIFY_NAMESPACE,
            RoleUtils.buildNamespaceTargetId(appId, namespaceName, env)),
        new Permission(PermissionType.RELEASE_NAMESPACE,
            RoleUtils.buildNamespaceTargetId(appId, namespaceName)),
        new Permission(PermissionType.RELEASE_NAMESPACE,
            RoleUtils.buildNamespaceTargetId(appId, namespaceName, env)));
  }

  private List<Permission> clusterOperatePermissions() {
    String clusterTargetId = RoleUtils.buildClusterTargetId(appId, env, clusterName);
    return List.of(new Permission(PermissionType.MODIFY_NAMESPACES_IN_CLUSTER, clusterTargetId),
        new Permission(PermissionType.RELEASE_NAMESPACES_IN_CLUSTER, clusterTargetId));
  }

  private String appRoleUsersUrl() {
    return url("/apps/" + appId + "/role_users");
  }

  private String envNamespaceRoleUsersUrl() {
    return url("/apps/" + appId + "/envs/" + env + "/namespaces/" + namespaceName + "/role_users");
  }

  private String clusterNamespaceRoleUsersUrl() {
    return url("/apps/" + appId + "/envs/" + env + "/clusters/" + clusterName + "/ns_role_users");
  }

  private String namespaceRoleUsersUrl() {
    return url("/apps/" + appId + "/namespaces/" + namespaceName + "/role_users");
  }

  private void assertGetForbidden(String requestUrl) {
    try {
      restTemplate.getForEntity(requestUrl, String.class);
      fail("GET " + requestUrl + " must reject an unprivileged user");
    } catch (HttpClientErrorException e) {
      assertEquals(HttpStatus.FORBIDDEN, e.getStatusCode());
    }
  }

  private void assertGetOk(String requestUrl) {
    ResponseEntity<String> resp = restTemplate.getForEntity(requestUrl, String.class);
    assertEquals(HttpStatus.OK, resp.getStatusCode());
  }

  /**
   * A user with no role in the app is denied on all four role-user read endpoints, and the
   * request never reaches the role lookup.
   */
  @Test
  public void roleUserReads_areForbiddenForUnprivilegedUser() {
    setUserId("xxx");
    stubHasAnyPermission("xxx", Collections.emptyList());
    // RolePermissionService is the shared @Primary mock from
    // ControllableAuthorizationConfiguration, so it is not reset between test methods;
    // clear its invocation history so the never() verification below only covers
    // this test's requests.
    clearInvocations(rolePermissionService);

    assertGetForbidden(appRoleUsersUrl());
    assertGetForbidden(envNamespaceRoleUsersUrl());
    assertGetForbidden(clusterNamespaceRoleUsersUrl());
    assertGetForbidden(namespaceRoleUsersUrl());

    verify(rolePermissionService, never()).queryUsersWithRole(anyString());
  }

  /**
   * Permission-init is denied for a user without assign-role permission, and the request never
   * reaches role initialization.
   */
  @Test
  public void initPermission_isForbiddenForUnprivilegedUser() {
    setUserId("xxx");
    stubHasAnyPermission("xxx", Collections.emptyList());

    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.TEXT_PLAIN);
    try {
      restTemplate.postForEntity(url("/apps/" + appId + "/initPermission"),
          new HttpEntity<>(namespaceName, headers), String.class);
      fail("POST /apps/{appId}/initPermission must reject an unprivileged user");
    } catch (HttpClientErrorException e) {
      assertEquals(HttpStatus.FORBIDDEN, e.getStatusCode());
    }
    try {
      restTemplate.postForEntity(
          url("/apps/" + appId + "/envs/" + env + "/clusters/" + clusterName + "/initNsPermission"),
          null, String.class);
      fail("POST /apps/{appId}/envs/{env}/clusters/{clusterName}/initNsPermission "
          + "must reject an unprivileged user");
    } catch (HttpClientErrorException e) {
      assertEquals(HttpStatus.FORBIDDEN, e.getStatusCode());
    }

    verify(roleInitializationService, never()).initNamespaceEnvRoles(anyString(), anyString(),
        anyString());
    verify(roleInitializationService, never()).initClusterNamespaceRoles(anyString(), anyString(),
        anyString(), anyString());
  }

  /**
   * An app member without assign-role permission may still list the app's role holders.
   */
  @Test
  public void roleUserReads_areAllowedForAppMemberWithoutAssignRole() {
    setUserId("member");
    stubHasAnyPermission("member", Collections.emptyList());
    Role memberRole = new Role();
    memberRole.setRoleName(RoleUtils.buildModifyNamespaceRoleName(appId, namespaceName));
    when(rolePermissionService.findUserRoles(eq("member")))
        .thenReturn(Collections.singletonList(memberRole));

    assertGetOk(appRoleUsersUrl());
  }

  /**
   * A namespace operator without assign-role permission may list the env-namespace role holders.
   * This exercises the env-scoped namespace check, which must not require any cluster
   * permission.
   */
  @Test
  public void envNamespaceRoleUsers_areAllowedForNamespaceOperator() {
    setUserId("ns-operator");
    stubHasAnyPermission("ns-operator", namespaceOperatePermissions());

    assertGetOk(envNamespaceRoleUsersUrl());
  }

  /**
   * A user holding only the cluster permission on the {@code default} cluster must not be able
   * to list env-namespace role holders for an arbitrary namespace (on the unfixed code the
   * fabricated {@code default} cluster made this return 200). The same permission still
   * legitimately grants the cluster-scoped read, which is the positive control.
   */
  @Test
  public void envNamespaceRoleUsers_areForbiddenForClusterDefaultOnlyUser() {
    setUserId("cluster-holder");
    stubHasAnyPermission("cluster-holder", clusterOperatePermissions());

    assertGetForbidden(envNamespaceRoleUsersUrl());
    assertGetOk(clusterNamespaceRoleUsersUrl());
  }

  /**
   * A user with assign-role permission may list role holders and trigger permission-init.
   */
  @Test
  public void roleUserReadsAndInit_areAllowedForAssignRoleHolder() {
    setUserId("assign-holder");
    stubHasAnyPermission("assign-holder", assignRolePermissions());

    assertGetOk(appRoleUsersUrl());
    assertGetOk(envNamespaceRoleUsersUrl());
    assertGetOk(clusterNamespaceRoleUsersUrl());
    assertGetOk(namespaceRoleUsersUrl());

    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.TEXT_PLAIN);
    ResponseEntity<String> initResp =
        restTemplate.postForEntity(url("/apps/" + appId + "/initPermission"),
            new HttpEntity<>(namespaceName, headers), String.class);
    assertEquals(HttpStatus.OK, initResp.getStatusCode());
    verify(roleInitializationService, times(1)).initNamespaceEnvRoles(eq(appId), eq(namespaceName),
        eq("assign-holder"));

    ResponseEntity<String> clusterInitResp = restTemplate.postForEntity(
        url("/apps/" + appId + "/envs/" + env + "/clusters/" + clusterName + "/initNsPermission"),
        null, String.class);
    assertEquals(HttpStatus.OK, clusterInitResp.getStatusCode());
    verify(roleInitializationService, times(1)).initClusterNamespaceRoles(eq(appId), eq(env),
        eq(clusterName), eq("assign-holder"));
  }
}
