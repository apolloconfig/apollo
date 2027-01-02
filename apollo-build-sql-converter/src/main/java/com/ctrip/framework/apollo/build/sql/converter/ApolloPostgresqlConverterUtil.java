/*
 * Copyright 2025 Apollo Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 */
package com.ctrip.framework.apollo.build.sql.converter;

import java.io.BufferedWriter;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** Converts Apollo's MySQL-oriented SQL templates into PostgreSQL installation scripts. */
public class ApolloPostgresqlConverterUtil {

  private static final Pattern TABLE = Pattern.compile("CREATE TABLE (\"[^\"]+\") \\(");
  private static final Pattern INDEX = Pattern
      .compile("(UNIQUE )?(?:KEY|INDEX) \"([^\"]+)\" \\((.*)\\),?$", Pattern.CASE_INSENSITIVE);

  private ApolloPostgresqlConverterUtil() {}

  public static void convert(SqlTemplate template, String target, SqlTemplateContext context) {
    ApolloSqlConverterUtil.ensureDirectories(target);
    try (BufferedWriter writer = Files.newBufferedWriter(Paths.get(target), StandardCharsets.UTF_8,
        StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING)) {
      boolean functionWritten = false;
      for (SqlStatement statement : ApolloSqlConverterUtil
          .toStatements(ApolloSqlConverterUtil.process(template, context))) {
        String converted = convertStatement(statement.getRawText());
        if (!functionWritten && converted.startsWith("CREATE TABLE")) {
          writer.write(
              """
                  CREATE FUNCTION apollo_touch_last_time() RETURNS trigger LANGUAGE plpgsql AS '
                  BEGIN
                    IF NEW IS DISTINCT FROM OLD
                        AND NEW."DataChange_LastTime" IS NOT DISTINCT FROM OLD."DataChange_LastTime" THEN
                      NEW."DataChange_LastTime" := statement_timestamp();
                    END IF;
                    RETURN NEW;
                  END;
                  ';

                  """);
          functionWritten = true;
        }
        if (!converted.isBlank()) {
          writer.write(converted);
          writer.newLine();
        }
      }
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  static String convertStatement(String sql) {
    String statement = sql.strip();
    if (statement.startsWith("/*!") || statement.startsWith("DROP TABLE")) {
      return "";
    }
    if (!statement.startsWith("CREATE TABLE")) {
      return statement.startsWith("--")
          ? statement.lines().map(String::stripTrailing).collect(Collectors.joining("\n"))
          : quoteIdentifiers(statement);
    }
    String quoted = quoteIdentifiers(statement);
    Matcher table = TABLE.matcher(quoted);
    if (!table.find()) {
      throw new IllegalArgumentException("Unsupported CREATE TABLE statement");
    }
    String tableName = table.group(1);
    List<String> columns = new ArrayList<>();
    List<String> indexes = new ArrayList<>();
    for (String line : quoted.substring(table.end()).split("\\R")) {
      String definition = line.strip();
      if (definition.isEmpty() || definition.startsWith(")")) {
        continue;
      }
      Matcher index = INDEX.matcher(definition);
      if (index.matches()) {
        String name = tableName.substring(1, tableName.length() - 1) + "_" + index.group(2);
        String fields = index.group(3).replaceAll("(\\\"[^\\\"]+\\\")\\(\\d+\\)", "$1");
        indexes.add("CREATE " + (index.group(1) == null ? "" : "UNIQUE ") + "INDEX \"" + name
            + "\" ON " + tableName + " (" + fields + ");");
      } else {
        columns.add("  " + convertDefinition(definition.replaceFirst(",$", "")));
      }
    }
    addCaseInsensitiveUniqueIndexes(tableName, indexes);
    String result = "CREATE TABLE " + tableName + " (\n" + String.join(",\n", columns) + "\n);\n"
        + String.join("\n", indexes);
    // Spring Session's JDBC queries use unquoted names.
    if (tableName.startsWith("\"SPRING_SESSION")) {
      return result.replace("\"", "");
    }
    if (statement.toUpperCase(Locale.ROOT).contains(" ON UPDATE CURRENT_TIMESTAMP")) {
      result += "\nCREATE TRIGGER apollo_touch_last_time BEFORE UPDATE ON " + tableName
          + " FOR EACH ROW EXECUTE FUNCTION apollo_touch_last_time();";
    }
    return result;
  }

  private static void addCaseInsensitiveUniqueIndexes(String tableName, List<String> indexes) {
    if ("\"App\"".equals(tableName)) {
      indexes.add(
          "CREATE UNIQUE INDEX \"App_UK_AppId_Lower\" ON \"App\" (LOWER(\"AppId\")) WHERE \"IsDeleted\" = false;");
    } else if ("\"AppNamespace\"".equals(tableName)) {
      indexes.add(
          "CREATE UNIQUE INDEX \"AppNamespace_UK_AppId_Name_Lower\" ON \"AppNamespace\" (LOWER(\"AppId\"), LOWER(\"Name\")) WHERE \"IsDeleted\" = false;");
      indexes.add(
          "CREATE UNIQUE INDEX \"AppNamespace_UK_Public_Name_Lower\" ON \"AppNamespace\" (LOWER(\"Name\")) WHERE \"IsPublic\" = true AND \"IsDeleted\" = false;");
    } else if ("\"Cluster\"".equals(tableName)) {
      indexes.add(
          "CREATE UNIQUE INDEX \"Cluster_UK_AppId_Name_Lower\" ON \"Cluster\" (LOWER(\"AppId\"), LOWER(\"Name\")) WHERE \"IsDeleted\" = false;");
    } else if ("\"Namespace\"".equals(tableName)) {
      indexes.add(
          "CREATE UNIQUE INDEX \"Namespace_UK_AppId_ClusterName_NamespaceName_Lower\" ON \"Namespace\" (LOWER(\"AppId\"), LOWER(\"ClusterName\"), LOWER(\"NamespaceName\")) WHERE \"IsDeleted\" = false;");
    }
  }

  private static String convertDefinition(String definition) {
    return definition.replaceFirst("(?i) COMMENT '(?:[^']|'')*'$", "")
        .replaceFirst("(?i)^(\\\"[^\\\"]+\\\" )int\\(\\d+\\) unsigned", "$1bigint")
        .replaceFirst("(?i)^(\\\"[^\\\"]+\\\" )tinyint(?:\\(\\d+\\))?(?: unsigned)?", "$1smallint")
        .replaceFirst("(?i)^(\\\"[^\\\"]+\\\" )(bigint|int|smallint)\\(\\d+\\)", "$1$2")
        .replaceFirst("(?i)^(\\\"[^\\\"]+\\\" )bit\\(1\\)", "$1boolean")
        .replaceFirst("(?i)^(\\\"[^\\\"]+\\\" )(longtext|mediumtext)", "$1text")
        .replaceFirst("(?i)^(\\\"[^\\\"]+\\\" )datetime", "$1timestamp")
        .replaceFirst("(?i)^(\\\"[^\\\"]+\\\" )blob", "$1bytea")
        .replaceFirst("(?i) DEFAULT b'0'", " DEFAULT false")
        .replaceFirst("(?i) DEFAULT b'1'", " DEFAULT true")
        .replaceFirst("(?i) AUTO_INCREMENT", " GENERATED BY DEFAULT AS IDENTITY")
        .replaceFirst("(?i) ON UPDATE CURRENT_TIMESTAMP", "");
  }

  private static String quoteIdentifiers(String sql) {
    return Pattern.compile("'(?:[^']|'')*'|`[^`]+`").matcher(sql)
        .replaceAll(match -> Matcher.quoteReplacement(
            match.group().startsWith("'") ? match.group() : match.group().replace('`', '"')));
  }
}
