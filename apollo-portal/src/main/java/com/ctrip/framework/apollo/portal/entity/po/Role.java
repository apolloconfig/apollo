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

import com.ctrip.framework.apollo.audit.annotation.ApolloAuditLogDataInfluenceTable;
import com.ctrip.framework.apollo.audit.annotation.ApolloAuditLogDataInfluenceTableField;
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
@Table(name = "`Role`")
@DialectOverride.SQLDelete(dialect = PostgreSQLDialect.class,
    override = @SQLDelete(sql = "UPDATE \"Role\" SET \"IsDeleted\" = true, "
        + "\"DeletedAt\" = ROUND(EXTRACT(EPOCH FROM statement_timestamp()) * 1000) "
        + "WHERE \"Id\" = ?"))
@SQLDelete(
    sql = "Update `Role` set IsDeleted = true, DeletedAt = ROUND(UNIX_TIMESTAMP(NOW(4))*1000) where Id = ?")
@SQLRestriction("`IsDeleted` = false")
@ApolloAuditLogDataInfluenceTable(tableName = "Role")
public class Role extends BaseEntity {
  @ApolloAuditLogDataInfluenceTableField(fieldName = "RoleName")
  @Column(name = "`RoleName`", nullable = false)
  private String roleName;

  public String getRoleName() {
    return roleName;
  }

  public void setRoleName(String roleName) {
    this.roleName = roleName;
  }
}
