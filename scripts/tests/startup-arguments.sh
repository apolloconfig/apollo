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
echo "$$" >> "$TEST_ARGUMENTS.launches"
printf '%s\0' "$@" > "$TEST_ARGUMENTS.tmp"
mv "$TEST_ARGUMENTS.tmp" "$TEST_ARGUMENTS"
JAVA

# Model the connection and the health response independently.
cat > "$temporary/bin/curl" <<'CURL'
#!/bin/bash
address=${TEST_ADDRESS:-127.0.0.1}
for arg in "$@"; do
    if [[ "$arg" == "--head" ]]; then
        if [[ -n "$TEST_OCCUPIED" || ( -f "$TEST_ARGUMENTS" && ! -f "$TEST_ARGUMENTS.pause" ) ]]; then
            printf '%s' "$address"
        fi
        exit "${TEST_CURL_RC:-0}"
    fi
done
touch "$TEST_ARGUMENTS.health"
printf '{"status":"%s"}\n%s' "${TEST_HEALTH:-UP}" "${TEST_HEALTH_ADDRESS:-$address}"
CURL
cat > "$temporary/bin/ss" <<'SS'
#!/bin/bash
[[ -n "$TEST_TOOL" ]] && exit 1
pid=$TEST_LISTENER
if [[ -z "$pid" && -f "$APP_NAME/$APP_NAME.pid" ]]; then
    read -r pid < "$APP_NAME/$APP_NAME.pid"
fi
if [[ -n "$TEST_REPLACEMENT" && -f "$TEST_ARGUMENTS.health" ]]; then
    pid=$TEST_REPLACEMENT
fi
if [[ -n "$pid" ]]; then
    printf 'LISTEN 0 128 %s:%s *:* users:(("java",pid=%s,fd=3))\n' "${TEST_BIND:-127.0.0.1}" "$SERVER_PORT" "$pid"
fi
if [[ -n "$TEST_OTHER" ]]; then
    printf 'LISTEN 0 128 127.0.0.2:%s *:* users:(("other",pid=%s,fd=4))\n' "$SERVER_PORT" "$TEST_OTHER"
fi
SS
cat > "$temporary/bin/lsof" <<'LSOF'
#!/bin/bash
[[ "$TEST_TOOL" == lsof ]] || exit 1
printf 'p123\nf3\ntIPv4\nn%s:%s\np456\nf4\ntIPv4\nn127.0.0.2:%s\n' "${TEST_BIND:-127.0.0.1}" "$SERVER_PORT" "$SERVER_PORT"
printf 'p789\nf5\ntIPv6\nn*:%s\n' "$SERVER_PORT"
LSOF
cat > "$temporary/bin/ps" <<'PS'
#!/bin/bash
printf 'java -Dserver.port=%s -jar %s-3.2.0.jar\n' "${TEST_PORT:-$SERVER_PORT}" "${TEST_JAR:-$TEST_SERVICE}"
PS
cat > "$temporary/bin/sleep" <<'SLEEP'
#!/bin/bash
# Wait for the Java stub's atomic snapshot without depending on launch timing.
for ((attempt = 0; attempt < 100; attempt++)); do
    [[ -f "$TEST_ARGUMENTS" && ( -z "$TEST_PAUSE" || ! -f "$TEST_ARGUMENTS.pause" ) ]] && exit 0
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

run_startup() {
    PATH="$temporary/bin:$PATH" JAVA_HOME="$temporary/jdk" LOG_DIR="$temporary/logs" \
        APOLLO_RUN_MODE=background bash "$distribution/scripts/startup.sh"
}

assert_startup() {
    local expected_rc=$1 expected_message=$2 expected_launch=${3:-no} rc=0 launched=no
    rm -f "$TEST_ARGUMENTS" "$TEST_ARGUMENTS.health"
    run_startup > "$temporary/startup.log" 2>&1 || rc=$?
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

# Pause the first launch after it has saved its PID but before it binds.
# The second invocation must leave the first JVM and its PID file alone.
assert_overlapping_starts() {
    local first pid rc=0
    rm -f "$TEST_ARGUMENTS" "$TEST_ARGUMENTS.launches" "$pid_file"
    touch "$TEST_ARGUMENTS.pause"
    TEST_PAUSE=1 run_startup > "$temporary/first.log" 2>&1 &
    first=$!
    for ((attempt = 0; attempt < 100; attempt++)); do
        [[ -s "$pid_file" && -f "$TEST_ARGUMENTS" ]] && break
        /bin/sleep 0.05
    done
    [[ -s "$pid_file" && -f "$TEST_ARGUMENTS" ]]
    read -r pid < "$pid_file"
    run_startup > "$temporary/second.log" 2>&1 || rc=$?
    rm "$TEST_ARGUMENTS.pause"
    wait "$first"
    [[ $rc == 1 && $(cat "$pid_file") == "$pid" ]]
    [[ $(wc -l < "$TEST_ARGUMENTS.launches") -eq 1 ]]
    grep -Fq "startup already in progress" "$temporary/second.log"
    grep -Fq "Server started" "$temporary/first.log"
    port_cases=$((port_cases + 1))
}

# Exercise the Linux fallback without relying on sockets on the test host.
assert_proc_listeners() {
    local net="$distribution/test-proc/net" port
    local script="$distribution/scripts/startup.sh"
    local TEST_OCCUPIED=1 TEST_TOOL=proc
    export TEST_OCCUPIED TEST_TOOL
    sed 's|/proc/|test-proc/|g' "$script" > "$script.tmp"
    mv "$script.tmp" "$script"
    mkdir -p "$net" "$distribution/test-proc/123/fd"
    ln -s 'socket:[77]' "$distribution/test-proc/123/fd/3"
    echo 123 > "$pid_file"
    printf -v port '%04X' "$SERVER_PORT"

    # The recorded PID owns 127.0.0.1 but not 127.0.0.2.
    echo "0: 0100007F:$port 0:0 0A 0 0 0 0 0 77" > "$net/tcp"
    echo "1: 0200007F:$port 0:0 0A 0 0 0 0 0 88" >> "$net/tcp"
    assert_startup 0 "$running"
    TEST_ADDRESS=127.0.0.2 assert_startup 1 "$conflict"

    # A wildcard in the other address family must not override this one.
    echo "0: 00000000:$port 0:0 0A 0 0 0 0 0 88" > "$net/tcp"
    echo "0: 00000000000000000000000000000000:$port 0:0 0A 0 0 0 0 0 77" > "$net/tcp6"
    TEST_ADDRESS=::1 assert_startup 0 "$running"
    assert_startup 1 "$conflict"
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

    # Only the listener at the address actually reached by curl counts.
    running="is running already with port $SERVER_PORT, pid 123"
    TEST_OTHER=456 assert_startup 0 "$running"
    TEST_BIND=0.0.0.0 assert_startup 0 "$running"
    TEST_ADDRESS=::1 TEST_BIND='[::1]' TEST_OTHER=456 assert_startup 0 "$running"
    TEST_ADDRESS=::1 TEST_BIND='[::]' assert_startup 0 "$running"
    TEST_TOOL=lsof assert_startup 0 "$running"
    TEST_TOOL=lsof TEST_BIND='*' assert_startup 0 "$running"
    TEST_TOOL=lsof TEST_ADDRESS=::1 TEST_BIND='*' assert_startup 0 "pid 789"
    TEST_BIND='[::ffff:127.0.0.1]' assert_startup 0 "$running"
    TEST_BIND=127.0.0.2 assert_startup 1 "$conflict"
    TEST_HEALTH_ADDRESS=::1 assert_startup 1 "$conflict"
    TEST_REPLACEMENT=456 assert_startup 1 "$conflict"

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
    TEST_OTHER=456 assert_startup 0 "Server started" yes
    TEST_REPLACEMENT=456 assert_startup 1 "Cannot verify" yes
    assert_overlapping_starts
    if [[ $(uname) == Linux ]]; then
        assert_proc_listeners
    fi
done
printf 'Passed %s startup argument cases and %s port checks\n' "$cases" "$port_cases"
