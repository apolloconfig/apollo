# Apollo MySQL to PostgreSQL migration

Use matching Apollo schema versions. Stop writers across all source databases before the final import and keep the MySQL backups and original application settings. Stop the target services until every database has been verified.

1. Initialize a scratch PostgreSQL database with the matching installation script. Use `pg_dump --schema-only --no-owner --no-privileges` to copy its schema into a new, empty target database.
2. Install `PyMySQL[rsa]` and `psycopg` in a Python virtual environment. Set `APOLLO_MYSQL_PASSWORD` and configure PostgreSQL through libpq settings such as `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSFILE` and authenticated TLS settings for remote PostgreSQL targets (for example `PGSSLMODE=verify-full` and `PGSSLROOTCERT=/path/to/ca.pem`).
3. Run `python migrate.py --mysql-host SOURCE --mysql-user READER --mysql-database DATABASE --mysql-ca CA.pem --source-timezone TZ` for each Config database and the Portal database (for example `--source-timezone UTC` or `--source-timezone Asia/Shanghai` or `+08:00`). Preflight imports and verifies the tables in a transaction, rejects active `config-service.cache.key.ignore-case=true` in `ServerConfig`, and rolls the transaction back. Rerun with `--apply` to commit the migration.
4. Start Config Service and Admin Service against the same target Config database. Start Portal against the target Portal database. Validate discovery, login, client reads, existing release contents and authorization before opening business writes.

Both preflight and `--apply` reject active names that collide under the PostgreSQL case-insensitive indexes. They also check the spelling of app IDs in access keys, clusters, namespaces, releases and gray rules, cluster names within each app, public namespace references, and local usernames in roles, tokens and authorities. Correct mismatched references on the source and rerun preflight. These checks compare known names only and do not validate missing owners or external identities.

The import sets the MySQL session to UTC for `TIMESTAMP` reads. When the source database contains non-null `DATETIME` fields (such as `ConsumerToken.Expires` and `UserToken.Expires`), `--source-timezone` is required and converts those wall times from the source application's time zone to UTC so token expiry remains consistent after cutover. Disable `config-service.cache.key.ignore-case` (`false`) before cutover, and review representative dates and identifier casing against the source database.

Service registry rows are recreated when services start. Portal JDBC sessions are cleared, so users sign in again. The import preserves IDs and restarts each identity sequence at or above the source auto-increment position. This preserves release notification ordering even when old message rows have been removed.

Before new business writes, restore the original MySQL settings and restart services to roll back. After business writes, freeze both sides and reconcile the PostgreSQL changes before restoring MySQL access.
