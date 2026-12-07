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
import org.hibernate.dialect.PostgreSQLDialect;
import org.hibernate.engine.spi.SessionFactoryImplementor;

/** Runs physical cleanup using the database dialect's identifier quotes. */
public class ReleaseRepositoryCleanupImpl implements ReleaseRepositoryCleanup {
  private final EntityManager entityManager;

  public ReleaseRepositoryCleanupImpl(EntityManager entityManager) {
    this.entityManager = entityManager;
  }

  @Override
  public boolean anyRollbackReleaseUnavailable(Collection<Long> ids) {
    if (!isPostgreSql()) {
      return false;
    }
    return entityManager.createNativeQuery("""
        SELECT "Id" FROM "Release"
        WHERE "Id" IN (:ids) AND "IsDeleted" = false AND "IsAbandoned" = false
        ORDER BY "Id" FOR UPDATE
        """).setParameter("ids", ids).getResultList().size() != ids.size();
  }

  private boolean isPostgreSql() {
    return entityManager.getEntityManagerFactory().unwrap(SessionFactoryImplementor.class)
        .getJdbcServices().getDialect() instanceof PostgreSQLDialect;
  }

  @Override
  public int deletePhysicallyIfUnreferencedByIdIn(Collection<Long> ids) {
    String query = "DELETE FROM `Release` WHERE `Id` IN (:ids) "
        + "AND NOT EXISTS (SELECT 1 FROM `ReleaseHistory` h "
        + "WHERE h.`ReleaseId` = `Release`.`Id`) "
        + "AND NOT EXISTS (SELECT 1 FROM `ReleaseHistory` h "
        + "WHERE h.`PreviousReleaseId` = `Release`.`Id`) "
        + "AND NOT EXISTS (SELECT 1 FROM `GrayReleaseRule` g "
        + "WHERE g.`IsDeleted` = false AND g.`BranchStatus` = 1 "
        + "AND g.`ReleaseId` = `Release`.`Id`)";
    if (isPostgreSql()) {
      // Lock candidates before evaluating the reference guards in a fresh statement snapshot.
      ids = entityManager.createNativeQuery("""
          SELECT "Id" FROM "Release" WHERE "Id" IN (:ids)
          ORDER BY "Id" FOR UPDATE
          """, Long.class).setParameter("ids", ids).getResultList();
      if (ids.isEmpty()) {
        return 0;
      }
    }
    var dialect = entityManager.getEntityManagerFactory().unwrap(SessionFactoryImplementor.class)
        .getJdbcServices().getDialect();
    if (dialect.openQuote() != '`') {
      query = query.replace('`', dialect.openQuote());
    }
    return entityManager.createNativeQuery(query).setParameter("ids", ids).executeUpdate();
  }
}
