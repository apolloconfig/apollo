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

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.ctrip.framework.apollo.biz.BizTestConfiguration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named = "APOLLO_TEST_POSTGRESQL_URL", matches = "jdbc:postgresql:.*")
@SpringBootTest(classes = BizTestConfiguration.class, properties = {
    "spring.datasource.url=${APOLLO_TEST_POSTGRESQL_URL}",
    "spring.datasource.username=postgres",
    "spring.jpa.hibernate.ddl-auto=none",
    "spring.sql.init.mode=never",
    "spring.jpa.properties.hibernate.globally_quoted_identifiers=true"
})
@Transactional
class PostgresqlReleaseCleanupTest {

  @Autowired
  private JdbcTemplate jdbc;
  @Autowired
  private ReleaseRepository releases;
  @Autowired
  private ReleaseHistoryRepository history;
  @Autowired
  private PlatformTransactionManager transactions;

  @Test
  void cleanupPreservesReferencesAndIncludesSoftDeletedRows() {
    jdbc.update("""
        INSERT INTO "Release" ("Id", "ReleaseKey", "Configurations", "IsDeleted") VALUES
        (901, 'cleanup-orphan', '{}', true), (902, 'cleanup-history', '{}', true),
        (903, 'cleanup-previous', '{}', false), (904, 'cleanup-gray', '{}', false)
        """);
    jdbc.update("""
        INSERT INTO "ReleaseHistory" ("Id", "ReleaseId", "PreviousReleaseId", "OperationContext", "IsDeleted")
        VALUES (901, 902, 903, '{}', true)
        """);
    jdbc.update("""
        INSERT INTO "GrayReleaseRule" ("Id", "ReleaseId", "BranchStatus") VALUES (901, 904, 1)
        """);

    assertEquals(1, releases.deletePhysicallyIfUnreferencedByIdIn(List.of(901L, 902L, 903L, 904L)));
    assertEquals(List.of(902L, 903L, 904L), jdbc.queryForList("""
        SELECT "Id" FROM "Release" WHERE "Id" BETWEEN 901 AND 904 ORDER BY "Id"
        """, Long.class));
    assertEquals(1, history.deletePhysicallyByIdIn(List.of(901L)));
    assertEquals(2, releases.deletePhysicallyIfUnreferencedByIdIn(List.of(902L, 903L, 904L)));
  }

  @Test
  void cleanupSeesReferenceCommittedByAnotherTransaction() {
    jdbc.update("""
        INSERT INTO "Release" ("Id", "ReleaseKey", "Configurations")
        VALUES (905, 'cleanup-concurrent', '{}')
        """);
    TransactionTemplate concurrent = new TransactionTemplate(transactions);
    concurrent.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    concurrent.executeWithoutResult(status -> jdbc.update("""
        INSERT INTO "ReleaseHistory" ("Id", "ReleaseId", "OperationContext")
        VALUES (905, 905, '{}')
        """));
    try {
      assertEquals(0, releases.deletePhysicallyIfUnreferencedByIdIn(List.of(905L)));
    } finally {
      concurrent.executeWithoutResult(status ->
          jdbc.update("DELETE FROM \"ReleaseHistory\" WHERE \"Id\" = 905"));
    }
  }
}
