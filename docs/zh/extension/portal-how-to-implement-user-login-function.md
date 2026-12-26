Apollo是配置管理系统，会提供权限管理（Authorization），理论上是不负责用户登录认证功能的实现（Authentication）。

所以Apollo定义了一些SPI用来解耦，Apollo接入登录的关键就是实现这些SPI。

> 从 3.1.0 开始，Portal 不再允许使用固定返回 `apollo` 用户的默认身份实现启动。
> 如果遗漏认证 profile 或将其拼错，Portal 会启动失败并提示 `Portal authentication is not configured`。
> 使用内置账号认证时，请设置 `spring.profiles.active=github,auth`（容器可设置 `SPRING_PROFILES_ACTIVE=github,auth`）；
> 使用 LDAP、OIDC 或自定义 SSO 时，请配置对应认证方式。
> 自定义 SSO 仍需提供 `UserInfoHolder`、`UserService`，并通过认证过滤器校验请求，不能依赖默认的固定用户身份。

## 实现方式一：使用Apollo提供的Spring Security简单认证
可能很多公司并没有统一的登录认证系统，如果自己实现一套会比较麻烦。Apollo针对这种情况，从0.9.0开始提供了利用Spring Security实现的Http Basic简单认证版本。

使用步骤如下：
### 1. 安装0.9.0以上版本

>如果之前是0.8.0版本，需要导入[apolloportaldb-v080-v090.sql](https://github.com/apolloconfig/apollo/blob/master/scripts/sql/profiles/mysql-default/delta/v080-v090/apolloportaldb-v080-v090.sql)

查看ApolloPortalDB，应该已经存在`Users`表，并有一条初始记录。初始用户名是apollo，密码是admin。

|Id|Username|Password|Email|Enabled|
|-|-|-|-|-|
|1|apollo|$2a$10$7r20uS.BQ9uBpf3Baj3uQOZvMVvB1RN3PYoKE94gtz2.WAOuiiwXS|apollo@acme.com|1|

### 2. 重启Portal
如果是IDE启动的话，确保`-Dapollo_profile=github,auth`

### 3. 添加用户
超级管理员登录系统后打开`管理员工具 - 用户管理`即可添加用户。

### 4. 修改用户密码

超级管理员登录系统后打开`管理员工具 - 用户管理`，输入用户名和密码后即可修改用户密码，建议同时修改超级管理员apollo的密码。

## 实现方式二： 接入LDAP

从1.2.0版本开始，Apollo支持了ldap协议的登录，按照如下方式配置即可。

> 如果采用helm chart部署方式，建议通过配置方式实现，不用修改镜像，可以参考[启用 LDAP 支持](zh/deployment/distributed-deployment-guide#_241449-启用-ldap-支持)

### 1. OpenLDAP接入方式

#### 1.1 配置`application-ldap.yml`

解压`apollo-portal-x.x.x-github.zip`后，在`config`目录下创建`application-ldap.yml`，内容参考如下（[样例](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/resources/application-ldap-openldap-sample.yml)），相关的内容需要按照具体情况调整：

```yml
spring:
  ldap:
    base: "dc=example,dc=org"
    username: "cn=admin,dc=example,dc=org" # 配置管理员账号，用于搜索、匹配用户
    password: "password"
    search-filter: "(uid={0})"  # 用户过滤器，登录的时候用这个过滤器来搜索用户
    urls:
    - "ldap://localhost:389"

ldap:
  mapping: # 配置 ldap 属性
    object-class: "inetOrgPerson" # ldap 用户 objectClass 配置
    login-id: "uid" # ldap 用户惟一 id，用来作为登录的 id
    user-display-name: "cn" # ldap 用户名，用来作为显示名
    email: "mail" # ldap 邮箱属性
```

##### 1.1.1 基于memberOf过滤用户

OpenLDAP[开启memberOf特性](https://myanbin.github.io/post/enable-memberof-in-openldap.html)后，可以配置filter从而缩小用户搜索的范围：

```yml
spring:
  ldap:
    base: "dc=example,dc=org"
    username: "cn=admin,dc=example,dc=org" # 配置管理员账号，用于搜索、匹配用户
    password: "password"
    search-filter: "(uid={0})"  # 用户过滤器，登录的时候用这个过滤器来搜索用户
    urls:
    - "ldap://localhost:389"

ldap:
  mapping: # 配置 ldap 属性
    object-class: "inetOrgPerson" # ldap 用户 objectClass 配置
    login-id: "uid" # ldap 用户惟一 id，用来作为登录的 id
    user-display-name: "cn" # ldap 用户名，用来作为显示名
    email: "mail" # ldap 邮箱属性
  filter: # 配置过滤，目前只支持 memberOf
    memberOf: "cn=ServiceDEV,ou=DEV,dc=example,dc=org|cn=WebDEV,ou=DEV,dc=example,dc=org" # 只允许 memberOf 属性为 ServiceDEV 和 WebDEV 的用户访问
```

##### 1.1.2 基于Group过滤用户

从1.3.0版本开始支持基于Group过滤用户，从而可以控制只有特定Group的用户可以登录和使用apollo：

```yml
spring:
  ldap:
    base: "dc=example,dc=org"
    username: "cn=admin,dc=example,dc=org" # 配置管理员账号，用于搜索、匹配用户
    password: "password"
    search-filter: "(uid={0})"  # 用户过滤器，登录的时候用这个过滤器来搜索用户
    urls:
    - "ldap://localhost:389"

ldap:
  mapping: # 配置 ldap 属性
    object-class: "inetOrgPerson" # ldap 用户 objectClass 配置
    login-id: "uid" # ldap 用户惟一 id，用来作为登录的 id
    rdnKey: "uid" # ldap rdn key
    user-display-name: "cn" # ldap 用户名，用来作为显示名
    email: "mail" # ldap 邮箱属性
  group: # 启用group search，启用后只有特定group的用户可以登录apollo
    object-class: "posixGroup"  # 配置groupClassName
    group-base: "ou=group" # group search base
    group-search: "(&(cn=dev))" # group filter
    group-membership: "memberUid" # group memberShip eg. member or memberUid
```

#### 1.2 配置`startup.sh`

修改`scripts/startup.sh`，指定`spring.profiles.active`为`github,ldap`。

```bash
SERVICE_NAME=apollo-portal
## Adjust log dir if necessary
LOG_DIR=/opt/logs
## Adjust server port if necessary
SERVER_PORT=8070

export JAVA_OPTS="$JAVA_OPTS -Dspring.profiles.active=github,ldap"
```

### 2. Active Directory接入方式

#### 2.1 配置`application-ldap.yml`

解压`apollo-portal-x.x.x-github.zip`后，在`config`目录下创建`application-ldap.yml`，内容参考如下（[样例](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/resources/application-ldap-activedirectory-sample.yml)），相关的内容需要按照具体情况调整：

```yml
spring:
  ldap:
    base: "dc=example,dc=com"
    username: "admin" # 配置管理员账号，用于搜索、匹配用户
    password: "password"
    search-filter: "(sAMAccountName={0})"  # 用户过滤器，登录的时候用这个过滤器来搜索用户
    urls:
    - "ldap://1.1.1.1:389"

ldap:
  mapping: # 配置 ldap 属性
    object-class: "user" # ldap 用户 objectClass 配置
    login-id: "sAMAccountName" # ldap 用户惟一 id，用来作为登录的 id
    user-display-name: "cn" # ldap 用户名，用来作为显示名
    email: "userPrincipalName" # ldap 邮箱属性
  filter: # 可选项，配置过滤，目前只支持 memberOf
    memberOf: "CN=ServiceDEV,OU=test,DC=example,DC=com|CN=WebDEV,OU=test,DC=example,DC=com" # 只允许 memberOf 属性为 ServiceDEV 和 WebDEV 的用户访问
```

#### 2.2 配置`startup.sh`

修改`scripts/startup.sh`，指定`spring.profiles.active`为`github,ldap`。

```bash
SERVICE_NAME=apollo-portal
## Adjust log dir if necessary
LOG_DIR=/opt/logs
## Adjust server port if necessary
SERVER_PORT=8070

export JAVA_OPTS="$JAVA_OPTS -Dspring.profiles.active=github,ldap"
```

### 3. ApacheDS接入方式

#### 3.1 配置`application-ldap.yml`

解压`apollo-portal-x.x.x-github.zip`后，在`config`目录下创建`application-ldap.yml`，内容参考如下（[样例](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/resources/application-ldap-apacheds-sample.yml)），相关的内容需要按照具体情况调整：

```yml
spring:
  ldap:
    base: "dc=example,dc=com"
    username: "uid=admin,ou=system" # 配置管理员账号，用于搜索、匹配用户
    password: "password"
    search-filter: "(uid={0})"  # 用户过滤器，登录的时候用这个过滤器来搜索用户
    urls:
    - "ldap://localhost:10389"

ldap:
  mapping: # 配置 ldap 属性
    object-class: "inetOrgPerson" # ldap 用户 objectClass 配置
    login-id: "uid" # ldap 用户惟一 id，用来作为登录的 id
    user-display-name: "displayName" # ldap 用户名，用来作为显示名
    email: "mail" # ldap 邮箱属性
```

##### 3.1.1 基于Group过滤用户

从1.3.0版本开始支持基于Group过滤用户，从而可以控制只有特定Group的用户可以登录和使用apollo：

```yml
spring:
  ldap:
    base: "dc=example,dc=com"
    username: "uid=admin,ou=system" # 配置管理员账号，用于搜索、匹配用户
    password: "password"
    search-filter: "(uid={0})"  # 用户过滤器，登录的时候用这个过滤器来搜索用户
    urls:
    - "ldap://localhost:10389"

ldap:
  mapping: # 配置 ldap 属性
    object-class: "inetOrgPerson" # ldap 用户 objectClass 配置
    login-id: "uid" # ldap 用户惟一 id，用来作为登录的 id
    rdnKey: "cn" # ldap rdn key
    user-display-name: "displayName" # ldap 用户名，用来作为显示名
    email: "mail" # ldap 邮箱属性
  group: # 配置ldap group，启用后只有特定group的用户可以登录apollo
    object-class: "groupOfNames"  # 配置groupClassName
    group-base: "ou=group" # group search base
    group-search: "(&(cn=dev))" # group filter
    group-membership: "member" # group memberShip eg. member or memberUid
```

#### 3.2 配置`startup.sh`

修改`scripts/startup.sh`，指定`spring.profiles.active`为`github,ldap`。

```bash
SERVICE_NAME=apollo-portal
## Adjust log dir if necessary
LOG_DIR=/opt/logs
## Adjust server port if necessary
SERVER_PORT=8070

export JAVA_OPTS="$JAVA_OPTS -Dspring.profiles.active=github,ldap"
```
## 实现方式三： 接入OIDC

从 1.8.0 版本开始支持 OpenID Connect 登录, 这种实现方式的前提是已经部署了 OpenID Connect 登录服务  
配置前需要准备:
* OpenID Connect 的提供者配置端点(符合 RFC 8414 标准的 issuer-uri), 需要是 **https** 的, 例如 https://host:port/auth/realms/apollo/.well-known/openid-configuration
* 在 OpenID Connect 服务里创建一个 client, idToken 的签名算法必须设置为 **RS256**, 获取 client-id 以及对应的 client-secret

### 1. 配置 `application-oidc.yml`

解压`apollo-portal-x.x.x-github.zip`后，在`config`目录下创建`application-oidc.yml`，内容参考如下（[样例](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/resources/application-oidc-sample.yml)），相关的内容需要按照具体情况调整：

#### 1.1 最小配置

```yml
server:
  # 解析反向代理请求头
  forward-headers-strategy: framework
spring:
  security:
    oauth2:
      client:
        provider:
          # provider-name 是 oidc 提供者的名称, 任意字符均可, registration 的配置需要用到这个名称
          <fill-in-the-provider-name-here>:
            # 必须是 https, oidc 的 issuer-uri
            # 例如 你的 issuer-uri 是 https://host:port/auth/realms/apollo/.well-known/openid-configuration, 那么此处只需要配置 https://host:port/auth/realms/apollo 即可, spring boot 处理的时候会加上 /.well-known/openid-configuration 的后缀
            issuer-uri: https://host:port/auth/realms/apollo
        registration:
          # registration-name 是 oidc 客户端的名称, 任意字符均可, oidc 登录必须配置一个 authorization_code 类型的 registration
          <fill-in-the-registration-name-here>:
            # oidc 登录必须配置一个 authorization_code 类型的 registration
            authorization-grant-type: authorization_code
            client-authentication-method: client_secret_basic
            # client-id 是在 oidc 提供者处配置的客户端ID, 用于登录 provider
            client-id: apollo-portal
            # provider 的名称, 需要和上面配置的 provider 名称保持一致
            provider: <fill-in-the-provider-name-here>
            # openid 为 oidc 登录的必须 scope, 此处可以添加其它自定义的 scope
            scope:
              - openid
            # client-secret 是在 oidc 提供者处配置的客户端密码, 用于登录 provider
            # 从安全角度考虑更推荐使用环境变量来配置, 环境变量的命名规则为: 将配置项的 key 当中的 点(.)、横杠(-)替换为下划线(_), 然后将所有字母改为大写, spring boot 会自动处理符合此规则的环境变量
            # 例如 spring.security.oauth2.client.registration.<fill-in-the-registration-name-here>.client-secret -> SPRING_SECURITY_OAUTH2_CLIENT_REGISTRATION_<FILL_IN_THE_REGISTRATION_NAME_HERE>_CLIENT_SECRET (<FILL_IN_THE_REGISTRATION_NAME_HERE> 可以替换为自定义的 oidc 客户端的名称)
            client-secret: d43c91c0-xxxx-xxxx-xxxx-xxxxxxxxxxxx

```

#### 1.2 扩展配置
* 如果 OpenID Connect 登录服务支持 client_credentials 模式, 还可以再配置一个 client_credentials 类型的 registration, 用于 apollo-portal 作为客户端请求其它被 oidc 保护的资源
* 如果 OpenID Connect 登录服务支持 jwt, 还可以配置 ${spring.security.oauth2.resourceserver.jwt.issuer-uri}, 以支持通过 jwt 访问 apollo-portal

```yml
server:
  # 解析反向代理请求头
  forward-headers-strategy: framework
spring:
  security:
    oauth2:
      client:
        provider:
          # provider-name 是 oidc 提供者的名称, 任意字符均可, registration 的配置需要用到这个名称
          <fill-in-the-provider-name-here>:
            # 必须是 https, oidc 的 issuer-uri, 和 jwt 的 issuer-uri 一致的话直接引用即可, 也可以单独设置
            issuer-uri: ${spring.security.oauth2.resourceserver.jwt.issuer-uri}
        registration:
          # registration-name 是 oidc 客户端的名称, 任意字符均可, oidc 登录必须配置一个 authorization_code 类型的 registration
          <fill-in-the-registration-name-here>:
            # oidc 登录必须配置一个 authorization_code 类型的 registration
            authorization-grant-type: authorization_code
            client-authentication-method: client_secret_basic
            # client-id 是在 oidc 提供者处配置的客户端ID, 用于登录 provider
            client-id: apollo-portal
            # provider 的名称, 需要和上面配置的 provider 名称保持一致
            provider: <fill-in-the-provider-name-here>
            # openid 为 oidc 登录的必须 scope, 此处可以添加其它自定义的 scope
            scope:
              - openid
            # client-secret 是在 oidc 提供者处配置的客户端密码, 用于登录 provider
            # 从安全角度考虑更推荐使用环境变量来配置, 环境变量的命名规则为: 将配置项的 key 当中的 点(.)、横杠(-)替换为下划线(_), 然后将所有字母改为大写, spring boot 会自动处理符合此规则的环境变量
            # 例如 spring.security.oauth2.client.registration.<fill-in-the-registration-name-here>.client-secret -> SPRING_SECURITY_OAUTH2_CLIENT_REGISTRATION_<FILL_IN_THE_REGISTRATION_NAME_HERE>_CLIENT_SECRET (<FILL_IN_THE_REGISTRATION_NAME_HERE> 可以替换为自定义的 oidc 客户端的名称)
            client-secret: d43c91c0-xxxx-xxxx-xxxx-xxxxxxxxxxxx
          # registration-name-client 是 oidc 客户端的名称, 任意字符均可, client_credentials 类型的 registration 为选填项, 可以不配置
          registration-name-client:
            # client_credentials 类型的 registration 为选填项, 用于 apollo-portal 作为客户端请求其它被 oidc 保护的资源, 可以不配置
            authorization-grant-type: client_credentials
            client-authentication-method: client_secret_basic
            # client-id 是在 oidc 提供者处配置的客户端ID, 用于登录 provider
            client-id: apollo-portal
            # provider 的名称, 需要和上面配置的 provider 名称保持一致
            provider: <fill-in-the-provider-name-here>
            # openid 为 oidc 登录的必须 scope, 此处可以添加其它自定义的 scope
            scope:
              - openid
            # client-secret 是在 oidc 提供者处配置的客户端密码, 用于登录 provider, 多个 registration 的密码如果一致可以直接引用
            client-secret: ${spring.security.oauth2.client.registration.registration-name.client-secret}
      resourceserver:
        jwt:
          # 必须是 https, jwt 的 issuer-uri
          # 例如 你的 issuer-uri 是 https://host:port/auth/realms/apollo/.well-known/openid-configuration, 那么此处只需要配置 https://host:port/auth/realms/apollo 即可, spring boot 处理的时候会自动加上 /.well-known/openid-configuration 的后缀
          issuer-uri: https://host:port/auth/realms/apollo
```

#### 1.3 用户身份（用户名）配置

Apollo 默认使用 token 的 subject（`sub`）作为 Apollo 用户身份（`Users.Username`）。很多企业 OpenID
Connect 服务的 `sub` 是一个不透明的 UUID, 真正的登录名或工号在 `preferred_username` 等其他 claim 中。可以在
`application-oidc.yml` 中配置作为 Apollo 用户身份的 claim。

* oidc 交互式登录和 jwt 方式登录的用户身份配置项均为 `spring.security.oidc.user-id-claim-name`,
  未配置的情况下默认取 token 的 subject（`sub`）
* 该 claim 同时作用于 oidc 交互式登录和 jwt 登录, 保证两条路径解析出相同的 Apollo 用户身份
* 当配置的 claim 在 token 中缺失或为空时, 登录会被拒绝, 而不是回退到 subject, 从而避免同一主体在 oidc 和 jwt
  两条路径上被创建成两个不同的 Apollo 用户
* 该改动是非破坏性的, 不配置该项即保持当前基于 `sub` 的行为

该 claim 的值会成为 Apollo 的登录身份（`Users.Username`）并决定授权, 因此需要谨慎选择。所选 claim 必须由身份
提供方控制, 且唯一、不可变、不可重新分配、不可由用户自行修改, 因为一旦其值与已有的 `Users.Username` 冲突,
Apollo 会复用该账户及其角色乃至超级管理员权限。`Users.Username` 最长 64 个字符, 且 OpenID Connect 规范指出
`preferred_username` 和 `email` 等 claim 并不保证稳定或唯一。只有当你的身份提供方能够保证上述属性时才使用此类
claim, 并在启用前核对现有的用户名映射关系。

##### 1.3.1 用户身份配置示例

* 例如, 在确认身份提供方以稳定、唯一且不可变的方式签发该 claim 后, 使用 `preferred_username` 作为 Apollo 用户身份的 claim

```yml
spring:
  security:
    oidc:
      user-id-claim-name: "preferred_username"

```

#### 1.4 用户显示名配置

用户的显示名支持自定义配置, 在 `application-oidc.yml` 添加配置项即可

* 可以使用的 oidc 标准 claim name
  详见 https://openid.net/specs/openid-connect-core-1_0.html#StandardClaims , 非标准个性化 claim
  name 请咨询你的 OpenID Connect 登录服务管理员
* oidc 交互式登录用户的显示名配置项为 `spring.security.oidc.user-display-name-claim-name`,
  未配置的情况下默认取 `preferred_username`, 该字段为空则尝试获取 `name`
* oidc jwt 方式登录用户的显示名配置项为 `spring.security.oidc.jwt-user-display-name-claim-name`,
  无默认值

##### 1.4.1 用户显示名配置示例

* 例如在进行 oidc 交互式登录时使用 `name` 作为显示名, 则配置如下

```yml
spring:
  security:
    oidc:
      user-display-name-claim-name: "name"

```

* 例如在进行 oidc 交互式登录时使用 `email` 作为显示名, 则配置如下

```yml
spring:
  security:
    oidc:
      user-display-name-claim-name: "email"

```

* jwt 的标准 claim name (https://tools.ietf.org/html/rfc7519#section-4) 里面没有适合作为用户显示名的字段,
  所以需要 OpenID Connect 登录服务管理员添加非标准的个性化字段
* 例如使用 oidc jwt 登录时, OpenID Connect 登录服务提供了一个名为 `user_display_name` 的个性化字段,
  你想要将这个字段作为显示名, 则配置如下

```yml
spring:
  security:
    oidc:
      jwt-user-display-name-claim-name: "user_display_name"

```

* 支持同时配置 oidc 交互式登录名 和 oidc jwt 登录名
* 例如根据登录方式不同, 进行 oidc 交互式登录时候使用 `name` 作为显示名,
  进行 oidc jwt 登录时使用 `user_display_name` 作为显示名, 则配置如下

```yml
spring:
  security:
    oidc:
      user-display-name-claim-name: "name"
      jwt-user-display-name-claim-name: "user_display_name"

```

### 2. 配置 `startup.sh`

修改`scripts/startup.sh`，指定`spring.profiles.active`为`github,oidc`。

```bash
SERVICE_NAME=apollo-portal
## Adjust log dir if necessary
LOG_DIR=/opt/logs
## Adjust server port if necessary
SERVER_PORT=8070

export JAVA_OPTS="$JAVA_OPTS -Dspring.profiles.active=github,oidc"
```

### 3. 配置 apollo-portal 启用 https
#### 3.1 添加反向代理 header
这里以 nginx 为例, 将以下配置直接添加或者 include (推荐) 到 nginx 的 http 配置段内
```nginx
server {
    listen 80 default_server;

    location / {
        # 把 80 端口的请求全部都重定向到 https
        return 301 https://$http_host$request_uri;
    }
}
server {
    # nginx 版本较低不支持 http2 的, 则配置 listen 443 ssl;
    listen 443 ssl http2;
    server_name xxx;

    # ssl 证书, nginx 需要使用完整证书链的证书
    ssl_certificate /etc/nginx/ssl/xxx.crt;
    ssl_certificate_key /etc/nginx/ssl/xxx.key;
    # ... 其余 ssl 配置

    location / {
        proxy_pass http://apollo-portal-dev:8070;
        proxy_set_header x-real-ip $remote_addr;
        proxy_set_header x-forwarded-for $proxy_add_x_forwarded_for;
        # ！！！这里必须是 $http_host, 如果配置成 $host 会导致跳转的时候端口错误
        proxy_set_header host $http_host;
        proxy_set_header x-forwarded-proto $scheme;
        proxy_http_version 1.1;
    }
}

```

#### 3.2 检查 application-oidc.yml 配置
在 `application-oidc.yml` 里必须存在配置项 `server.forward-headers-strategy=framework`

```yml
server:
  # 解析反向代理请求头
  forward-headers-strategy: framework

```

#### 3.3 添加 OpenID Connect 登录服务的重定向地址白名单
出于安全考虑, 一般来说 OpenID Connect 登录服务对重定向的地址会有白名单限制, 所以需要将 apollo-portal 的 https 地址添加到白名单才能正常重定向

## 实现方式四： 接入公司的统一登录认证系统

这种实现方式的前提是公司已经有统一的登录认证系统，最常见的比如SSO、LDAP等。接入时，实现以下SPI。其中UserService和UserInfoHolder是必须要实现的。

接口说明如下：
* UserService（Required）：用户服务，用来给Portal提供用户搜索相关功能
* UserInfoHolder（Required）：获取当前登录用户信息，SSO一般都是把当前登录用户信息放在线程ThreadLocal上
* LogoutHandler（Optional）：用来实现登出功能
* SsoHeartbeatHandler（Optional）：Portal页面如果长时间不刷新，登录信息会过期。通过此接口来刷新登录信息

可以参考apollo-portal下的[com.ctrip.framework.apollo.portal.spi](https://github.com/apolloconfig/apollo/tree/master/apollo-portal/src/main/java/com/ctrip/framework/apollo/portal/spi)这个包下面的四个实现：

1. defaultimpl：默认实现，全局只有apollo一个账号
2. ctrip：ctrip实现，接入了SSO并实现用户搜索、查询接口
3. springsecurity: spring security实现，可以新增用户，修改用户密码等
4. ldap: [@pandalin](https://github.com/pandalin)和[codepiano](https://github.com/codepiano)贡献的ldap实现

实现了相关接口后，可以通过[com.ctrip.framework.apollo.portal.configuration.AuthConfiguration](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/java/com/ctrip/framework/apollo/portal/spi/configuration/AuthConfiguration.java)在运行时替换默认的实现。

接入SSO的思路如下：

1. SSO会提供一个jar包，需要配置一个filter
2. filter会拦截所有请求，检查是否已经登录
3. 如果没有登录，那么就会跳转到SSO的登录页面
4. 在SSO登录页面登录成功后，会跳转回apollo的页面，带上认证的信息
5. 再次进入SSO的filter，校验认证信息，把用户的信息保存下来，并且把用户凭证写入cookie或分布式session，以免下次还要重新登录
6. 进入Apollo的代码，Apollo的代码会调用UserInfoHolder.getUser获取当前登录用户

注意，以上1-5这几步都是SSO的代码，不是Apollo的代码，Apollo的代码只需要你实现第6步。

>注：运行时使用不同的实现是通过[Profiles](http://docs.spring.io/autorepo/docs/spring-boot/current/reference/html/boot-features-profiles.html)实现的，比如你自己的sso实现是在`custom` profile中的话，在打包脚本中可以指定-Dapollo_profile=github,custom。其中`github`是Apollo必须的一个profile，用于数据库的配置，`custom`是你自己实现的profile。同时需要注意在[AuthConfiguration](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/java/com/ctrip/framework/apollo/portal/spi/configuration/AuthConfiguration.java)中修改默认实现的条件
，从`@ConditionalOnMissingProfile({"ctrip", "auth", "ldap"})`改为`@ConditionalOnMissingProfile({"ctrip", "auth", "ldap", "custom"})`。

### 不修改 Apollo 源码的集成方式：自建启动工程

如果需要在公司认证与内置 `auth` 之间切换，又不想修改 Apollo 源码，可以保留官方组件，把装配逻辑放在自己的 Spring Boot 启动工程中。这里的依赖必须是**普通 JAR**，不是发行 ZIP 中可直接执行的 Spring Boot JAR。

#### 1. 准备普通 JAR 依赖

构建基础组件时跳过 Spring Boot 可执行包重打包，并把组件安装到本地或内部 Maven 仓库：

```bash
mvn -Dspring-boot.repackage.skip=true install
```

在自己的工程中通过 Maven 引入 `apollo-portal` 及其传递依赖。不要把发行包中的可执行 JAR 当作普通依赖。

启动工程还需要与所嵌入的 Apollo 版本对齐 Spring Boot 依赖版本：导入与 Apollo 根 `pom.xml` 中 `spring-boot.version` 一致的 `spring-boot-dependencies` BOM（当前 master 为 `4.1.1`）：

```xml
<dependencyManagement>
  <dependencies>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-dependencies</artifactId>
      <version>4.1.1</version>
      <type>pom</type>
      <scope>import</scope>
    </dependency>
  </dependencies>
</dependencyManagement>
```

不导入该 BOM 时，Maven 可能通过 `httpclient5` 等传递依赖选中较旧的 SLF4J（例如 `slf4j-api:1.7.36`），导致两种 profile 都在 Logback 启动阶段失败。

#### 2. 在自己的扫描配置中排除官方启动配置

下面的配置用于说明需要保留的扫描范围和需要排除的配置类。它会保留公共配置与 OpenAPI 配置，同时避免官方 `PortalApplication` 和整个 `AuthConfiguration` 配置族被重复装配：

```java
@PropertySource(value = {"classpath:portal.properties"})
@EnableAutoConfiguration
@AutoConfigurationPackage(basePackages = {"com.ctrip.framework.apollo.portal", "com.yourcompany.apollo"})
@EnableTransactionManagement
@EnableAspectJAutoProxy
@ComponentScan(
    basePackageClasses = {
        ApolloCommonConfig.class,
        PortalApplication.class,
        PortalOpenApiConfig.class
    },
    excludeFilters = {
        @ComponentScan.Filter(
            type = FilterType.ASSIGNABLE_TYPE,
            classes = PortalApplication.class),
        @ComponentScan.Filter(
            type = FilterType.REGEX,
            pattern = "com\\.ctrip\\.framework\\.apollo\\.portal\\.spi"
                + "\\.configuration\\.AuthConfiguration(\\$.*)?")
    })
```

同时保留 `PortalApplication` 的 `portal.properties` 属性源及默认端口 8070，或在启动工程中提供等价配置。自动配置、事务管理和 AOP 也应保持启用。

启动类还需导入 `org.springframework.boot.autoconfigure.AutoConfigurationPackage`，确保 Portal 的 JPA 仓库（包括 `UserRepository`）能够被发现。

其中 `com.yourcompany.apollo` 是占位符，请替换为启动类及公司 Repository 所在的实际包名。

不要只排除两个默认嵌套类，因为外层 `AuthConfiguration` 仍可能重新注册它们；也不要在自己的启动入口中再次导入官方 `PortalApplication`。本示例假定使用内嵌服务器并以可执行 JAR 运行。在 WAR 部署中，Servlet 容器可以独立于 `@ComponentScan` 发现 Portal 的 `ServletInitializer`，从而启动 `PortalApplication` 并恢复被排除的配置；请使用可执行包装 JAR，或阻止该初始化器运行。

#### 3. 用两个互斥 profile 装配认证

公司认证放在自己的配置类中，并限制为 `company & !auth`：

```java
@Configuration
@Profile("company & !auth")
@EnableMethodSecurity
class CompanyAuthConfiguration {
    // 提供公司 UserService、UserInfoHolder
    // 提供 LogoutHandler、SsoHeartbeatHandler（可按需使用默认实现）
    // 注册接入公司 SSO 的 SecurityFilterChain
}
```

切回内置认证时恢复官方配置：

```java
@Configuration
@Profile("auth & !company")
@Import(AuthConfiguration.class)
class BuiltinAuthConfiguration {
}
```

在自己的启动入口中显式导入这两个配置类。公司认证相关的 Bean 和 Filter 也应受同样的互斥 profile 条件限制。

公司 SSO 校验成功后，必须在 `PortalUserSessionFilter` 执行前建立已认证的 Spring Security `SecurityContext`，并确保后续请求能够恢复该状态。只把用户信息写进自己的 `ThreadLocal` 不足以完成接入。如果自定义登录过滤器直接设置 `SecurityContextHolder` 而不是使用标准的认证过滤器，还应在重定向前调用 Spring Security 的会话认证策略以轮换 Session ID，并调用 `SecurityContextRepository.saveContext`；否则登录前的 Session ID 会继续使用，在 Spring Security 7 的默认配置下可能在重定向后丢失认证状态。如果还需要 UserToken，自定义安全链应接入 `UserTokenAuthenticationFilter`，不要排除独立的 `AuthFilterConfiguration`。

启用 UserToken 时，`UserService.findByUserId` 必须把目录账号状态映射到 `UserInfo.enabled`：有效账号取值 `1`（字段默认值为 `0`）。未设置该值时 Portal 登录仍可能成功，但创建 Token 会以 `User is disabled` 失败。另外，仅使用 UserToken 的请求没有 SSO 会话，自定义 `UserInfoHolder` 必须从 Spring Security principal 解析 Token 所属用户，供权限检查使用（`UserTokenAuthenticationFilter` 设置的 `UserTokenAuthenticationToken` 的 principal 为用户 ID）。同一查找也用于 UserToken 认证，因此即使用户的目录账号仍有效，只要已失去 Portal 成员资格，也应拒绝其 Token；务必验证移除成员资格后已有 Token 无法继续使用。`UserInfo.email` 也必须非空：`AppService` 在创建/更新应用时会把该邮箱写入 owner，空值会导致应用写操作失败。`UserInfoHolder` 应通过 `getName()` 提供显示名，而不仅是用户 ID；否则审计记录会将操作者记为 `anonymous`。审计显示名还要限制在审计列长度内：默认 MySQL 的 `AuditLog.Operator` 为 64 字符，而 `Users.UserDisplayName` 允许 512 字符；对超长名称应截断或回退到短稳定 ID。移除前成员的目录映射之前，先撤销其 Create Application 和 Manage App Master 角色；`findByUserId` 返回 `null` 也会让 `ServerPermissionOpenApiService` 拒绝移除这些角色，因此应先清理角色，或保留 `enabled=0` 的记录直到清理完成。

#### 4. 使用同一个集成包重启切换

```text
公司认证：-Dspring.profiles.active=github,company
内置认证：-Dspring.profiles.active=github,auth
```

两种模式只能择一启用，切换需要重启，不是运行时热切换。

上线前至少验证：公司登录、退出、会话过期、`/openapi/v1/*` 调用，以及切回 `auth` 后的账号密码登录。升级 Apollo 时，还应同步检查启动扫描范围、认证链和依赖版本。

#### 5. 公司 SSO 安全链的生产检查

在已有 Portal 于内置认证和公司认证之间切换前，请确认：

- 公司 `SecurityFilterChain` 必须放行 Apollo 的免认证 URL（包括 `/openapi/**`），不要把它们重定向到公司 SSO；这样有效的 OpenAPI 消费者 Token 请求才能到达 `ConsumerAuthenticationFilter`。启用 UserToken 时，应把 `UserTokenAuthenticationFilter` 放在用户名密码过滤器之前；当 UserToken 请求同时带有已有 Portal 会话时，保留 Token principal，公司 SSO 过滤器不要用会话用户覆盖它。消费者 Token 客户端应避免携带 Portal 会话 Cookie：如果存在有效会话，`PortalUserSessionFilter` 会把请求标记为已认证，`ConsumerAuthenticationFilter` 会跳过消费者 Token 校验，于是请求会以会话用户的权限执行。如果 Portal 页脚通过 iframe 加载 `/sso_heartbeat`，公司安全链应像内置链一样配置 `http.headers(headers -> headers.frameOptions(frameOptions -> frameOptions.sameOrigin()))`。由于 `/openapi/**` 会被放行，`PortalUserSessionFilter` 会把任何已认证的 SSO 身份当作 Portal 用户；在建立或恢复 SSO 身份前，应要求该身份对应一个启用（enabled）的 Portal 账号，而不能只看是否存在保留的 `enabled=0` 记录或角色分配，因为 `anyRequest()` 上的角色检查覆盖不到 `/openapi/**`。
- 如果把公司自定义 `Filter` 作为 bean 加入 `SecurityFilterChain`，Spring Boot 也会把它注册到 Servlet 容器，导致同一请求可能被校验两次。请像 `AuthFilterConfiguration` 一样用 `FilterRegistrationBean.setEnabled(false)` 关闭 Servlet 注册，或直接在安全链内部构造该过滤器。
- 没有应用角色的新 SSO 成员仍可能通过 `ItemController.getItem` 读取私有命名空间的值，条件是其环境未列入 `configView.memberOnly.envs`；默认 MySQL 种子数据只列出了 `pro`。请在扩大成员范围前检查该配置，并用无角色账号在每个受保护环境中验证访问权限。
- 保持 Spring Security 的默认匿名 principal 名称（`anonymousUser`）。如果把匿名 principal 改名，`PortalUserSessionFilter` 会把它当作已认证用户，`UserTypeResolverFilter` 仍会报告 `ANONYMOUS`；请验证未携带凭据或 Cookie 的 `/openapi/**` 请求返回 401。还应确保真实 SSO 账号的 `Authentication.getName()` 非空且不是 `anonymousUser`；`PortalUserSessionFilter` 即使用户已认证也会拒绝这两个值，因此有效的 `SESSION` Cookie 可能每个 OpenAPI 请求都被当作过期。
- 如果选择不接入 `UserTokenAuthenticationFilter`，还应禁用 UserToken 的创建和轮换（例如拦截 `POST /openapi/v1/user-tokens` 和 `POST /openapi/v1/user-tokens/{tokenId}/rotate`），同时保留 list、revoke、delete 接口可用，以便检查和撤销已有 Token；或者在暴露这些操作时保留 Token 认证。否则 `PortalManagementController` 仍允许启用的公司用户创建无法在公司模式下通过认证的 Token。
- 如果该安全链还配置了 JWT 资源服务器，对被 `UserTokenAuthenticationFilter.resolveUserToken` 识别为 UserToken 的 OpenAPI 请求跳过 JWT 转换/解析，与内置 OIDC 链保持一致；否则有效的 UserToken 可能在用户 Token 过滤器之前被拒绝。
- 如果自定义安全链接受通过 JWT 认证的 Portal 用户，请注意 `UserTypeResolverFilter` 会把启用成员的只读 JWT 归类为 `USER`。由于 `/openapi/**` 被放行，`PortalManagementController` 可能在不检查 JWT scope 的情况下签发权限更大的 UserToken。请对 UserToken 创建、轮换和凭据读取要求适当的 JWT scope 或交互式会话；否则超级管理员的只读 JWT 可以通过 `PortalManagementController.getConsumerTokenByAppId` 读取完整的消费者 Token。请验证只读 JWT 无法创建、轮换或读取 Token。
- 不要在 GET 请求中直接注销：Spring Security 对 GET 跳过 CSRF 校验，`SameSite=Lax` 仍会在顶层跨站导航时发送 Cookie，第三方链接可能触发注销。可以保留 Portal 的链接，但让 GET 显示确认表单，由用户提交带 CSRF 的 POST 来使公司会话失效并清除 Spring Security 认证；Apollo 的 `DefaultLogoutHandler` 只会重定向到 `/`。
- 与内置安全链的 CSRF 行为保持一致。内置链关闭了 CSRF；如果自定义链保留 CSRF，需要配置 Spring Security 以支持 Angular 的 `XSRF-TOKEN` Cookie 和 `X-XSRF-TOKEN` 请求头，并验证 `POST /openapi/v1/user-tokens` 等 Portal 写操作。像 `scripts/openapi/bash/openapi.sh` 这类只带 `Authorization` 请求头、没有 XSRF Cookie 的 Token API 客户端，在开启 CSRF 时写操作会收到 403。可以像内置链一样关闭 CSRF，或增加一条 CSRF 策略：对无状态 Token 请求放行，同时保留对会话 Cookie 写操作的防护，并验证两条路径。
- 当浏览器通过 `/openapi/**` 访问且会话过期时，非 OIDC profile 下 `PortalUserSessionFilter` 会重定向到 `/signin`。由于 `/signin` 在 Apollo 的免认证 URL 列表中，需要让公司安全链接管 `/signin` 并重定向到公司 SSO，或自定义会话过期入口；否则会展示内置密码登录页，而当前公司认证配置并没有对应的表单登录处理器。对于 API/OpenAPI 请求，会话过期时应返回 401，而不是重定向到返回 200 HTML 的 SSO 登录页；否则 Angular 客户端可能在请求内跟随同源重定向，把未到达 Portal 的 POST（例如 Token 撤销）误判为成功。交互式登录应使用页面重载，并在重试后验证 Token 状态。
- 角色、超级管理员状态和 UserToken 都以用户 ID 为键。请确保公司与内置认证的用户 ID 稳定且不冲突；对 ID 被重新映射的账号撤销 Token。切换前还应确认现有自动化使用的 operator ID 在两种模式下都能解析：消费者读请求可能成功，但写操作会因 `ItemController.resolveOperator` 通过当前 `UserService` 校验 operator 而失败。该校验只确认 operator 记录存在；保留的 `enabled=0` 记录也会通过，因此写操作仍可能记录一位已离职员工为修改人。两种模式下都要求自动化账号处于启用状态，并在切换时核对实际记录的修改人。在盘点要撤销的 Token 前，先在所有旧实例上冻结 UserToken 创建和轮换，然后排空 Token 认证请求和浏览器会话请求；否则浏览器会话可能在盘点之后为被重新映射的 ID 新签发 Token，使其在切换后仍然存活。请确认旧 Token 已被拒绝后再恢复流量；`UserTokenService.authenticate` 保存最近使用信息时不做版本校验，因此并发中的保存可能覆盖同时发生的撤销。映射后的用户 ID 还必须适配部署 schema 中所有存储该 ID 的表：`Users.Username` 和 `UserToken.UserId` 为 64 字符，而默认 MySQL schema 的 `Favorite.UserId` 只有 32 字符；请验证添加收藏等写操作。映射后的用户 ID 不应包含路径分隔符（`/` 和 `\`）：`ConfigFileUtils` 会在完整 ZIP 导出路径中嵌入 owner ID，而 `ConfigsImportService` 会按这两种分隔符切分，因此像 `DOMAIN\alice` 这样的 ID 可能让导入过程把 app ID 当作环境并静默跳过该应用；请验证完整的 ZIP 导出/导入往返。如果启用了 `namespace.lock.switch`，重新映射编辑者 ID 后，待处理的变更仍锁定在旧 ID 下：`NamespaceAcquireLockAspect` 会拒绝后续编辑，而 `ReleaseService.checkLock` 可能让同一用户在新的 ID 下发布自己的变更。请在重新映射 ID 前通过正常评审处理或回滚这些待处理变更。
- Portal 会话默认使用 JDBC 存储。切换 profile 前应使已有会话失效，或隔离会话存储，并验证另一 profile 签发的 Cookie 已不能继续访问。如果回滚到某个 profile，也要让该 profile 之前的会话失效，并验证旧 Cookie 会被拒绝：`PortalUserSessionFilter` 恢复已保存的认证时不会重新检查 `Users.Enabled`，因此快速进行 `auth -> company -> auth` 切换时，原先的 JDBC 会话如果仍存在，可能让被禁用的用户恢复访问。会话持久化时，应使用 Spring Security 的 Jackson 模块支持的 `Authentication`/principal 类型（例如 principal 为字符串的 `UsernamePasswordAuthenticationToken`），或替换 `SpringSessionConfig` 的 `springSessionConversionService`，让其私有 mapper 注册自定义 principal 的 mix-in；只在应用自己的 mapper 上注册 mix-in 不会作用于 JDBC 会话序列化器。并验证第二个请求能够恢复该会话。启动应用的当前配置在两个 profile 下都应保留 `spring.session.store-type=jdbc`；否则应用级 `application.yml` 可能覆盖 Portal 的默认值，使 `SpringSessionConfig` 不启用 JDBC 转换配置。
- Portal 默认的会话 Cookie 使用 `SameSite=Lax`（`server.servlet.session.cookie.same-site`）。跨站 POST 回调（例如 OIDC `form_post`）不会携带会话 Cookie，即使是处理登录的节点也可能丢失保存的登录状态。应使用受支持的 GET 回调；如必须使用 `SameSite=None`，只应在公司 profile 中设置（例如在 `application-company.yml` 中），同时保留公司会话写操作的 CSRF 防护；如果全局设置为 `SameSite=None`，该设置也会作用于禁用了 CSRF 的 `auth` 链，导致浏览器可以发起跨站已认证 POST。如果使用跨站 `form_post` 回调，Spring Security 的默认 CSRF 匹配器会拒绝该回调 POST，因为身份提供方无法提供 Portal 的 XSRF Token；请只将该回调 POST 从 CSRF 匹配器中豁免，校验 OIDC `state`，并对 Portal 写操作保留 CSRF 防护。请在浏览器中验证回调。

#### 6. 用户管理、升级与 Token 切换

- Portal 内置的用户管理接口（创建、更新、启用/禁用）要求 `UserService` 支持这些操作；内置实现是 `SpringSecurityUserService`。只读的公司 `UserService` 可以支持登录和搜索，但这些管理接口会拒绝操作。切换前应在公司目录中预置账号，或提供完整实现。
- 切回 `auth` 前，审计仅用于目录查询的消费者 Token。Portal 的 View Permissions 对话框和 `ConsumerService.revokeConsumerRole` 只覆盖应用和命名空间角色，因此消费者的 `allowManageUsers` 系统角色可能被隐藏；请直接检查 `allowManageUsers`，如果不再需要该授权，应停用该消费者或重新创建不带该授权的消费者。`ConsumerService.deleteConsumer` 会使其 Token 失效并移除全部角色；在为此重建消费者前，请盘点并恢复其不相关的授权，并把所有客户端迁移到新的 Token。消费者同时具有 `ManageUsers` 和有效 `operator` 时，可以通过 `UserController` 创建/更新本地用户或启用账号，而不需要超级管理员校验；移除授权后依赖该消费者的目录查询可能返回 403，因此请先迁移这些查询。恢复授权时请注意：`ConsumerService` 会把命名空间的 modify 或 release 任一权限都报告为 `NamespaceRole`，而 `assignNamespaceRoleToConsumer` 会同时授予两者，因此仅有 modify 权限的消费者可能通过 View Permissions 对话框重新获得 release 权限；请在删除前检查底层 `ConsumerRole` 绑定，避免通过这个合并操作恢复单一权限。通过 Portal 重建消费者还会因为 UI 省略 `expires` 而把有效期延长到 2099，且除非 `rateLimitEnabled` 为 true 否则不会启用限流；请在删除前记录这两个限制，并在重建时显式设置。
- 切回 `auth` 前还应审查仅为目录查询签发的 UserToken。当 owner 仍保留 `ManageUsers` 时，携带系统级 `user:manage` 操作的 Token 可以通过 `UserController` 修改 owner 的本地密码，而不需要 `system:admin`；应撤销仅用于查询的 Token，包括不受范围限制的 Token。
- 切换前，请确认每个 profile 下至少有一位可信管理员能够登录。如果 `superAdmin` 只包含预置的 `apollo` ID，而公司 SSO 中没有映射到该 ID 的用户，切换到 `company` 后所有管理员工具（包括编辑 `superAdmin`）都会被锁死。在把用户加入 `superAdmin` 前，应先撤销或替换其不受限制的 UserToken；空操作列表会被视为全部操作，而 Token 权限校验会读取 owner 当前权限，因此已有 Token 会在用户成为超级管理员后自动获得包括删除应用在内的新权限，即使 ID 没有变化。在提升权限前还应重新评估受限 Token：仅限某个应用 `config:modify` 的 Token，在 owner 成为 `superAdmin` 后可能获得该应用中此前无法访问的命名空间的写权限，因为 `DefaultRolePermissionService.hasAnyPermission` 会放行 owner 校验且不需要 `system:admin`；请替换受影响的 Token。`PortalConfig.superAdmins()` 会按逗号切分该配置并 trim 每一项；请使用不含逗号且已 trim 的用户 ID，因为包含逗号的 ID 可能把管理员权限授予与其片段匹配的账号，同时排除原本预期的管理员。切换前请核对实际生效的管理员列表。
- 无论从哪个方向切换，都应先核对两个身份存储中的禁用状态，并撤销任一存储中被禁用的账号所持有的 Token；否则在某一种模式下有效的 Token 可能在切换后被继续使用。还应移除被禁用用户的应用/命名空间角色。请在禁用用户前完成移除，或通过超级管理员 API 按用户 ID 直接移除：System Role 页面的用户选择器不会请求 `includeInactiveUsers`，`SpringSecurityUserService` 会隐藏未启用用户。还要处理集群级授权：移除应用和单个命名空间角色后，`ModifyNamespacesInCluster` 和 `ReleaseNamespacesInCluster` 仍会保留，且 `AbstractPermissionValidator` 会独立接受它们，用户重新启用后会重新获得集群内所有命名空间的访问权限；请检查每个环境和集群，并使用 `removeClusterNamespaceRoleFromUser` 移除这些授权。请不要通过从 `findByUserIds` 结果中过滤被禁用用户来清理权限：`DefaultRolePermissionService.queryUsersWithRole` 和配置发布邮件使用同一查找，隐藏他们会隐藏其授权，并可能在重新启用后再次生效。请在移除最后一个 app Master 前先分配替代管理员（UI 会阻止移除最后一个 Master），并在邮件路径中单独过滤被禁用的收件人（`ConfigPublishEmailBuilder` 通过 `findByUserIds` 解析角色收件人时并不检查 `enabled`，保留角色的被禁用用户仍可能收到配置 Diff）；请验证收件人列表。保留的 `enabled=0` 记录在新增授权时仍会通过 `ServerPermissionOpenApiService.checkUserExists`，因此目录同步可能在清理后重新授予 Manage App Master；请在移除离职 ID 的映射前暂停这些授权并再次检查，因为映射消失后遗留的授权将无法再通过该 API 移除。
- 替换 app Master 不会更新 `App.OwnerName`。把完整 ZIP 导入新的 Portal 时，`DefaultRoleInitializationService.initAppRoles` 会再次把导出的 owner 设为 Master，并授予默认命名空间的 modify/release 角色。请在导出前把所有权转给其他人，并核对导入后的授权。
- 升级已有 Portal 数据库（例如从 2.4 到 3.0）时，在验证 UserToken 前先执行对应版本的 Portal 数据库 schema 迁移；否则登录可能成功，但创建 Token 会因缺少 `UserToken` 等表而失败。
- 从 2.4 升级自定义公司集成到 3.0 时，请在 JDK 17+ 下基于 `jakarta.servlet` 重新编译 SSO 过滤器和处理器；在 3.0 中，接收 `javax.servlet` 请求或响应的方法不再实现 `LogoutHandler` 或 `SsoHeartbeatHandler`。
- JDBC 会话在多个 Portal 实例间共享。跨 Spring Boot 大版本升级后，需要验证所有节点都能恢复 SSO 回调状态和会话，而不仅是处理登录的那台节点；具体修复请参见对应版本的发布说明。

