#!/usr/bin/env bash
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
