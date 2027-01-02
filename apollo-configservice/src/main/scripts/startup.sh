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
SERVICE_NAME=apollo-configservice
## Adjust the directory for application, GC, and console logs if necessary
LOG_DIR=${LOG_DIR:=/opt/logs}
## Adjust application log path if necessary
APP_LOG=${APP_LOG:=$LOG_DIR/$SERVICE_NAME.log}
## Adjust background console log path if necessary
CONSOLE_LOG=${CONSOLE_LOG:=$LOG_DIR/$SERVICE_NAME.console.log}
## Adjust application log appenders (FILE, CONSOLE, or FILE,CONSOLE) if necessary
if [[ "$APOLLO_RUN_MODE" == "Docker" ]]; then
    export LOG_APPENDERS="${LOG_APPENDERS:-FILE,CONSOLE}"
else
    export LOG_APPENDERS="${LOG_APPENDERS:-FILE}"
fi
## Adjust server port if necessary
SERVER_PORT=${SERVER_PORT:=8080}
## Adjust context path if necessary
CONTEXT_PATH=${CONTEXT_PATH:=/}

## Create log directory if not existed because JDK 8+ won't do that
mkdir -p "$LOG_DIR" || exit 1
# Create directory of -XX:HeapDumpPath
mkdir -p "$LOG_DIR/HeapDumpOnOutOfMemoryError/" || exit 1

## Adjust memory settings if necessary
#export JAVA_OPTS="-Xms6144m -Xmx6144m -Xss256k -XX:MetaspaceSize=128m -XX:MaxMetaspaceSize=384m -XX:NewSize=4096m -XX:MaxNewSize=4096m -XX:SurvivorRatio=8"

## Only uncomment the following when you are using server jvm
#export JAVA_OPTS="$JAVA_OPTS -server -XX:-ReduceInitialCardMarks"

########### The following is the same for configservice, adminservice, portal ###########
export JAVA_OPTS="$JAVA_OPTS -XX:ParallelGCThreads=4 -XX:MaxTenuringThreshold=9 -XX:+DisableExplicitGC -XX:SoftRefLRUPolicyMSPerMB=0 -XX:+ExplicitGCInvokesConcurrent -XX:+HeapDumpOnOutOfMemoryError -XX:-OmitStackTraceInFastThrow -Duser.timezone=Asia/Shanghai -Dclient.encoding.override=UTF-8 -Dfile.encoding=UTF-8 -Djava.security.egd=file:/dev/./urandom"
# DS_URL, DS_USERNAME, DS_PASSWORD are deprecated, please use SPRING_DATASOURCE_URL, SPRING_DATASOURCE_USERNAME, SPRING_DATASOURCE_PASSWORD instead
# DataSource URL USERNAME PASSWORD
if [ "$DS_URL"x != x ]
then
    export SPRING_DATASOURCE_URL=$DS_URL
    export SPRING_DATASOURCE_USERNAME=$DS_USERNAME
    export SPRING_DATASOURCE_PASSWORD=$DS_PASSWORD
fi
export JAVA_OPTS="$JAVA_OPTS -Dserver.port=$SERVER_PORT"
# Keep generated log paths as separate arguments, even when they contain spaces.
JVM_LOG_OPTS=("-Dlogging.file.name=$APP_LOG" "-XX:HeapDumpPath=$LOG_DIR/HeapDumpOnOutOfMemoryError/")
export APP_NAME=$SERVICE_NAME

PATH_TO_JAR=$SERVICE_NAME".jar"
CONTEXT_PATH=$(echo "$CONTEXT_PATH" | sed 's/^\/*//; s/\/*$//')
SERVER_URL="http://localhost:${SERVER_PORT}${CONTEXT_PATH:+/$CONTEXT_PATH}"
PID_FILE="$APP_NAME/$APP_NAME.pid"
EXPECTED_PATTERN="(^|[[:space:]])-jar[[:space:]]+([^[:space:]]*/)?${SERVICE_NAME}(-[^[:space:]]+)?\\.jar([[:space:]]|$)"

function matches_service_process() {
    local pid="$1"
    local command_line

    [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
    command_line="$(ps -ww -p "$pid" -o command= 2>/dev/null)" || return 1
    [[ "$command_line" =~ $EXPECTED_PATTERN && " $command_line " == *" -Dserver.port=$SERVER_PORT "* ]]
}

# Restrict ss and lsof records to the endpoint curl reached. A different
# interface can legitimately have another listener on the same port.
function matchingListeners() {
    awk -v ip="$1" -v port="$SERVER_PORT" '
        BEGIN { ipv6 = index(ip, ":") }
        function record(endpoint, owner) {
            if (family == "tIPv4" && endpoint == "*:" port) endpoint = "0.0.0.0:" port
            if (endpoint == ip ":" port || endpoint == "[" ip "]:" port ||
                endpoint == "[::ffff:" ip "]:" port ||
                (ipv6 && endpoint == "[::]:" port) ||
                (!ipv6 && endpoint == "0.0.0.0:" port)) {
                found = 1
                print owner
            } else if (endpoint == "*:" port) {
                # An IPv6 wildcard may be dual-stack or IPv6-only. Prefer
                # a binding known to serve this address family.
                wildcard = wildcard owner "\n"
            }
        }
        $1 == "LISTEN" { record($4, $0) }
        /^p[0-9]+$/ { pid = substr($0, 2) }
        /^tIPv/ { family = $0 }
        /^n/ { record(substr($0, 2), "pid=" pid) }
        END { if (!found) printf "%s", wildcard }
    ' | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u
}

function listenerPids() {
    local address="$1" listeners pid port socket
    if command -v ss >/dev/null 2>&1; then
        listeners=$(ss -Hltnp "sport = :$SERVER_PORT" 2>/dev/null | matchingListeners "$address")
    fi
    if [[ -z "$listeners" ]] && command -v lsof >/dev/null 2>&1; then
        listeners=$(lsof -nP -iTCP:"$SERVER_PORT" -sTCP:LISTEN -Fptn 2>/dev/null | matchingListeners "$address")
    fi
    if [[ -n "$listeners" ]]; then
        echo "$listeners"
    elif [[ -r /proc/net/tcp && -f "$PID_FILE" ]]; then
        # Without socket tools, match the recorded PID's descriptors to LISTEN
        # sockets. Linux prints each 32-bit address word in host byte order.
        read -r pid < "$PID_FILE"
        [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
        printf -v port '%04X' "$SERVER_PORT"
        socket=$(awk -v ip="$address" -v port="$port" '
            BEGIN {
                if (split(ip, octet, /[.]/) == 4) {
                    v4 = sprintf("%02X%02X%02X%02X", octet[4], octet[3], octet[2], octet[1])
                    v6 = "0000000000000000FFFF0000" v4
                } else if (ip == "::1") v6 = "00000000000000000000000001000000"
            }
            $4 == "0A" {
                split($2, localAddr, ":")
                if (localAddr[2] != port) next
                addr = localAddr[1]
                if ((v4 != "" && (addr == v4 || addr == "00000000")) ||
                    (v6 != "" && addr == v6)) {
                    count++
                    inode = $10
                } else if (addr == "00000000000000000000000000000000") {
                    wildcardCount++
                    wildcard = $10
                }
            }
            END {
                if (count == 1) print "socket:[" inode "]"
                else if (!count && wildcardCount == 1) print "socket:[" wildcard "]"
            }
        ' /proc/net/tcp*)
        if [[ -n "$socket" ]] && readlink "/proc/$pid/fd/"* 2>/dev/null | grep -Fxq "$socket"; then
            echo "$pid"
        fi
    fi
}

function checkPidAlive() {
    local pid="$1" recorded_pid
    if [[ -f "$PID_FILE" ]]; then
        read -r recorded_pid < "$PID_FILE"
        if [[ "$recorded_pid" == "$pid" ]] && matches_service_process "$pid"; then
            return 0
        fi

        printf '\npid - %s just quit unexpectedly!\n' "$pid"
        printf 'Console log: %s\nApplication log: %s\n' "$CONSOLE_LOG" "$APP_LOG"
        exit 1;
    fi

    printf '\nNo pid file found, startup may have failed.\n'
    printf 'Console log: %s\nApplication log: %s\n' "$CONSOLE_LOG" "$APP_LOG"
    exit 1;
}

function probeAddress() {
    # A TCP connection can succeed even when the peer never returns HTTP headers.
    curl --noproxy '*' --silent --connect-timeout 1 --max-time 2 --head \
        --output /dev/null --write-out '%{remote_ip}' "$SERVER_URL"
}

function isServiceRunning() {
    local address="$1" pid="$2" health
    local up='"status"[[:space:]]*:[[:space:]]*(\{[^{}]*"code"[[:space:]]*:[[:space:]]*)?"UP"'
    health=$(curl --noproxy '*' --silent --fail --connect-timeout 1 --max-time 2 \
        --write-out '\n%{remote_ip}' "$SERVER_URL/health") || return 1
    # Both localhost resolution and the owner can change during the request.
    [[ "${health##*$'\n'}" == "$address" ]] || return 1
    health=${health%$'\n'*}
    [[ "$health" =~ ^UP[[:space:]]*$ || "$health" =~ $up ]] || return 1
    [[ "$(listenerPids "$address")" == "$pid" ]]
}

if [ "$(uname)" == "Darwin" ]; then
    windows="0"
elif [ "$(expr substr $(uname -s) 1 5)" == "Linux" ]; then
    windows="0"
elif [ "$(expr substr $(uname -s) 1 5)" == "MINGW" ]; then
    windows="1"
else
    windows="0"
fi

# for Windows
if [ "$windows" == "1" ] && [[ -n "$JAVA_HOME" ]] && [[ -x "$JAVA_HOME/bin/java" ]]; then
    tmp_java_home=`cygpath -sw "$JAVA_HOME"`
    export JAVA_HOME=`cygpath -u $tmp_java_home`
    echo "Windows new JAVA_HOME is: $JAVA_HOME"
fi

# Find Java
if [[ -n "$JAVA_HOME" ]] && [[ -x "$JAVA_HOME/bin/java" ]]; then
    javaexe="$JAVA_HOME/bin/java"
elif type -p java > /dev/null 2>&1; then
    javaexe=$(type -p java)
elif [[ -x "/usr/bin/java" ]];  then
    javaexe="/usr/bin/java"
else
    echo "Unable to find Java"
    exit 1
fi

if [[ "$javaexe" ]]; then
    version=$("$javaexe" -version 2>&1 | awk -F '"' '/version/ {print $2}')
    version=$(echo "$version" | awk -F. '{printf("%03d%03d",$1,$2);}')
    # now version is of format 009003 (9.3.x)
    if [ $version -ge 011000 ]; then
        JVM_LOG_OPTS+=("-Xlog:gc*:$LOG_DIR/$SERVICE_NAME.gc.log:time,level,tags")
        JAVA_OPTS="$JAVA_OPTS -Xlog:safepoint -Xlog:gc+heap=trace"
    elif [ $version -ge 010000 ]; then
        JVM_LOG_OPTS+=("-Xlog:gc*:$LOG_DIR/$SERVICE_NAME.gc.log:time,level,tags")
        JAVA_OPTS="$JAVA_OPTS -Xlog:safepoint -Xlog:gc+heap=trace"
    elif [ $version -ge 009000 ]; then
        JVM_LOG_OPTS+=("-Xlog:gc*:$LOG_DIR/$SERVICE_NAME.gc.log:time,level,tags")
        JAVA_OPTS="$JAVA_OPTS -Xlog:safepoint -Xlog:gc+heap=trace"
    else
        JAVA_OPTS="$JAVA_OPTS -XX:+UseParNewGC"
        JVM_LOG_OPTS+=("-Xloggc:$LOG_DIR/$SERVICE_NAME.gc.log")
        JAVA_OPTS="$JAVA_OPTS -XX:+PrintGCDetails"
        JAVA_OPTS="$JAVA_OPTS -XX:+UseConcMarkSweepGC -XX:+UseCMSCompactAtFullCollection -XX:+UseCMSInitiatingOccupancyOnly -XX:CMSInitiatingOccupancyFraction=60 -XX:+CMSClassUnloadingEnabled -XX:+CMSParallelRemarkEnabled -XX:CMSFullGCsBeforeCompaction=9 -XX:+CMSClassUnloadingEnabled  -XX:+PrintGCDateStamps -XX:+PrintGCApplicationConcurrentTime -XX:+PrintHeapAtGC -XX:+UseGCLogFileRotation -XX:NumberOfGCLogFiles=5 -XX:GCLogFileSize=5M"
    fi
fi

cd "$(dirname "$0")/.." || exit 1

for i in "$SERVICE_NAME"-*.jar
do
    if [[ -f "$i" && ! $i == *"-sources.jar" ]]
    then
        PATH_TO_JAR=$i
        break
    fi
done

if [[ ! -f $PATH_TO_JAR && -d current ]]; then
    cd current || exit 1
    for i in "$SERVICE_NAME"-*.jar
    do
        if [[ -f "$i" && ! $i == *"-sources.jar" ]]
        then
            PATH_TO_JAR=$i
            break
        fi
    done
fi

# For Docker environment, start in foreground mode
if [[ -n "$APOLLO_RUN_MODE" ]] && [[ "$APOLLO_RUN_MODE" == "Docker" ]]; then
    exec "$javaexe" -Dsun.misc.URLClassPath.disableJarChecking=true $JAVA_OPTS "${JVM_LOG_OPTS[@]}" -jar "$PATH_TO_JAR"
else
    # Hold the installation lock through readiness. The new JVM can take
    # time to bind after the PID is written. Close fd 9 in the child below.
    mkdir -p "$APP_NAME" || exit 1
    if command -v flock >/dev/null 2>&1; then
        exec 9>>"$PID_FILE.lock" || exit 1
        flock -n 9 || { echo "$SERVICE_NAME startup already in progress"; exit 1; }
    else
        mkdir "$PID_FILE.lockdir" 2>/dev/null || { echo "$SERVICE_NAME startup already in progress"; exit 1; }
        trap 'rmdir "$PID_FILE.lockdir"' EXIT
    fi

    address=$(probeAddress)
    if [[ -n "$address" ]]; then
        pid=$(listenerPids "$address")
        if matches_service_process "$pid" && isServiceRunning "$address" "$pid"; then
            echo "$(date) ==== $SERVICE_NAME is running already with port $SERVER_PORT, pid $pid"
            exit 0
        else
            echo "$(date) ==== $SERVICE_NAME failed to start. Port $SERVER_PORT is already in use${pid:+ (pid $pid)}."
            echo "To identify the process listening on port $SERVER_PORT:"
            echo "1. access http://change-to-this-machine-ip:$SERVER_PORT by browser"
            echo "2. run command 'curl $SERVER_URL'"
            echo "3. run command 'sudo netstat -tunlp | grep :$SERVER_PORT'"
            echo "4. run command 'sudo lsof -nP -iTCP:$SERVER_PORT -sTCP:LISTEN'"
            exit 1
        fi
    fi

    printf "$(date) ==== $SERVICE_NAME Starting ==== \n"

    rm -f "$PID_FILE"

    mkdir -p "$(dirname "$CONSOLE_LOG")" || exit 1
    touch "$CONSOLE_LOG" || exit 1
    nohup "$javaexe" -Dsun.misc.URLClassPath.disableJarChecking=true $JAVA_OPTS "${JVM_LOG_OPTS[@]}" -jar "$PATH_TO_JAR" 9>&- >>"$CONSOLE_LOG" 2>&1 &
    rc=$?
    pid=$!
    if [[ $rc == 0 ]]; then
        echo "$pid" > "$PID_FILE"
    fi

    if [[ $rc != 0 ]];
    then
        echo "$(date) Failed to start $SERVICE_NAME, return code: $rc"
        printf 'Console log: %s\nApplication log: %s\n' "$CONSOLE_LOG" "$APP_LOG"
        exit $rc;
    fi

    declare -i counter=0
    declare -i max_counter=48 # 48*5=240s
    declare -i total_time=0

    printf "Waiting for server startup"
    until [[ (( counter -ge max_counter )) ]];
    do
        printf "."
        sleep 5
        counter+=1
        total_time=$((counter*5))

        checkPidAlive "$pid"
        address=$(probeAddress)
        [[ -n "$address" ]] || continue
        listener=$(listenerPids "$address")
        if [[ "$listener" != "$pid" ]]; then
            printf '\nCannot verify that %s (pid %s) is listening on port %s%s.\n' \
                "$SERVICE_NAME" "$pid" "$SERVER_PORT" "${listener:+ (listener pid $listener)}"
            exit 1
        fi
        if isServiceRunning "$address" "$pid"; then
            printf "\n$(date) Server started in $total_time seconds!\n"
            exit 0;
        fi
    done
    printf "\n$(date) Server failed to start in $total_time seconds!\n"
    printf 'Console log: %s\nApplication log: %s\n' "$CONSOLE_LOG" "$APP_LOG"
    exit 1;
fi
