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

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.ctrip.framework.apollo.audit.annotation.ApolloAuditLog;
import com.ctrip.framework.apollo.audit.annotation.OpType;
import com.ctrip.framework.apollo.common.dto.PublicNamespacePage;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.common.exception.ServiceException;
import com.ctrip.framework.apollo.openapi.model.OpenAppNamespaceDTO;
import com.ctrip.framework.apollo.openapi.model.OpenAppNamespaceDeletionCheckDTO;
import com.ctrip.framework.apollo.openapi.model.OpenAppNamespaceEnvDeletionStatusDTO;
import com.ctrip.framework.apollo.openapi.model.OpenAppNamespaceEnvDeletionStatusDTO.StatusEnum;
import com.ctrip.framework.apollo.openapi.model.OpenCreateNamespaceDTO;
import com.ctrip.framework.apollo.openapi.model.OpenNamespaceDTO;
import com.ctrip.framework.apollo.openapi.model.OpenNamespaceExtendDTO;
import com.ctrip.framework.apollo.openapi.model.OpenNamespaceLockDTO;
import com.ctrip.framework.apollo.openapi.model.OpenNamespaceUsageDTO;
import com.ctrip.framework.apollo.openapi.server.service.NamespaceOpenApiService;
import com.ctrip.framework.apollo.portal.component.UnifiedPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserIdentityContextHolder;
import com.ctrip.framework.apollo.portal.component.UserPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserTokenPermissionValidator;
import com.ctrip.framework.apollo.portal.component.config.PortalConfig;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.entity.po.UserToken;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenOperation;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenScope;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.UserService;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import com.google.gson.Gson;
import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.context.junit.jupiter.SpringExtension;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.client.HttpServerErrorException;

/**
 * Low-level MockMvc tests for NamespaceController generated-route binding and identity handling.
 */
@ExtendWith(SpringExtension.class)
@SpringBootTest
@AutoConfigureMockMvc(addFilters = false)
public class NamespaceControllerParamBindLowLevelTest {

  private static final String APP_ID = "app-1";
  private static final String ENV = "DEV";
  private static final String CLUSTER = "default";
  private static final String NAMESPACE = "application";
  private static final String APP_NAMESPACE_PATH =
      "/openapi/v1/apps/{appId}/appnamespaces/{namespaceName}";
  private static final String DELETION_CHECK_PATH = APP_NAMESPACE_PATH + "/deletion-check";
  private static final String PUBLIC_NAMESPACE_INSTANCES_PATH =
      "/openapi/v1/envs/{env}/appnamespaces/{publicNamespaceName}/instances";
  private static final String ASSOCIATED_PUBLIC_NAMESPACE_PATH =
      "/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}/namespaces/{namespaceName}/associated-public-namespace";
  private static final int SOURCE_BATCH_SIZE = 200;

  @Autowired
  private MockMvc mockMvc;

  @Autowired
  private UserTokenService userTokenService;

  @MockitoBean(name = "unifiedPermissionValidator")
  private UnifiedPermissionValidator unifiedPermissionValidator;

  @MockitoBean
  private UserService userService;

  @MockitoBean
  private UserInfoHolder userInfoHolder;

  @MockitoBean
  private NamespaceOpenApiService namespaceOpenApiService;

  @MockitoSpyBean
  private PortalConfig portalConfig;

  private final Gson gson = new Gson();

  @BeforeEach
  public void setUp() {
    when(unifiedPermissionValidator.hasCreateNamespacePermission(anyString())).thenReturn(true);
    when(unifiedPermissionValidator.hasDeleteNamespacePermission(anyString())).thenReturn(true);
    when(unifiedPermissionValidator.hasDeleteAppNamespacePermission(anyString(), anyString()))
        .thenReturn(true);
    when(unifiedPermissionValidator.hasDeleteNamespacePermission(anyString(), anyString(),
        anyString(), anyString())).thenReturn(true);
    when(unifiedPermissionValidator.hasCreateNamespacePermission(anyString(), anyString(),
        anyString(), any())).thenReturn(true);
    when(unifiedPermissionValidator.hasCreateAppNamespacePermission(anyString(), any()))
        .thenReturn(true);
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(anyString(), anyString(),
        anyString(), anyString())).thenReturn(false);
    when(unifiedPermissionValidator.isAppAdmin(anyString())).thenReturn(true);
    when(unifiedPermissionValidator.hasReadApplicationPermission(anyString())).thenReturn(true);

    UserInfo user = new UserInfo();
    user.setUserId("tester");
    when(userService.findByUserId(anyString())).thenReturn(user);
    when(userInfoHolder.getUser()).thenReturn(user);

    SecurityContextHolder.clearContext();
    SecurityContextHolder.getContext().setAuthentication(
        new UsernamePasswordAuthenticationToken("tester", "N/A", AuthorityUtils.NO_AUTHORITIES));
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
  }

  @AfterEach
  public void tearDown() {
    SecurityContextHolder.clearContext();
    UserIdentityContextHolder.clear();
  }

  @Test
  public void createAppNamespaceShouldUseCurrentPortalUserAndIgnoreSpoofedPayloadOperator()
      throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UserInfo portalUser = new UserInfo();
    portalUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(portalUser);

    OpenAppNamespaceDTO request = new OpenAppNamespaceDTO();
    request.setAppId(APP_ID);
    request.setName("demo");
    request.setFormat("properties");
    request.setDataChangeCreatedBy("spoofed-user");
    request.setIsPublic(false);
    when(namespaceOpenApiService.createAppNamespace(anyString(), any(OpenAppNamespaceDTO.class),
        anyString())).thenReturn(request);

    mockMvc
        .perform(post("/openapi/v1/apps/{appId}/appnamespaces", APP_ID)
            .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(request)))
        .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("demo"));

    ArgumentCaptor<OpenAppNamespaceDTO> dtoCaptor =
        ArgumentCaptor.forClass(OpenAppNamespaceDTO.class);
    ArgumentCaptor<String> operatorCaptor = ArgumentCaptor.forClass(String.class);
    verify(namespaceOpenApiService).createAppNamespace(anyString(), dtoCaptor.capture(),
        operatorCaptor.capture());
    assertThat(dtoCaptor.getValue().getDataChangeCreatedBy()).isEqualTo("portal-user");
    assertThat(dtoCaptor.getValue().getDataChangeLastModifiedBy()).isEqualTo("portal-user");
    assertThat(operatorCaptor.getValue()).isEqualTo("portal-user");
  }

  @Test
  public void createAppNamespaceShouldUseAppNamespacePermissionForPortalUser() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.hasCreateNamespacePermission(APP_ID)).thenReturn(false);
    when(unifiedPermissionValidator.hasCreateAppNamespacePermission(anyString(), any()))
        .thenReturn(true);

    UserInfo portalUser = new UserInfo();
    portalUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(portalUser);

    OpenAppNamespaceDTO request = new OpenAppNamespaceDTO();
    request.setAppId(APP_ID);
    request.setName("private-namespace");
    request.setFormat("properties");
    request.setIsPublic(false);
    when(namespaceOpenApiService.createAppNamespace(anyString(), any(OpenAppNamespaceDTO.class),
        anyString())).thenReturn(request);

    mockMvc
        .perform(post("/openapi/v1/apps/{appId}/appnamespaces", APP_ID)
            .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(request)))
        .andExpect(status().isOk());

    verify(unifiedPermissionValidator).hasCreateAppNamespacePermission(anyString(), any());
    verify(namespaceOpenApiService).createAppNamespace(anyString(), any(OpenAppNamespaceDTO.class),
        anyString());
  }

  @Test
  public void createAppNamespaceShouldUseCreateNamespacePermissionForConsumer() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    when(unifiedPermissionValidator.hasCreateAppNamespacePermission(anyString(), any()))
        .thenThrow(new UnsupportedOperationException("consumer app namespace permission"));

    OpenAppNamespaceDTO request = new OpenAppNamespaceDTO();
    request.setAppId(APP_ID);
    request.setName("private-namespace");
    request.setFormat("properties");
    request.setIsPublic(false);
    request.setDataChangeCreatedBy("operator");
    when(namespaceOpenApiService.createAppNamespace(anyString(), any(OpenAppNamespaceDTO.class),
        anyString())).thenReturn(request);

    mockMvc
        .perform(post("/openapi/v1/apps/{appId}/appnamespaces", APP_ID)
            .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(request)))
        .andExpect(status().isOk());

    verify(unifiedPermissionValidator).hasCreateNamespacePermission(APP_ID);
    verify(unifiedPermissionValidator, never()).hasCreateAppNamespacePermission(anyString(), any());
  }

  @Test
  public void createAppNamespaceShouldRejectBlankConsumerOperator() throws Exception {
    OpenAppNamespaceDTO request = new OpenAppNamespaceDTO();
    request.setAppId(APP_ID);
    request.setName("demo");
    request.setFormat("properties");

    mockMvc
        .perform(post("/openapi/v1/apps/{appId}/appnamespaces", APP_ID)
            .contentType(MediaType.APPLICATION_JSON).content(gson.toJson(request)))
        .andExpect(status().isBadRequest());

    verify(namespaceOpenApiService, never()).createAppNamespace(anyString(),
        any(OpenAppNamespaceDTO.class), anyString());
  }

  @Test
  public void createNamespacesShouldUseCurrentPortalUser() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UserInfo portalUser = new UserInfo();
    portalUser.setUserId("portal-user");
    when(userInfoHolder.getUser()).thenReturn(portalUser);

    OpenCreateNamespaceDTO request = new OpenCreateNamespaceDTO();
    request.setAppId(APP_ID);
    request.setEnv(ENV);
    request.setClusterName(CLUSTER);
    request.setAppNamespaceName(NAMESPACE);

    mockMvc.perform(post("/openapi/v1/namespaces").contentType(MediaType.APPLICATION_JSON)
        .content(gson.toJson(Collections.singletonList(request)))).andExpect(status().isOk());

    ArgumentCaptor<List<OpenCreateNamespaceDTO>> namespacesCaptor =
        ArgumentCaptor.forClass(List.class);
    ArgumentCaptor<String> operatorCaptor = ArgumentCaptor.forClass(String.class);
    verify(namespaceOpenApiService).createNamespaces(namespacesCaptor.capture(),
        operatorCaptor.capture());
    assertThat(namespacesCaptor.getValue()).hasSize(1);
    assertThat(operatorCaptor.getValue()).isEqualTo("portal-user");
  }

  @Test
  public void createNamespacesShouldRejectAnyAppWithoutCreatePermission() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.hasCreateNamespacePermission(APP_ID)).thenReturn(true);
    when(unifiedPermissionValidator.hasCreateNamespacePermission("other-app")).thenReturn(false);

    OpenCreateNamespaceDTO permitted = new OpenCreateNamespaceDTO();
    permitted.setAppId(APP_ID);
    permitted.setEnv(ENV);
    permitted.setClusterName(CLUSTER);
    permitted.setAppNamespaceName(NAMESPACE);

    OpenCreateNamespaceDTO forbidden = new OpenCreateNamespaceDTO();
    forbidden.setAppId("other-app");
    forbidden.setEnv(ENV);
    forbidden.setClusterName(CLUSTER);
    forbidden.setAppNamespaceName(NAMESPACE);

    mockMvc
        .perform(post("/openapi/v1/namespaces").contentType(MediaType.APPLICATION_JSON)
            .content(gson.toJson(Arrays.asList(permitted, forbidden))))
        .andExpect(status().isForbidden());

    verify(namespaceOpenApiService, never()).createNamespaces(any(), anyString());
  }

  @Test
  public void createNamespacesShouldRejectUserTokenWithoutNamespaceScope() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    when(unifiedPermissionValidator.hasCreateNamespacePermission(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(false);

    OpenCreateNamespaceDTO request = new OpenCreateNamespaceDTO();
    request.setAppId(APP_ID);
    request.setEnv(ENV);
    request.setClusterName(CLUSTER);
    request.setAppNamespaceName(NAMESPACE);

    mockMvc
        .perform(post("/openapi/v1/namespaces").contentType(MediaType.APPLICATION_JSON)
            .content(gson.toJson(Collections.singletonList(request))))
        .andExpect(status().isForbidden());

    verify(namespaceOpenApiService, never()).createNamespaces(any(), anyString());
  }

  @Test
  public void namespaceCreateOperationsShouldKeepAuditAnnotations() throws Exception {
    Method createAppNamespace = NamespaceController.class.getMethod("createAppNamespace",
        String.class, OpenAppNamespaceDTO.class, String.class);
    ApolloAuditLog createAppNamespaceAudit = createAppNamespace.getAnnotation(ApolloAuditLog.class);
    assertThat(createAppNamespaceAudit).isNotNull();
    assertThat(createAppNamespaceAudit.type()).isEqualTo(OpType.CREATE);
    assertThat(createAppNamespaceAudit.name()).isEqualTo("AppNamespace.create");

    Method createNamespaces =
        NamespaceController.class.getMethod("createNamespaces", List.class, String.class);
    ApolloAuditLog createNamespacesAudit = createNamespaces.getAnnotation(ApolloAuditLog.class);
    assertThat(createNamespacesAudit).isNotNull();
    assertThat(createNamespacesAudit.type()).isEqualTo(OpType.CREATE);
    assertThat(createNamespacesAudit.name()).isEqualTo("Namespace.create");
  }

  @Test
  public void deleteAppNamespaceShouldDeleteNormallyWithoutRecovery() throws Exception {
    mockMvc.perform(delete(APP_NAMESPACE_PATH, APP_ID, NAMESPACE).param("operator", "tester"))
        .andExpect(status().isOk());

    verify(namespaceOpenApiService).deleteAppNamespace(APP_ID, NAMESPACE, "tester", false);
  }

  @Test
  public void deleteAppNamespaceShouldRouteRecoveryToCleanup() throws Exception {
    mockMvc.perform(delete(APP_NAMESPACE_PATH, APP_ID, NAMESPACE).param("operator", "tester")
        .param("recovery", "true")).andExpect(status().isOk());

    verify(namespaceOpenApiService).deleteAppNamespace(APP_ID, NAMESPACE, "tester", true);
  }

  @Test
  public void deleteAppNamespaceShouldAnswerServerErrorWhenIncomplete() throws Exception {
    String incomplete = "Deleting AppNamespace app-1:application is incomplete";
    doThrow(new ServiceException(incomplete)).when(namespaceOpenApiService)
        .deleteAppNamespace(APP_ID, NAMESPACE, "tester", false);

    mockMvc.perform(delete(APP_NAMESPACE_PATH, APP_ID, NAMESPACE).param("operator", "tester"))
        .andExpect(status().isInternalServerError())
        .andExpect(jsonPath("$.message").value(incomplete));
  }

  @Test
  public void recoveryShouldAnswerBadRequestWhenAppNamespaceIsInPortal() throws Exception {
    String inPortal = "AppNamespace app-1:application exists in the Portal";
    doThrow(new BadRequestException(inPortal)).when(namespaceOpenApiService)
        .deleteAppNamespace(APP_ID, NAMESPACE, "tester", true);

    mockMvc
        .perform(delete(APP_NAMESPACE_PATH, APP_ID, NAMESPACE).param("operator", "tester")
            .param("recovery", "true"))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.message").value(inPortal));
  }

  @Test
  public void checkAppNamespaceDeletionShouldReturnEveryEnvironmentStatus() throws Exception {
    when(namespaceOpenApiService.checkAppNamespaceDeletion(APP_ID, NAMESPACE))
        .thenReturn(deletionCheck(envStatus("DEV", StatusEnum.REMAINING, null),
            envStatus("FAT", StatusEnum.ABSENT, null),
            envStatus("UAT", StatusEnum.UNREACHABLE, "Admin servers are unresponsive."),
            envStatus("PRO", StatusEnum.SKIPPED, null)));

    mockMvc.perform(get(DELETION_CHECK_PATH, APP_ID, NAMESPACE)).andExpect(status().isOk())
        .andExpect(jsonPath("$.appId").value(APP_ID))
        .andExpect(jsonPath("$.namespaceName").value(NAMESPACE))
        .andExpect(jsonPath("$.existsInPortal").value(false))
        .andExpect(jsonPath("$.environments.length()").value(4))
        .andExpect(jsonPath("$.environments[0].env").value("DEV"))
        .andExpect(jsonPath("$.environments[0].status").value("REMAINING"))
        .andExpect(jsonPath("$.environments[1].status").value("ABSENT"))
        .andExpect(jsonPath("$.environments[2].status").value("UNREACHABLE"))
        .andExpect(jsonPath("$.environments[2].message").value("Admin servers are unresponsive."))
        .andExpect(jsonPath("$.environments[3].status").value("SKIPPED"));
  }

  @Test
  public void checkAppNamespaceDeletionShouldRequireDeleteNamespacePermission() throws Exception {
    when(unifiedPermissionValidator.hasDeleteAppNamespacePermission(APP_ID, NAMESPACE))
        .thenReturn(false);

    mockMvc.perform(get(DELETION_CHECK_PATH, APP_ID, NAMESPACE))
        .andExpect(status().isForbidden());

    verify(namespaceOpenApiService, never()).checkAppNamespaceDeletion(anyString(), anyString());
  }

  @Test
  public void recoveryShouldRequireDeleteNamespacePermission() throws Exception {
    when(unifiedPermissionValidator.hasDeleteAppNamespacePermission(APP_ID, NAMESPACE))
        .thenReturn(false);

    mockMvc.perform(delete(APP_NAMESPACE_PATH, APP_ID, NAMESPACE).param("operator", "tester")
        .param("recovery", "true")).andExpect(status().isForbidden());

    verify(namespaceOpenApiService, never()).deleteAppNamespace(anyString(), anyString(),
        anyString(), anyBoolean());
  }

  @Test
  public void recoveryAfterReopeningDeletePageShouldCheckThenCleanUp() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    // an earlier deletion removed the Portal row and left the AppNamespace in DEV
    when(namespaceOpenApiService.findAppNamespace(APP_ID, NAMESPACE))
        .thenThrow(BadRequestException.appNamespaceNotExists(APP_ID, NAMESPACE));
    when(namespaceOpenApiService.checkAppNamespaceDeletion(APP_ID, NAMESPACE))
        .thenReturn(deletionCheck(envStatus("DEV", StatusEnum.REMAINING, null),
            envStatus("PRO", StatusEnum.ABSENT, null)));

    mockMvc.perform(get(APP_NAMESPACE_PATH, APP_ID, NAMESPACE)).andExpect(status().isBadRequest());
    mockMvc.perform(get(DELETION_CHECK_PATH, APP_ID, NAMESPACE)).andExpect(status().isOk())
        .andExpect(jsonPath("$.existsInPortal").value(false))
        .andExpect(jsonPath("$.environments[0].env").value("DEV"))
        .andExpect(jsonPath("$.environments[0].status").value("REMAINING"));
    mockMvc.perform(delete(APP_NAMESPACE_PATH, APP_ID, NAMESPACE).param("recovery", "true"))
        .andExpect(status().isOk());

    InOrder inOrder = inOrder(namespaceOpenApiService);
    inOrder.verify(namespaceOpenApiService).findAppNamespace(APP_ID, NAMESPACE);
    inOrder.verify(namespaceOpenApiService).checkAppNamespaceDeletion(APP_ID, NAMESPACE);
    inOrder.verify(namespaceOpenApiService).deleteAppNamespace(APP_ID, NAMESPACE, "tester", true);
  }

  @Test
  public void appNamespaceDeletionOperationsShouldKeepTheirAnnotations() throws Exception {
    Method deleteAppNamespace = NamespaceController.class.getMethod("deleteAppNamespace",
        String.class, String.class, String.class, Boolean.class);
    ApolloAuditLog deleteAudit = deleteAppNamespace.getAnnotation(ApolloAuditLog.class);
    assertThat(deleteAudit).isNotNull();
    assertThat(deleteAudit.type()).isEqualTo(OpType.DELETE);
    assertThat(deleteAudit.name()).isEqualTo("AppNamespace.delete");

    Method checkAppNamespaceDeletion = NamespaceController.class
        .getMethod("checkAppNamespaceDeletion", String.class, String.class);
    assertThat(checkAppNamespaceDeletion.getAnnotation(ApolloAuditLog.class)).isNull();
    assertThat(checkAppNamespaceDeletion.getAnnotation(PreAuthorize.class).value())
        .isEqualTo(deleteAppNamespace.getAnnotation(PreAuthorize.class).value());
  }

  private OpenAppNamespaceDeletionCheckDTO deletionCheck(
      OpenAppNamespaceEnvDeletionStatusDTO... environments) {
    OpenAppNamespaceDeletionCheckDTO check = new OpenAppNamespaceDeletionCheckDTO();
    check.setAppId(APP_ID);
    check.setNamespaceName(NAMESPACE);
    check.setExistsInPortal(false);
    check.setEnvironments(Arrays.asList(environments));
    return check;
  }

  private OpenAppNamespaceEnvDeletionStatusDTO envStatus(String env, StatusEnum status,
      String message) {
    OpenAppNamespaceEnvDeletionStatusDTO envStatus = new OpenAppNamespaceEnvDeletionStatusDTO();
    envStatus.setEnv(env);
    envStatus.setStatus(status);
    envStatus.setMessage(message);
    return envStatus;
  }

  @Test
  public void deleteNamespaceShouldRejectBlankConsumerOperator() throws Exception {
    mockMvc.perform(delete(
        "/openapi/v1/apps/{appId}/envs/{env}/clusters/{clusterName}/namespaces/{namespaceName}",
        APP_ID, ENV, CLUSTER, NAMESPACE)).andExpect(status().isBadRequest());

    verify(namespaceOpenApiService, never()).deleteNamespace(anyString(), anyString(), anyString(),
        anyString(), anyString());
  }

  @ParameterizedTest
  @NullSource
  @ValueSource(strings = {"false"})
  public void deleteAppNamespaceShouldKeepNormalDeletionWhenRecoveryIsDisabled(String recovery)
      throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    var request =
        delete("/openapi/v1/apps/{appId}/appnamespaces/{namespaceName}", APP_ID, NAMESPACE)
            .param("operator", "spoofed-user");
    if (recovery != null) {
      request.param("recovery", recovery);
    }

    mockMvc.perform(request).andExpect(status().isOk());

    verify(namespaceOpenApiService).deleteAppNamespace(APP_ID, NAMESPACE, "tester", false);
  }

  @Test
  public void findNamespaceShouldBindFillItemDetailAndExtendInfo() throws Exception {
    OpenNamespaceDTO namespace = new OpenNamespaceDTO();
    namespace.setAppId(APP_ID);
    namespace.setNamespaceName(NAMESPACE);
    when(namespaceOpenApiService.findNamespace(APP_ID, ENV, CLUSTER, NAMESPACE, false, true))
        .thenReturn(namespace);

    mockMvc
        .perform(get(
            "/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}/namespaces/{namespaceName}",
            ENV, APP_ID, CLUSTER, NAMESPACE).param("fillItemDetail", "false")
            .param("extendInfo", "true"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.namespaceName").value(NAMESPACE));

    verify(namespaceOpenApiService).findNamespace(APP_ID, ENV, CLUSTER, NAMESPACE, false, true);
  }

  @ParameterizedTest
  @ValueSource(strings = {UserIdentityConstants.USER_TOKEN, UserIdentityConstants.CONSUMER})
  public void findNamespaceShouldRejectHiddenTokenConfig(String authType) throws Exception {
    UserIdentityContextHolder.setAuthType(authType);
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(true);

    mockMvc.perform(
        get("/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}/namespaces/{namespaceName}",
            ENV, APP_ID, CLUSTER, NAMESPACE))
        .andExpect(status().isForbidden());

    verify(namespaceOpenApiService, never()).findNamespace(anyString(), anyString(), anyString(),
        anyString(), anyBoolean(), anyBoolean());
  }

  @Test
  public void associatedPublicNamespaceShouldAllowConsumerToReadPublicSource() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    doReturn(true).when(portalConfig).isConsumerConfigViewMemberOnly(ENV);
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(true);
    OpenNamespaceDTO publicNamespace = readableNamespace("public-owner");
    publicNamespace.setNamespaceName(NAMESPACE);
    publicNamespace.setIsPublic(true);
    when(namespaceOpenApiService.findPublicNamespaceForAssociatedNamespace(ENV, APP_ID, CLUSTER,
        NAMESPACE, false)).thenReturn(publicNamespace);

    mockMvc.perform(get(ASSOCIATED_PUBLIC_NAMESPACE_PATH, ENV, APP_ID, CLUSTER, NAMESPACE))
        .andExpect(status().isOk()).andExpect(jsonPath("$.appId").value("public-owner"));
    // The associated application's own namespace (with private overrides) stays protected.
    mockMvc.perform(
        get("/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}/namespaces/{namespaceName}",
            ENV, APP_ID, CLUSTER, NAMESPACE))
        .andExpect(status().isForbidden());

    verify(namespaceOpenApiService).findPublicNamespaceForAssociatedNamespace(ENV, APP_ID, CLUSTER,
        NAMESPACE, false);
    verify(namespaceOpenApiService, never()).findNamespace(anyString(), anyString(), anyString(),
        anyString(), anyBoolean(), anyBoolean());
  }

  @ParameterizedTest
  @ValueSource(booleans = {true, false})
  public void associatedPublicNamespaceShouldPreservePortalUserBehavior(boolean hidden)
      throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(hidden);
    OpenNamespaceDTO publicNamespace = readableNamespace("public-owner");
    when(namespaceOpenApiService.findPublicNamespaceForAssociatedNamespace(ENV, APP_ID, CLUSTER,
        NAMESPACE, false)).thenReturn(publicNamespace);

    var response =
        mockMvc.perform(get(ASSOCIATED_PUBLIC_NAMESPACE_PATH, ENV, APP_ID, CLUSTER, NAMESPACE))
            .andExpect(status().isOk());
    if (hidden) {
      response.andExpect(content().string(""));
      verify(namespaceOpenApiService, never()).findPublicNamespaceForAssociatedNamespace(
          anyString(), anyString(), anyString(), anyString(), anyBoolean());
    } else {
      response.andExpect(jsonPath("$.appId").value("public-owner"));
      verify(namespaceOpenApiService).findPublicNamespaceForAssociatedNamespace(ENV, APP_ID,
          CLUSTER, NAMESPACE, false);
    }
  }

  @ParameterizedTest
  @ValueSource(booleans = {true, false})
  public void associatedPublicNamespaceShouldPreserveUserTokenScope(boolean hidden)
      throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(hidden);
    OpenNamespaceDTO publicNamespace = readableNamespace("public-owner");
    when(namespaceOpenApiService.findPublicNamespaceForAssociatedNamespace(ENV, APP_ID, CLUSTER,
        NAMESPACE, false)).thenReturn(publicNamespace);

    if (hidden) {
      mockMvc.perform(get(ASSOCIATED_PUBLIC_NAMESPACE_PATH, ENV, APP_ID, CLUSTER, NAMESPACE))
          .andExpect(status().isForbidden());
      verify(namespaceOpenApiService, never()).findPublicNamespaceForAssociatedNamespace(
          anyString(), anyString(), anyString(), anyString(), anyBoolean());
    } else {
      mockMvc.perform(get(ASSOCIATED_PUBLIC_NAMESPACE_PATH, ENV, APP_ID, CLUSTER, NAMESPACE))
          .andExpect(status().isOk()).andExpect(jsonPath("$.appId").value("public-owner"));
      verify(namespaceOpenApiService).findPublicNamespaceForAssociatedNamespace(ENV, APP_ID,
          CLUSTER, NAMESPACE, false);
    }
  }

  @ParameterizedTest
  @ValueSource(strings = {"PRO", "LOCAL"})
  public void findNamespaceShouldPreserveHiddenPortalUserNamespace(String env) throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, env, CLUSTER, NAMESPACE))
        .thenReturn(true);
    when(namespaceOpenApiService.findNamespace(APP_ID, env, CLUSTER, NAMESPACE, true, true))
        .thenReturn(hiddenNamespace());

    mockMvc
        .perform(get(
            "/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}/namespaces/{namespaceName}",
            env, APP_ID, CLUSTER, NAMESPACE).param("fillItemDetail", "true")
            .param("extendInfo", "true"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.namespaceName").value(NAMESPACE))
        .andExpect(jsonPath("$.items").isEmpty())
        .andExpect(jsonPath("$.extendInfo.isConfigHidden").value(true));
  }

  @ParameterizedTest
  @ValueSource(strings = {"PRO", "LOCAL"})
  public void findNamespacesShouldPreserveHiddenPortalUserNamespaces(String env) throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, env, CLUSTER, NAMESPACE))
        .thenReturn(true);
    when(namespaceOpenApiService.findNamespaces(APP_ID, env, CLUSTER, true, true))
        .thenReturn(Collections.singletonList(hiddenNamespace()));

    mockMvc
        .perform(get("/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}/namespaces", env,
            APP_ID, CLUSTER).param("fillItemDetail", "true").param("extendInfo", "true"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
        .andExpect(jsonPath("$[0].namespaceName").value(NAMESPACE))
        .andExpect(jsonPath("$[0].items").isEmpty())
        .andExpect(jsonPath("$[0].extendInfo.isConfigHidden").value(true));
  }

  @Test
  public void publicNamespaceInstancesShouldPreserveHiddenPortalUserNamespaceMetadata()
      throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(true);
    when(namespaceOpenApiService.getPublicAppNamespaceInstances(ENV, NAMESPACE, 0, 10))
        .thenReturn(Collections.singletonList(hiddenNamespace()));

    mockMvc
        .perform(
            get("/openapi/v1/envs/{env}/appnamespaces/{namespaceName}/instances", ENV, NAMESPACE)
                .param("page", "0").param("size", "10"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
        .andExpect(jsonPath("$[0].namespaceName").value(NAMESPACE));
  }

  @Test
  public void publicNamespaceInstancesShouldPageDirectlyForConsumerWithOnlyPortalSetting()
      throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.CONSUMER);
    doReturn(true).when(portalConfig).isConfigViewMemberOnly(ENV);
    doReturn(false).when(portalConfig).isConsumerConfigViewMemberOnly(ENV);
    when(namespaceOpenApiService.getPublicAppNamespaceInstances(ENV, NAMESPACE, 1, 2))
        .thenReturn(List.of(readableNamespace("visible")));

    mockMvc
        .perform(
            get("/openapi/v1/envs/{env}/appnamespaces/{namespaceName}/instances", ENV, NAMESPACE)
                .param("page", "1").param("size", "2"))
        .andExpect(status().isOk()).andExpect(jsonPath("$[0].appId").value("visible"));
    verify(namespaceOpenApiService).getPublicAppNamespaceInstances(ENV, NAMESPACE, 1, 2);
    verifyNoMoreInteractions(namespaceOpenApiService);
  }

  @ParameterizedTest
  @ValueSource(booleans = {true, false})
  public void publicNamespaceInstancesShouldEnforceUserTokenScopeWithBothSettingsUnset(
      boolean canReadConfig) throws Exception {
    assertThat(portalConfig.isConfigViewMemberOnly(ENV)).isFalse();
    assertThat(portalConfig.isConsumerConfigViewMemberOnly(ENV)).isFalse();
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    UserTokenScope scope = new UserTokenScope();
    scope.setOperations(
        Set.of(canReadConfig ? UserTokenOperation.CONFIG_READ : UserTokenOperation.CONFIG_MODIFY));
    scope.setAppIds(Set.of("visible"));
    UserToken userToken = new UserToken();
    userToken.setScopes(gson.toJson(scope));
    UserTokenPermissionValidator validator =
        new UserTokenPermissionValidator(mock(UserPermissionValidator.class), userTokenService,
            new UserTokenAuthUtil(), mock(RolePermissionService.class), userInfoHolder);
    var readOperation = List.of(UserTokenOperation.CONFIG_READ);
    when(unifiedPermissionValidator.hasAnyUserTokenOperation(readOperation))
        .thenAnswer(invocation -> validator.hasAnyOperation(readOperation));
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(anyString(), anyString(),
        anyString(), anyString()))
        .thenAnswer(invocation -> validator.shouldHideConfigToCurrentUser(invocation.getArgument(0),
            invocation.getArgument(1), invocation.getArgument(2), invocation.getArgument(3)));
    when(namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, 0L, SOURCE_BATCH_SIZE))
        .thenReturn(new PublicNamespacePage<>(
            List.of(hiddenNamespace(), readableNamespace("visible")), 11L));

    var response = mockMvc
        .perform(get(PUBLIC_NAMESPACE_INSTANCES_PATH, ENV, NAMESPACE).param("page", "0")
            .param("size", "1").requestAttr(UserTokenAuthUtil.USER_TOKEN, userToken))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(canReadConfig ? 1 : 0));
    if (canReadConfig) {
      response.andExpect(jsonPath("$[0].appId").value("visible"));
      verify(namespaceOpenApiService).getPublicAppNamespacePage(ENV, NAMESPACE, 0L,
          SOURCE_BATCH_SIZE);
    }
    verifyNoMoreInteractions(namespaceOpenApiService);
  }

  @Test
  public void appNamespaceUsageShouldOnlyReturnReadableConsumerRows() throws Exception {
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(true);
    when(namespaceOpenApiService.findAppNamespaceUsage(APP_ID, NAMESPACE)).thenReturn(List.of(
        new OpenNamespaceUsageDTO().envName(ENV).clusterName(CLUSTER).instanceCount(5)
            .branchInstanceCount(2),
        new OpenNamespaceUsageDTO().envName(ENV).clusterName("east").instanceCount(3),
        new OpenNamespaceUsageDTO().envName("PRO").clusterName(CLUSTER).instanceCount(7)));

    mockMvc.perform(get(
        "/openapi/v1/apps/{appId}/envs/{env}/clusters/{clusterName}/namespaces/{namespaceName}/usage",
        APP_ID, ENV, CLUSTER, NAMESPACE)).andExpect(status().isForbidden());
    mockMvc.perform(get(APP_NAMESPACE_PATH + "/usage", APP_ID, NAMESPACE))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2))
        .andExpect(jsonPath("$[0].envName").value(ENV))
        .andExpect(jsonPath("$[0].clusterName").value("east"))
        .andExpect(jsonPath("$[0].instanceCount").value(3))
        .andExpect(jsonPath("$[1].envName").value("PRO"))
        .andExpect(jsonPath("$[1].clusterName").value(CLUSTER))
        .andExpect(jsonPath("$[1].instanceCount").value(7));
    verify(namespaceOpenApiService, never()).findNamespaceUsage(anyString(), anyString(),
        anyString(), anyString());
  }

  @ParameterizedTest
  @ValueSource(strings = {UserIdentityConstants.USER_TOKEN, UserIdentityConstants.CONSUMER})
  public void publicNamespaceInstancesShouldPagePastShortAndEmptySourceBatches(String authType)
      throws Exception {
    enableTokenNamespaceRestrictions(authType);
    when(namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, 0L, SOURCE_BATCH_SIZE))
        .thenReturn(new PublicNamespacePage<>(List.of(readableNamespace("visible-1")), 11L));
    when(namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, 11L, SOURCE_BATCH_SIZE))
        .thenReturn(new PublicNamespacePage<>(List.of(), 27L));
    when(namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, 27L, SOURCE_BATCH_SIZE))
        .thenReturn(new PublicNamespacePage<>(List.of(hiddenNamespace(), hiddenNamespace()), 33L));
    when(namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, 33L, SOURCE_BATCH_SIZE))
        .thenReturn(new PublicNamespacePage<>(
            List.of(readableNamespace("visible-2"), readableNamespace("visible-3")), 49L));
    when(namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, 49L, SOURCE_BATCH_SIZE))
        .thenReturn(new PublicNamespacePage<>(List.of(readableNamespace("visible-4")),
            PublicNamespacePage.END_OF_SOURCE));

    mockMvc
        .perform(get(PUBLIC_NAMESPACE_INSTANCES_PATH, ENV, NAMESPACE).param("page", "0")
            .param("size", "2"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2))
        .andExpect(jsonPath("$[0].appId").value("visible-1"))
        .andExpect(jsonPath("$[1].appId").value("visible-2"));
    mockMvc
        .perform(get(PUBLIC_NAMESPACE_INSTANCES_PATH, ENV, NAMESPACE).param("page", "1")
            .param("size", "2"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2))
        .andExpect(jsonPath("$[0].appId").value("visible-3"))
        .andExpect(jsonPath("$[1].appId").value("visible-4"));
    mockMvc
        .perform(get(PUBLIC_NAMESPACE_INSTANCES_PATH, ENV, NAMESPACE).param("page", "2")
            .param("size", "2"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
  }

  @Test
  public void publicNamespaceInstancesShouldCapFilteredPageSizeAndOffset() throws Exception {
    enableTokenNamespaceRestrictions(UserIdentityConstants.CONSUMER);
    int limit = PublicNamespacePage.MAX_PAGE_SIZE;
    for (int offset = 0; offset < limit; offset += SOURCE_BATCH_SIZE) {
      int next = offset + SOURCE_BATCH_SIZE;
      List<OpenNamespaceDTO> rows = IntStream.range(offset, next)
          .mapToObj(index -> readableNamespace("visible-" + index)).toList();
      when(namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, offset,
          SOURCE_BATCH_SIZE)).thenReturn(new PublicNamespacePage<>(rows, (long) next));
    }
    when(
        namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, limit, SOURCE_BATCH_SIZE))
        .thenReturn(new PublicNamespacePage<>(List.of(readableNamespace("past-limit")),
            PublicNamespacePage.END_OF_SOURCE));

    mockMvc
        .perform(get(PUBLIC_NAMESPACE_INSTANCES_PATH, ENV, NAMESPACE).param("page", "0")
            .param("size", "3000"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(limit));
    mockMvc
        .perform(get(PUBLIC_NAMESPACE_INSTANCES_PATH, ENV, NAMESPACE).param("size", "3000")
            .param("page", "1"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
        .andExpect(jsonPath("$[0].appId").value("past-limit"));
  }

  @Test
  public void publicNamespaceInstancesShouldReturnRetryable503WithoutBodyWhenNoCursorReplica()
      throws Exception {
    enableTokenNamespaceRestrictions(UserIdentityConstants.CONSUMER);
    when(namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, 0L, SOURCE_BATCH_SIZE))
        .thenThrow(new HttpServerErrorException(HttpStatus.SERVICE_UNAVAILABLE,
            "No responsive AdminService replica returned " + PublicNamespacePage.NEXT_ID_HEADER));

    // The published contract documents the retryable 503 without a response body.
    mockMvc
        .perform(get(PUBLIC_NAMESPACE_INSTANCES_PATH, ENV, NAMESPACE).param("page", "0")
            .param("size", "2"))
        .andExpect(status().isServiceUnavailable()).andExpect(content().string(""));
  }

  @ParameterizedTest
  @ValueSource(strings = {UserIdentityConstants.USER_TOKEN, UserIdentityConstants.CONSUMER})
  public void publicNamespaceInstancesShouldFilterRequestedPageWhenAdminServiceIsOlder(
      String authType) throws Exception {
    enableTokenNamespaceRestrictions(authType);
    when(namespaceOpenApiService.getPublicAppNamespacePage(ENV, NAMESPACE, 0L, SOURCE_BATCH_SIZE))
        .thenReturn(new PublicNamespacePage<>(List.of(), null));
    when(namespaceOpenApiService.getPublicAppNamespaceInstances(ENV, NAMESPACE, 1, 2))
        .thenReturn(List.of(hiddenNamespace(), readableNamespace("visible")));

    mockMvc
        .perform(get(PUBLIC_NAMESPACE_INSTANCES_PATH, ENV, NAMESPACE).param("page", "1")
            .param("size", "2"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
        .andExpect(jsonPath("$[0].appId").value("visible"));
    verify(namespaceOpenApiService).getPublicAppNamespacePage(ENV, NAMESPACE, 0L,
        SOURCE_BATCH_SIZE);
    verify(namespaceOpenApiService).getPublicAppNamespaceInstances(ENV, NAMESPACE, 1, 2);
    verifyNoMoreInteractions(namespaceOpenApiService);
  }

  private void enableTokenNamespaceRestrictions(String authType) {
    UserIdentityContextHolder.setAuthType(authType);
    if (UserIdentityConstants.USER_TOKEN.equals(authType)) {
      when(unifiedPermissionValidator
          .hasAnyUserTokenOperation(List.of(UserTokenOperation.CONFIG_READ))).thenReturn(true);
    }
    doReturn(true).when(portalConfig).isConsumerConfigViewMemberOnly(ENV);
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(true);
  }

  private OpenNamespaceDTO readableNamespace(String appId) {
    OpenNamespaceDTO namespace = new OpenNamespaceDTO();
    namespace.setAppId(appId);
    namespace.setClusterName(CLUSTER);
    namespace.setNamespaceName(NAMESPACE);
    return namespace;
  }

  private OpenNamespaceDTO hiddenNamespace() {
    OpenNamespaceDTO namespace = new OpenNamespaceDTO();
    namespace.setAppId(APP_ID);
    namespace.setClusterName(CLUSTER);
    namespace.setNamespaceName(NAMESPACE);
    namespace.setItems(Collections.emptyList());
    OpenNamespaceExtendDTO extendInfo = new OpenNamespaceExtendDTO();
    extendInfo.setIsConfigHidden(true);
    namespace.setExtendInfo(extendInfo);
    return namespace;
  }

  @Test
  public void deleteNamespaceShouldRejectUserTokenWithoutNamespaceScope() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    when(unifiedPermissionValidator.hasDeleteNamespacePermission(APP_ID)).thenReturn(true);
    when(unifiedPermissionValidator.hasDeleteNamespacePermission(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(false);

    mockMvc.perform(delete(
        "/openapi/v1/apps/{appId}/envs/{env}/clusters/{clusterName}/namespaces/{namespaceName}",
        APP_ID, ENV, CLUSTER, NAMESPACE)).andExpect(status().isForbidden());

    verify(namespaceOpenApiService, never()).deleteNamespace(anyString(), anyString(), anyString(),
        anyString(), anyString());
  }

  @ParameterizedTest
  @ValueSource(strings = {UserIdentityConstants.USER_TOKEN, UserIdentityConstants.CONSUMER})
  public void findNamespacesShouldFilterHiddenTokenNamespaces(String authType) throws Exception {
    UserIdentityContextHolder.setAuthType(authType);
    OpenNamespaceDTO visible = new OpenNamespaceDTO();
    visible.setAppId(APP_ID);
    visible.setClusterName(CLUSTER);
    visible.setNamespaceName(NAMESPACE);
    OpenNamespaceDTO hidden = new OpenNamespaceDTO();
    hidden.setAppId(APP_ID);
    hidden.setClusterName(CLUSTER);
    hidden.setNamespaceName("secret");
    when(namespaceOpenApiService.findNamespaces(APP_ID, ENV, CLUSTER, false, false))
        .thenReturn(Arrays.asList(visible, hidden));
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, ENV, CLUSTER, "secret"))
        .thenReturn(true);

    mockMvc
        .perform(get("/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}/namespaces", ENV,
            APP_ID, CLUSTER).param("fillItemDetail", "false").param("extendInfo", "false"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
        .andExpect(jsonPath("$[0].namespaceName").value(NAMESPACE));

    verify(namespaceOpenApiService).findNamespaces(APP_ID, ENV, CLUSTER, false, false);
  }

  @Test
  public void findNamespacesShouldReturnEmptySubsetWhenAllUserTokenNamespacesAreHidden()
      throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    OpenNamespaceDTO hidden = new OpenNamespaceDTO();
    hidden.setAppId(APP_ID);
    hidden.setClusterName(CLUSTER);
    hidden.setNamespaceName("secret");
    when(namespaceOpenApiService.findNamespaces(APP_ID, ENV, CLUSTER, false, false))
        .thenReturn(Collections.singletonList(hidden));
    when(unifiedPermissionValidator.shouldHideConfigToCurrentUser(APP_ID, ENV, CLUSTER, "secret"))
        .thenReturn(true);

    mockMvc
        .perform(get("/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}/namespaces", ENV,
            APP_ID, CLUSTER).param("fillItemDetail", "false").param("extendInfo", "false"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));

    verify(namespaceOpenApiService).findNamespaces(APP_ID, ENV, CLUSTER, false, false);
  }

  @Test
  public void namespaceLockShouldDelegateToGeneratedService() throws Exception {
    OpenNamespaceLockDTO lock = new OpenNamespaceLockDTO();
    lock.setNamespaceName(NAMESPACE);
    lock.setIsLocked(true);
    lock.setLockedBy("operator");
    lock.setIsEmergencyPublishAllowed(true);
    when(namespaceOpenApiService.getNamespaceLock(APP_ID, ENV, CLUSTER, NAMESPACE))
        .thenReturn(lock);

    mockMvc.perform(get(
        "/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}/namespaces/{namespaceName}/lock",
        ENV, APP_ID, CLUSTER, NAMESPACE)).andExpect(status().isOk())
        .andExpect(jsonPath("$.lockedBy").value("operator"))
        .andExpect(jsonPath("$.isEmergencyPublishAllowed").value(true));

    verify(namespaceOpenApiService).getNamespaceLock(APP_ID, ENV, CLUSTER, NAMESPACE);
  }

  @Test
  public void missingNamespacesShouldReturnPlainStringList() throws Exception {
    when(namespaceOpenApiService.findMissingNamespaces(APP_ID, ENV, CLUSTER))
        .thenReturn(List.of("application", "FX.apollo"));

    mockMvc.perform(get(
        "/openapi/v1/apps/{appId}/envs/{env}/clusters/{clusterName}/missing-namespaces",
        APP_ID, ENV, CLUSTER)).andExpect(status().isOk())
        .andExpect(jsonPath("$[0]").value("application"))
        .andExpect(jsonPath("$[1]").value("FX.apollo"));

    verify(namespaceOpenApiService).findMissingNamespaces(APP_ID, ENV, CLUSTER);
  }

  @Test
  public void createMissingNamespacesShouldRejectUserTokenWithoutClusterScope() throws Exception {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER_TOKEN);
    when(unifiedPermissionValidator.hasCreateNamespacePermission(APP_ID)).thenReturn(true);
    when(unifiedPermissionValidator.hasCreateNamespacePermission(APP_ID, ENV, CLUSTER, null))
        .thenReturn(false);

    mockMvc.perform(
        post("/openapi/v1/apps/{appId}/envs/{env}/clusters/{clusterName}/missing-namespaces",
            APP_ID, ENV, CLUSTER))
        .andExpect(status().isForbidden());

    verify(namespaceOpenApiService, never()).createMissingNamespaces(anyString(), anyString(),
        anyString(), anyString());
  }
}
