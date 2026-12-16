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
package com.ctrip.framework.apollo.biz.entity;

import com.ctrip.framework.apollo.common.entity.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import org.hibernate.annotations.DialectOverride;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.annotations.SQLDelete;
import org.hibernate.annotations.SQLRestriction;
import org.hibernate.dialect.PostgreSQLDialect;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "`Item`")
@DialectOverride.SQLDelete(dialect = PostgreSQLDialect.class,
    override = @SQLDelete(sql = "UPDATE \"Item\" SET \"IsDeleted\" = true, "
        + "\"DeletedAt\" = ROUND(EXTRACT(EPOCH FROM statement_timestamp()) * 1000) "
        + "WHERE \"Id\" = ?"))
@SQLDelete(
    sql = "Update `Item` set IsDeleted = true, DeletedAt = ROUND(UNIX_TIMESTAMP(NOW(4))*1000) where Id = ?")
@SQLRestriction("`IsDeleted` = false")
public class Item extends BaseEntity {

  @Column(name = "`NamespaceId`", nullable = false)
  private long namespaceId;

  @Column(name = "`Key`", nullable = false)
  private String key;

  @Column(name = "`Type`")
  private int type;

  @Column(name = "`Value`")
  @JdbcTypeCode(SqlTypes.LONGVARCHAR)
  private String value;

  @Column(name = "`Comment`")
  private String comment;

  @Column(name = "`LineNum`")
  private Integer lineNum;

  public String getComment() {
    return comment;
  }

  public String getKey() {
    return key;
  }

  public long getNamespaceId() {
    return namespaceId;
  }

  public String getValue() {
    return value;
  }

  public void setComment(String comment) {
    this.comment = comment;
  }

  public void setKey(String key) {
    this.key = key;
  }

  public void setNamespaceId(long namespaceId) {
    this.namespaceId = namespaceId;
  }

  public void setValue(String value) {
    this.value = value;
  }

  public Integer getLineNum() {
    return lineNum;
  }

  public void setLineNum(Integer lineNum) {
    this.lineNum = lineNum;
  }

  public int getType() {
    return type;
  }

  public void setType(int type) {
    this.type = type;
  }

  @Override
  public String toString() {
    return toStringHelper().add("namespaceId", namespaceId).add("key", key).add("type", type)
        .add("value", value).add("lineNum", lineNum).add("comment", comment).toString();
  }
}
