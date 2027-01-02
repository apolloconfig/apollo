# PostgreSQL database setup

The PostgreSQL installation scripts have been checked against PostgreSQL 16 and 17. Treat this setup as a preview while service and migration acceptance checks are in progress.

Create separate databases for Config and Portal. Apply `scripts/sql/profiles/postgresql-default/apolloconfigdb.sql` to the Config database and `apolloportaldb.sql` from the same directory to the Portal database. Use the scripts from the same Apollo version as the server packages.

In an extracted service package, the Config Service and Admin Service packages contain only `sql/postgresql-default/apolloconfigdb.sql`, and the Portal package contains only `sql/postgresql-default/apolloportaldb.sql`. The Assembly package bundles both scripts inside its JAR under `BOOT-INF/classes/META-INF/sql/profiles/postgresql-default/` (you can extract them with `jar xf` or use the matching source checkout). The commands below use source checkout paths.

    PGOPTIONS="-c timezone=UTC" psql --single-transaction --set=ON_ERROR_STOP=1 -d apolloconfigdb -f scripts/sql/profiles/postgresql-default/apolloconfigdb.sql
    PGOPTIONS="-c timezone=UTC" psql --single-transaction --set=ON_ERROR_STOP=1 -d apolloportaldb -f scripts/sql/profiles/postgresql-default/apolloportaldb.sql

Start Config Service and Admin Service with `SPRING_PROFILES_ACTIVE=github,database-discovery,postgresql` and the same Config JDBC URL. Start Portal with `SPRING_PROFILES_ACTIVE=github,auth,postgresql` and the Portal JDBC URL. Keep `postgresql` last to override the MySQL connection initialization setting inherited from `github`.

Set each service's `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME` and `SPRING_DATASOURCE_PASSWORD` for its database. Use URLs of the form `jdbc:postgresql://HOST:5432/DATABASE`. Configure the Portal Meta Server address for each environment. Check that the Meta Server returns both service types and that a client receives a published configuration before opening traffic.

For existing MySQL data, see the [migration instructions](../../../scripts/sql/migration/mysql-to-postgresql/README.md).

Change the default `apollo` administrator password in **Administrator Tools → User Management** before exposing Portal.

For Assembly, set `SPRING_PROFILES_ACTIVE=github,database-discovery,auth,postgresql` and initialize both databases with `psql` first. Use `SPRING_CONFIG_DATASOURCE_URL` and `SPRING_PORTAL_DATASOURCE_URL` with their corresponding credentials. Set `SPRING_SQL_CONFIG_INIT_MODE=never` and `SPRING_SQL_PORTAL_INIT_MODE=never` so the service uses the preinstalled schemas.

PostgreSQL uses its native text comparison and sorting behavior. Keep `config-service.cache.key.ignore-case` disabled (`false`) in Config Service so mixed-case lookups match the stored identifiers. During migration, verify representative application IDs, namespace lookups and configuration searches where the MySQL collation folded case or accents.
