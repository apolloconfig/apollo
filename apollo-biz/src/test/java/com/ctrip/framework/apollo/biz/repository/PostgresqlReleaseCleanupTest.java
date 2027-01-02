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

import com.ctrip.framework.apollo.biz.service.ReleaseService;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.fail;

import com.ctrip.framework.apollo.biz.BizTestConfiguration;
import com.ctrip.framework.apollo.biz.entity.AccessKey;
import com.ctrip.framework.apollo.biz.entity.Namespace;
import com.ctrip.framework.apollo.biz.service.AccessKeyService;
import com.ctrip.framework.apollo.biz.service.AppNamespaceService;
import com.ctrip.framework.apollo.biz.service.NamespaceService;
import com.ctrip.framework.apollo.common.entity.AppNamespace;
import com.ctrip.framework.apollo.common.entity.App;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import java.sql.Timestamp;
import java.util.Date;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.FileSystemResource;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named = "APOLLO_TEST_POSTGRESQL_URL", matches = "jdbc:postgresql:.*")
@SpringBootTest(classes = BizTestConfiguration.class,
    properties = {"spring.datasource.url=${APOLLO_TEST_POSTGRESQL_URL}",
        "spring.datasource.username=postgres", "spring.jpa.hibernate.ddl-auto=none",
        "spring.sql.init.mode=never",
        "spring.jpa.properties.hibernate.globally_quoted_identifiers=true"})
@Transactional
class PostgresqlReleaseCleanupTest {

  @Autowired
  private JdbcTemplate jdbc;
  @Autowired
  private ReleaseRepository releases;
  @Autowired
  private ReleaseHistoryRepository history;
  @Autowired
  private AccessKeyRepository accessKeys;
  @Autowired
  private AccessKeyService accessKeyService;
  @Autowired
  private AppRepository apps;
  @Autowired
  private PlatformTransactionManager transactions;

  @Test
  void namespaceCaseCollisionReturnsDuplicateError(@Autowired NamespaceService service) {
    jdbc.update("""
        INSERT INTO "Namespace" ("AppId", "ClusterName", "NamespaceName")
        VALUES ('Billing', 'default', 'Flags')
        """);
    Namespace namespace = new Namespace();
    namespace.setAppId("Billing");
    namespace.setClusterName("default");
    namespace.setNamespaceName("flags");
    namespace.setDataChangeCreatedBy("apollo");
    namespace.setDataChangeLastModifiedBy("apollo");
    BadRequestException error =
        assertThrows(BadRequestException.class, () -> service.save(namespace));
    assertEquals(BadRequestException.namespaceAlreadyExists("flags").getMessage(),
        error.getMessage());
  }

  @ParameterizedTest
  @ValueSource(booleans = {false, true})
  void appNamespaceCaseCollisionReturnsDuplicateError(boolean shared,
      @Autowired AppNamespaceService service) {
    jdbc.update("""
        INSERT INTO "AppNamespace" ("AppId", "Name", "IsPublic") VALUES (?, 'Flags', ?)
        """, shared ? "Other" : "Billing", shared);
    AppNamespace namespace = new AppNamespace();
    namespace.setAppId("Billing");
    namespace.setName("flags");
    namespace.setFormat("properties");
    namespace.setPublic(shared);
    namespace.setDataChangeCreatedBy("apollo");
    BadRequestException error =
        assertThrows(BadRequestException.class, () -> service.createAppNamespace(namespace));
    assertEquals(BadRequestException.appNamespaceAlreadyExists("Billing", "flags").getMessage(),
        error.getMessage());
  }

  private int cleanup(List<Long> ids) {
    var candidates = releases.lockCleanupCandidates(ids);
    return candidates.isEmpty() ? 0 : releases.deletePhysicallyIfUnreferencedByIdIn(candidates);
  }

  @Test
  void cleanupPreservesReferencesAndIncludesSoftDeletedRows() {
    jdbc.update("""
        INSERT INTO "Release" ("Id", "ReleaseKey", "Configurations", "IsDeleted") VALUES
        (901, 'cleanup-orphan', '{}', true), (902, 'cleanup-history', '{}', true),
        (903, 'cleanup-previous', '{}', false), (904, 'cleanup-gray', '{}', false)
        """);
    jdbc.update(
        """
            INSERT INTO "ReleaseHistory" ("Id", "ReleaseId", "PreviousReleaseId", "OperationContext", "IsDeleted")
            VALUES (901, 902, 903, '{}', true)
            """);
    jdbc.update("""
        INSERT INTO "GrayReleaseRule" ("Id", "ReleaseId", "BranchStatus") VALUES (901, 904, 1)
        """);

    assertEquals(1, cleanup(List.of(901L, 902L, 903L, 904L)));
    assertEquals(List.of(902L, 903L, 904L), jdbc.queryForList("""
        SELECT "Id" FROM "Release" WHERE "Id" BETWEEN 901 AND 904 ORDER BY "Id"
        """, Long.class));
    assertEquals(1, history.deletePhysicallyByIdIn(List.of(901L)));
    assertEquals(2, cleanup(List.of(902L, 903L, 904L)));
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
      assertEquals(0, cleanup(List.of(905L)));
    } finally {
      concurrent.executeWithoutResult(
          status -> jdbc.update("DELETE FROM \"ReleaseHistory\" WHERE \"Id\" = 905"));
    }
  }

  @Test
  void cleanupRechecksAfterWaitingForConcurrentRollback() throws Exception {
    TransactionTemplate separate = new TransactionTemplate(transactions);
    separate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    separate.executeWithoutResult(status -> jdbc.update("""
        INSERT INTO "Release" ("Id", "ReleaseKey", "Configurations") VALUES
        (906, 'cleanup-race-target', '{}'), (907, 'cleanup-race-current', '{}')
        """));
    try {
      CompletableFuture<Integer> backend = new CompletableFuture<>();
      CompletableFuture<Integer> cleanup = separate.execute(status -> {
        assertFalse(releases.anyRollbackReleaseUnavailable(List.of(906L, 907L)));
        CompletableFuture<Integer> result =
            CompletableFuture.supplyAsync(() -> separate.execute(cleanupStatus -> {
              backend.complete(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
              return cleanup(List.of(906L));
            }));
        awaitCleanupLock(backend.orTimeout(10, TimeUnit.SECONDS).join());
        jdbc.update(
            """
                INSERT INTO "ReleaseHistory" ("Id", "ReleaseId", "PreviousReleaseId", "OperationContext")
                VALUES (906, 906, 907, '{}')
                """);
        return result;
      });
      assertEquals(0, cleanup.get(10, TimeUnit.SECONDS));
    } finally {
      separate.executeWithoutResult(status -> {
        jdbc.update("""
            DELETE FROM "ReleaseHistory" WHERE "Id" = 906
            """);
        jdbc.update("""
            DELETE FROM "Release" WHERE "Id" IN (906, 907)
            """);
      });
    }
  }

  @Test
  void cleanupRechecksAfterWaitingForConcurrentGrayRuleUpdate() throws Exception {
    TransactionTemplate separate = new TransactionTemplate(transactions);
    separate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    separate.executeWithoutResult(status -> jdbc.update("""
        INSERT INTO "Release" ("Id", "ReleaseKey", "Configurations") VALUES
        (908, 'cleanup-gray-race', '{}')
        """));
    try {
      CompletableFuture<Integer> backend = new CompletableFuture<>();
      CompletableFuture<Integer> cleanup = separate.execute(status -> {
        assertFalse(releases.anyRollbackReleaseUnavailable(List.of(908L)));
        CompletableFuture<Integer> result =
            CompletableFuture.supplyAsync(() -> separate.execute(cleanupStatus -> {
              backend.complete(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
              return cleanup(List.of(908L));
            }));
        awaitCleanupLock(backend.orTimeout(10, TimeUnit.SECONDS).join());
        jdbc.update("""
            INSERT INTO "GrayReleaseRule" ("Id", "ReleaseId", "BranchStatus", "Rules")
            VALUES (908, 908, 1, '[]')
            """);
        return result;
      });
      assertEquals(0, cleanup.get(10, TimeUnit.SECONDS));
    } finally {
      separate.executeWithoutResult(status -> {
        jdbc.update("""
            DELETE FROM "GrayReleaseRule" WHERE "Id" = 908
            """);
        jdbc.update("""
            DELETE FROM "Release" WHERE "Id" = 908
            """);
      });
    }
  }

  @Test
  void cleanupRechecksAfterWaitingForConcurrentBranchDeletion() throws Exception {
    TransactionTemplate separate = new TransactionTemplate(transactions);
    separate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    separate.executeWithoutResult(status -> jdbc.update("""
        INSERT INTO "Release" ("Id", "ReleaseKey", "Configurations") VALUES
        (909, 'cleanup-branch-delete-race', '{}')
        """));
    try {
      CompletableFuture<Integer> backend = new CompletableFuture<>();
      CompletableFuture<Integer> cleanup = separate.execute(status -> {
        assertFalse(releases.anyRollbackReleaseUnavailable(List.of(909L)));
        CompletableFuture<Integer> result =
            CompletableFuture.supplyAsync(() -> separate.execute(cleanupStatus -> {
              backend.complete(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
              return cleanup(List.of(909L));
            }));
        awaitCleanupLock(backend.orTimeout(10, TimeUnit.SECONDS).join());
        jdbc.update(
            """
                INSERT INTO "ReleaseHistory" ("Id", "ReleaseId", "PreviousReleaseId", "Operation", "OperationContext")
                VALUES (909, 909, 909, 4, '{}')
                """);
        return result;
      });
      assertEquals(0, cleanup.get(10, TimeUnit.SECONDS));
    } finally {
      separate.executeWithoutResult(status -> {
        jdbc.update("""
            DELETE FROM "ReleaseHistory" WHERE "Id" = 909
            """);
        jdbc.update("""
            DELETE FROM "Release" WHERE "Id" = 909
            """);
      });
    }
  }

  @Test
  void publishWaitsForAppDeletionAndRejectsStaleNamespace(@Autowired ReleaseService service)
      throws Exception {
    TransactionTemplate separate = new TransactionTemplate(transactions);
    separate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    separate.executeWithoutResult(status -> jdbc.update("""
        INSERT INTO "App" ("Id", "AppId") VALUES (932, 'publish-race')
        """));
    Namespace namespace = new Namespace();
    namespace.setId(932L);
    namespace.setAppId("publish-race");
    namespace.setClusterName("default");
    namespace.setNamespaceName("application");
    try {
      CompletableFuture<Integer> backend = new CompletableFuture<>();
      CompletableFuture<Void> publish = separate.execute(status -> {
        App locked = apps.findByIdForUpdate(932L);
        CompletableFuture<Void> result =
            CompletableFuture.runAsync(() -> separate.executeWithoutResult(tx -> {
              backend.complete(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
              service.publish(namespace, "late", "", "apollo", true);
            }));
        awaitCleanupLock(backend.orTimeout(10, TimeUnit.SECONDS).join());
        locked.setDeleted(true);
        apps.save(locked);
        return result;
      });
      ExecutionException error =
          assertThrows(ExecutionException.class, () -> publish.get(10, TimeUnit.SECONDS));
      assertInstanceOf(BadRequestException.class, error.getCause());
      separate.executeWithoutResult(status -> jdbc.update("""
          INSERT INTO "App" ("Id", "AppId") VALUES (933, 'publish-race')
          """));
      assertThrows(BadRequestException.class, () -> separate
          .executeWithoutResult(status -> service.publish(namespace, "stale", "", "apollo", true)));
    } finally {
      separate.executeWithoutResult(status -> jdbc.update("""
          DELETE FROM "App" WHERE "Id" IN (932, 933)
          """));
    }
  }

  @Test
  void accessKeyCreateWaitsForConcurrentAppDeletionAndFails() throws Exception {
    TransactionTemplate separate = new TransactionTemplate(transactions);
    separate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    separate.executeWithoutResult(status -> jdbc.update("""
        INSERT INTO "App" ("Id", "AppId", "Name", "OrgId", "OrgName", "OwnerName", "OwnerEmail")
        VALUES (931, 'ak-delete-race', 'ak-delete-race', 'TEST', 'Test', 'apollo', 'a@b.com')
        """));
    try {
      CompletableFuture<Integer> backend = new CompletableFuture<>();
      CompletableFuture<AccessKey> createFuture = separate.execute(status -> {
        App locked = apps.findByIdForUpdate(931L);
        CompletableFuture<AccessKey> result =
            CompletableFuture.supplyAsync(() -> separate.execute(createStatus -> {
              backend.complete(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
              AccessKey key = new AccessKey();
              key.setSecret("race-secret");
              key.setEnabled(true);
              key.setDataChangeCreatedBy("apollo");
              return accessKeyService.create("ak-delete-race", key);
            }));
        awaitCleanupLock(backend.orTimeout(10, TimeUnit.SECONDS).join());
        locked.setDeleted(true);
        apps.save(locked);
        return result;
      });

      ExecutionException thrown = null;
      try {
        createFuture.get(10, TimeUnit.SECONDS);
        fail("Expected AccessKeyService.create to fail after concurrent app deletion");
      } catch (ExecutionException e) {
        thrown = e;
      }
      assertInstanceOf(BadRequestException.class, thrown.getCause());
      assertEquals(List.of(), accessKeyService.findByAppId("ak-delete-race"));
    } finally {
      separate.executeWithoutResult(status -> {
        jdbc.update("""
            DELETE FROM "AccessKey" WHERE "AppId" = 'ak-delete-race'
            """);
        jdbc.update("""
            DELETE FROM "App" WHERE "Id" = 931
            """);
      });
    }
  }

  @Test
  void springInitializerKeepsPostgresqlFunctionBodyTogether() {
    jdbc.execute("CREATE SCHEMA apollo_initializer_test");
    jdbc.execute("SET LOCAL search_path TO apollo_initializer_test");
    jdbc.execute((ConnectionCallback<Void>) connection -> {
      ScriptUtils.executeSqlScript(connection,
          new FileSystemResource("../scripts/sql/profiles/postgresql-default/apolloconfigdb.sql"));
      return null;
    });
    jdbc.update("""
        UPDATE "ServerConfig" SET "Value" = 'changed' WHERE "Key" = 'namespace.lock.switch'
        """);
    assertEquals("changed", jdbc.queryForObject("""
        SELECT "Value" FROM "ServerConfig" WHERE "Key" = 'namespace.lock.switch'
        """, String.class));
  }

  @Test
  void accessKeyKeysetPaginationPreservesMicrosecondPrecision() {
    Timestamp t1 = Timestamp.valueOf("2026-01-01 00:00:01.100123");
    Timestamp t2 = Timestamp.valueOf("2026-01-01 00:00:01.100124");
    Timestamp t3 = Timestamp.valueOf("2026-01-01 00:00:01.500000");
    jdbc.update("""
        INSERT INTO "AccessKey" ("Id", "AppId", "Secret", "IsEnabled", "DataChange_LastTime") VALUES
        (911, 'ak-pg', 's1', true, ?),
        (912, 'ak-pg', 's2', true, ?),
        (913, 'ak-pg', 's3', true, ?),
        (914, 'ak-pg', 's4', true, ?)
        """, t1, t1, t2, t3);
    Date startTime = Timestamp.valueOf("2026-01-01 00:00:01.000000");
    Date endTime = Timestamp.valueOf("2026-01-01 00:00:02.000000");

    List<AccessKey> page1 = accessKeys.findPageByDataChangeLastModifiedTimeRange(startTime, -1L,
        endTime, PageRequest.of(0, 2));
    assertEquals(List.of(911L, 912L), page1.stream().map(AccessKey::getId).toList());

    AccessKey last1 = page1.get(page1.size() - 1);
    List<AccessKey> page2 = accessKeys.findPageByDataChangeLastModifiedTimeRange(
        last1.getDataChangeLastModifiedTime(), last1.getId(), endTime, PageRequest.of(0, 2));
    assertEquals(List.of(913L, 914L), page2.stream().map(AccessKey::getId).toList());

    AccessKey last2 = page2.get(page2.size() - 1);
    List<AccessKey> page3 = accessKeys.findPageByDataChangeLastModifiedTimeRange(
        last2.getDataChangeLastModifiedTime(), last2.getId(), endTime, PageRequest.of(0, 2));
    assertEquals(List.of(), page3);
  }

  @Test
  void accessKeyDeletedIdsQueryFindsSoftDeletedRowsOnPostgresql() {
    Timestamp insideWindow = Timestamp.valueOf("2026-01-02 00:00:01.000000");
    jdbc.update(
        """
            INSERT INTO "AccessKey" ("Id", "AppId", "Secret", "IsEnabled", "IsDeleted", "DeletedAt", "DataChange_LastTime") VALUES
            (921, 'ak-del', 's-active', true, false, 0, ?),
            (922, 'ak-del', 's-deleted', false, true, 12345, ?)
            """,
        insideWindow, insideWindow);
    Date start = Timestamp.valueOf("2026-01-02 00:00:00.000000");
    Date end = Timestamp.valueOf("2026-01-02 00:00:02.000000");

    assertEquals(List.of(922L),
        accessKeys.findDeletedIdsByDataChangeLastModifiedTimeRange(start, end));
  }

  private void awaitCleanupLock(int backend) {
    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
    do {
      // Refresh statistics in this transaction before reading the other connection's wait state.
      jdbc.execute("SELECT pg_stat_clear_snapshot()");
      Boolean waiting = jdbc.queryForObject("""
          SELECT EXISTS (
            SELECT FROM pg_stat_activity WHERE pid = ? AND wait_event_type = 'Lock'
          )
          """, Boolean.class, backend);
      if (Boolean.TRUE.equals(waiting)) {
        return;
      }
      java.util.concurrent.locks.LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(10));
    } while (System.nanoTime() < deadline);
    fail("Cleanup did not wait for the rollback transaction");
  }
}
