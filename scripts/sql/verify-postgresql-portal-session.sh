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
cd "$(dirname "$0")/../.."
version=${1:-3.2.0-SNAPSHOT}
work=$(mktemp -d /tmp/apollo-pg-session.XXXXXX)
network=$(docker network create "apollo-pg-session-$$")
pg=
portal=
cleanup() {
  if [[ -n "$portal" ]]; then
    docker stop -t 1 "$portal" >/dev/null 2>&1 || true
    docker rm "$portal" >/dev/null 2>&1 || true
  fi
  if [[ -n "$pg" ]]; then
    docker stop -t 1 "$pg" >/dev/null 2>&1 || true
  fi
  docker network rm "$network" >/dev/null
}
trap cleanup EXIT

pg=$(docker run --rm -d --network "$network" --network-alias database \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17)
for _ in $(seq 1 60); do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done
docker exec "$pg" createdb -U postgres apolloportaldb
docker exec -i "$pg" psql -U postgres -d apolloportaldb -Xq -1 -v ON_ERROR_STOP=1 \
  < scripts/sql/profiles/postgresql-default/apolloportaldb.sql
jar="$PWD/apollo-portal/target/apollo-portal-$version.jar"
start_portal() {
  portal=$(docker run -d --network "$network" -v "$jar:/apollo.jar:ro" -p 127.0.0.1::8070 \
    -e SPRING_PROFILES_ACTIVE=github,auth,postgresql \
    -e SPRING_DATASOURCE_URL=jdbc:postgresql://database:5432/apolloportaldb \
    -e SPRING_DATASOURCE_USERNAME=postgres -e SPRING_SESSION_STORE_TYPE=jdbc \
    -e SPRING_SESSION_JDBC_INITIALIZE_SCHEMA=never -e DEV_META=http://127.0.0.1:1 \
    eclipse-temurin:17-jre java -DLOG_APPENDERS=CONSOLE -Xmx380m -jar /apollo.jar)
  port=$(docker port "$portal" 8070 | cut -d: -f2)
  for _ in $(seq 1 120); do
    if curl --connect-timeout 3 --max-time 10 -fsS "http://127.0.0.1:$port/health" 2>/dev/null | grep -q '"UP"'; then
      return
    fi
    if [[ $(docker inspect --format '{{.State.Running}}' "$portal") != true ]]; then
      break
    fi
    sleep 1
  done
  docker inspect --format 'Portal status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}' "$portal" >&2
  docker logs --tail 60 "$portal" >&2
  return 1
}

check_session() {
  curl --connect-timeout 3 --max-time 10 -fsS -b "$cookie" "http://127.0.0.1:$port/user" \
    | python -c 'import json,sys; assert json.load(sys.stdin)["userId"] == "apollo"'
}

# Keep the database and cookie across the handoff between Portal instances.
start_portal
cookie="$work/cookies"
source e2e/scripts/apollo-smoke-lib.sh
PORTAL_URL="http://127.0.0.1:$port" PORTAL_USERNAME=apollo PORTAL_PASSWORD=admin \
  apollo_portal_login "$cookie"
check_session
docker stop -t 5 "$portal" >/dev/null
docker rm "$portal" >/dev/null
portal=
start_portal
check_session
printf 'JDBC session survived replacement of the Portal instance\n'
