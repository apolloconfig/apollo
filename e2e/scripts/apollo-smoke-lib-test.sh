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
source "$(dirname "$0")/apollo-smoke-lib.sh"

PORTAL_URL="http://localhost/apollo"
PORTAL_USERNAME="test-user"
PORTAL_PASSWORD="test-password"
cookie_jar="$(mktemp "${TMPDIR:-/tmp}/portal-login.XXXXXXXX")"
trap 'rm -f "$cookie_jar"' EXIT

# Simulate the session issued with the form and rotated on successful authentication.
apollo_curl() {
  local args=" $* "
  [[ "$args" == *" $PORTAL_URL/signin "* && "$args" == *" -c $cookie_jar "* ]] || return 1
  if [[ "$args" == *" --data-urlencode "* ]]; then
    [[ "$args" == *" -b $cookie_jar "* && "$(cat "$cookie_jar")" == "pre-login" ]] || return 1
    echo "submitted" > "$cookie_jar"
    [[ "$args" == *" --data-urlencode username=$PORTAL_USERNAME "* ]] || return 1
    [[ "$args" == *" --data-urlencode password=$PORTAL_PASSWORD "* ]] || return 1
    [[ "$args" == *" --data-urlencode _csrf=test-token_42== "* ]] || return 1
    echo "authenticated" > "$cookie_jar"
  else
    echo "pre-login" > "$cookie_jar"
    echo "$form_html"
  fi
}

form_html='<form><input type="hidden" name="_csrf" value="test-token_42=="></form>'
apollo_portal_login "$cookie_jar"
[[ "$(cat "$cookie_jar")" == "authenticated" ]]

for form_html in '<form></form>' '<input type="hidden" name="_csrf" value="">'; do
  if apollo_portal_login "$cookie_jar"; then
    echo "Login unexpectedly succeeded without a CSRF token" >&2
    exit 1
  fi
  [[ "$(cat "$cookie_jar")" == "pre-login" ]]
done
