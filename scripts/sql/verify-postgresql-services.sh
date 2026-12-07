#!/usr/bin/env bash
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
launch configservice apolloconfigdb github,database-discovery,postgresql "$config_port"
launch adminservice apolloconfigdb github,database-discovery,postgresql "$admin_port"
launch portal apolloportaldb github,auth,postgresql "$portal_port"
for http in "$config_port" "$admin_port" "$portal_port"; do
  for _ in $(seq 1 120); do
    if curl -fsS "http://127.0.0.1:$http/health" > "$work/health-$http.json" 2>/dev/null; then break; fi
    sleep 1
  done
  if ! rg -q '"UP"' "$work/health-$http.json"; then
    tail -n 50 "$work/"*.log >&2
    exit 1
  fi
  cat "$work/health-$http.json"
done
for service in config admin; do
  instances="$work/discovery-$service.json"
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$config_port/services/$service" > "$instances" \
        && python -c 'import json,sys; sys.exit(not json.load(sys.stdin))' < "$instances"; then
      break
    fi
    sleep 1
  done
  python -c 'import json,sys; data=json.load(sys.stdin); assert data; print(data)' < "$instances"
done
curl -fsS -u apollo:admin "http://127.0.0.1:$portal_port/user" \
  | python -c 'import json,sys; assert json.load(sys.stdin)["userId"] == "apollo"'
admin="http://127.0.0.1:$admin_port"
config="http://127.0.0.1:$config_port"
app=postgresql-smoke
namespace="/apps/$app/clusters/default/namespaces/application"
curl -fsS -H 'Content-Type: application/json' "$admin/apps" \
  -d '{"appId":"postgresql-smoke","name":"PostgreSQL smoke","orgId":"TEST","orgName":"Test","ownerName":"apollo","ownerEmail":"apollo@acme.com","dataChangeCreatedBy":"apollo"}'
item=$(curl -fsS -H 'Content-Type: application/json' "$admin$namespace/items" \
  -d '{"key":"color","value":"blue","dataChangeCreatedBy":"apollo","dataChangeLastModifiedBy":"apollo"}' \
  | python -c 'import json,sys; print(json.load(sys.stdin)["id"])')
curl -fsS -X POST "$admin$namespace/releases?name=smoke&operator=publisher"
curl -fsS "$config/configs/$app/default/application" \
  | python -c 'import json,sys; assert json.load(sys.stdin)["configurations"]["color"] == "blue"'

curl -fsS -X PUT -H 'Content-Type: application/json' "$admin$namespace/items/$item" \
  -d '{"key":"color","value":"green","dataChangeLastModifiedBy":"apollo"}'
for _ in $(seq 1 20); do
  notification_id=$(docker exec "$pg" psql -U postgres -d apolloconfigdb -XAt \
    -c 'SELECT COALESCE(MAX("Id"), 0) FROM "ReleaseMessage"')
  if ((notification_id > 0)); then break; fi
  sleep 1
done
((notification_id > 0))
curl -fsS --max-time 35 --get "$config/notifications/v2" \
  --data-urlencode "appId=$app" --data-urlencode 'cluster=default' \
  --data-urlencode "notifications=[{\"namespaceName\":\"application\",\"notificationId\":$notification_id}]" \
  > "$work/notification.json" &
poll_pid=$!
pids+=("$poll_pid")
sleep 1
kill -0 "$poll_pid"
release=$(curl -fsS -X POST "$admin$namespace/releases?name=smoke2&operator=publisher" \
  | python -c 'import json,sys; print(json.load(sys.stdin)["id"])')
check_color() {
  local expected=$1
  for _ in $(seq 1 30); do
    if curl -fsS "$config/configs/$app/default/application" \
        | python -c 'import json,sys; sys.exit(json.load(sys.stdin)["configurations"]["color"] != sys.argv[1])' "$expected"; then
      return
    fi
    sleep 1
  done
  return 1
}
check_color green
wait "$poll_pid"
python -c 'import json,sys; assert any(x["namespaceName"] == "application" and x["notificationId"] > int(sys.argv[1]) for x in json.load(sys.stdin))' \
  "$notification_id" < "$work/notification.json"
curl -fsS -X PUT "$admin/releases/$release/rollback?operator=apollo"
check_color blue

branch=$(curl -fsS -X POST "$admin$namespace/branches?operator=apollo" \
  | python -c 'import json,sys; print(json.load(sys.stdin)["clusterName"])')
curl -fsS -H 'Content-Type: application/json' \
  "$admin/apps/$app/clusters/$branch/namespaces/application/items" \
  -d '{"key":"color","value":"gray","dataChangeCreatedBy":"apollo","dataChangeLastModifiedBy":"apollo"}'
curl -fsS -X PUT -H 'Content-Type: application/json' "$admin$namespace/branches/$branch/rules" \
  -d '{"ruleItems":[{"clientAppId":"postgresql-smoke","clientIpList":["192.0.2.7"]}],"dataChangeCreatedBy":"apollo","dataChangeLastModifiedBy":"apollo"}'
curl -fsS -X POST "$admin/apps/$app/clusters/$branch/namespaces/application/releases?name=gray&operator=publisher"
for _ in $(seq 1 30); do
  if curl -fsS "$config/configs/$app/default/application?ip=192.0.2.7" \
      | python -c 'import json,sys; sys.exit(json.load(sys.stdin)["configurations"]["color"] != "gray")'; then
    break
  fi
  sleep 1
done
curl -fsS "$config/configs/$app/default/application?ip=192.0.2.7" \
  | python -c 'import json,sys; assert json.load(sys.stdin)["configurations"]["color"] == "gray"'
check_color blue
curl -fsS -X DELETE "$admin$namespace/branches/$branch?operator=apollo"

# The first write acquires the namespace lock. A concurrent writer must be rejected.
lock_app=postgresql-lock-smoke
curl -fsS -H 'Content-Type: application/json' "$admin/apps" \
  -d '{"appId":"postgresql-lock-smoke","name":"Lock smoke","orgId":"TEST","orgName":"Test","ownerName":"apollo","ownerEmail":"apollo@acme.com","dataChangeCreatedBy":"apollo"}'
lock_items="$admin/apps/$lock_app/clusters/default/namespaces/application/items"
lock_write() {
  local user=$1
  curl -sS -o "$work/lock-$user.json" -w '%{http_code}' -H 'Content-Type: application/json' "$lock_items" \
    -d "{\"key\":\"$user\",\"value\":\"test\",\"dataChangeCreatedBy\":\"$user\",\"dataChangeLastModifiedBy\":\"$user\"}" \
    > "$work/lock-$user.status"
}
lock_write apollo &
first_writer=$!
lock_write second &
second_writer=$!
wait "$first_writer" "$second_writer"
python -c 'import pathlib,sys; p=pathlib.Path(sys.argv[1]); statuses=sorted(int(x.read_text()) for x in p.glob("lock-*.status")); assert len(statuses)==2 and 200 <= statuses[0] < 300 and 400 <= statuses[1] < 500, statuses' "$work"
