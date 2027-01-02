#!/usr/bin/env bash
#
# Copyright 2024 Apollo Authors
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
#

# Exercises migration with disposable databases. Requires Docker, PyMySQL and psycopg.
set -euo pipefail
cd "$(dirname "$0")"
mysql=$(docker run --rm -d -e MYSQL_ROOT_PASSWORD=apollo-test -e MYSQL_ROOT_HOST=% \
  -p 127.0.0.1::3306 mysql:8.4 --lower-case-table-names="${1:-0}")
containers=("$mysql")
trap 'docker stop -t 1 "${containers[@]}" >/dev/null' EXIT
pg=$(docker run --rm -d -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1::5432 postgres:17)
containers+=("$pg")
for _ in $(seq 1 60); do
  if docker exec "$mysql" mysqladmin -h 127.0.0.1 ping --silent \
    && docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -q; then
    break
  fi
  sleep 1
done
export APOLLO_TEST_MYSQL_PORT=$(docker port "$mysql" 3306 | cut -d: -f2)
export PGPORT=$(docker port "$pg" 5432 | cut -d: -f2)
export PGHOST=127.0.0.1 PGUSER=postgres
for db in apolloconfigdb apolloportaldb; do
  docker exec -i -e MYSQL_PWD=apollo-test "$mysql" mysql -uroot < "../../profiles/mysql-default/$db.sql"
  docker exec "$pg" createdb -U postgres "$db"
  docker exec -i "$pg" psql -U postgres -v ON_ERROR_STOP=1 -q "$db" < "../../profiles/postgresql-default/$db.sql"
  docker exec "$pg" psql -U postgres -v ON_ERROR_STOP=1 -q "$db" -c 'TRUNCATE "ServerConfig"'
done
docker exec "$pg" psql -U postgres -v ON_ERROR_STOP=1 -q apolloportaldb -c 'TRUNCATE "Users", "Authorities"'
docker exec -i -e MYSQL_PWD=apollo-test "$mysql" mysql --default-character-set=utf8mb4 -uroot ApolloConfigDB <<'SQL'
INSERT INTO `Release` (Id, ReleaseKey, Configurations) VALUES (42, 'old', '{}'), (43, 'current', JSON_OBJECT('value', REPEAT('蓝é', 6000)));
INSERT INTO ReleaseHistory (ReleaseId, PreviousReleaseId, OperationContext) VALUES (43, 42, '{}');
INSERT INTO GrayReleaseRule (ReleaseId, Rules) VALUES (43, '[]');
INSERT INTO ServerConfig (`Key`, Cluster, `Value`, Comment) VALUES ('config-service.cache.key.ignore-case', 'default', 'true', 'test');
ALTER TABLE ReleaseMessage AUTO_INCREMENT = 199;
SET SESSION information_schema_stats_expiry = 86400;
SELECT AUTO_INCREMENT FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = 'releasemessage';
START TRANSACTION;
INSERT INTO ReleaseMessage (Message) VALUES ('rolled-back fixture');
ROLLBACK;
SQL
docker exec -i -e MYSQL_PWD=apollo-test "$mysql" mysql -uroot ApolloPortalDB <<'SQL'
INSERT INTO Consumer (Id, Name) VALUES (21, 'fixture');
INSERT INTO ConsumerToken (ConsumerId, Token, Expires) VALUES (21, 'fixture-migration-token', '2026-12-15 18:00:00');
INSERT INTO UserToken (UserId, Name, TokenPrefix, TokenHash, RateLimit, Expires, LastUsedTime, RevokedAt)
VALUES ('apollo', 'fixture', 'ap_fixture', 'hash-fixture', 0, '2026-12-15 18:00:00', '2026-12-15 17:30:00', '2026-12-15 17:45:00');
INSERT INTO Permission (PermissionType, TargetId) VALUES ('ModifyNamespace', 'fixture+application');
SQL
PYTHONDONTWRITEBYTECODE=1 python - <<'PY'
import datetime
import json
import os
import pymysql
import psycopg
from migrate import MigrationError, check_case_collisions, migrate

def connect_mysql(database):
    return pymysql.connect(
        host="127.0.0.1",
        port=int(os.environ["APOLLO_TEST_MYSQL_PORT"]),
        user="root",
        password="apollo-test",
        database=database,
    )

# Preflight must reject config-service.cache.key.ignore-case=true.
with connect_mysql("ApolloConfigDB") as source, psycopg.connect(dbname="apolloconfigdb") as target:
    try:
        migrate(source, target, False)
        raise AssertionError("Expected MigrationError when ignore-case is enabled")
    except MigrationError as error:
        assert "config-service.cache.key.ignore-case" in str(error), str(error)

with connect_mysql("ApolloConfigDB") as source:
    with source.cursor() as cursor:
        cursor.execute(
            "UPDATE ServerConfig SET `Value` = 'false' WHERE `Key` = %s",
            ("config-service.cache.key.ignore-case",),
        )
    source.commit()

# Preflight must reject active case-variant duplicates (e.g. Cluster in utf8mb4_bin).
with connect_mysql("ApolloConfigDB") as source:
    with source.cursor() as cursor:
        cursor.execute("""
            CREATE TABLE `_VerifyCaseCluster` (
                `Id` int unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
                `Name` varchar(32) COLLATE utf8mb4_bin NOT NULL,
                `AppId` varchar(64) COLLATE utf8mb4_bin NOT NULL,
                `IsDeleted` bit(1) NOT NULL DEFAULT b'0'
            )
        """)
        cursor.execute("""
            INSERT INTO `_VerifyCaseCluster` (`Name`, `AppId`, `IsDeleted`) VALUES
            ('default', 'case-app', b'0'), ('DEFAULT', 'case-app', b'0')
        """)
    try:
        try:
            check_case_collisions(source, {"Cluster": "_VerifyCaseCluster"})
            raise AssertionError("Expected MigrationError on active Cluster case collision")
        except MigrationError as error:
            assert "Cluster" in str(error), str(error)
    finally:
        with source.cursor() as cursor:
            cursor.execute("DROP TABLE `_VerifyCaseCluster`")

# Mix correct and incorrect spellings in the same column on case-insensitive MySQL.
# Exercise the full preflight, including table name folding, before any target writes.
def reject_reference(database, fixture, table, column, wrong, correct, apply=False):
    with connect_mysql(database) as source, source.cursor() as cursor:
        cursor.execute(fixture)
        row_id = cursor.lastrowid
        source.commit()
        try:
            with psycopg.connect(dbname=database.lower()) as target:
                try:
                    migrate(source, target, apply, source_timezone="UTC")
                    raise AssertionError(f"Expected rejection of {table}.{column}")
                except MigrationError as error:
                    assert f"{table}.{column}" in str(error), str(error)
                    assert wrong not in str(error), str(error)
        finally:
            source.rollback()
            cursor.execute(f"UPDATE `{table}` SET `{column}` = %s WHERE Id = %s", (correct, row_id))
            source.commit()

with connect_mysql("ApolloConfigDB") as source, source.cursor() as cursor:
    cursor.execute("INSERT INTO App (AppId) VALUES ('Billing')")
    cursor.execute("INSERT INTO AppNamespace (AppId, Name, IsPublic) VALUES ('Billing', 'TEST.Flags', 1)")
    cursor.execute("INSERT INTO Cluster (AppId, Name) VALUES ('Billing', 'default')")
    cursor.execute("INSERT INTO AccessKey (AppId, IsDeleted, DeletedAt) VALUES ('billing', 1, 1)")
    source.commit()

for table in ("AccessKey", "Cluster", "Namespace", "AppNamespace", "GrayReleaseRule"):
    reject_reference("ApolloConfigDB", f"INSERT INTO `{table}` (AppId) VALUES ('billing')",
                     table, "AppId", "billing", "Billing")
reject_reference("ApolloConfigDB",
                 "INSERT INTO `Release` (AppId, ReleaseKey, Configurations) VALUES ('billing', 'fixture', '{}')",
                 "Release", "AppId", "billing", "Billing")
reject_reference("ApolloConfigDB",
                 "INSERT INTO Namespace (AppId, NamespaceName) VALUES ('other', 'TEST.flags')",
                 "Namespace", "NamespaceName", "TEST.flags", "TEST.Flags")
reject_reference("ApolloConfigDB",
                 "INSERT INTO `Release` (AppId, ClusterName, ReleaseKey, Configurations) VALUES ('Billing', 'DEFAULT', 'cluster-case', '{}')",
                 "Release", "ClusterName", "DEFAULT", "default")
reject_reference("ApolloPortalDB", "INSERT INTO UserRole (UserId, RoleId) VALUES ('APOLLO', 1)",
                 "UserRole", "UserId", "APOLLO", "apollo")
reject_reference("ApolloPortalDB", "INSERT INTO Authorities (Username, Authority) VALUES ('APOLLO', 'fixture')",
                 "Authorities", "Username", "APOLLO", "apollo")
reject_reference("ApolloPortalDB",
                 "INSERT INTO UserToken (UserId, TokenHash, TokenPrefix, Expires) VALUES ('APOLLO', 'hash2', 'prefix2', NOW())",
                 "UserToken", "UserId", "APOLLO", "apollo", apply=True)

# A valid external identity may have no corresponding local account.
with connect_mysql("ApolloPortalDB") as source, source.cursor() as cursor:
    cursor.execute("INSERT INTO UserRole (UserId, RoleId) VALUES ('external-user', 1)")
    source.commit()

# Preflight must reject non-null DATETIME columns when --source-timezone is omitted.
with connect_mysql("ApolloPortalDB") as source, psycopg.connect(dbname="apolloportaldb") as target:
    try:
        migrate(source, target, False)
        raise AssertionError("Expected MigrationError when source_timezone is omitted")
    except MigrationError as error:
        assert "--source-timezone" in str(error), str(error)

for database in ("ApolloConfigDB", "ApolloPortalDB"):
    for apply in (False, True):
        with connect_mysql(database) as source, psycopg.connect(dbname=database.lower()) as target:
            migrate(source, target, apply, source_timezone="Asia/Shanghai")
with psycopg.connect(dbname="apolloconfigdb") as target:
    config = target.execute('SELECT "Configurations" FROM "Release" WHERE "Id" = 43').fetchone()[0]
    assert json.loads(config)["value"] == "蓝é" * 6000
    assert target.execute('SELECT "PreviousReleaseId" FROM "ReleaseHistory"').fetchone() == (42,)
    assert target.execute('SELECT "ReleaseId" FROM "GrayReleaseRule" WHERE "Id" = 1').fetchone() == (43,)
    assert target.execute("""
        INSERT INTO "Release" ("ReleaseKey", "Configurations") VALUES ('new', '{}') RETURNING "Id"
        """).fetchone() == (46,)
    assert target.execute("""
        INSERT INTO "ReleaseMessage" ("Message") VALUES ('fixture') RETURNING "Id"
        """).fetchone() == (200,)
with psycopg.connect(dbname="apolloportaldb") as target:
    assert target.execute('SELECT "Username", "Authority" FROM "Authorities" WHERE "Id" = 1').fetchone() == (
        "apollo", "ROLE_user")
    assert target.execute(
        'SELECT "ConsumerId", "Token", "Expires" FROM "ConsumerToken"').fetchone() == (
        21, "fixture-migration-token", datetime.datetime(2026, 12, 15, 10, 0, 0))
    assert target.execute(
        'SELECT "TokenPrefix", "Expires", "LastUsedTime", "RevokedAt" FROM "UserToken" WHERE "Id" = 1').fetchone() == (
        "ap_fixture",
        datetime.datetime(2026, 12, 15, 10, 0, 0),
        datetime.datetime(2026, 12, 15, 9, 30, 0),
        datetime.datetime(2026, 12, 15, 9, 45, 0),
    )
    assert target.execute('SELECT "TargetId" FROM "Permission"').fetchone() == (
        "fixture+application",)
PY
