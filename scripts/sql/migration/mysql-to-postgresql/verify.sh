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
INSERT INTO ConsumerToken (ConsumerId, Token) VALUES (21, 'fixture-migration-token');
INSERT INTO Permission (PermissionType, TargetId) VALUES ('ModifyNamespace', 'fixture+application');
SQL
PYTHONDONTWRITEBYTECODE=1 python - <<'PY'
import json
import os
import pymysql
import psycopg
from migrate import migrate

for database in ("ApolloConfigDB", "ApolloPortalDB"):
    for apply in (False, True):
        with pymysql.connect(host="127.0.0.1", port=int(os.environ["APOLLO_TEST_MYSQL_PORT"]),
                             user="root", password="apollo-test", database=database) as source:
            with psycopg.connect(dbname=database.lower()) as target:
                migrate(source, target, apply)
with psycopg.connect(dbname="apolloconfigdb") as target:
    config = target.execute('SELECT "Configurations" FROM "Release" WHERE "Id" = 43').fetchone()[0]
    assert json.loads(config)["value"] == "蓝é" * 6000
    assert target.execute('SELECT "PreviousReleaseId" FROM "ReleaseHistory"').fetchone() == (42,)
    assert target.execute('SELECT "ReleaseId" FROM "GrayReleaseRule"').fetchone() == (43,)
    assert target.execute("""
        INSERT INTO "Release" ("ReleaseKey", "Configurations") VALUES ('new', '{}') RETURNING "Id"
        """).fetchone() == (44,)
    assert target.execute("""
        INSERT INTO "ReleaseMessage" ("Message") VALUES ('fixture') RETURNING "Id"
        """).fetchone() == (200,)
with psycopg.connect(dbname="apolloportaldb") as target:
    assert target.execute('SELECT "Username", "Authority" FROM "Authorities"').fetchone() == (
        "apollo", "ROLE_user")
    assert target.execute(
        'SELECT "ConsumerId", "Token" FROM "ConsumerToken"').fetchone() == (
        21, "fixture-migration-token")
    assert target.execute('SELECT "TargetId" FROM "Permission"').fetchone() == (
        "fixture+application",)
PY
