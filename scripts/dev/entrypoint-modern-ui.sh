#!/usr/bin/env bash
#
# Copyright 2026 Apollo Authors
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

PORTAL_URL="http://127.0.0.1:8070"
CONFIG_URL="http://127.0.0.1:8080"
ADMIN_URL="http://127.0.0.1:8090"

api_post() {
  local cookie_jar="$1" path="$2" body="$3"
  curl -fsS --max-time 8 -b "$cookie_jar" -H 'Content-Type: application/json' -X POST \
    "${PORTAL_URL}${path}" -d "$body" >/dev/null
}

api_put() {
  local cookie_jar="$1" path="$2" body="$3"
  curl -fsS --max-time 8 -b "$cookie_jar" -H 'Content-Type: application/json' -X PUT \
    "${PORTAL_URL}${path}" -d "$body" >/dev/null
}

wait_ns_ready() {
  local cookie_jar="$1" app_id="$2" cluster="$3" deadline="$4"
  while (( SECONDS < deadline )); do
    local code
    code="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' -b "$cookie_jar" \
      "${PORTAL_URL}/apps/${app_id}/envs/LOCAL/clusters/${cluster}/namespaces" 2>/dev/null || echo "000")"
    if [[ "$code" == "200" ]]; then
      return 0
    fi
    sleep 1
  done
  return 1
}

seed_showcase_data() {
  local cookie_jar="$1" deadline="$2" apps_json="$3"

  # Additional realistic showcase apps
  if [[ "$apps_json" != *'"appId":"payment-core"'* ]]; then
    api_post "$cookie_jar" "/apps" \
      '{"appId":"payment-core","name":"Payment Core Service","orgId":"TEST1","orgName":"样例部门1","ownerName":"apollo","admins":["apollo"]}' || true
    api_post "$cookie_jar" "/favorites" '{"userId":"apollo","appId":"payment-core"}' || true
    wait_ns_ready "$cookie_jar" "payment-core" "default" "$deadline" || true

    # Multiple clusters for sidebar showcase
    local c
    for c in canary-shanghai prod-us-west dr-backup; do
      api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters" \
        "{\"name\":\"${c}\",\"appId\":\"payment-core\"}" || true
    done

    # Release v1.0.0 items
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"payment.gateway.timeout.ms","value":"3000","comment":"Upstream acquirer read timeout (ms)"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"payment.retry.maxAttempts","value":"2","comment":"支付失败自动重试次数"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"payment.datasource.url","value":"jdbc:mysql://pay-db-primary.internal:3306/payment_core?useUnicode=true&characterEncoding=utf8&useSSL=true&serverTimezone=Asia/Shanghai&connectTimeout=3000&socketTimeout=10000","comment":"Primary payment ledger JDBC DSN"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"payment.routing.rules","value":"{\"CN\":{\"primary\":\"alipay\",\"fallback\":\"wechatpay\",\"weight\":80},\"US\":{\"primary\":\"stripe\",\"fallback\":\"adyen\",\"weight\":95}}","comment":"多区域支付渠道路由权重配置"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"feature/flags/3ds-v2","value":"true","comment":"Enable 3-D Secure v2 challenge flow"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"risk.control.emptyOverride","value":"","comment":"Optional manual override (empty by default)"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/releases" \
      '{"releaseTitle":"v1.0.0-initial-prod","releaseComment":"Initial payment-core production baseline"}' || true

    # Release v1.1.0 update
    api_put "$cookie_jar" "/openapi/v1/envs/LOCAL/apps/payment-core/clusters/default/namespaces/application/encodedItems/cGF5bWVudC5nYXRld2F5LnRpbWVvdXQubXM?createIfNotExists=true" \
      '{"key":"payment.gateway.timeout.ms","value":"4500","comment":"Increase timeout for cross-region settlement","dataChangeLastModifiedBy":"apollo"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"payment.circuitBreaker.errorRate","value":"0.15","comment":"熔断触发错误率阈值 (15%)"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/releases" \
      '{"releaseTitle":"v1.1.0-timeout-tuning","releaseComment":"Tune gateway timeout and add circuit breaker threshold"}' || true

    # Release v1.2.0 update
    api_put "$cookie_jar" "/openapi/v1/envs/LOCAL/apps/payment-core/clusters/default/namespaces/application/encodedItems/cGF5bWVudC5yZXRyeS5tYXhBdHRlbXB0cw?createIfNotExists=true" \
      '{"key":"payment.retry.maxAttempts","value":"3","comment":"支付失败自动重试次数提升至 3 次","dataChangeLastModifiedBy":"apollo"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/releases" \
      '{"releaseTitle":"v1.2.0-retry-policy","releaseComment":"Bump max retry attempts to 3 for idempotent charges"}' || true

    # Leave 2 realistic unpublished drafts (1 Modified + 1 New) for immediate Publish & Diff UX showcase
    api_put "$cookie_jar" "/openapi/v1/envs/LOCAL/apps/payment-core/clusters/default/namespaces/application/encodedItems/cGF5bWVudC5nYXRld2F5LnRpbWVvdXQubXM?createIfNotExists=true" \
      '{"key":"payment.gateway.timeout.ms","value":"5000","comment":"Raise timeout to 5s ahead of holiday peak","dataChangeLastModifiedBy":"apollo"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"payment.settlement.batchSize","value":"500","comment":"Pending draft: batch settlement size"}' || true

    # YAML namespace (published + draft edit)
    api_post "$cookie_jar" "/apps/payment-core/appnamespaces?appendNamespacePrefix=false" \
      '{"appId":"payment-core","name":"config","format":"yaml","isPublic":false,"comment":"Gateway and rate-limit YAML config"}' || true
    api_post "$cookie_jar" "/apps/payment-core/namespaces" \
      '[{"env":"LOCAL","namespace":{"appId":"payment-core","clusterName":"default","namespaceName":"config.yaml"}}]' || true
    api_put "$cookie_jar" "/openapi/v1/envs/LOCAL/apps/payment-core/clusters/default/namespaces/config.yaml/encodedItems/Y29udGVudA?createIfNotExists=true" \
      '{"key":"content","value":"server:\n  port: 8443\n  gracefulShutdown: 30s\nrateLimit:\n  enabled: true\n  requestsPerSecond: 1200\n  burst: 2400\ncircuitBreaker:\n  slidingWindowSize: 100\n  failureRateThreshold: 15\n","dataChangeCreatedBy":"apollo","dataChangeLastModifiedBy":"apollo"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/config.yaml/releases" \
      '{"releaseTitle":"v1.0.0-yaml-baseline","releaseComment":"Initial gateway YAML configuration"}' || true
    api_put "$cookie_jar" "/openapi/v1/envs/LOCAL/apps/payment-core/clusters/default/namespaces/config.yaml/encodedItems/Y29udGVudA?createIfNotExists=true" \
      '{"key":"content","value":"server:\n  port: 8443\n  gracefulShutdown: 30s\nrateLimit:\n  enabled: true\n  requestsPerSecond: 1800\n  burst: 3600\ncircuitBreaker:\n  slidingWindowSize: 100\n  failureRateThreshold: 12\n","dataChangeCreatedBy":"apollo","dataChangeLastModifiedBy":"apollo"}' || true

    # JSON namespace (published)
    api_post "$cookie_jar" "/apps/payment-core/appnamespaces?appendNamespacePrefix=false" \
      '{"appId":"payment-core","name":"feature-flags","format":"json","isPublic":false,"comment":"Dynamic feature toggles"}' || true
    api_post "$cookie_jar" "/apps/payment-core/namespaces" \
      '[{"env":"LOCAL","namespace":{"appId":"payment-core","clusterName":"default","namespaceName":"feature-flags.json"}}]' || true
    api_put "$cookie_jar" "/openapi/v1/envs/LOCAL/apps/payment-core/clusters/default/namespaces/feature-flags.json/encodedItems/Y29udGVudA?createIfNotExists=true" \
      '{"key":"content","value":"{\n  \"instantRefund\": true,\n  \"applePayRolloutPercent\": 75,\n  \"fraudModel\": \"v4-xgboost\",\n  \"supportedCurrencies\": [\"CNY\", \"USD\", \"EUR\", \"JPY\"]\n}\n","dataChangeCreatedBy":"apollo","dataChangeLastModifiedBy":"apollo"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/feature-flags.json/releases" \
      '{"releaseTitle":"v1.0.0-flags","releaseComment":"Initial feature flags release"}' || true

    # Public namespace (published) for Home Public Namespaces showcase
    api_post "$cookie_jar" "/apps/payment-core/appnamespaces?appendNamespacePrefix=true" \
      '{"appId":"payment-core","name":"shared-middleware","format":"properties","isPublic":true,"comment":"Shared Redis & Kafka defaults for TEST1 services"}' || true
    api_post "$cookie_jar" "/apps/payment-core/namespaces" \
      '[{"env":"LOCAL","namespace":{"appId":"payment-core","clusterName":"default","namespaceName":"TEST1.shared-middleware"}}]' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/TEST1.shared-middleware/item" \
      '{"key":"redis.pool.maxTotal","value":"128","comment":"Shared Redis connection pool size"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/TEST1.shared-middleware/item" \
      '{"key":"kafka.bootstrap.servers","value":"kafka-01.internal:9092,kafka-02.internal:9092","comment":"Shared Kafka cluster endpoints"}' || true
    api_post "$cookie_jar" "/apps/payment-core/envs/LOCAL/clusters/default/namespaces/TEST1.shared-middleware/releases" \
      '{"releaseTitle":"v1.0.0-shared","releaseComment":"Initial shared middleware defaults"}' || true
  fi

  if [[ "$apps_json" != *'"appId":"order-gateway"'* ]]; then
    api_post "$cookie_jar" "/apps" \
      '{"appId":"order-gateway","name":"Order API Gateway","orgId":"TEST1","orgName":"样例部门1","ownerName":"apollo","admins":["apollo"]}' || true
    api_post "$cookie_jar" "/favorites" '{"userId":"apollo","appId":"order-gateway"}' || true
    if wait_ns_ready "$cookie_jar" "order-gateway" "default" "$deadline"; then
      api_post "$cookie_jar" "/apps/order-gateway/envs/LOCAL/clusters/default/namespaces/application/item" \
        '{"key":"gateway.cors.allowedOrigins","value":"https://console.example.com,https://app.example.com","comment":"Allowed browser CORS origins"}' || true
      api_post "$cookie_jar" "/apps/order-gateway/envs/LOCAL/clusters/default/namespaces/application/releases" \
        '{"releaseTitle":"v1.0.0","releaseComment":"Initial order-gateway release"}' || true
    fi
  fi

  if [[ "$apps_json" != *'"appId":"search-ranking-service"'* ]]; then
    api_post "$cookie_jar" "/apps" \
      '{"appId":"search-ranking-service","name":"Search Ranking Engine","orgId":"TEST2","orgName":"样例部门2","ownerName":"apollo","admins":["apollo"]}' || true
    if wait_ns_ready "$cookie_jar" "search-ranking-service" "default" "$deadline"; then
      api_post "$cookie_jar" "/apps/search-ranking-service/envs/LOCAL/clusters/default/namespaces/application/item" \
        '{"key":"ranking.model.version","value":"ranker-v3.4","comment":"Active online recall/ranking model"}' || true
      api_post "$cookie_jar" "/apps/search-ranking-service/envs/LOCAL/clusters/default/namespaces/application/releases" \
        '{"releaseTitle":"v1.0.0","releaseComment":"Initial ranking config"}' || true
    fi
  fi

  if [[ "$apps_json" != *'"appId":"user-auth-center"'* ]]; then
    api_post "$cookie_jar" "/apps" \
      '{"appId":"user-auth-center","name":"Unified Identity & Auth","orgId":"TEST2","orgName":"样例部门2","ownerName":"apollo","admins":["apollo"]}' || true
    if wait_ns_ready "$cookie_jar" "user-auth-center" "default" "$deadline"; then
      api_post "$cookie_jar" "/apps/user-auth-center/envs/LOCAL/clusters/default/namespaces/application/item" \
        '{"key":"oauth.accessToken.ttlSeconds","value":"3600","comment":"Access token TTL in seconds"}' || true
      api_post "$cookie_jar" "/apps/user-auth-center/envs/LOCAL/clusters/default/namespaces/application/releases" \
        '{"releaseTitle":"v1.0.0","releaseComment":"Initial auth center config"}' || true
    fi
  fi

  echo "[seed] Showcase dataset ready (payment-core, order-gateway, search-ranking-service, user-auth-center)."
}

seed_sample_app() {
  local deadline=$((SECONDS + 180))
  local cookie_jar
  cookie_jar="$(mktemp /tmp/apollo-seed.XXXXXX)"
  trap 'rm -f "$cookie_jar"' RETURN

  echo "[seed] Waiting for Apollo Portal/Config/Admin & discovery readiness..."
  while (( SECONDS < deadline )); do
    if curl -fsS --max-time 3 "${PORTAL_URL}/health" >/dev/null 2>&1 \
      && curl -fsS --max-time 3 "${CONFIG_URL}/health" >/dev/null 2>&1 \
      && curl -fsS --max-time 3 "${ADMIN_URL}/health" >/dev/null 2>&1; then
      local admin_reg
      admin_reg="$(curl -fsS --max-time 3 "${CONFIG_URL}/services/admin" 2>/dev/null || true)"
      if [[ "$admin_reg" == *"apollo-adminservice"* ]]; then
        break
      fi
    fi
    sleep 2
  done

  if (( SECONDS >= deadline )); then
    echo "[seed] Timed out waiting for Apollo readiness; skipping SampleApp seed." >&2
    return 0
  fi

  local signin_html csrf_token apps_json
  signin_html="$(curl -fsS --max-time 5 -c "$cookie_jar" "${PORTAL_URL}/signin")"
  if [[ "$signin_html" =~ name=\"_csrf\"[[:space:]]+value=\"([^\"]+)\" ]]; then
    csrf_token="${BASH_REMATCH[1]}"
  else
    echo "[seed] Could not extract _csrf token from /signin; skipping SampleApp seed." >&2
    return 0
  fi

  curl -fsS --max-time 5 -b "$cookie_jar" -c "$cookie_jar" -X POST "${PORTAL_URL}/signin" \
    --data-urlencode "username=${PORTAL_USERNAME:-apollo}" \
    --data-urlencode "password=${PORTAL_PASSWORD:-admin}" \
    --data-urlencode "_csrf=${csrf_token}" >/dev/null

  # Wait until Portal's AdminServiceAddressLocator has discovered AdminService for LOCAL
  while (( SECONDS < deadline )); do
    local probe_code
    probe_code="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' -b "$cookie_jar" \
      "${PORTAL_URL}/apps/SampleApp/envs/LOCAL/clusters/default/namespaces" 2>/dev/null || echo "000")"
    if [[ "$probe_code" == "200" || "$probe_code" == "400" || "$probe_code" == "404" ]]; then
      break
    fi
    sleep 2
  done

  apps_json="$(curl -fsS --max-time 5 -b "$cookie_jar" "${PORTAL_URL}/apps" 2>/dev/null || true)"
  if [[ "$apps_json" != *'"appId":"SampleApp"'* ]]; then
    api_post "$cookie_jar" "/apps" \
      '{"appId":"SampleApp","name":"Sample App","orgId":"TEST1","orgName":"样例部门1","ownerName":"apollo","admins":["apollo"]}'
  fi

  wait_ns_ready "$cookie_jar" "SampleApp" "default" "$deadline"

  local cfg_code
  cfg_code="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' \
    "${CONFIG_URL}/configs/SampleApp/default/application" 2>/dev/null || echo "000")"
  if [[ "$cfg_code" != "200" ]]; then
    api_post "$cookie_jar" "/apps/SampleApp/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"timeout","value":"100","comment":"Default request timeout in ms"}'
    api_post "$cookie_jar" "/apps/SampleApp/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"batch","value":"200","comment":"Default batch size"}'
    api_post "$cookie_jar" "/apps/SampleApp/envs/LOCAL/clusters/default/namespaces/application/item" \
      '{"key":"feature.modernUi","value":"true","comment":"Enable Apollo Portal Modern UI preview"}'
    api_post "$cookie_jar" "/apps/SampleApp/envs/LOCAL/clusters/default/namespaces/application/releases" \
      '{"releaseTitle":"Initial SampleApp Release","releaseComment":"Seeded default configuration"}'
    echo "[seed] Seeded SampleApp (LOCAL/default/application) and published initial release."
  else
    echo "[seed] SampleApp release already published; skipping."
  fi

  if [[ "${SEED_SHOWCASE_DATA:-true}" == "true" ]]; then
    seed_showcase_data "$cookie_jar" "$deadline" "$apps_json"
  fi
}

java ${JAVA_OPTS:-} -jar /app/apollo-assembly.jar &
APP_PID=$!

trap 'kill -TERM "$APP_PID" 2>/dev/null || true; wait "$APP_PID" 2>/dev/null || true' TERM INT

if [[ "${SEED_SAMPLE_APP:-true}" == "true" ]]; then
  seed_sample_app &
fi

wait "$APP_PID"
