#!/usr/bin/env python3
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

"""Copy a stopped Apollo MySQL database into an initialized PostgreSQL database."""

import argparse
import datetime
import hashlib
import os
import pickle
import re
import sys
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import psycopg
from psycopg import sql
import pymysql


TRANSIENT_TABLES = {"serviceregistry", "spring_session", "spring_session_attributes"}
BATCH_SIZE = 1000


class MigrationError(Exception):
    """A diagnostic that contains no row values or connection details."""


def mysql_identifier(name):
    return "`" + name.replace("`", "``") + "`"


FIXED_OFFSET_RE = re.compile(r"^([+-])(\d{2}):(\d{2})$")


def parse_timezone(name):
    if name is None:
        return None
    if name.upper() == "Z":
        return datetime.timezone.utc
    match = FIXED_OFFSET_RE.match(name)
    if match:
        sign, hours_text, minutes_text = match.groups()
        hours = int(hours_text)
        minutes = int(minutes_text)
        if hours > 23 or minutes > 59:
            raise MigrationError("Invalid --source-timezone value")
        delta = datetime.timedelta(hours=hours, minutes=minutes)
        if sign == "-":
            delta = -delta
        return datetime.timezone(delta)
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise MigrationError("Invalid --source-timezone value") from None


def check_server_config(source, source_table):
    with source.cursor() as cursor:
        cursor.execute(
            "SELECT 1 FROM " + mysql_identifier(source_table)
            + " WHERE `Key` = %s AND `IsDeleted` = 0 AND LOWER(TRIM(`Value`)) = 'true' LIMIT 1",
            ("config-service.cache.key.ignore-case",),
        )
        if cursor.fetchone() is not None:
            raise MigrationError(
                "ServerConfig enables config-service.cache.key.ignore-case; "
                "disable it (set to false) before migrating to PostgreSQL"
            )


CASE_UNIQUE_CHECKS = (
    ("App", ("AppId",), "`IsDeleted` = 0"),
    ("AppNamespace", ("AppId", "Name"), "`IsDeleted` = 0"),
    ("AppNamespace", ("Name",), "`IsPublic` = 1 AND `IsDeleted` = 0"),
    ("Cluster", ("AppId", "Name"), "`IsDeleted` = 0"),
    ("Namespace", ("AppId", "ClusterName", "NamespaceName"), "`IsDeleted` = 0"),
)


def check_case_collisions(source, source_business):
    with source.cursor() as cursor:
        for table, columns, condition in CASE_UNIQUE_CHECKS:
            source_table = source_business.get(table)
            if not source_table:
                continue
            group_by = ", ".join(f"LOWER({mysql_identifier(col)})" for col in columns)
            cursor.execute(
                "SELECT 1 FROM "
                + mysql_identifier(source_table)
                + f" WHERE {condition} GROUP BY {group_by} HAVING COUNT(*) > 1 LIMIT 1"
            )
            if cursor.fetchone() is not None:
                raise MigrationError(
                    f"{table}: active rows collide case-insensitively on ({', '.join(columns)}); "
                    "resolve duplicates before migrating to PostgreSQL"
                )


def check_reference_casing(source, source_business):
    """Check known owners only. External identities need not have a local Users row."""
    def spellings(table, column, condition="1"):
        name = mysql_identifier(source_business[table])
        # DISTINCT under a case-insensitive source collation would hide a bad spelling.
        with source.cursor() as cursor:
            cursor.execute(
                f"SELECT DISTINCT CONVERT({mysql_identifier(column)} USING utf8mb4) "
                f"COLLATE utf8mb4_bin FROM {name} WHERE {condition}"
            )
            return {value for value, in cursor if value is not None}

    def check(owner, key, condition, references):
        if owner not in source_business:
            return
        names = spellings(owner, key, condition)
        if not names:
            return
        folded = {name.lower() for name in names}
        for table, column in references:
            if table not in source_business:
                continue
            active = "1" if table == "Authorities" else "`IsDeleted` = 0"
            for value in spellings(table, column, active):
                if value not in names and value.lower() in folded:
                    raise MigrationError(
                        f"{table}.{column}: casing differs from {owner}.{key}; "
                        "correct the reference before migrating to PostgreSQL"
                    )

    check("App", "AppId", "`IsDeleted` = 0", [
        (table, "AppId") for table in
        ("AccessKey", "Cluster", "AppNamespace", "Namespace", "Release", "GrayReleaseRule")
    ])
    # Cluster names are unique within an app, not across the installation.
    if "Cluster" in source_business:
        cluster = mysql_identifier(source_business["Cluster"])
        with source.cursor() as cursor:
            cursor.execute(f"SELECT AppId, Name FROM {cluster} WHERE IsDeleted = 0")
            clusters = {(app, name.lower()): name for app, name in cursor}
            for table, column in (("Namespace", "ClusterName"), ("Release", "ClusterName"),
                                  ("GrayReleaseRule", "ClusterName"), ("GrayReleaseRule", "BranchName")):
                if table not in source_business:
                    continue
                cursor.execute(
                    f"SELECT DISTINCT BINARY AppId, BINARY {mysql_identifier(column)} "
                    f"FROM {mysql_identifier(source_business[table])} WHERE IsDeleted = 0"
                )
                for app, name in cursor:
                    value = name.decode("utf8")
                    if clusters.get((app.decode("utf8"), value.lower()), value) != value:
                        raise MigrationError(
                            f"{table}.{column}: casing differs from Cluster.Name; "
                            "correct the reference before migrating to PostgreSQL"
                        )
    check("Users", "Username", "1", [
        ("UserRole", "UserId"), ("UserToken", "UserId"), ("Authorities", "Username")
    ])
    check("AppNamespace", "Name", "`IsDeleted` = 0 AND `IsPublic` = 1", [
        ("Namespace", "NamespaceName")
    ])


def normalized_row(row, types, is_datetime, source_tz):
    result = []
    for value, data_type, col_is_datetime in zip(row, types, is_datetime, strict=True):
        if value is not None and data_type == "boolean":
            if isinstance(value, bytes):
                value = int.from_bytes(value, "big")
            if value not in (0, 1):
                raise MigrationError("Invalid boolean")
            value = bool(value)
        elif value is not None and col_is_datetime:
            if source_tz is None:
                raise MigrationError(
                    "Source database contains DATETIME values; specify --source-timezone "
                    "(source application time zone, e.g. UTC or Asia/Shanghai)"
                )
            try:
                value = value.replace(tzinfo=source_tz).astimezone(
                    datetime.timezone.utc
                ).replace(tzinfo=None)
            except OverflowError:
                raise MigrationError(
                    "DATETIME value out of range when converting to UTC"
                ) from None
        result.append(value)
    return tuple(result)


def update_digest(digest, row):
    data = pickle.dumps(row, protocol=4)
    digest.update(len(data).to_bytes(8, "big"))
    digest.update(data)


def copy_table(source, target, source_table, table, columns, source_tz=None):
    names = [column[0] for column in columns]
    types = [column[1] for column in columns]
    quoted = sql.Identifier(table)
    fields = sql.SQL(", ").join(map(sql.Identifier, names))
    with source.cursor() as cursor:
        cursor.execute("SHOW COLUMNS FROM " + mysql_identifier(source_table))
        column_rows = cursor.fetchall()
        mysql_types = {column[0]: column[1].lower() for column in column_rows}
        if set(mysql_types) != set(names):
            raise MigrationError("Source and target column names differ")
        is_datetime = [mysql_types[name].startswith("datetime") for name in names]
        cursor.execute("SHOW INDEX FROM " + mysql_identifier(source_table) + " WHERE Key_name = 'PRIMARY'")
        key = [index[4] for index in sorted(cursor.fetchall(), key=lambda index: index[3])]
        cursor.execute("""
            SELECT AUTO_INCREMENT FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s
            """, (source_table,))
        next_source_id = cursor.fetchone()[0]
    if not key:
        raise MigrationError("Source table has no primary key")
    # Use PostgreSQL to sort both copies so string key collations cannot change the digest order.
    target.execute(sql.SQL("CREATE TEMP TABLE apollo_import_stage (LIKE {}) ON COMMIT DROP").format(quoted))
    query = ("SELECT " + ", ".join(map(mysql_identifier, names)) + " FROM " + mysql_identifier(source_table))
    source_count = 0
    with source.cursor(pymysql.cursors.SSCursor) as cursor:
        cursor.execute(query)
        with target.cursor().copy(sql.SQL("COPY apollo_import_stage ({}) FROM STDIN").format(fields)) as copy:
            while rows := cursor.fetchmany(BATCH_SIZE):
                for row in rows:
                    copy.write_row(normalized_row(row, types, is_datetime, source_tz))
                source_count += len(rows)
    target.execute(sql.SQL("INSERT INTO {} ({}) SELECT {} FROM apollo_import_stage").format(
        quoted, fields, fields))
    order = sql.SQL(", ").join(map(sql.Identifier, key))
    digests = []
    for relation in (sql.Identifier("apollo_import_stage"), quoted):
        digest = hashlib.sha256()
        count = 0
        with target.cursor(name="apollo_verify") as cursor:
            cursor.execute(sql.SQL("SELECT {} FROM {} ORDER BY {}").format(fields, relation, order))
            for row in cursor:
                update_digest(digest, row)
                count += 1
        if count != source_count:
            raise MigrationError("Row counts differ")
        digests.append(digest.digest())
    if digests[0] != digests[1]:
        raise MigrationError("Row contents differ")
    target.execute("DROP TABLE apollo_import_stage")
    for column, _, identity in columns:
        if identity == "YES":
            maximum = target.execute(sql.SQL("SELECT COALESCE(MAX({}), 0) FROM {}").format(
                sql.Identifier(column), quoted)).fetchone()[0]
            target.execute(sql.SQL("ALTER TABLE {} ALTER COLUMN {} RESTART WITH {}").format(
                quoted, sql.Identifier(column), sql.Literal(max(next_source_id or 1, maximum + 1))))
    print(f"{table}: {source_count} rows verified", flush=True)


def migrate(source, target, apply, source_timezone=None):
    source_tz = parse_timezone(source_timezone)
    with source.cursor() as cursor:
        cursor.execute("SELECT @@character_set_database, @@collation_database, @@global.time_zone")
        charset, collation, timezone = cursor.fetchone()
        print(f"MySQL character set={charset}, collation={collation}, server time zone={timezone}")
        cursor.execute("SET time_zone = '+00:00'")
        server_version = source.get_server_info()
        major_version = server_version.partition(".")[0]
        if "mariadb" not in server_version.lower() and major_version.isdigit() and int(major_version) >= 8:
            cursor.execute("SET SESSION information_schema_stats_expiry = 0")
        cursor.execute("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY")
        cursor.execute("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'")
        source_tables = {row[0] for row in cursor.fetchall()}
    target.execute("SET LOCAL search_path = public")
    target.execute("SET LOCAL TIME ZONE 'UTC'")
    tables = {}
    for table, column, data_type, identity in target.execute("""
        SELECT c.table_name, c.column_name, c.data_type, c.is_identity
        FROM information_schema.columns c
        JOIN information_schema.tables t USING (table_catalog, table_schema, table_name)
        WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
        ORDER BY c.table_name, c.ordinal_position
        """):
        tables.setdefault(table, []).append((column, data_type, identity))
    source_business = {name: name for name in source_tables if name.lower() not in TRANSIENT_TABLES}
    target_business = {name for name in tables if name.lower() not in TRANSIENT_TABLES}
    if source_business.keys() != target_business:
        folded = {name.lower(): name for name in source_business}
        if len(folded) != len(source_business) or folded.keys() != {name.lower() for name in target_business}:
            raise MigrationError("Expected matching Apollo tables in both databases")
        source_business = {name: folded[name.lower()] for name in target_business}
    if "ServerConfig" not in tables:
        raise MigrationError("Expected matching Apollo tables in both databases")
    check_server_config(source, source_business["ServerConfig"])
    check_case_collisions(source, source_business)
    check_reference_casing(source, source_business)
    relations = sql.SQL(", ").join(map(sql.Identifier, tables))
    target.execute(sql.SQL("LOCK TABLE {} IN ACCESS EXCLUSIVE MODE NOWAIT").format(relations))
    # The target must be initialized with the seedless installation script.
    for table in tables:
        if target.execute(sql.SQL("SELECT EXISTS (SELECT FROM {})").format(
                sql.Identifier(table))).fetchone()[0]:
            raise MigrationError(f"Target table {table} is not empty")
    for table, columns in tables.items():
        if table.lower() in TRANSIENT_TABLES:
            print(f"{table}: runtime data skipped", flush=True)
            continue
        try:
            copy_table(source, target, source_business[table], table, columns, source_tz=source_tz)
        except Exception as error:
            detail = str(error) if isinstance(error, MigrationError) else type(error).__name__
            if isinstance(error, psycopg.Error) and error.sqlstate:
                detail += f" (SQLSTATE {error.sqlstate})"
            raise MigrationError(f"{table}: {detail}") from None
    if apply:
        target.commit()
        print("Migration committed")
    else:
        target.rollback()
        print("Preflight passed. Changes rolled back")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Commit the verified import")
    parser.add_argument("--mysql-host", required=True)
    parser.add_argument("--mysql-port", type=int, default=3306)
    parser.add_argument("--mysql-user", required=True)
    parser.add_argument("--mysql-database", required=True)
    parser.add_argument("--mysql-ca", required=True, help="CA certificate for MySQL TLS")
    parser.add_argument(
        "--source-timezone",
        default=None,
        help="IANA time zone (e.g. UTC, Asia/Shanghai) or fixed offset (e.g. +08:00) "
             "used by the source Apollo application when writing MySQL DATETIME columns",
    )
    args = parser.parse_args()
    try:
        with pymysql.connect(host=args.mysql_host, port=args.mysql_port, user=args.mysql_user,
                             password=os.environ["APOLLO_MYSQL_PASSWORD"],
                             database=args.mysql_database, charset="utf8mb4",
                             ssl_ca=args.mysql_ca, ssl_verify_cert=True,
                             ssl_verify_identity=True) as source:
            with psycopg.connect() as target:
                migrate(source, target, args.apply, source_timezone=args.source_timezone)
    except MigrationError as error:
        print(error, file=sys.stderr)
        return 1
    except Exception as error:
        print(f"Migration failed: {type(error).__name__}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
