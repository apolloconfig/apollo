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
package com.ctrip.framework.apollo.portal.entity.po;

import com.ctrip.framework.apollo.common.entity.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import org.hibernate.annotations.DialectOverride;
import org.hibernate.annotations.SQLDelete;
import org.hibernate.annotations.SQLRestriction;
import org.hibernate.dialect.PostgreSQLDialect;

/**
 * @author Jason Song(song_s@ctrip.com)
 */
@Entity
@Table(name = "`RolePermission`")
@DialectOverride.SQLDelete(dialect = PostgreSQLDialect.class,
    override = @SQLDelete(sql = "UPDATE \"RolePermission\" SET \"IsDeleted\" = true, "
        + "\"DeletedAt\" = ROUND(EXTRACT(EPOCH FROM statement_timestamp()) * 1000) "
        + "WHERE \"Id\" = ?"))
@SQLDelete(
    sql = "Update `RolePermission` set IsDeleted = true, DeletedAt = ROUND(UNIX_TIMESTAMP(NOW(4))*1000) where Id = ?")
@SQLRestriction("`IsDeleted` = false")
public class RolePermission extends BaseEntity {
  @Column(name = "`RoleId`", nullable = false)
  private long roleId;

  @Column(name = "`PermissionId`", nullable = false)
  private long permissionId;

  public long getRoleId() {
    return roleId;
  }

  public void setRoleId(long roleId) {
    this.roleId = roleId;
  }

  public long getPermissionId() {
    return permissionId;
  }

  public void setPermissionId(long permissionId) {
    this.permissionId = permissionId;
  }
}
