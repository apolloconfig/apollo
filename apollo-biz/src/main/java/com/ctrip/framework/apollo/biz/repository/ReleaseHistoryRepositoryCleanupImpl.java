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
import java.util.Collection;
import org.hibernate.engine.spi.SessionFactoryImplementor;

/** Runs physical cleanup using the database dialect's identifier quotes. */
public class ReleaseHistoryRepositoryCleanupImpl implements ReleaseHistoryRepositoryCleanup {
  private final EntityManager entityManager;

  public ReleaseHistoryRepositoryCleanupImpl(EntityManager entityManager) {
    this.entityManager = entityManager;
  }

  @Override
  public int deletePhysicallyByIdIn(Collection<Long> ids) {
    String query = "DELETE FROM `ReleaseHistory` WHERE `Id` IN (:ids)";
    var dialect = entityManager.getEntityManagerFactory()
        .unwrap(SessionFactoryImplementor.class).getJdbcServices().getDialect();
    if (dialect.openQuote() != '`') {
      query = query.replace('`', dialect.openQuote());
    }
    return entityManager.createNativeQuery(query).setParameter("ids", ids).executeUpdate();
  }
}
