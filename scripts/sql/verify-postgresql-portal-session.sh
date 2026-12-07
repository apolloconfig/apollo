#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
version=${1:-3.2.0-SNAPSHOT}
work=$(mktemp -d /tmp/apollo-pg-session.XXXXXX)
network=$(docker network create "apollo-pg-session-$$")
containers=()
cleanup() {
  if ((${#containers[@]})); then
    docker stop -t 1 "${containers[@]}" >/dev/null || true
  fi
  docker network rm "$network" >/dev/null
}
trap cleanup EXIT

pg=$(docker run --rm -d --network "$network" --network-alias database \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17)
containers+=("$pg")
for _ in $(seq 1 60); do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done
docker exec "$pg" createdb -U postgres apolloportaldb
docker exec -i "$pg" psql -U postgres -d apolloportaldb -Xq -1 -v ON_ERROR_STOP=1 \
  < scripts/sql/profiles/postgresql-default/apolloportaldb.sql
jar="$PWD/apollo-portal/target/apollo-portal-$version.jar"
ports=()
for _ in 1 2; do
  portal=$(docker run -d --rm --network "$network" -v "$jar:/apollo.jar:ro" -p 127.0.0.1::8070 \
    -e SPRING_PROFILES_ACTIVE=github,auth,postgresql \
    -e SPRING_DATASOURCE_URL=jdbc:postgresql://database:5432/apolloportaldb \
    -e SPRING_DATASOURCE_USERNAME=postgres -e SPRING_SESSION_STORE_TYPE=jdbc \
    -e SPRING_SESSION_JDBC_INITIALIZE_SCHEMA=never -e DEV_META=http://127.0.0.1:1 \
    eclipse-temurin:17-jre java -DLOG_APPENDERS=CONSOLE -Xmx380m -jar /apollo.jar)
  containers+=("$portal")
  ports+=("$(docker port "$portal" 8070 | cut -d: -f2)")
done
for port in "${ports[@]}"; do
  ready=false
  for _ in $(seq 1 120); do
    if curl -fsS "http://127.0.0.1:$port/health" 2>/dev/null | rg -q '"UP"'; then
      ready=true
      break
    fi
    sleep 1
  done
  if [[ "$ready" != true ]]; then
    for portal in "${containers[@]:1}"; do docker logs "$portal" 2>&1 | tail -35; done
    exit 1
  fi
done
cookie="$work/cookies"
curl -fsS -c "$cookie" -d 'username=apollo&password=admin' \
  "http://127.0.0.1:${ports[0]}/signin" -o /dev/null
for port in "${ports[@]}"; do
  curl -fsS -b "$cookie" "http://127.0.0.1:$port/user" \
    | python -c 'import json,sys; assert json.load(sys.stdin)["userId"] == "apollo"'
done
printf 'JDBC session accepted by both Portal instances\n'
