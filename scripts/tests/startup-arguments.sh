#!/bin/bash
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
# Exercise the real launch commands without a JVM, server, or network request.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
temporary=$(mktemp -d)
trap 'rm -rf "$temporary"' EXIT
mkdir -p "$temporary/bin" "$temporary/jdk/bin"

cat > "$temporary/jdk/bin/java" <<'JAVA'
#!/bin/bash
if [[ "$1" == "-version" ]]; then
    printf 'openjdk version "%s.0.1"\n' "$TEST_JAVA_VERSION" >&2
    exit 0
fi
printf '%s\0' "$@" > "$TEST_ARGUMENTS.tmp"
mv "$TEST_ARGUMENTS.tmp" "$TEST_ARGUMENTS"
JAVA

# Model the connection and the health response independently.
cat > "$temporary/bin/curl" <<'CURL'
#!/bin/bash
for arg in "$@"; do
    if [[ "$arg" == "--head" ]]; then
        [[ -n "$TEST_OCCUPIED" ]] && printf '127.0.0.1'
        exit "${TEST_CURL_RC:-0}"
    fi
done
printf '{"status":"%s"}\n' "${TEST_HEALTH:-UP}"
CURL
cat > "$temporary/bin/ss" <<'SS'
#!/bin/bash
pid=$TEST_LISTENER
if [[ -z "$pid" && -f "$APP_NAME/$APP_NAME.pid" ]]; then
    read -r pid < "$APP_NAME/$APP_NAME.pid"
fi
[[ -n "$pid" ]] && printf 'LISTEN users:(("java",pid=%s,fd=3))\n' "$pid"
SS
cat > "$temporary/bin/lsof" <<'LSOF'
#!/bin/bash
exit 1
LSOF
cat > "$temporary/bin/ps" <<'PS'
#!/bin/bash
printf 'java -Dserver.port=%s -jar %s-3.2.0.jar\n' "${TEST_PORT:-$SERVER_PORT}" "${TEST_JAR:-$TEST_SERVICE}"
PS
cat > "$temporary/bin/sleep" <<'SLEEP'
#!/bin/bash
# Wait for the Java stub's atomic snapshot without depending on launch timing.
for ((attempt = 0; attempt < 100; attempt++)); do
    [[ -f "$TEST_ARGUMENTS" ]] && exit 0
    /bin/sleep 0.05
done
exit 1
SLEEP
chmod +x "$temporary/jdk/bin/java" "$temporary/bin/"*

assert_argument() {
    local expected="$1" count=0 argument
    while IFS= read -r -d '' argument; do
        if [[ "$argument" == "$expected" ]]; then
            count=$((count + 1))
        fi
    done < "$TEST_ARGUMENTS"
    if [[ "$count" != "1" ]]; then
        printf 'Expected exactly one argument <%s>, found %s\n' "$expected" "$count" >&2
        tr '\0' '\n' < "$TEST_ARGUMENTS" >&2
        return 1
    fi
}

assert_startup() {
    local expected_rc=$1 expected_message=$2 expected_launch=${3:-no} rc=0 launched=no
    rm -f "$TEST_ARGUMENTS"
    PATH="$temporary/bin:$PATH" JAVA_HOME="$temporary/jdk" LOG_DIR="$temporary/logs" \
        APOLLO_RUN_MODE=background bash "$distribution/scripts/startup.sh" > "$temporary/startup.log" 2>&1 || rc=$?
    [[ -e "$TEST_ARGUMENTS" ]] && launched=yes
    if [[ $rc != "$expected_rc" || $launched != "$expected_launch" ]] ||
        ! grep -Fq "$expected_message" "$temporary/startup.log"; then
        printf 'Expected rc=%s, launch=%s and <%s>, got rc=%s, launch=%s\n' \
            "$expected_rc" "$expected_launch" "$expected_message" "$rc" "$launched" >&2
        cat "$temporary/startup.log" >&2
        return 1
    fi
    port_cases=$((port_cases + 1))
}

export SERVER_PORT=1808
port_cases=0
cases=0
for service in apollo-adminservice apollo-configservice apollo-portal; do
    distribution="$temporary/$service"
    mkdir -p "$distribution/scripts"
    # Keep the test usable in a Windows checkout with CRLF conversion enabled.
    sed $'s/\r$//' "$root/$service/src/main/scripts/startup.sh" > "$distribution/scripts/startup.sh"
    for mode in Docker background; do
        for version in 8 9 10 11 17; do
            for directory_name in logs 'log directory'; do
                for log_name in app.log 'my app.log' 'my [app] *.log'; do
                    log_directory="$temporary/$directory_name"
                    application_log="$temporary/$log_name"
                    export TEST_ARGUMENTS="$temporary/arguments"
                    export TEST_SERVICE="$service"
                    export TEST_JAVA_VERSION="$version"
                    rm -f "$TEST_ARGUMENTS"
                    PATH="$temporary/bin:$PATH" JAVA_HOME="$temporary/jdk" \
                        LOG_DIR="$log_directory" APP_LOG="$application_log" \
                        CONSOLE_LOG="$temporary/console.log" APOLLO_RUN_MODE="$mode" \
                        JAVA_OPTS='-Xms64m -Xmx128m -Dcustom.option=preserved' \
                        bash "$distribution/scripts/startup.sh" > "$temporary/startup.log" 2>&1
                    assert_argument "-Dlogging.file.name=$application_log"
                    assert_argument "-XX:HeapDumpPath=$log_directory/HeapDumpOnOutOfMemoryError/"
                    if [[ "$version" == "8" ]]; then
                        assert_argument "-Xloggc:$log_directory/$service.gc.log"
                    else
                        assert_argument "-Xlog:gc*:$log_directory/$service.gc.log:time,level,tags"
                    fi
                    assert_argument '-Xms64m'
                    assert_argument '-Xmx128m'
                    assert_argument '-Dcustom.option=preserved'
                    assert_argument '-jar'
                    assert_argument "$service.jar"
                    cases=$((cases + 1))
                done
            done
        done
    done

    # An unrelated listener may serve the very same UP response as Apollo.
    pid_file="$distribution/$service/$service.pid"
    echo 123 > "$pid_file"
    export TEST_OCCUPIED=1
    conflict="Port $SERVER_PORT is already in use"
    TEST_LISTENER=456 TEST_JAR=other assert_startup 1 "$conflict (pid 456)"
    TEST_PORT=18080 assert_startup 1 "$conflict"
    TEST_HEALTH=DOWN assert_startup 1 "$conflict"
    TEST_HEALTH=BACKUP assert_startup 1 "$conflict"
    assert_startup 0 "is running already with port $SERVER_PORT, pid 123"
    [[ $(cat "$pid_file") == 123 ]]

    echo stale > "$pid_file"
    assert_startup 1 "$conflict"
    rm "$pid_file"
    # curl can time out after connecting to a non-HTTP listener.
    TEST_CURL_RC=28 assert_startup 1 "$conflict"
    assert_startup 1 "$conflict"
    TEST_LISTENER=456 assert_startup 0 "is running already with port $SERVER_PORT, pid 456"
    unset TEST_OCCUPIED

    # The port can also be taken between the initial check and the health probe.
    TEST_LISTENER=99999999 assert_startup 1 "Cannot verify" yes
done
printf 'Passed %s startup argument cases and %s port checks\n' "$cases" "$port_cases"
