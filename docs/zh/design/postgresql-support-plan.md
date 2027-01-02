# Apollo PostgreSQL 主库支持计划

本文是开源 Apollo 的实施提案，基线为 `3.2.0-SNAPSHOT`（`d6e9a212b`）。目标是让 PostgreSQL 承载 `ApolloConfigDB` 和 `ApolloPortalDB`，覆盖 Config Service、Admin Service、Portal 的全新安装，以及存量 MySQL 部署的停写迁移。PostgreSQL 通过显式配置启用，现有 MySQL 和 H2 部署继续使用各自的默认配置。

计划先交付 PostgreSQL 全新安装能力，再交付已有数据的迁移能力。第一阶段拟用 PostgreSQL 16 和 17 做兼容测试，最终支持范围以通过 CI 且由维护者确认的版本为准。

## 当前代码与主要缺口

- `apollo-common` 已引入 PostgreSQL JDBC 驱动，Portal 的 JDBC 用户管理也已按 Hibernate 方言取得标识符引号。这部分可复用，仍需在真实 PostgreSQL 上验证登录和用户管理。[Maven 依赖](../../../apollo-common/pom.xml) · [Portal 认证实现](../../../apollo-portal/src/main/java/com/ctrip/framework/apollo/portal/spi/configuration/AuthConfiguration.java)
- `github` profile 默认展开为 `mysql`，MySQL 配置会执行 `SET NAMES utf8mb4`。显式选择 PostgreSQL 时，需要确保该连接初始化 SQL 对三个服务和 Assembly 都不生效。[Portal profile](../../../apollo-portal/src/main/resources/application.properties) · [MySQL 配置](../../../apollo-common/src/main/resources/application-mysql.properties)
- SQL 转换器目前只输出 MySQL 和 H2 脚本。发布历史物理清理还包含 MySQL 反引号原生 SQL，修改时需要保留发布历史及有效灰度规则的引用保护。[SQL 转换器](../../../apollo-build-sql-converter/src/main/java/com/ctrip/framework/apollo/build/sql/converter/ApolloSqlConverter.java) · [ReleaseRepository](../../../apollo-biz/src/main/java/com/ctrip/framework/apollo/biz/repository/ReleaseRepository.java) · [ReleaseHistoryRepository](../../../apollo-biz/src/main/java/com/ctrip/framework/apollo/biz/repository/ReleaseHistoryRepository.java)

## 阶段一 · 支持 PostgreSQL 全新安装

### 1. 建库、配置和最小服务链路

- 在现有 SQL 转换流程中增加 PostgreSQL 产物，为两个逻辑库生成建表、索引、约束和初始数据脚本。数据库对象的名称与现有 JPA 映射保持一致。首选保留现有标识符拼写并使用 PostgreSQL 双引号，同时验证不同表上的索引名在同一 schema 内是否冲突。[SQL 源模板](../../../scripts/sql/src) · [PostgreSQL 标识符规则](https://www.postgresql.org/docs/17/sql-syntax-lexical.html)
- 逐项转换 `AUTO_INCREMENT`、无符号整数、布尔值、文本与二进制列、默认值和 `ON UPDATE CURRENT_TIMESTAMP`。明确选择由数据库还是应用更新时间戳，并验证普通更新和批量更新的行为。用大小写、Unicode、长文本、时区和时间精度样例测试查询、唯一性及读写往返。
- 接通 PostgreSQL 数据库 profile，确保它与 MySQL 专属连接设置互斥。在独立部署、Docker 镜像和 Assembly 中验证实际生效的配置。用空数据库初始化两套 schema，启动三个服务，完成 Portal 登录、创建应用、发布配置和客户端取值。

### 2. 验证服务行为和跨数据库回归

- 处理发布历史清理中的方言差异。测试删除条件同时覆盖未引用、历史引用、前一版本引用和有效灰度规则引用，并验证并发创建引用时的行为。数据库服务发现需验证服务重启后重新注册，`/services/admin` 和 `/services/config` 返回预期实例。
- 增加 PostgreSQL 集成用例，覆盖灰度发布与回滚、客户端长轮询收到更新、并发编辑与命名空间锁、权限与 Token、审计，以及配置了 JDBC Session 时的跨 Portal 实例登录。保留 MySQL 和 H2 回归，防止共享 SQL 模板或查询变更影响已有部署。
- CI 使用真实 PostgreSQL 执行脚本和集成测试，并以打包产物跑一次部署冒烟测试。将 PostgreSQL 脚本生成纳入一致性检查。进入下一阶段前，必须能从空库重现整条发布链路，且 MySQL 和 H2 的相关回归通过。[现有 Docker 验证](../../../.github/workflows/docker-validation.yml)

## 阶段二 · 支持现有 MySQL 部署迁移

### 3. 固定迁移基线和数据校验

首版支持同一 Apollo schema 版本的跨库迁移。用户先在 MySQL 上升级并应用该版本的 schema 变更，验证应用正常后，再迁到匹配版本的 PostgreSQL schema。保留两步各自的验收结果，便于定位失败原因。

- 提供可重复执行的预检和导入流程。预检记录源版本、两类库及各环境的表清单、数据量、字符集与时区，并提前报告类型转换和唯一约束冲突。每次重试使用新的目标库，或恢复到已验证的空库基线。输出逐表记录数、校验结果及失败原因，日志避免输出配置值和凭据。
- 迁移配置、权限、Token、发布历史、灰度规则、审计等业务数据，保留 ID 和关系。校验 `ServerConfig` 中影响认证和兼容性的参数，包括既有的 Token 盐配置。导入后校正所有关联序列，并实测新增数据的 ID 不会冲突。[Token 盐配置](../deployment/distributed-deployment-guide.md) · [PostgreSQL 序列操作](https://www.postgresql.org/docs/17/functions-sequence.html)
- 记录运行态数据的处理方式。`ServiceRegistry` 由目标端服务重新注册。若选择清空 Portal 会话，需告知用户切换后重新登录。对源和目标比较记录数和规范化后的分批校验结果，另校验当前发布内容、灰度规则引用和 Token 可用性。目标端只有在预检和导入校验均通过后才可接流量。

### 4. 演练停写切换和回滚

1. 在代表性测试数据上完成全量演练，记录备份、导入、校验、重启和回退各段时间。生产维护窗口根据演练结果确定。
2. 切换时停止源端写入。覆盖 Portal、OpenAPI、直接访问 Admin Service 的调用以及服务注册等后台写入。对所有相关数据库建立一致的迁移切点并保留源库备份。
3. 导入 PostgreSQL 并验证。将共享同一个 `ApolloConfigDB` 的 Config Service 和 Admin Service 作为一个切换单元，Portal 切到对应的 `ApolloPortalDB`。先在隔离流量下检查注册、读取现有配置和登录，再开放客户端流量。在开放业务写入前确认回滚所需配置和源库可用。
4. PostgreSQL 接受业务写入前，失败可将服务恢复指向 MySQL。接受业务写入后，先冻结写入并核对增量。只有增量已可靠回灌，或数据负责人明确接受丢弃范围时，才切回 MySQL。以目标库出现的首笔业务写入作为回滚分界点。

## 阶段三 · 文档与发布验收

- 更新中英文部署指南与发布说明，覆盖经验证的数据库版本、初始化、profile 配置、三服务部署、现有 MySQL 迁移和恢复操作。发布包提供与应用版本匹配的 PostgreSQL 脚本。今后的 schema 变更同步提供 PostgreSQL 增量脚本，并从上一受支持版本验证升级。
- 建议按三个独立交付审查。先审查 DDL、profile 和最小链路，再审查行为测试、打包和新装文档，最后审查迁移工具、切换与回滚演练。新装和迁移分别按已通过的验收对外说明。
- 发布记录需附三个场景的验证结果。第一是 PostgreSQL 空库可重复安装并完成发布、通知和回滚。第二是 MySQL 与 H2 回归通过。第三是带历史发布、灰度规则和权限数据的 MySQL 实例成功迁移，并完成切换前的回滚演练。

## 实施验证记录

PostgreSQL 16 和 17 均已从空库成功执行两个初始化脚本，并能读取 `ServerConfig` 的种子数据。Maven SQL 转换器测试已覆盖 PostgreSQL 产物的一致性。可使用 `scripts/sql/validate-postgresql.sh 16` 和 `scripts/sql/validate-postgresql.sh 17` 复现数据库验证。

三服务联调和存量迁移仍是独立的发布验收项。首个 PostgreSQL 基线从完整建库脚本开始，历史 MySQL delta 不用于初始化 PostgreSQL。

迁移验证使用 MySQL 8.4 和 PostgreSQL 17，覆盖两个库的预检回滚和正式导入、发布历史关联、灰度规则关联、Portal 角色及导入后 ID 分配。复现命令为 `scripts/sql/migration/mysql-to-postgresql/verify.sh`。

独立服务安装包已包含相应的 PostgreSQL 脚本。PostgreSQL 17 已验证三服务启动、Portal 登录、数据库服务发现、配置发布、客户端读取、长轮询通知和回滚。Assembly 已验证三个服务端口均返回健康状态。H2 定向回归通过 19 项测试。

两个独立 Portal 实例使用同一个 PostgreSQL Portal 库时，已验证在第一个实例登录后，第二个实例能读取同一个 JDBC 会话。对应复现脚本为 `scripts/sql/verify-postgresql-portal-session.sh`。

迁移样本包含 12,000 字符的 Unicode 配置，迁移后核对了整段配置内容。MySQL 8.4 上也验证了三服务启动、Portal 登录、服务注册、普通发布、长轮询与回滚。

PostgreSQL 17 的真实数据库清理测试覆盖未引用发布、已软删除的历史引用、前一版本引用和有效灰度规则引用，另验证了清理事务可以看到另一事务在删除语句前提交的引用。命名空间并发编辑测试中，一次写入成功，另一次被锁机制拒绝。迁移样本还验证了权限、Consumer Token 和已清理通知表的自增位置。

本地验收使用临时数据库。GitHub CI 运行、上游发布和实际部署的维护窗口仍需各自的执行记录。
