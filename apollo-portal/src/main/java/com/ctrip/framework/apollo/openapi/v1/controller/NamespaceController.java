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
import com.ctrip.framework.apollo.common.dto.PublicNamespacePage;
import com.ctrip.framework.apollo.common.entity.App;
import com.ctrip.framework.apollo.common.entity.AppNamespace;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.common.utils.InputValidator;
import com.ctrip.framework.apollo.common.utils.RequestPrecondition;
import com.ctrip.framework.apollo.core.enums.ConfigFileFormat;
import com.ctrip.framework.apollo.core.utils.StringUtils;
import com.ctrip.framework.apollo.openapi.api.AppNamespaceManagementApi;
import com.ctrip.framework.apollo.openapi.api.NamespaceLockManagementApi;
import com.ctrip.framework.apollo.openapi.api.NamespaceManagementApi;
import com.ctrip.framework.apollo.openapi.model.OpenAppNamespaceDTO;
import com.ctrip.framework.apollo.openapi.model.OpenAppNamespaceDeletionCheckDTO;
import com.ctrip.framework.apollo.openapi.model.OpenCreateNamespaceDTO;
import com.ctrip.framework.apollo.openapi.model.OpenNamespaceDTO;
import com.ctrip.framework.apollo.openapi.model.OpenNamespaceLockDTO;
import com.ctrip.framework.apollo.openapi.model.OpenNamespaceUsageDTO;
import com.ctrip.framework.apollo.openapi.server.service.NamespaceOpenApiService;
import com.ctrip.framework.apollo.portal.component.UnifiedPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserIdentityContextHolder;
import com.ctrip.framework.apollo.portal.component.config.PortalConfig;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.service.AppService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.UserService;
import com.ctrip.framework.apollo.portal.entity.vo.usertoken.UserTokenOperation;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.stream.Collectors;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.util.CollectionUtils;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.NativeWebRequest;

@RestController("openapiNamespaceController")
public class NamespaceController
    implements NamespaceManagementApi, AppNamespaceManagementApi, NamespaceLockManagementApi {

  private static final int PUBLIC_NAMESPACE_SCAN_BATCH_SIZE = 200;

  private final UserService userService;
  private final UserInfoHolder userInfoHolder;
  private final UnifiedPermissionValidator unifiedPermissionValidator;
  private final NamespaceOpenApiService namespaceOpenApiService;
  private final AppService appService;
  private final PortalConfig portalConfig;

  public NamespaceController(final UserService userService, final UserInfoHolder userInfoHolder,
      final UnifiedPermissionValidator unifiedPermissionValidator,
      NamespaceOpenApiService namespaceOpenApiService, AppService appService,
      PortalConfig portalConfig) {
    this.userService = userService;
    this.userInfoHolder = userInfoHolder;
    this.unifiedPermissionValidator = unifiedPermissionValidator;
    this.namespaceOpenApiService = namespaceOpenApiService;
    this.appService = appService;
    this.portalConfig = portalConfig;
  }

  @Override
  public Optional<NativeWebRequest> getRequest() {
    return Optional.empty();
  }

  @Override
  public ResponseEntity<List<OpenAppNamespaceDTO>> getAppNamespaces() {
    return ResponseEntity
        .ok(filterReadableAppNamespaces(namespaceOpenApiService.getAppNamespaces()));
  }

  @Override
  public ResponseEntity<List<OpenAppNamespaceDTO>> getAppNamespacesByAppId(String appId) {
    requireReadApplicationPermissionForUserToken(appId);
    if (!unifiedPermissionValidator.hasReadApplicationPermission(appId)) {
      return ResponseEntity.ok(Collections.emptyList());
    }
    return ResponseEntity.ok(namespaceOpenApiService.getAppNamespacesByAppId(appId));
  }

  @Override
  public ResponseEntity<OpenAppNamespaceDTO> findAppNamespace(String appId, String namespaceName,
      Boolean extendInfo) {
    requireReadApplicationPermissionForUserToken(appId);
    if (!unifiedPermissionValidator.hasReadApplicationPermission(appId)) {
      return ResponseEntity.ok().build();
    }
    return ResponseEntity.ok(namespaceOpenApiService.findAppNamespace(appId, namespaceName));
  }

  @Override
  public ResponseEntity<List<OpenNamespaceUsageDTO>> findAppNamespaceUsage(String appId,
      String namespaceName) {
    requireReadApplicationPermissionForUserToken(appId);
    if (!unifiedPermissionValidator.hasReadApplicationPermission(appId)) {
      return ResponseEntity.ok(Collections.emptyList());
    }
    List<OpenNamespaceUsageDTO> usages =
        namespaceOpenApiService.findAppNamespaceUsage(appId, namespaceName);
    if (UserIdentityConstants.CONSUMER.equals(UserIdentityContextHolder.getAuthType())) {
      usages = usages.stream()
          .filter(usage -> !unifiedPermissionValidator.shouldHideConfigToCurrentUser(appId,
              usage.getEnvName(), usage.getClusterName(), namespaceName))
          .toList();
    }
    return ResponseEntity.ok(usages);
  }

  @PreAuthorize(value = "@openapiNamespaceController.canCreateAppNamespace(#appId, #appNamespace)")
  @ApolloAuditLog(type = OpType.CREATE, name = "AppNamespace.create")
  @Override
  public ResponseEntity<OpenAppNamespaceDTO> createAppNamespace(String appId,
      OpenAppNamespaceDTO appNamespace, String operator) {
    validateCreateAppNamespaceRequest(appId, appNamespace);
    String resolvedOperator = resolveOperator(operator, appNamespace.getDataChangeCreatedBy());
    appNamespace.setDataChangeCreatedBy(resolvedOperator);
    appNamespace.setDataChangeLastModifiedBy(resolvedOperator);
    return ResponseEntity
        .ok(namespaceOpenApiService.createAppNamespace(appId, appNamespace, resolvedOperator));
  }

  @PreAuthorize(
      value = "@unifiedPermissionValidator.hasDeleteAppNamespacePermission(#appId, #namespaceName)")
  @Override
  public ResponseEntity<OpenAppNamespaceDeletionCheckDTO> checkAppNamespaceDeletion(String appId,
      String namespaceName) {
    return ResponseEntity
        .ok(namespaceOpenApiService.checkAppNamespaceDeletion(appId, namespaceName));
  }

  @PreAuthorize(
      value = "@unifiedPermissionValidator.hasDeleteAppNamespacePermission(#appId, #namespaceName)")
  @ApolloAuditLog(type = OpType.DELETE, name = "AppNamespace.delete")
  @Override
  public ResponseEntity<Void> deleteAppNamespace(String appId, String namespaceName,
      String operator, Boolean recovery) {
    namespaceOpenApiService.deleteAppNamespace(appId, namespaceName,
        resolveOperator(operator, null), Boolean.TRUE.equals(recovery));
    return ResponseEntity.ok().build();
  }

  @Override
  public ResponseEntity<List<OpenNamespaceDTO>> getPublicAppNamespaceInstances(String env,
      String publicNamespaceName, Integer page, Integer size) {
    int resolvedPage = page == null ? 0 : page;
    int resolvedSize = size == null ? 10 : size;
    RequestPrecondition.checkArguments(resolvedPage >= 0, "page must not be negative");
    RequestPrecondition.checkArguments(resolvedSize > 0, "size must be positive");
    resolvedSize = Math.min(resolvedSize, PublicNamespacePage.MAX_PAGE_SIZE);
    String authType = UserIdentityContextHolder.getAuthType();
    if (UserIdentityConstants.USER_TOKEN.equals(authType) && !unifiedPermissionValidator
        .hasAnyUserTokenOperation(List.of(UserTokenOperation.CONFIG_READ))) {
      return ResponseEntity.ok(Collections.emptyList());
    }
    boolean filterBeforePaging = UserIdentityConstants.USER_TOKEN.equals(authType)
        || (UserIdentityConstants.CONSUMER.equals(authType)
            && portalConfig.isConsumerConfigViewMemberOnly(env));
    if (!filterBeforePaging) {
      return ResponseEntity.ok(namespaceOpenApiService.getPublicAppNamespaceInstances(env,
          publicNamespaceName, resolvedPage, resolvedSize));
    }

    long skip = (long) resolvedPage * resolvedSize;
    List<OpenNamespaceDTO> result = new ArrayList<>();
    long afterId = 0;
    do {
      PublicNamespacePage<OpenNamespaceDTO> source =
          namespaceOpenApiService.getPublicAppNamespacePage(env, publicNamespaceName, afterId,
              PUBLIC_NAMESPACE_SCAN_BATCH_SIZE);
      if (source.nextSourceId() == null) {
        // Older AdminServices ignore the cursor. Filter only the requested offset page.
        List<OpenNamespaceDTO> namespaces = namespaceOpenApiService
            .getPublicAppNamespaceInstances(env, publicNamespaceName, resolvedPage, resolvedSize);
        return ResponseEntity.ok(filterReadableNamespaces(null, env, null, namespaces));
      }
      for (OpenNamespaceDTO namespace : filterReadableNamespaces(null, env, null,
          source.namespaces())) {
        if (skip > 0) {
          skip--;
        } else {
          result.add(namespace);
          if (result.size() == resolvedSize) {
            return ResponseEntity.ok(result);
          }
        }
      }
      afterId = source.nextSourceId();
    } while (afterId != PublicNamespacePage.END_OF_SOURCE);
    return ResponseEntity.ok(result);
  }

  @Override
  public ResponseEntity<OpenNamespaceDTO> findNamespace(String appId, String env,
      String clusterName, String namespaceName, Boolean fillItemDetail, Boolean extendInfo) {
    requireConfigReadForToken(appId, env, clusterName, namespaceName);
    return ResponseEntity.ok(namespaceOpenApiService.findNamespace(appId, env, clusterName,
        namespaceName, Boolean.TRUE.equals(fillItemDetail), Boolean.TRUE.equals(extendInfo)));
  }

  @Override
  public ResponseEntity<List<OpenNamespaceDTO>> findNamespaces(String appId, String env,
      String clusterName, Boolean fillItemDetail, Boolean extendInfo) {
    return ResponseEntity.ok(filterReadableNamespaces(appId, env, clusterName,
        namespaceOpenApiService.findNamespaces(appId, env, clusterName,
            Boolean.TRUE.equals(fillItemDetail), Boolean.TRUE.equals(extendInfo))));
  }

  @Override
  public ResponseEntity<OpenNamespaceDTO> findPublicNamespaceForAssociatedNamespace(String env,
      String appId, String clusterName, String namespaceName, Boolean extendInfo) {
    if (shouldHideConfigToPortalUser(appId, env, clusterName, namespaceName)) {
      return ResponseEntity.ok().build();
    }
    // The service returns the public owner's namespace rather than the associated application's
    // private overrides, so Consumer access is governed by the public Namespace exemption. The
    // associated application's own namespace reads remain protected by their endpoints, and User
    // Token scopes keep applying to this endpoint.
    if (!UserIdentityConstants.CONSUMER.equals(UserIdentityContextHolder.getAuthType())) {
      requireConfigReadForToken(appId, env, clusterName, namespaceName);
    }
    return ResponseEntity.ok(namespaceOpenApiService.findPublicNamespaceForAssociatedNamespace(env,
        appId, clusterName, namespaceName, Boolean.TRUE.equals(extendInfo)));
  }

  @Override
  public ResponseEntity<OpenNamespaceLockDTO> getNamespaceLock(String appId, String env,
      String clusterName, String namespaceName) {
    if (shouldHideConfigToPortalUser(appId, env, clusterName, namespaceName)) {
      return ResponseEntity.ok().build();
    }
    requireConfigReadForToken(appId, env, clusterName, namespaceName);
    return ResponseEntity
        .ok(namespaceOpenApiService.getNamespaceLock(appId, env, clusterName, namespaceName));
  }

  @PreAuthorize(value = "@openapiNamespaceController.canCreateNamespaces(#openCreateNamespaceDTO)")
  @ApolloAuditLog(type = OpType.CREATE, name = "Namespace.create")
  @Override
  public ResponseEntity<Void> createNamespaces(List<OpenCreateNamespaceDTO> openCreateNamespaceDTO,
      String operator) {
    requireCreateNamespacesPermissionForUserToken(openCreateNamespaceDTO);
    String resolvedOperator = resolveOperator(operator, null);
    namespaceOpenApiService.createNamespaces(openCreateNamespaceDTO, resolvedOperator);
    return ResponseEntity.ok().build();
  }

  @PreAuthorize(value = "@unifiedPermissionValidator.hasDeleteNamespacePermission(#appId, #env, "
      + "#clusterName, #namespaceName)")
  @ApolloAuditLog(type = OpType.DELETE, name = "Namespace.deleteLinkedNamespace")
  @Override
  public ResponseEntity<Void> deleteNamespace(String appId, String env, String clusterName,
      String namespaceName, String operator) {
    requireDeleteNamespacePermissionForUserToken(appId, env, clusterName, namespaceName);
    String resolvedOperator = resolveOperator(operator, null);
    namespaceOpenApiService.deleteNamespace(appId, env, clusterName, namespaceName,
        resolvedOperator);
    return ResponseEntity.ok().build();
  }

  @Override
  public ResponseEntity<List<OpenNamespaceUsageDTO>> findNamespaceUsage(String appId, String env,
      String clusterName, String namespaceName) {
    if (shouldHideConfigToPortalUser(appId, env, clusterName, namespaceName)) {
      return ResponseEntity.ok(Collections.emptyList());
    }
    requireConfigReadForToken(appId, env, clusterName, namespaceName);
    return ResponseEntity
        .ok(namespaceOpenApiService.findNamespaceUsage(appId, env, clusterName, namespaceName));
  }

  @Override
  public ResponseEntity<Map<String, Map<String, Boolean>>> getNamespacesReleaseStatus(
      String appId) {
    requireReadApplicationPermissionForUserToken(appId);
    if (!unifiedPermissionValidator.hasReadApplicationPermission(appId)) {
      return ResponseEntity.ok(Collections.emptyMap());
    }
    return ResponseEntity.ok(namespaceOpenApiService.getNamespacesReleaseStatus(appId));
  }

  @Override
  public ResponseEntity<List<String>> findMissingNamespaces(String appId, String env,
      String clusterName) {
    requireReadApplicationPermissionForUserToken(appId);
    if (!unifiedPermissionValidator.hasReadApplicationPermission(appId)) {
      return ResponseEntity.ok(Collections.emptyList());
    }
    return ResponseEntity
        .ok(namespaceOpenApiService.findMissingNamespaces(appId, env, clusterName));
  }

  @PreAuthorize(value = "@unifiedPermissionValidator.hasCreateNamespacePermission(#appId, #env, "
      + "#clusterName, null)")
  @ApolloAuditLog(type = OpType.CREATE, name = "Namespace.createMissingNamespaces")
  @Override
  public ResponseEntity<Void> createMissingNamespaces(String appId, String env, String clusterName,
      String operator) {
    requireCreateNamespacePermissionForUserToken(appId, env, clusterName, null);
    namespaceOpenApiService.createMissingNamespaces(appId, env, clusterName,
        resolveOperator(operator, null));
    return ResponseEntity.ok().build();
  }

  private void validateCreateAppNamespaceRequest(String appId, OpenAppNamespaceDTO appNamespace) {
    RequestPrecondition.checkArguments(appNamespace != null,
        "app namespace payload can not be empty");
    if (!Objects.equals(appId, appNamespace.getAppId())) {
      throw new BadRequestException("AppId not equal. AppId in path = %s, AppId in payload = %s",
          appId, appNamespace.getAppId());
    }
    RequestPrecondition.checkArgumentsNotEmpty(appNamespace.getAppId(), appNamespace.getName(),
        appNamespace.getFormat());

    if (!InputValidator.isValidAppNamespace(appNamespace.getName())) {
      throw BadRequestException
          .invalidNamespaceFormat(InputValidator.INVALID_CLUSTER_NAMESPACE_MESSAGE + " & "
              + InputValidator.INVALID_NAMESPACE_NAMESPACE_MESSAGE);
    }

    if (!ConfigFileFormat.isValidFormat(appNamespace.getFormat())) {
      throw BadRequestException.invalidNamespaceFormat(appNamespace.getFormat());
    }
  }

  public boolean canCreateAppNamespace(String appId, OpenAppNamespaceDTO appNamespace) {
    if (UserIdentityConstants.CONSUMER.equals(UserIdentityContextHolder.getAuthType())) {
      return unifiedPermissionValidator.hasCreateNamespacePermission(appId);
    }
    if (appNamespace == null) {
      return UserIdentityConstants.USER.equals(UserIdentityContextHolder.getAuthType())
          || unifiedPermissionValidator.hasCreateNamespacePermission(appId);
    }

    AppNamespace permissionModel = new AppNamespace();
    permissionModel.setAppId(appNamespace.getAppId());
    permissionModel.setName(appNamespace.getName());
    permissionModel.setPublic(Boolean.TRUE.equals(appNamespace.getIsPublic()));
    permissionModel.setFormat(appNamespace.getFormat());
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())) {
      // Check the token scope against the name that will actually be persisted, not the
      // raw request name (see resolveEffectiveAppNamespaceName). The other auth types
      // ignore the name in this check, so resolving it only for user tokens keeps
      // their behavior unchanged.
      permissionModel.setName(resolveEffectiveAppNamespaceName(appId, appNamespace));
    }
    return unifiedPermissionValidator.hasCreateAppNamespacePermission(appId, permissionModel);
  }

  /**
   * Resolve the namespace name that
   * {@code AppNamespaceService.createAppNamespaceInLocal} will persist for this create
   * request: a public namespace gains the {@code <orgId>.} prefix (unless the request
   * opts out via {@code appendNamespacePrefix=false}) and a non-properties namespace
   * gains the {@code .<format>} suffix. A null or invalid format contributes no suffix;
   * such a request is rejected by validation before anything is created.
   */
  private String resolveEffectiveAppNamespaceName(String appId, OpenAppNamespaceDTO appNamespace) {
    String name = appNamespace.getName();
    if (name == null) {
      return null;
    }
    StringBuilder effectiveName = new StringBuilder();
    if (Boolean.TRUE.equals(appNamespace.getIsPublic())
        && !Boolean.FALSE.equals(appNamespace.getAppendNamespacePrefix())) {
      // A missing app cannot be created at all (the service rejects it), so fall
      // back to the raw name and let the later app-exists check report the error.
      App app = appService.load(appId);
      if (app != null) {
        effectiveName.append(app.getOrgId()).append('.');
      }
    }
    effectiveName.append(name);
    String format = appNamespace.getFormat();
    if (ConfigFileFormat.isValidFormat(format)
        && ConfigFileFormat.fromString(format) != ConfigFileFormat.Properties) {
      effectiveName.append('.').append(format);
    }
    return effectiveName.toString();
  }

  public boolean canCreateNamespaces(List<OpenCreateNamespaceDTO> namespaces) {
    if (CollectionUtils.isEmpty(namespaces)) {
      return true;
    }
    boolean isUserToken =
        UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType());
    for (OpenCreateNamespaceDTO namespace : namespaces) {
      if (namespace == null || StringUtils.isBlank(namespace.getAppId())) {
        continue;
      }
      boolean hasPermission = isUserToken
          ? unifiedPermissionValidator.hasCreateNamespacePermission(namespace.getAppId(),
              namespace.getEnv(), namespace.getClusterName(), namespace.getAppNamespaceName())
          : unifiedPermissionValidator.hasCreateNamespacePermission(namespace.getAppId());
      if (!hasPermission) {
        return false;
      }
    }
    return true;
  }

  private List<OpenAppNamespaceDTO> filterReadableAppNamespaces(
      List<OpenAppNamespaceDTO> appNamespaces) {
    if (appNamespaces == null) {
      return Collections.emptyList();
    }
    return appNamespaces.stream()
        .filter(appNamespace -> appNamespace != null
            && unifiedPermissionValidator.hasReadApplicationPermission(appNamespace.getAppId()))
        .collect(Collectors.toList());
  }

  private List<OpenNamespaceDTO> filterReadableNamespaces(String appId, String env,
      String clusterName, List<OpenNamespaceDTO> namespaces) {
    if (namespaces == null) {
      return Collections.emptyList();
    }
    // Portal users retain namespace metadata; the service hides their configuration items.
    return namespaces.stream()
        .filter(namespace -> namespace != null && !shouldDenyConfigReadToToken(
            StringUtils.isBlank(namespace.getAppId()) ? appId : namespace.getAppId(), env,
            StringUtils.isBlank(namespace.getClusterName()) ? clusterName
                : namespace.getClusterName(),
            namespace.getNamespaceName()))
        .collect(Collectors.toList());
  }

  private boolean shouldHideConfigToPortalUser(String appId, String env, String clusterName,
      String namespaceName) {
    return UserIdentityConstants.USER.equals(UserIdentityContextHolder.getAuthType())
        && unifiedPermissionValidator.shouldHideConfigToCurrentUser(appId, env, clusterName,
            namespaceName);
  }

  private boolean shouldDenyConfigReadToToken(String appId, String env, String clusterName,
      String namespaceName) {
    String authType = UserIdentityContextHolder.getAuthType();
    return (UserIdentityConstants.USER_TOKEN.equals(authType)
        || UserIdentityConstants.CONSUMER.equals(authType))
        && unifiedPermissionValidator.shouldHideConfigToCurrentUser(appId, env, clusterName,
            namespaceName);
  }

  private void requireConfigReadForToken(String appId, String env, String clusterName,
      String namespaceName) {
    if (shouldDenyConfigReadToToken(appId, env, clusterName, namespaceName)) {
      throw new AccessDeniedException("Access is denied");
    }
  }

  private void requireReadApplicationPermissionForUserToken(String appId) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        && !unifiedPermissionValidator.hasReadApplicationPermission(appId)) {
      throw new AccessDeniedException("Access is denied");
    }
  }

  private void requireCreateNamespacesPermissionForUserToken(
      List<OpenCreateNamespaceDTO> namespaces) {
    if (!UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        || CollectionUtils.isEmpty(namespaces)) {
      return;
    }
    for (OpenCreateNamespaceDTO namespace : namespaces) {
      if (namespace == null || StringUtils.isBlank(namespace.getAppId())) {
        continue;
      }
      requireCreateNamespacePermissionForUserToken(namespace.getAppId(), namespace.getEnv(),
          namespace.getClusterName(), namespace.getAppNamespaceName());
    }
  }

  private void requireCreateNamespacePermissionForUserToken(String appId, String env,
      String clusterName, String namespaceName) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        && !unifiedPermissionValidator.hasCreateNamespacePermission(appId, env, clusterName,
            namespaceName)) {
      throw new AccessDeniedException("Create namespace permission is required");
    }
  }

  private void requireDeleteNamespacePermissionForUserToken(String appId, String env,
      String clusterName, String namespaceName) {
    if (UserIdentityConstants.USER_TOKEN.equals(UserIdentityContextHolder.getAuthType())
        && !unifiedPermissionValidator.hasDeleteNamespacePermission(appId, env, clusterName,
            namespaceName)) {
      throw new AccessDeniedException("Delete namespace permission is required");
    }
  }

  private String resolveOperator(String queryOperator, String payloadOperator) {
    String authType = UserIdentityContextHolder.getAuthType();
    if (UserIdentityConstants.USER.equals(authType)
        || UserIdentityConstants.USER_TOKEN.equals(authType)) {
      UserInfo loginUser = userInfoHolder.getUser();
      if (loginUser == null || StringUtils.isBlank(loginUser.getUserId())) {
        throw new BadRequestException("Current user not found");
      }
      return loginUser.getUserId();
    }

    if (UserIdentityConstants.CONSUMER.equals(authType)) {
      String operator = StringUtils.isBlank(queryOperator) ? payloadOperator : queryOperator;
      RequestPrecondition.checkArguments(!StringUtils.isContainEmpty(operator),
          "operator should not be null or empty");
      if (userService.findByUserId(operator) == null) {
        throw BadRequestException.userNotExists(operator);
      }
      return operator;
    }

    throw new BadRequestException("Unsupported auth type: %s", authType);
  }
}
