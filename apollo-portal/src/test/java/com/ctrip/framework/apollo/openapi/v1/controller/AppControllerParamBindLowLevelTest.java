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

import com.ctrip.framework.apollo.openapi.model.OpenAppDTO;
import com.ctrip.framework.apollo.openapi.model.OpenCreateAppDTO;
import com.ctrip.framework.apollo.openapi.repository.ConsumerAuditRepository;
import com.ctrip.framework.apollo.openapi.repository.ConsumerRepository;
import com.ctrip.framework.apollo.openapi.repository.ConsumerRoleRepository;
import com.ctrip.framework.apollo.openapi.repository.ConsumerTokenRepository;
import com.ctrip.framework.apollo.openapi.server.service.AppOpenApiService;
import com.ctrip.framework.apollo.openapi.service.ConsumerService;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuthUtil;
import com.ctrip.framework.apollo.audit.annotation.ApolloAuditLog;
import com.ctrip.framework.apollo.audit.annotation.OpType;
import com.ctrip.framework.apollo.portal.component.PortalSettings;
import com.ctrip.framework.apollo.portal.component.UnifiedPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserIdentityContextHolder;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.repository.PermissionRepository;
import com.ctrip.framework.apollo.portal.repository.RolePermissionRepository;
import com.ctrip.framework.apollo.portal.service.AppService;
import com.ctrip.framework.apollo.portal.service.ClusterService;
import com.ctrip.framework.apollo.portal.service.RoleInitializationService;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.UserService;
import com.ctrip.framework.apollo.portal.repository.RoleRepository;
import com.google.gson.Gson;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.junit4.SpringRunner;
import org.springframework.test.web.servlet.MockMvc;

import java.util.HashSet;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@RunWith(SpringRunner.class)
@SpringBootTest
@AutoConfigureMockMvc(addFilters = false)
public class AppControllerParamBindLowLevelTest {

  @Autowired
  private MockMvc mockMvc;

  // Keep the same mocks as your working test to satisfy context wiring
  @MockitoBean(name = "unifiedPermissionValidator")
  private UnifiedPermissionValidator unifiedPermissionValidator;
  @MockitoBean
  private PortalSettings portalSettings;
  @MockitoBean
  private AppService appService;
  @MockitoBean
  private ClusterService clusterService;
  @MockitoBean
  private ConsumerAuthUtil consumerAuthUtil;
  @MockitoBean
  private PermissionRepository permissionRepository;
  @MockitoBean
  private AppOpenApiService appOpenApiService;
  @MockitoBean
  private ConsumerService consumerService;
  @MockitoBean
  private RolePermissionRepository rolePermissionRepository;
  @MockitoBean
  private UserInfoHolder userInfoHolder;
  @MockitoBean
  private ConsumerTokenRepository consumerTokenRepository;
  @MockitoBean
  private ConsumerRepository consumerRepository;
  @MockitoBean
  private ConsumerAuditRepository consumerAuditRepository;
  @MockitoBean
  private ConsumerRoleRepository consumerRoleRepository;
  @MockitoBean
  private RolePermissionService rolePermissionService;
  @MockitoBean
  private UserService userService;
  @MockitoBean
  private RoleRepository roleRepository;
  @MockitoBean
  private RoleInitializationService roleInitializationService;

  private final Gson gson = new Gson();


  @Before
  public void setUp() {
    when(unifiedPermissionValidator.hasCreateApplicationPermission()).thenReturn(true);
    when(unifiedPermissionValidator.isAppAdmin(anyString())).thenReturn(true);
    when(unifiedPermissionValidator.isSuperAdmin()).thenReturn(true);
    when(unifiedPermissionValidator.hasUpdateApplicationPermission(anyString())).thenReturn(true);
    when(unifiedPermissionValidator.hasDeleteApplicationPermission(anyString())).thenReturn(true);

    UserInfo user = new UserInfo();
    user.setUserId("tester");
    when(userService.findByUserId(anyString())).thenReturn(user);

    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
  }

  @Before
  public void setAuthentication() {
    // put a dummy Authentication into SecurityContext so @PreAuthorize won't fail
    SecurityContextHolder.clearContext();
    SecurityContextHolder.getContext().setAuthentication(
        new UsernamePasswordAuthenticationToken("tester", "N/A", AuthorityUtils.NO_AUTHORITIES));
  }

  @After
  public void clearAuthentication() {
    SecurityContextHolder.clearContext();
    UserIdentityContextHolder.clear();
  }

  @Test
  public void createApp_shouldPassRequestOperatorToServiceAndConsumerRoleAssignment()
      throws Exception {
    long consumerId = 9L;
    when(consumerAuthUtil.retrieveConsumerIdFromCtx()).thenReturn(consumerId);

    OpenAppDTO app = new OpenAppDTO();
    app.setAppId("demo");
    app.setName("demo-name");
    app.setOwnerName("owner");
    app.setDataChangeCreatedBy("api-operator");

    OpenCreateAppDTO request = new OpenCreateAppDTO();
    request.setApp(app);
    request.setAssignAppRoleToSelf(true);

    mockMvc.perform(post("/openapi/v1/apps").contentType(MediaType.APPLICATION_JSON)
        .content(gson.toJson(request))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    verify(appOpenApiService, times(1)).createApp(any(OpenCreateAppDTO.class), eq("api-operator"));
    verify(consumerService, times(1)).assignAppRoleToConsumer(consumerId, "demo", "api-operator");
  }

  @Test
  public void createApp_shouldNotAssignConsumerRole_whenPortalUserRequestsAssignAppRoleToSelf()
      throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UserInfo currentUser = new UserInfo();
    currentUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(currentUser);

    OpenAppDTO app = new OpenAppDTO();
    app.setAppId("demo");
    app.setName("demo-name");
    app.setOwnerName("owner");
    app.setOrgId("org-1");
    app.setOrgName("Org");

    OpenCreateAppDTO request = new OpenCreateAppDTO();
    request.setApp(app);
    request.setAssignAppRoleToSelf(true);

    mockMvc.perform(post("/openapi/v1/apps").contentType(MediaType.APPLICATION_JSON)
        .content(gson.toJson(request))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    verify(appOpenApiService, times(1)).createApp(any(OpenCreateAppDTO.class), eq("portal-user"));
    verify(consumerAuthUtil, never()).retrieveConsumerIdFromCtx();
    verify(consumerService, never()).assignAppRoleToConsumer(anyLong(), anyString(), anyString());
  }

  @Test
  public void createApp_shouldRejectBlankAppId() throws Exception {
    OpenAppDTO app = new OpenAppDTO();
    app.setAppId(" ");
    app.setName("demo-name");
    app.setOwnerName("owner");
    app.setDataChangeCreatedBy("api-operator");

    OpenCreateAppDTO request = new OpenCreateAppDTO();
    request.setApp(app);

    mockMvc
        .perform(post("/openapi/v1/apps").contentType(MediaType.APPLICATION_JSON)
            .content(gson.toJson(request)))
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status()
            .isBadRequest());

    verify(appOpenApiService, never()).createApp(any(OpenCreateAppDTO.class), anyString());
  }

  @Test
  public void createApp_shouldRejectBlankPortalAppName() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    OpenAppDTO app = validPortalApp();
    app.setName(" ");

    OpenCreateAppDTO request = new OpenCreateAppDTO();
    request.setApp(app);

    mockMvc
        .perform(post("/openapi/v1/apps").contentType(MediaType.APPLICATION_JSON)
            .content(gson.toJson(request)))
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status()
            .isBadRequest());

    verify(appOpenApiService, never()).createApp(any(OpenCreateAppDTO.class), anyString());
  }

  @Test
  public void createApp_shouldRejectInvalidPortalAppId() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    OpenAppDTO app = validPortalApp();
    app.setAppId(".");

    OpenCreateAppDTO request = new OpenCreateAppDTO();
    request.setApp(app);

    mockMvc
        .perform(post("/openapi/v1/apps").contentType(MediaType.APPLICATION_JSON)
            .content(gson.toJson(request)))
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status()
            .isBadRequest());

    verify(appOpenApiService, never()).createApp(any(OpenCreateAppDTO.class), anyString());
  }

  @Test
  public void createApp_shouldKeepAuditAnnotation() throws Exception {
    ApolloAuditLog auditLog = AppController.class.getMethod("createApp", OpenCreateAppDTO.class)
        .getAnnotation(ApolloAuditLog.class);

    assertThat(auditLog).isNotNull();
    assertThat(auditLog.type()).isEqualTo(OpType.CREATE);
    assertThat(auditLog.name()).isEqualTo("App.create");
  }

  @Test
  public void createAppInEnv_shouldBind_env_query_body() throws Exception {
    OpenAppDTO dto = new OpenAppDTO();
    dto.setAppId("demo");
    dto.setName("demo-name");
    dto.setOwnerName("owner");
    dto.setOwnerEmail("owner@example.com");
    dto.setOrgId("org-1");
    dto.setOrgName("Org");

    // Adjust URL here if your mapping is different
    mockMvc.perform(post("/openapi/v1/apps/envs/{env}", "DEV").param("operator", "bob")
        .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(dto))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    ArgumentCaptor<String> envCap = ArgumentCaptor.forClass(String.class);
    ArgumentCaptor<OpenAppDTO> dtoCap = ArgumentCaptor.forClass(OpenAppDTO.class);
    ArgumentCaptor<String> opCap = ArgumentCaptor.forClass(String.class);

    verify(appOpenApiService, times(1)).createAppInEnv(envCap.capture(), dtoCap.capture(),
        opCap.capture());
    assertThat(envCap.getValue()).isEqualTo("DEV");
    assertThat(opCap.getValue()).isEqualTo("bob");
    assertThat(dtoCap.getValue().getAppId()).isEqualTo("demo");
    assertThat(dtoCap.getValue().getName()).isEqualTo("demo-name");
    assertThat(dtoCap.getValue().getDataChangeCreatedBy()).isEqualTo("bob");
    assertThat(dtoCap.getValue().getDataChangeLastModifiedBy()).isEqualTo("bob");
  }

  @Test
  public void createAppInEnv_shouldUseCurrentUser_whenPortalUserWithoutOperator() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UserInfo currentUser = new UserInfo();
    currentUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(currentUser);

    OpenAppDTO dto = new OpenAppDTO();
    dto.setAppId("demo");
    dto.setName("demo-name");

    mockMvc.perform(post("/openapi/v1/apps/envs/{env}", "DEV")
        .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(dto))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    ArgumentCaptor<OpenAppDTO> dtoCap = ArgumentCaptor.forClass(OpenAppDTO.class);
    ArgumentCaptor<String> operatorCap = ArgumentCaptor.forClass(String.class);
    verify(appOpenApiService, times(1)).createAppInEnv(eq("DEV"), dtoCap.capture(),
        operatorCap.capture());
    assertThat(operatorCap.getValue()).isEqualTo("portal-user");
    assertThat(dtoCap.getValue().getDataChangeCreatedBy()).isEqualTo("portal-user");
    assertThat(dtoCap.getValue().getDataChangeLastModifiedBy()).isEqualTo("portal-user");
  }

  @Test
  public void createAppInEnv_shouldRejectPortalUserWithoutCreateApplicationPermissionAndNotAppAdmin()
      throws Exception {
    when(unifiedPermissionValidator.hasCreateApplicationPermission()).thenReturn(false);
    when(unifiedPermissionValidator.isAppAdmin("demo")).thenReturn(false);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UserInfo currentUser = new UserInfo();
    currentUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(currentUser);

    OpenAppDTO dto = new OpenAppDTO();
    dto.setAppId("demo");
    dto.setName("demo-name");

    mockMvc.perform(post("/openapi/v1/apps/envs/{env}", "DEV")
        .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(dto))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status()
                .isForbidden());

    verify(appOpenApiService, never()).createAppInEnv(anyString(), any(OpenAppDTO.class),
        anyString());
  }

  @Test
  public void createAppInEnv_shouldAllowPortalAppAdminWithoutCreateApplicationPermission()
      throws Exception {
    when(unifiedPermissionValidator.hasCreateApplicationPermission()).thenReturn(false);
    when(unifiedPermissionValidator.isAppAdmin("demo")).thenReturn(true);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UserInfo currentUser = new UserInfo();
    currentUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(currentUser);

    OpenAppDTO dto = new OpenAppDTO();
    dto.setAppId("demo");
    dto.setName("demo-name");

    mockMvc.perform(post("/openapi/v1/apps/envs/{env}", "DEV")
        .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(dto))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    verify(appOpenApiService, times(1)).createAppInEnv(eq("DEV"), any(OpenAppDTO.class),
        eq("portal-user"));
  }

  @Test
  public void createAppInEnv_shouldAllowPortalUserWithCreateApplicationPermission()
      throws Exception {
    when(unifiedPermissionValidator.hasCreateApplicationPermission()).thenReturn(true);
    when(unifiedPermissionValidator.isAppAdmin("demo")).thenReturn(false);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UserInfo currentUser = new UserInfo();
    currentUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(currentUser);

    OpenAppDTO dto = new OpenAppDTO();
    dto.setAppId("demo");
    dto.setName("demo-name");

    mockMvc.perform(post("/openapi/v1/apps/envs/{env}", "DEV")
        .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(dto))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    verify(appOpenApiService, times(1)).createAppInEnv(eq("DEV"), any(OpenAppDTO.class),
        eq("portal-user"));
  }

  @Test
  public void createAppInEnv_shouldRejectConsumerAppAdminWithoutCreateApplicationPermission()
      throws Exception {
    when(unifiedPermissionValidator.hasCreateApplicationPermission()).thenReturn(false);
    when(unifiedPermissionValidator.isAppAdmin("demo")).thenReturn(true);
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);

    OpenAppDTO dto = new OpenAppDTO();
    dto.setAppId("demo");
    dto.setName("demo-name");

    mockMvc.perform(post("/openapi/v1/apps/envs/{env}", "DEV").param("operator", "bob")
        .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(dto))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status()
                .isForbidden());

    verify(appOpenApiService, never()).createAppInEnv(anyString(), any(OpenAppDTO.class),
        anyString());
  }

  @Test
  public void createAppInEnv_shouldRejectConsumerWithoutCreateApplicationPermission()
      throws Exception {
    when(unifiedPermissionValidator.hasCreateApplicationPermission()).thenReturn(false);
    when(unifiedPermissionValidator.isAppAdmin("demo")).thenReturn(false);

    OpenAppDTO dto = new OpenAppDTO();
    dto.setAppId("demo");
    dto.setName("demo-name");

    mockMvc.perform(post("/openapi/v1/apps/envs/{env}", "DEV").param("operator", "bob")
        .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(dto))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isForbidden());

    verify(appOpenApiService, never()).createAppInEnv(anyString(), any(OpenAppDTO.class),
        anyString());
  }

  @Test
  public void getAppsBySelf_shouldBind_page_size_and_ids() throws Exception {
    long consumerId = 9L;
    Set<String> authorizedAppIds = new HashSet<>();
    authorizedAppIds.add("app1");
    authorizedAppIds.add("app2");
    when(consumerAuthUtil.retrieveConsumerIdFromCtx()).thenReturn(consumerId);
    when(consumerService.findAppIdsAuthorizedByConsumerId(consumerId)).thenReturn(authorizedAppIds);

    mockMvc.perform(get("/openapi/v1/apps/by-self").param("page", "0").param("size", "10"))
        .andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    ArgumentCaptor<Set> idsCap = ArgumentCaptor.forClass(Set.class);
    ArgumentCaptor<Integer> pageCap = ArgumentCaptor.forClass(Integer.class);
    ArgumentCaptor<Integer> sizeCap = ArgumentCaptor.forClass(Integer.class);

    verify(appOpenApiService, times(1)).getAppsBySelf(idsCap.capture(), pageCap.capture(),
        sizeCap.capture());
    assertThat(idsCap.getValue()).containsExactlyInAnyOrder("app1", "app2");
    assertThat(pageCap.getValue()).isEqualTo(0);
    assertThat(sizeCap.getValue()).isEqualTo(10);
  }

  @Test
  public void updateApp_shouldBind_path_query_body() throws Exception {
    OpenAppDTO dto = validPortalApp();
    dto.setAppId("app-1");
    dto.setName("new-name");
    dto.setOrgId("org-1");
    dto.setOrgName("Org");
    dto.setOwnerName("owner");

    doNothing().when(appOpenApiService).updateApp(any(OpenAppDTO.class), eq("david"));

    mockMvc.perform(put("/openapi/v1/apps/{appId}", "app-1").param("operator", "david")
        .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(dto))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    ArgumentCaptor<OpenAppDTO> dtoCap = ArgumentCaptor.forClass(OpenAppDTO.class);
    verify(appOpenApiService, times(1)).updateApp(dtoCap.capture(), eq("david"));
    assertThat(dtoCap.getValue().getAppId()).isEqualTo("app-1");
    assertThat(dtoCap.getValue().getName()).isEqualTo("new-name");
  }

  @Test
  public void updateApp_shouldUseCurrentUser_whenPortalUserWithoutOperator() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UserInfo currentUser = new UserInfo();
    currentUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(currentUser);

    OpenAppDTO dto = validPortalApp();
    dto.setAppId("app-1");
    dto.setName("new-name");

    doNothing().when(appOpenApiService).updateApp(any(OpenAppDTO.class), eq("portal-user"));

    mockMvc.perform(put("/openapi/v1/apps/{appId}", "app-1").contentType(MediaType.APPLICATION_JSON)
        .content(gson.toJson(dto))).andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    verify(appOpenApiService, times(1)).updateApp(any(OpenAppDTO.class), eq("portal-user"));
  }

  @Test
  public void updateApp_shouldRejectBlankPortalAppName() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UserInfo currentUser = new UserInfo();
    currentUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(currentUser);

    OpenAppDTO dto = validPortalApp();
    dto.setAppId("app-1");
    dto.setName(" ");

    mockMvc
        .perform(put("/openapi/v1/apps/{appId}", "app-1").contentType(MediaType.APPLICATION_JSON)
            .content(gson.toJson(dto)))
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status()
            .isBadRequest());

    verify(appOpenApiService, never()).updateApp(any(OpenAppDTO.class), anyString());
  }

  @Test
  public void updateApp_shouldRejectConsumerRequestWithoutOperator() throws Exception {
    OpenAppDTO dto = new OpenAppDTO();
    dto.setAppId("app-1");
    dto.setName("new-name");

    mockMvc
        .perform(put("/openapi/v1/apps/{appId}", "app-1").contentType(MediaType.APPLICATION_JSON)
            .content(gson.toJson(dto)))
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status()
            .isBadRequest());

    verify(appOpenApiService, never()).updateApp(any(OpenAppDTO.class), anyString());
  }

  @Test
  public void deleteApp_shouldBind_path_and_query() throws Exception {
    when(appOpenApiService.deleteApp("app-1", "alice")).thenReturn(new OpenAppDTO());

    mockMvc.perform(delete("/openapi/v1/apps/{appId}", "app-1")
                    .param("operator", "alice"))
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    verify(appOpenApiService, times(1)).deleteApp("app-1", "alice");
  }

  @Test
  public void deleteApp_shouldRejectAppAdminWithoutSuperAdmin() throws Exception {
    when(unifiedPermissionValidator.isSuperAdmin()).thenReturn(false);
    when(unifiedPermissionValidator.isAppAdmin("app-1")).thenReturn(true);
    when(unifiedPermissionValidator.hasDeleteApplicationPermission("app-1")).thenReturn(false);

    mockMvc.perform(delete("/openapi/v1/apps/{appId}", "app-1").param("operator", "alice"))
        .andExpect(
            org.springframework.test.web.servlet.result.MockMvcResultMatchers.status()
                .isForbidden());

    verify(appOpenApiService, never()).deleteApp(anyString(), anyString());
  }

  private OpenAppDTO validPortalApp() {
    OpenAppDTO app = new OpenAppDTO();
    app.setAppId("demo");
    app.setName("demo-name");
    app.setOwnerName("owner");
    app.setOrgId("org-1");
    app.setOrgName("Org");
    return app;
  }
}
