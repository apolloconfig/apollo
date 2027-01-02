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
package com.ctrip.framework.apollo.adminservice.controller;

import com.ctrip.framework.apollo.biz.entity.Namespace;
import com.ctrip.framework.apollo.biz.service.AppNamespaceService;
import com.ctrip.framework.apollo.biz.service.NamespaceService;
import com.ctrip.framework.apollo.common.dto.AppNamespaceDTO;
import com.ctrip.framework.apollo.common.dto.NamespaceDTO;
import com.ctrip.framework.apollo.common.dto.PublicNamespacePage;
import com.ctrip.framework.apollo.common.entity.AppNamespace;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.common.utils.BeanUtils;
import com.ctrip.framework.apollo.core.enums.ConfigFileFormat;
import com.ctrip.framework.apollo.core.utils.StringUtils;
import org.springframework.data.domain.Pageable;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
public class AppNamespaceController {

  private final AppNamespaceService appNamespaceService;
  private final NamespaceService namespaceService;

  public AppNamespaceController(final AppNamespaceService appNamespaceService,
      final NamespaceService namespaceService) {
    this.appNamespaceService = appNamespaceService;
    this.namespaceService = namespaceService;
  }

  @PostMapping("/apps/{appId}/appnamespaces")
  public AppNamespaceDTO create(@RequestBody AppNamespaceDTO appNamespace,
      @RequestParam(defaultValue = "false") boolean silentCreation) {

    AppNamespace entity = BeanUtils.transform(AppNamespace.class, appNamespace);
    AppNamespace managedEntity = appNamespaceService.findOne(entity.getAppId(), entity.getName());

    if (managedEntity == null) {
      if (StringUtils.isEmpty(entity.getFormat())) {
        entity.setFormat(ConfigFileFormat.Properties.getValue());
      }

      entity = appNamespaceService.createAppNamespace(entity);
    } else if (silentCreation) {
      appNamespaceService.createNamespaceForAppNamespaceInAllCluster(appNamespace.getAppId(),
          appNamespace.getName(), appNamespace.getDataChangeCreatedBy());

      entity = managedEntity;
    } else {
      throw BadRequestException.appNamespaceAlreadyExists(entity.getAppId(), entity.getName());
    }

    return BeanUtils.transform(AppNamespaceDTO.class, entity);
  }

  @DeleteMapping("/apps/{appId}/appnamespaces/{namespaceName:.+}")
  public void delete(@PathVariable("appId") String appId,
      @PathVariable("namespaceName") String namespaceName, @RequestParam String operator,
      @RequestParam(required = false) Long appNamespaceId) {
    AppNamespace entity = appNamespaceService.findOne(appId, namespaceName);
    if (entity == null) {
      throw BadRequestException.appNamespaceNotExists(appId, namespaceName);
    }
    // a caller that read the id before does not delete an AppNamespace recreated since then
    if (appNamespaceId != null && appNamespaceId != entity.getId()) {
      throw new BadRequestException(
          "appNamespace %s:%s has id %s instead of %s, it may have been recreated", appId,
          namespaceName, entity.getId(), appNamespaceId);
    }
    appNamespaceService.deleteAppNamespace(entity, operator);
  }

  /**
   * Deletes the AppNamespace only while it has the given id, as {@link #delete} does when it gets
   * one. An adminservice of an earlier version has no DELETE on this path and refuses the request
   * without deleting anything, so a caller that needs the id checked never deletes by name there.
   */
  @DeleteMapping("/apps/{appId}/appnamespaces")
  public void deleteIfIdMatches(@PathVariable("appId") String appId,
      @RequestParam String namespaceName, @RequestParam long appNamespaceId,
      @RequestParam String operator) {
    delete(appId, namespaceName, operator, appNamespaceId);
  }

  @GetMapping(value = "/appnamespaces/{publicNamespaceName}/namespaces", params = "!afterId")
  public List<NamespaceDTO> findPublicAppNamespaceAllNamespaces(
      @PathVariable String publicNamespaceName, Pageable pageable) {
    return BeanUtils.batchTransform(NamespaceDTO.class,
        namespaceService.findPublicAppNamespaceAllNamespaces(publicNamespaceName, pageable));
  }

  @GetMapping(value = "/appnamespaces/{publicNamespaceName}/namespaces", params = "afterId")
  public ResponseEntity<List<NamespaceDTO>> findPublicAppNamespacePage(
      @PathVariable String publicNamespaceName, @RequestParam long afterId, Pageable pageable) {
    PublicNamespacePage<Namespace> page = namespaceService
        .findPublicAppNamespacePage(publicNamespaceName, afterId, pageable.getPageSize());
    return ResponseEntity.ok()
        .header(PublicNamespacePage.NEXT_ID_HEADER, page.nextSourceId().toString())
        .body(BeanUtils.batchTransform(NamespaceDTO.class, page.namespaces()));
  }

  @GetMapping("/appnamespaces/{publicNamespaceName}/associated-namespaces/count")
  public int countPublicAppNamespaceAssociatedNamespaces(@PathVariable String publicNamespaceName) {
    return namespaceService.countPublicAppNamespaceAssociatedNamespaces(publicNamespaceName);
  }

  @GetMapping("/apps/{appId}/appnamespaces")
  public List<AppNamespaceDTO> getAppNamespaces(@PathVariable("appId") String appId) {

    List<AppNamespace> appNamespaces = appNamespaceService.findByAppId(appId);

    return BeanUtils.batchTransform(AppNamespaceDTO.class, appNamespaces);
  }

  /**
   * Finds the AppNamespace whose name this database matches with the given one, as {@link #delete}
   * does, so a caller follows the database's own rule for the case of names. The answer has no body
   * when there is none.
   */
  @GetMapping("/apps/{appId}/appnamespaces/{namespaceName:.+}")
  public AppNamespaceDTO get(@PathVariable("appId") String appId,
      @PathVariable("namespaceName") String namespaceName) {
    AppNamespace appNamespace = appNamespaceService.findOne(appId, namespaceName);
    return BeanUtils.transform(AppNamespaceDTO.class, appNamespace);
  }
}
