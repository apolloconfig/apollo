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

set -euo pipefail
cd "$(dirname "$0")"

publish=()
if [[ "${2:-}" == --repositories ]]; then
  publish=(-p 127.0.0.1::5432)
fi
container=$(docker run -d --rm "${publish[@]}" -e POSTGRES_HOST_AUTH_METHOD=trust "postgres:${1:-17}")
trap 'docker stop -t 1 "$container" >/dev/null' EXIT
for attempt in $(seq 1 60); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -q; then
    break
  fi
  sleep 1
done

for database in apolloconfigdb apolloportaldb; do
  docker exec "$container" createdb -U postgres "$database"
  docker exec -i "$container" psql -X -q -1 -v ON_ERROR_STOP=1 -U postgres -d "$database" \
    < "profiles/postgresql-default/$database.sql"
  docker exec -i "$container" psql -Xq -1 -v ON_ERROR_STOP=1 -U postgres -d "$database" <<'SQL'
DO $$
DECLARE
  inserted_id bigint;
  modified timestamp;
BEGIN
  INSERT INTO "ServerConfig" ("Key", "Value", "DataChange_LastTime")
    VALUES ('postgresql.sql.validation', 'before', '2000-01-01') RETURNING "Id" INTO inserted_id;
  UPDATE "ServerConfig" SET "Value" = 'after' WHERE "Id" = inserted_id
    RETURNING "DataChange_LastTime" INTO modified;
  IF modified <= timestamp '2000-01-01' THEN
    RAISE EXCEPTION 'ServerConfig timestamp did not advance';
  END IF;

  INSERT INTO "App" ("AppId") VALUES ('Billing');
  BEGIN
    INSERT INTO "App" ("AppId") VALUES ('billing');
    RAISE EXCEPTION 'Duplicate case-variant active AppId allowed';
  EXCEPTION
    WHEN unique_violation THEN NULL;
  END;
  UPDATE "App" SET "IsDeleted" = true, "DeletedAt" = 1 WHERE "AppId" = 'Billing';
  INSERT INTO "App" ("AppId") VALUES ('billing');
  DELETE FROM "App" WHERE "AppId" IN ('Billing', 'billing');

  INSERT INTO "AppNamespace" ("AppId", "Name", "IsPublic") VALUES ('app-ns-case', 'Flags', false);
  BEGIN
    INSERT INTO "AppNamespace" ("AppId", "Name", "IsPublic") VALUES ('app-ns-case', 'flags', false);
    RAISE EXCEPTION 'Duplicate case-variant private AppNamespace allowed';
  EXCEPTION
    WHEN unique_violation THEN NULL;
  END;
  INSERT INTO "AppNamespace" ("AppId", "Name", "IsPublic") VALUES ('other-app', 'flags', false);

  INSERT INTO "AppNamespace" ("AppId", "Name", "IsPublic") VALUES ('app-pub-1', 'TEST.Common', true);
  BEGIN
    INSERT INTO "AppNamespace" ("AppId", "Name", "IsPublic") VALUES ('app-pub-2', 'TEST.common', true);
    RAISE EXCEPTION 'Duplicate case-variant public AppNamespace across apps allowed';
  EXCEPTION
    WHEN unique_violation THEN NULL;
  END;
  UPDATE "AppNamespace" SET "IsDeleted" = true, "DeletedAt" = 1
    WHERE "AppId" = 'app-pub-1' AND "Name" = 'TEST.Common';
  INSERT INTO "AppNamespace" ("AppId", "Name", "IsPublic") VALUES ('app-pub-2', 'TEST.common', true);
  DELETE FROM "AppNamespace" WHERE "AppId" IN ('app-ns-case', 'other-app', 'app-pub-1', 'app-pub-2');

  IF to_regclass('"Cluster"') IS NOT NULL THEN
    INSERT INTO "Cluster" ("AppId", "Name") VALUES ('Billing', 'East');
    BEGIN
      INSERT INTO "Cluster" ("AppId", "Name") VALUES ('Billing', 'east');
      RAISE EXCEPTION 'Duplicate case-variant Cluster allowed';
    EXCEPTION
      WHEN unique_violation THEN NULL;
    END;
    UPDATE "Cluster" SET "IsDeleted" = true, "DeletedAt" = 1 WHERE "AppId" = 'Billing' AND "Name" = 'East';
    INSERT INTO "Cluster" ("AppId", "Name") VALUES ('Billing', 'east');
    DELETE FROM "Cluster" WHERE "AppId" = 'Billing';
  END IF;

  IF to_regclass('"Namespace"') IS NOT NULL THEN
    INSERT INTO "Namespace" ("AppId", "ClusterName", "NamespaceName") VALUES ('Billing', 'Default', 'Flags');
    BEGIN
      INSERT INTO "Namespace" ("AppId", "ClusterName", "NamespaceName") VALUES ('billing', 'default', 'flags');
      RAISE EXCEPTION 'Duplicate case-variant Namespace allowed';
    EXCEPTION
      WHEN unique_violation THEN NULL;
    END;
    UPDATE "Namespace" SET "IsDeleted" = true, "DeletedAt" = 1 WHERE "AppId" = 'Billing';
    INSERT INTO "Namespace" ("AppId", "ClusterName", "NamespaceName") VALUES ('billing', 'default', 'flags');
    DELETE FROM "Namespace" WHERE LOWER("AppId") = 'billing';
  END IF;
END;
$$;
SQL
  printf '%s initialized and writable\n' "$database"
done


if [[ "${2:-}" == --repositories ]]; then
  port=$(docker port "$container" 5432 | cut -d: -f2)
  cd ../..
  APOLLO_TEST_POSTGRESQL_URL="jdbc:postgresql://127.0.0.1:$port/apolloconfigdb" \
    ./mvnw -B -pl apollo-biz -am -Dtest=PostgresqlReleaseCleanupTest \
      -Dsurefire.failIfNoSpecifiedTests=false test
fi
