# PostgreSQL 主库部署

建库脚本已在 PostgreSQL 16 和 17 上验证。三服务及迁移验收完成前，本部署方式为预览。

分别创建 Config 和 Portal 数据库。将 `scripts/sql/profiles/postgresql-default/apolloconfigdb.sql` 应用到 Config 库，同目录的 `apolloportaldb.sql` 应用到 Portal 库。SQL 脚本与应用部署包使用同一版本。

解压服务安装包后，Config Service 和 Admin Service 安装包仅包含 `sql/postgresql-default/apolloconfigdb.sql`，Portal 安装包仅包含 `sql/postgresql-default/apolloportaldb.sql`。Assembly 安装包将两份脚本一并打包在 JAR 内的 `BOOT-INF/classes/META-INF/sql/profiles/postgresql-default/` 目录下（可通过 `jar xf` 提取，或直接使用对应版本的源码仓库）。下面的命令使用源码目录路径。

    PGOPTIONS="-c timezone=UTC" psql --single-transaction --set=ON_ERROR_STOP=1 -d apolloconfigdb -f scripts/sql/profiles/postgresql-default/apolloconfigdb.sql
    PGOPTIONS="-c timezone=UTC" psql --single-transaction --set=ON_ERROR_STOP=1 -d apolloportaldb -f scripts/sql/profiles/postgresql-default/apolloportaldb.sql

Config Service 和 Admin Service 使用 `SPRING_PROFILES_ACTIVE=github,database-discovery,postgresql` 并连接同一个 Config 库。Portal 使用 `SPRING_PROFILES_ACTIVE=github,auth,postgresql` 并连接 Portal 库。请把 `postgresql` 放在最后，以覆盖 `github` 引入的 MySQL 连接初始化设置。

通过 `SPRING_DATASOURCE_URL`、`SPRING_DATASOURCE_USERNAME` 和 `SPRING_DATASOURCE_PASSWORD` 配置连接。连接地址使用 `jdbc:postgresql://HOST:5432/DATABASE` 格式。为 Portal 配置各环境的 Meta Server 地址。开放流量前，验证 Meta Server 能查到两类服务实例，客户端能收到已发布的配置。

已有 MySQL 数据可按[迁移说明](../../../scripts/sql/migration/mysql-to-postgresql/README.md)操作。

对外开放 Portal 前，在「管理员工具 → 用户管理」更改默认 `apollo` 管理员密码。

使用 Assembly 时，请设置 `SPRING_PROFILES_ACTIVE=github,database-discovery,auth,postgresql`，并先通过 `psql` 初始化两个库，再用 `SPRING_CONFIG_DATASOURCE_URL` 和 `SPRING_PORTAL_DATASOURCE_URL` 分别配置连接及对应的凭据。设置 `SPRING_SQL_CONFIG_INIT_MODE=never` 和 `SPRING_SQL_PORTAL_INIT_MODE=never`，使用已安装的 schema。

## 从 MySQL 迁移

1. 确认源库和目标库使用同一 Apollo schema 版本。先在临时 PostgreSQL 库运行安装脚本，再通过 `pg_dump --schema-only --no-owner --no-privileges` 将 schema 装到空的目标库。
2. 停止源端写入并备份。为每个环境的 Config 库和 Portal 库分别配置连接，执行迁移脚本预检。预检会执行逐表导入和校验，然后回滚事务。通过后再用 `--apply` 提交。
3. 将 Config Service 与 Admin Service 一起切到目标 Config 库，再启动连接目标 Portal 库的 Portal。确认配置和权限数据、服务注册与客户端取值后开放业务写入。原 Portal 会话需要重新登录。
4. 开放业务写入前，恢复原 MySQL 配置并重启服务即可回退。开放写入后，先停写并核对 PostgreSQL 新增变更，合并这些变更后再切回 MySQL。

PostgreSQL 使用自身的文本比较和排序规则。请保持 `config-service.cache.key.ignore-case` 为禁用状态（`false`），避免缓存加载将混合大小写标识转为小写后无法匹配库中记录。若源 MySQL 排序规则忽略大小写或重音，切换前要用实际样本核对应用 ID、命名空间查找和配置搜索。
