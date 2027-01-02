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
package com.ctrip.framework.apollo.biz.repository;

import jakarta.persistence.EntityManager;
import java.util.Date;
import java.util.List;
import org.hibernate.engine.spi.SessionFactoryImplementor;

/** Native queries for soft-deleted AccessKey IDs using the active SQL dialect's identifier quote. */
public class AccessKeyRepositoryCustomImpl implements AccessKeyRepositoryCustom {

  private final EntityManager entityManager;

  public AccessKeyRepositoryCustomImpl(EntityManager entityManager) {
    this.entityManager = entityManager;
  }

  @Override
  @SuppressWarnings("unchecked")
  public List<Long> findDeletedIdsByDataChangeLastModifiedTimeRange(Date startTime, Date endTime) {
    String query = "SELECT `Id` FROM `AccessKey` "
        + "WHERE `IsDeleted` = true AND `DataChange_LastTime` >= :startTime "
        + "AND `DataChange_LastTime` < :endTime";
    var dialect = entityManager.getEntityManagerFactory().unwrap(SessionFactoryImplementor.class)
        .getJdbcServices().getDialect();
    if (dialect.openQuote() != '`') {
      query = query.replace('`', dialect.openQuote());
    }
    List<Number> ids = entityManager.createNativeQuery(query).setParameter("startTime", startTime)
        .setParameter("endTime", endTime).getResultList();
    return ids.stream().map(Number::longValue).toList();
  }
}
