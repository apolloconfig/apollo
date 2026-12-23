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
package com.ctrip.framework.apollo.openapi.service;

import com.ctrip.framework.apollo.openapi.entity.ConsumerRole;
import com.ctrip.framework.apollo.openapi.repository.ConsumerRoleRepository;
import com.ctrip.framework.apollo.portal.entity.po.Permission;
import com.ctrip.framework.apollo.portal.entity.po.RolePermission;
import com.ctrip.framework.apollo.portal.repository.PermissionRepository;
import com.ctrip.framework.apollo.portal.repository.RolePermissionRepository;
import com.ctrip.framework.apollo.portal.constant.PermissionType;
import com.ctrip.framework.apollo.portal.environment.Env;
import com.ctrip.framework.apollo.portal.util.RoleUtils;
import com.ctrip.framework.apollo.core.ConfigConsts;
import com.google.common.base.Splitter;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;

import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * @author Jason Song(song_s@ctrip.com)
 */
@Service
public class ConsumerRolePermissionService {
  private final PermissionRepository permissionRepository;
  private final ConsumerRoleRepository consumerRoleRepository;
  private final RolePermissionRepository rolePermissionRepository;

  public ConsumerRolePermissionService(final PermissionRepository permissionRepository,
      final ConsumerRoleRepository consumerRoleRepository,
      final RolePermissionRepository rolePermissionRepository) {
    this.permissionRepository = permissionRepository;
    this.consumerRoleRepository = consumerRoleRepository;
    this.rolePermissionRepository = rolePermissionRepository;
  }

  /**
   * Check whether user has the permission
   */
  public boolean consumerHasPermission(long consumerId, String permissionType, String targetId) {
    Permission permission =
        permissionRepository.findTopByPermissionTypeAndTargetId(permissionType, targetId);
    if (permission == null) {
      return false;
    }

    List<ConsumerRole> consumerRoles = consumerRoleRepository.findByConsumerId(consumerId);
    if (CollectionUtils.isEmpty(consumerRoles)) {
      return false;
    }

    Set<Long> roleIds =
        consumerRoles.stream().map(ConsumerRole::getRoleId).collect(Collectors.toSet());
    List<RolePermission> rolePermissions = rolePermissionRepository.findByRoleIdIn(roleIds);
    if (CollectionUtils.isEmpty(rolePermissions)) {
      return false;
    }

    for (RolePermission rolePermission : rolePermissions) {
      if (rolePermission.getPermissionId() == permission.getId()) {
        return true;
      }
    }

    return false;
  }

  public boolean hasAnyPermission(long consumerId, List<Permission> permissions) {
    if (CollectionUtils.isEmpty(permissions)) {
      return false;
    }
    List<Permission> consumerPermissions = permissionRepository.findConsumerPermissions(consumerId);

    if (CollectionUtils.isEmpty(consumerPermissions)) {
      return false;
    }

    Set<Permission> granted = consumerPermissions.stream().map(this::canonicalNamespacePermission)
        .collect(Collectors.toSet());
    return permissions.stream().anyMatch(granted::contains);
  }

  private Permission canonicalNamespacePermission(Permission permission) {
    String type = permission.getPermissionType();
    if ((!PermissionType.MODIFY_NAMESPACE.equals(type)
        && !PermissionType.RELEASE_NAMESPACE.equals(type)) || permission.getTargetId() == null) {
      return permission;
    }
    // Only the environment segment is normalized. Never fold app or namespace names
    // or convert an unknown environment into an all-environments grant.
    List<String> parts =
        Splitter.on(ConfigConsts.CLUSTER_NAMESPACE_SEPARATOR).splitToList(permission.getTargetId());
    if (parts.size() != 3 || !parts.get(2).equals(parts.get(2).trim())) {
      return permission;
    }
    Env env = Env.transformEnv(parts.get(2));
    if (env == Env.UNKNOWN || env.getName().equals(parts.get(2))) {
      return permission;
    }
    return new Permission(type,
        RoleUtils.buildNamespaceTargetId(parts.get(0), parts.get(1), env.getName()));
  }
}
