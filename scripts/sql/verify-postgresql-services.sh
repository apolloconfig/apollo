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
work=$(mktemp -d /tmp/apollo-pg-runtime.XXXXXX)
echo "$work"
pg=$(docker run -d --rm -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1::5432 postgres:17)
pids=()
cleanup() {
  if ((${#pids[@]})); then
    kill "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
  docker stop -t 1 "$pg" >/dev/null
}
trap cleanup EXIT
for _ in $(seq 1 30); do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done
port=$(docker port "$pg" 5432 | cut -d: -f2)
for db in apolloconfigdb apolloportaldb; do
  docker exec "$pg" createdb -U postgres "$db"
  docker exec -i "$pg" psql -Xq -1 -v ON_ERROR_STOP=1 -U postgres -d "$db" < "scripts/sql/profiles/postgresql-default/$db.sql"
done
docker exec -i "$pg" psql -U postgres -d apolloconfigdb -Xq -v ON_ERROR_STOP=1 <<'SQL'
UPDATE "ServerConfig" SET "Value" = 'true' WHERE "Key" = 'namespace.lock.switch';
SQL
read -r config_port admin_port portal_port < <(python -c 'import socket; ss=[socket.socket() for _ in range(3)]; [s.bind(("127.0.0.1",0)) for s in ss]; print(*(s.getsockname()[1] for s in ss))')
launch() {
  local service=$1 db=$2 profile=$3 http_port=$4
  SPRING_PROFILES_ACTIVE="$profile" SPRING_DATASOURCE_URL="jdbc:postgresql://127.0.0.1:$port/$db" \
    SPRING_DATASOURCE_USERNAME=postgres DEV_META="http://127.0.0.1:$config_port" \
    java -DLOG_APPENDERS=CONSOLE -Xmx450m -jar "apollo-$service/target/apollo-$service-$version.jar" \
    --server.address=127.0.0.1 --server.port="$http_port" --apollo.service.registry.uri="http://127.0.0.1:$http_port" > "$work/$service.log" 2>&1 &
  pids+=("$!")
}
wait_for_health() {
  local http=$1
  for _ in $(seq 1 120); do
    if curl --connect-timeout 3 --max-time 10 -fsS "http://127.0.0.1:$http/health" > "$work/health-$http.json" 2>/dev/null && grep -q '"UP"' "$work/health-$http.json"; then break; fi
    sleep 1
  done
  if ! grep -q '"UP"' "$work/health-$http.json"; then
    tail -n 50 "$work/"*.log >&2
    exit 1
  fi
  cat "$work/health-$http.json"
}
launch configservice apolloconfigdb github,database-discovery,postgresql "$config_port"
wait_for_health "$config_port"
launch adminservice apolloconfigdb github,database-discovery,postgresql "$admin_port"
wait_for_health "$admin_port"
for service in config admin; do
  instances="$work/discovery-$service.json"
  for _ in $(seq 1 30); do
    if curl --connect-timeout 3 --max-time 10 -fsS "http://127.0.0.1:$config_port/services/$service" > "$instances" \
        && python -c 'import json,sys; sys.exit(not json.load(sys.stdin))' < "$instances"; then
      break
    fi
    sleep 1
  done
  python -c 'import json,sys; data=json.load(sys.stdin); assert data; print(data)' < "$instances"
done
launch portal apolloportaldb github,auth,postgresql "$portal_port"
wait_for_health "$portal_port"
curl --connect-timeout 3 --max-time 10 -fsS -u apollo:admin "http://127.0.0.1:$portal_port/user" \
  | python -c 'import json,sys; assert json.load(sys.stdin)["userId"] == "apollo"'
admin="http://127.0.0.1:$admin_port"
config="http://127.0.0.1:$config_port"
app=postgresql-smoke
namespace="/apps/$app/clusters/default/namespaces/application"
curl --connect-timeout 3 --max-time 10 -fsS -H 'Content-Type: application/json' "$admin/apps" \
  -d '{"appId":"postgresql-smoke","name":"PostgreSQL smoke","orgId":"TEST","orgName":"Test","ownerName":"apollo","ownerEmail":"apollo@acme.com","dataChangeCreatedBy":"apollo"}'
item=$(curl --connect-timeout 3 --max-time 10 -fsS -H 'Content-Type: application/json' "$admin$namespace/items" \
  -d '{"key":"color","value":"blue","dataChangeCreatedBy":"apollo","dataChangeLastModifiedBy":"apollo"}' \
  | python -c 'import json,sys; print(json.load(sys.stdin)["id"])')
curl --connect-timeout 3 --max-time 10 -fsS -X POST "$admin$namespace/releases?name=smoke&operator=publisher"
curl --connect-timeout 3 --max-time 10 -fsS "$config/configs/$app/default/application" \
  | python -c 'import json,sys; assert json.load(sys.stdin)["configurations"]["color"] == "blue"'

curl --connect-timeout 3 --max-time 10 -fsS -X PUT -H 'Content-Type: application/json' "$admin$namespace/items/$item" \
  -d '{"key":"color","value":"green","dataChangeLastModifiedBy":"apollo"}'
poll_notifications() {
  curl --connect-timeout 3 --max-time "$2" -fsS --get "$config/notifications/v2" \
    --data-urlencode "appId=$app" --data-urlencode 'cluster=default' \
    --data-urlencode "notifications=[{\"namespaceName\":\"application\",\"notificationId\":$1}]"
}
read_notification_id() {
  python -c 'import json,sys; print(max(x["notificationId"] for x in json.load(sys.stdin) if x["namespaceName"] == "application"))'
}

# Use the ID visible to clients, and wait past ReleaseMessageScanner's 1s poll interval
# so a delayed broadcast of the initial release does not wake our pending long poll.
notification_id=$(poll_notifications -1 10 | read_notification_id)
poll_pid=
for _ in $(seq 1 5); do
  poll_notifications "$notification_id" 35 > "$work/notification.json" &
  candidate=$!
  pids+=("$candidate")
  sleep 2
  if kill -0 "$candidate" 2>/dev/null; then
    poll_pid=$candidate
    break
  fi
  wait "$candidate"
  next_id=$(read_notification_id < "$work/notification.json")
  if ((next_id < notification_id)); then
    printf 'Notification ID regressed before the second publication\n' >&2
    exit 1
  fi
  notification_id=$next_id
done
if [[ -z "$poll_pid" ]]; then
  printf 'Could not establish a pending notification request\n' >&2
  exit 1
fi
release=$(curl --connect-timeout 3 --max-time 10 -fsS -X POST "$admin$namespace/releases?name=smoke2&operator=publisher" \
  | python -c 'import json,sys; print(json.load(sys.stdin)["id"])')
check_color() {
  local expected=$1
  for _ in $(seq 1 30); do
    if curl --connect-timeout 3 --max-time 10 -fsS "$config/configs/$app/default/application" \
        | python -c 'import json,sys; sys.exit(json.load(sys.stdin)["configurations"]["color"] != sys.argv[1])' "$expected"; then
      return
    fi
    sleep 1
  done
  return 1
}
check_color green
wait "$poll_pid"
received_id=$(read_notification_id < "$work/notification.json")
((received_id > notification_id))
curl --connect-timeout 3 --max-time 10 -fsS -X PUT "$admin/releases/$release/rollback?operator=apollo"
check_color blue

branch=$(curl --connect-timeout 3 --max-time 10 -fsS -X POST "$admin$namespace/branches?operator=apollo" \
  | python -c 'import json,sys; print(json.load(sys.stdin)["clusterName"])')
curl --connect-timeout 3 --max-time 10 -fsS -H 'Content-Type: application/json' \
  "$admin/apps/$app/clusters/$branch/namespaces/application/items" \
  -d '{"key":"color","value":"gray","dataChangeCreatedBy":"apollo","dataChangeLastModifiedBy":"apollo"}'
curl --connect-timeout 3 --max-time 10 -fsS -X PUT -H 'Content-Type: application/json' "$admin$namespace/branches/$branch/rules" \
  -d '{"ruleItems":[{"clientAppId":"postgresql-smoke","clientIpList":["192.0.2.7"]}],"dataChangeCreatedBy":"apollo","dataChangeLastModifiedBy":"apollo"}'
curl --connect-timeout 3 --max-time 10 -fsS -X POST "$admin/apps/$app/clusters/$branch/namespaces/application/releases?name=gray&operator=publisher"
for _ in $(seq 1 30); do
  if curl --connect-timeout 3 --max-time 10 -fsS "$config/configs/$app/default/application?ip=192.0.2.7" \
      | python -c 'import json,sys; sys.exit(json.load(sys.stdin)["configurations"]["color"] != "gray")'; then
    break
  fi
  sleep 1
done
curl --connect-timeout 3 --max-time 10 -fsS "$config/configs/$app/default/application?ip=192.0.2.7" \
  | python -c 'import json,sys; assert json.load(sys.stdin)["configurations"]["color"] == "gray"'
check_color blue
curl --connect-timeout 3 --max-time 10 -fsS -X DELETE "$admin$namespace/branches/$branch?operator=apollo"

# The first write acquires the namespace lock. A concurrent writer must be rejected.
lock_app=postgresql-lock-smoke
curl --connect-timeout 3 --max-time 10 -fsS -H 'Content-Type: application/json' "$admin/apps" \
  -d '{"appId":"postgresql-lock-smoke","name":"Lock smoke","orgId":"TEST","orgName":"Test","ownerName":"apollo","ownerEmail":"apollo@acme.com","dataChangeCreatedBy":"apollo"}'
lock_items="$admin/apps/$lock_app/clusters/default/namespaces/application/items"
lock_write() {
  local user=$1
  curl --connect-timeout 3 --max-time 10 -sS -o "$work/lock-$user.json" -w '%{http_code}' -H 'Content-Type: application/json' "$lock_items" \
    -d "{\"key\":\"$user\",\"value\":\"test\",\"dataChangeCreatedBy\":\"$user\",\"dataChangeLastModifiedBy\":\"$user\"}" \
    > "$work/lock-$user.status"
}
lock_write apollo &
first_writer=$!
lock_write second &
second_writer=$!
wait "$first_writer" "$second_writer"
python -c 'import pathlib,sys; p=pathlib.Path(sys.argv[1]); statuses=sorted(int(x.read_text()) for x in p.glob("lock-*.status")); assert len(statuses)==2 and 200 <= statuses[0] < 300 and 400 <= statuses[1] < 500, statuses' "$work"
