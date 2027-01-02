Apollo is a configuration management system and will provide authority management (Authorization), theoretically it is not responsible for the implementation of user login authentication function (Authentication).

So Apollo defines some SPI's for decoupling and the key to Apollo access login is to implement these SPI's.

> Starting with 3.1.0, Portal refuses to start with the default identity implementation that always returns the `apollo` user.
> If the authentication profile is omitted or misspelled, startup fails with `Portal authentication is not configured`.
> For built-in account authentication, set `spring.profiles.active=github,auth` (or `SPRING_PROFILES_ACTIVE=github,auth` in containers).
> For LDAP, OIDC or custom SSO, configure the corresponding authentication mechanism.
> Custom SSO must still provide `UserInfoHolder`, `UserService` and an authentication filter that validates requests; it must not rely on the default fixed identity.

## Implementation 1: Simple authentication using Spring Security provided by Apollo

Apollo provides a simple authentication version of Http Basic using Spring Security since 0.9.0 for this situation.

Use the following steps.

### 1. Install 0.9.0 or above

> If the previous version is 0.8.0, you need to import [apolloportaldb-v080-v090.sql](https://github.com/apolloconfig/apollo/blob/master/scripts/sql/profiles/mysql-default/delta/v080-v090/apolloportaldb-v080-v090.sql)

Checking ApolloPortalDB, the `Users` table should already exist and have an initial record. The initial user name is apollo and the password is admin.

| Id   | Username | Password                                                     | Email           | Enabled |
| ---- | -------- | ------------------------------------------------------------ | --------------- | ------- |
| 1    | apollo   | $2a$10$7r20uS.BQ9uBpf3Baj3uQOZvMVvB1RN3PYoKE94gtz2.WAOuiiwXS | apollo@acme.com | 1       |

### 2. Reboot the Portal

Make sure `-Dapollo_profile=github,auth` if it is started by IDE

### 3. Add users

Super Administrator can add users by opening `Administrator Tools - User Management` after logging into the system.

### 4. Change user password

After logging in, open `Administrator Tools - User Management` and enter the user name and password to change the user's password, we recommend changing the password of super administrator apollo at the same time.

## Implementation 2: Access to LDAP

Starting from version 1.2.0, Apollo supports ldap protocol login, which can be configured as follows.

> If you use helm chart deployment method, it is recommended to implement it by configuration method without modifying the image, you can refer to [Enable LDAP support](en/deployment/distributed-deployment-guide?id=_241449-enable-ldap-support)

### 1. OpenLDAP access method

#### 1.1 Configure `application-ldap.yml`

After unpacking `apollo-portal-x.x.x-github.zip`, create `application-ldap.yml` in the `config` directory with the following reference ([sample](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/resources/application-ldap-openldap-sample.yml)) , the relevant content needs to be adjusted according to the specific situation: 

```yml
spring:
  ldap:
    base: "dc=example,dc=org"
    username: "cn=admin,dc=example,dc=org" # Configure administrator account for searching and matching users
    password: "password"
    search-filter: "(uid={0})" # user filter, use this filter to search for users when logging in
    urls:
    - "ldap://localhost:389"

ldap:
  mapping: # Configure the ldap attribute
    object-class: "inetOrgPerson" # ldap user objectClass configuration
    login-id: "uid" # ldap user unique id, used as the login id
    user-display-name: "cn" # ldap user name, used as display name
    email: "mail" # ldap mailbox attribute
```

##### 1.1.1 Filtering users based on memberOf

With OpenLDAP [memberOf feature enabled](https://myanbin.github.io/post/enable-memberof-in-openldap.html), the filter can be configured to narrow down the users to search for.

```yml
spring:
  ldap:
    base: "dc=example,dc=org"
    username: "cn=admin,dc=example,dc=org" # Configure admin account for searching and matching users
    password: "password"
    search-filter: "(uid={0})" # user filter, use this filter to search for users when logging in
    urls:
    - "ldap://localhost:389"

ldap:
  mapping: # Configure the ldap attribute
    object-class: "inetOrgPerson" # ldap user objectClass configuration
    login-id: "uid" # ldap user unique id, used as the login id
    user-display-name: "cn" # ldap user name, used as display name
    email: "mail" # ldap mailbox attribute
  filter: # Configuration filter, currently only memberOf is supported
    memberOf: "cn=ServiceDEV,ou=DEV,dc=example,dc=org|cn=WebDEV,ou=DEV,dc=example,dc=org" # Only allow users with memberOf attribute of ServiceDEV and WebDEV to access
```

##### 1.1.2 Filtering users based on Group

Starting with version 1.3.0, we support filtering users based on Group, which allows you to control that only users of a specific Group can log in and use apollo.

```yml
spring:
  ldap:
    base: "dc=example,dc=org"
    username: "cn=admin,dc=example,dc=org" # Configure admin account for searching and matching users
    password: "password"
    search-filter: "(uid={0})" # user filter, use this filter to search for users when logging in
    urls:
    - "ldap://localhost:389"

ldap:
  mapping: # Configure the ldap attribute
    object-class: "inetOrgPerson" # ldap user objectClass configuration
    login-id: "uid" # ldap user unique id, used as login id
    rdnKey: "uid" # ldap rdn key
    user-display-name: "cn" # ldap user name, used as display name
    email: "mail" # ldap mailbox attribute
  group: # enable group search, only users of a specific group can login to apollo after enabling
    object-class: "posixGroup" # Configure groupClassName
    group-base: "ou=group" # group search base
    group-search: "(&(cn=dev))" # group filter
    group-membership: "memberUid" # group memberShip eg. member or memberUid
```

#### 1.2 Configure `startup.sh`

Modify `scripts/startup.sh` to specify `spring.profiles.active` as `github,ldap`.

```bash
SERVICE_NAME=apollo-portal
## Adjust log dir if necessary
LOG_DIR=/opt/logs
## Adjust server port if necessary
SERVER_PORT=8070

export JAVA_OPTS="$JAVA_OPTS -Dspring.profiles.active=github,ldap"
```

### 2. Active Directory access method

#### 2.1 Configure `application-ldap.yml`

After unpacking `apollo-portal-x.x.x-github.zip`, create `application-ldap.yml` in the `config` directory with the following reference ([sample](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/resources/application-ldap-activedirectory-sample.yml)) , the relevant content needs to be adapted to the specific case: 

```yml
spring:
  ldap:
    base: "dc=example,dc=com"
    username: "admin" # Configure administrator account for searching and matching users
    password: "password"
    search-filter: "(sAMAccountName={0})" # user filter, use this filter to search for users when logging in
    urls:
    - "ldap://1.1.1.1:389"

ldap:
  mapping: # Configure the ldap attribute
    object-class: "user" # ldap user objectClass configuration
    login-id: "sAMAccountName" # the unique id of the ldap user, used as the login id
    user-display-name: "cn" # ldap user name, used as display name
    email: "userPrincipalName" # ldap mailbox attribute
  filter: # optional, configure filter, currently only support memberOf
    memberOf: "CN=ServiceDEV,OU=test,DC=example,DC=com|CN=WebDEV,OU=test,DC=example,DC=com" # Only allow users with memberOf attribute of ServiceDEV and WebDEV to access
```

#### 2.2 Configure `startup.sh`

Modify ``scripts/startup.sh`` to specify ``spring.profiles.active`` as ``github,ldap``.

```bash
SERVICE_NAME=apollo-portal
## Adjust log dir if necessary
LOG_DIR=/opt/logs
## Adjust server port if necessary
SERVER_PORT=8070

export JAVA_OPTS="$JAVA_OPTS -Dspring.profiles.active=github,ldap"
```

### 3. ApacheDS access method

#### 3.1 Configure `application-ldap.yml`

After unpacking `apollo-portal-x.x.x-github.zip`, create `application-ldap.yml` in the `config` directory with the following reference ([sample](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/resources/application-ldap-apacheds-sample.yml)) , the relevant content needs to be adjusted according to the specific situation: 

```yml
spring:
  ldap:
    base: "dc=example,dc=com"
    username: "uid=admin,ou=system" # Configure administrator account for searching and matching users
    password: "password"
    search-filter: "(uid={0})" # user filter, use this filter to search for users when logging in
    urls:
    - "ldap://localhost:10389"

ldap:
  mapping: # Configure the ldap attribute
    object-class: "inetOrgPerson" # ldap user objectClass configuration
    login-id: "uid" # ldap user unique id, used as the login id
    user-display-name: "displayName" # ldap user name, used as display name
    email: "mail" # ldap mailbox attribute
```

##### 3.1.1 Filtering users based on Groups

Starting with version 1.3.0, we support filtering users based on Group, which allows you to control that only users of a specific Group can log in and use apollo.

```yml
spring:
  ldap:
    base: "dc=example,dc=com"
    username: "uid=admin,ou=system" # Configure admin account for searching and matching users
    password: "password"
    search-filter: "(uid={0})" # user filter, use this filter to search for users when logging in
    urls:
    - "ldap://localhost:10389"

ldap:
  mapping: # Configure the ldap attribute
    object-class: "inetOrgPerson" # ldap user objectClass configuration
    login-id: "uid" # ldap user unique id, used as the login id
    rdnKey: "cn" # ldap rdn key
    user-display-name: "displayName" # ldap user name, used as display name
    email: "mail" # ldap mailbox attribute
  group: # Configure ldap group, only users of specific group can login apollo after enabled
    object-class: "groupOfNames" # Configure groupClassName
    group-base: "ou=group" # group search base
    group-search: "(&(cn=dev))" # group filter
    group-membership: "member" # group memberShip eg. member or memberUid
```

#### 3.2 Configuring `startup.sh`

Modify ``scripts/startup.sh`` to specify ``spring.profiles.active`` as ``github,ldap``.

```bash
SERVICE_NAME=apollo-portal
## Adjust log dir if necessary
LOG_DIR=/opt/logs
## Adjust server port if necessary
SERVER_PORT=8070

export JAVA_OPTS="$JAVA_OPTS -Dspring.profiles.active=github,ldap"
```

## Implementation 3: Access to OIDC

Since version 1.8.0 OpenID Connect login is supported, this implementation requires that the OpenID Connect login service has been deployed  
Before configuration, you need to prepare:

* OpenID Connect provider configuration endpoint (RFC 8414-compliant issuer-uri), which needs to be **https**, e.g. https://host:port/auth/realms/apollo/.well-known/openid-configuration
* Create a client in the OpenID Connect service, the signature algorithm of the idToken must be set to **RS256**, get the client-id and the corresponding client-secret

### 1. Configure `application-oidc.yml`

After unpacking `apollo-portal-x.x.x-github.zip`, create `application-oidc.yml` in the `config` directory with the following contents ([sample](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/resources/application-oidc-sample.yml)) , the relevant content needs to be adapted to the specific case:

#### 1.1 Minimum configuration

```yml
server:
  # Parse reverse proxy request headers
  forward-headers-strategy: framework
spring:
  security:
    oauth2:
      client:
        provider:
          # provider-name is the name of the oidc provider, any character is fine, it is required for registration configuration
          <fill-in-the-provider-name-here>:
            # must be https, issuer-uri of oidc
            # For example, if your issuer-uri is https://host:port/auth/realms/apollo/.well-known/openid-configuration, then here you only need to configure https://host:port/auth/realms/ apollo, spring boot will process it with the /.well known/openid-configuration suffix
            issuer-uri: https://host:port/auth/realms/apollo
        registration:
          # registration-name is the name of the oidc client, any character is fine, oidc login must be configured with a registration of type authorization_code
          <fill-in-the-registration-name-here>:
            # oidc login must be configured with a registration of authorization_code type
            authorization-grant-type: authorization_code
            client-authentication-method: client_secret_basic
            # client-id is the client ID configured at the oidc provider, used to log in to the provider
            client-id: apollo-portal
            # The name of the provider, which should be the same as the provider name configured above
            provider: <fill-in-the-provider-name-here>
            # openid is the required scope for oidc login, you can add other custom scopes here
            scope:
              - openid
            # client-secret is the client password configured at the oidc provider, used to log in to the provider
            # From the security point of view, it is recommended to use environment variables, which should be named as follows: dot(.), crossbar(-) The naming rule for environment variables is: replace the dot (.) and the crossbar (-) in the key of the configuration item with an underscore (_), then change all letters to uppercase, spring boot will automatically process environment variables that match this rule
            # For example, spring.security.oauth2.client.registration.<fill-in-the-registration-name-here>.client-secret -> SPRING_SECURITY_OAUTH2_CLIENT_REGISTRATION_<FILL_IN_THE_REGISTRATION_NAME_HERE>_CLIENT_SECRET (<FILL_IN_THE_REGISTRATION_NAME_HERE> can be replaced with the name of a custom oidc client)
            client-secret: d43c91c0-xxxx-xxxx-xxxx-xxxxxxxxxxxx

```

#### 1.2 Extended Configuration

* If the OpenID Connect login service supports client_credentials mode, you can also configure a registration of type client_credentials, which can be used by apollo-portal as a client to request other resources protected by oidc
* If the OpenID Connect login service supports jwt, you can also configure ${spring.security.oauth2.resourceserver.jwt.issuer-uri} to support accessing apollo-portal via jwt

```yml
server:
  # Parse reverse proxy request headers
  forward-headers-strategy: framework
spring:
  security:
    oauth2:
      client:
        provider:
          # provider-name is the name of the oidc provider, any character is fine, it is required for registration configuration
          <fill-in-the-provider-name-here>:
            # must be the issuer-uri of https, oidc, and jwt if it is the same as the issuer-uri of jwt, or you can set it separately
            issuer-uri: ${spring.security.oauth2.resourceserver.jwt.issuer-uri}
        registration:
          # registration-name is the name of the oidc client, any character is fine, oidc login must be configured with a registration of type authorization_code
          <fill-in-the-registration-name-here>:
            # oidc login must be configured with a registration of authorization_code type
            authorization-grant-type: authorization_code
            client-authentication-method: client_secret_basic
            # client-id is the client ID configured at the oidc provider, used to log in to the provider
            client-id: apollo-portal
            # The name of the provider, which should be the same as the provider name configured above
            provider: <fill-in-the-provider-name-here>
            # openid is the required scope for oidc login, you can add other custom scopes here
            scope:
              - openid
            # client-secret is the client password configured at the oidc provider, used to log in to the provider
            # From the security point of view, it is recommended to use environment variables, which should be named as follows: dot(.), crossbar(-) The naming rule for environment variables is: replace the dot (.) and the crossbar (-) in the key of the configuration item with an underscore (_), then change all letters to uppercase, spring boot will automatically process environment variables that match this rule
            # For example, spring.security.oauth2.client.registration.<fill-in-the-registration-name-here>.client-secret -> SPRING_SECURITY_OAUTH2_CLIENT_REGISTRATION_<FILL_IN_THE_REGISTRATION_NAME_HERE>_CLIENT_SECRET (<FILL_IN_THE_REGISTRATION_NAME_HERE> can be replaced with the name of a custom oidc client)
            client-secret: d43c91c0-xxxx-xxxx-xxxx-xxxxxxxxxxxx
          # registration-name-client is the name of the oidc client, any character is allowed, registration of client_credentials type is optional, can not be configured
          registration-name-client:
            # registration of client_credentials type is optional, used by apollo-portal as a client to request other oidc-protected resources, may not be configured
            authorization-grant-type: client_credentials
            client-authentication-method: client_secret_basic
            # client-id is the client ID configured at the oidc provider, used to log in to the provider
            client-id: apollo-portal
            # The name of the provider, which must be the same as the provider name configured above
            provider: <fill-in-the-provider-name-here>
            # openid is the required scope for oidc login, you can add other custom scopes here
            scope:
              - openid
            # client-secret is the client password configured at the oidc provider, used to log in to the provider, multiple registrations can be referenced if the password is the same
            client-secret: ${spring.security.oauth2.client.registration.registration-name.client-secret}
      resourceserver:
        jwt:
          # must be issuer-uri for https, jwt
          # For example, if your issuer-uri is https://host:port/auth/realms/apollo/.well-known/openid-configuration, then here you only need to configure https://host:port/auth/realms/ apollo, spring boot will automatically add the /.well known/openid-configuration suffix when processing
          issuer-uri: https://host:port/auth/realms/apollo
```

#### 1.3 Configure user identity (username)

By default Apollo uses the token subject (`sub`) as the Apollo user identity (`Users.Username`).
For many enterprise OpenID Connect providers `sub` is an opaque UUID, while the real login name or
employee id is carried in another claim such as `preferred_username`. You can configure the claim
used as the Apollo user identity in the `application-oidc.yml`.

* the configuration property name for the oidc (interactive) and jwt user identity is
  `spring.security.oidc.user-id-claim-name`, default to the token subject (`sub`).
* the same claim is applied to both the oidc (interactive) and jwt login paths so they resolve the
  same Apollo user id.
* when the configured claim is missing or blank in a token, login is rejected rather than falling
  back to the subject, so the same principal is never provisioned as two different Apollo users
  across the oidc and jwt paths.
* this is non-breaking: leaving the property unset keeps the current `sub` based behavior.

The value of this claim becomes the Apollo login identity (`Users.Username`) and drives
authorization, so choose it carefully. The claim must be controlled by the identity provider,
unique, immutable, non-reassignable and not user-editable, because if its value collides with an
existing `Users.Username` Apollo will reuse that account together with its roles and any
super-admin status. `Users.Username` is limited to 64 characters, and the OpenID Connect
specification warns that claims like `preferred_username` and `email` are not guaranteed to be
stable or unique. Only use such a claim when your identity provider guarantees the properties above,
and verify your existing username mappings before rolling this out.

##### 1.3.1 Example of user identity configure

* for example, using `preferred_username` as the claim of the Apollo user identity, once you have
  confirmed your identity provider issues it as a stable, unique and immutable value.

```yml
spring:
  security:
    oidc:
      user-id-claim-name: "preferred_username"

```

#### 1.4 Configure user display name

you can also configure a custom user display name in the `application-oidc.yml`

* see https://openid.net/specs/openid-connect-core-1_0.html#StandardClaims for standard oidc claim name,
  and see your OpenID Connect service manager or ISP for nonstandard claim name.
* the configuration property name for oidc (interactive) user display name is `spring.security.oidc.user-display-name-claim-name`,
  default `preferred_username`, and fallback to `name` if the claim value of `preferred_username` is blank
* the configuration property name for oidc jwt user display name is `spring.security.oidc.jwt-user-display-name-claim-name`,
  has no default.

##### 1.4.1 Example of user display name configure

* for example, using `name` as the claim of oidc (interactive) user display name.

```yml
spring:
  security:
    oidc:
      user-display-name-claim-name: "name"

```

* for example, using `email` as the claim of oidc (interactive) user display name.

```yml
spring:
  security:
    oidc:
      user-display-name-claim-name: "email"

```

* There is no claim name suitable for user display name in jwt standard claim name (https://tools.ietf.org/html/rfc7519#section-4),
  see your OpenID Connect service manager or ISP for a nonstandard claim name for display.
* for example, using `user_display_name` as the claim of oidc jwt user display name.

```yml
spring:
  security:
    oidc:
      jwt-user-display-name-claim-name: "user_display_name"

```

* it's ok to configure oidc (interactive) user display name and oidc jwt user display name at the same time.
* for example, using `name` as the claim of oidc (interactive) user display name
  and using `user_display_name` as the claim of oidc jwt user display name.

```yml
spring:
  security:
    oidc:
      user-display-name-claim-name: "name"
      jwt-user-display-name-claim-name: "user_display_name"

```

### 2. Configure `startup.sh`

Modify ``scripts/startup.sh`` to specify ``spring.profiles.active`` as ``github,oidc``.

```bash
SERVICE_NAME=apollo-portal
## Adjust log dir if necessary
LOG_DIR=/opt/logs
## Adjust server port if necessary
SERVER_PORT=8070

export JAVA_OPTS="$JAVA_OPTS -Dspring.profiles.active=github,oidc"
```

### 3. Configure apollo-portal to enable https

#### 3.1 Adding a reverse proxy header

Using nginx as an example, add or include (recommended) the following configuration directly to the http configuration section of nginx

```nginx
server {
    listen 80 default_server;

    location / {
        # redirect all requests on port 80 to https
        return 301 https://$http_host$request_uri;
    }
}
server {
    # For lower versions of nginx that do not support http2, configure listen 443 ssl;
    listen 443 ssl http2;
    server_name xxx;

    # ssl certificate, nginx needs to use a full certificate chain certificate
    ssl_certificate /etc/nginx/ssl/xxx.crt;
    ssl_certificate_key /etc/nginx/ssl/xxx.key;
    # ... The rest of the ssl configuration

    location / {
        proxy_pass http://apollo-portal-dev:8070;
        proxy_set_header x-real-ip $remote_addr;
        proxy_set_header x-forwarded-for $proxy_add_x_forwarded_for;
        # !!! Here must be $http_host, if configured as $host, it will cause the port error when jumping
        proxy_set_header host $http_host;
        proxy_set_header x-forwarded-proto $scheme;
        proxy_http_version 1.1;
    }
}

```

#### 3.2 Checking the application-oidc.yml configuration

The configuration item ``server.forward-headers-strategy=framework`` must exist in ``application-oidc.yml``.

```yml
server:
  # Parse reverse proxy request headers
  forward-headers-strategy: framework

```

#### 3.3 Adding a whitelist of redirects for the OpenID Connect login service

For security reasons, the OpenID Connect login service generally has a whitelist of redirected addresses, so you need to add the apollo-portal https address to the whitelist in order to redirect properly.

## Implementation 4: access to the company's unified login authentication system

This approach assumes that the company already has a unified login authentication system, such as SSO and LDAP. The following SPI must be implemented to access the system, including UserService and UserInfoHolder.

The interfaces are described as follows.

* UserService (Required): User service, used to provide user search-related functions to the Portal
* UserInfoHolder (Required): Get the current login user information, SSO is generally the current login user information on ThreadLocal
* LogoutHandler (Optional): used to implement the logout function
* SsoHeartbeatHandler (Optional): If the Portal page is not refreshed for a long time, the login information will expire. Refresh the login information through this interface

You can refer to `apollo-portal` module's package of [com.ctrip.framework.apollo.portal.spi](https://github.com/apolloconfig/apollo/tree/master/apollo-portal/src/main/java/com/ctrip/framework/apollo/portal/spi) , under this package for four implementations.

1. defaultimpl: default implementation, with only one global apollo account
2. ctrip: ctrip implementation, access to the SSO and the implementation of the user search, query interface
3. springsecurity: spring security implementation, you can add new users, modify the user password, etc.
4. ldap: ldap implementation contributed by [@pandalin](https://github.com/pandalin) and [codepiano](https://github.com/codepiano)

After implementing the relevant interfaces, the AuthConfiguration can be accessed via [com.ctrip.framework.apollo.portal.configuration](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/java/com/ctrip/framework/apollo/portal/spi/configuration/AuthConfiguration.java) to replace the default implementation at runtime.

The idea of accessing SSO is as follows.

1. SSO will provide a jar package, you need to configure a filter
2. filter will intercept all requests and check if you are already logged in
3. if there is no login, then it will jump to the SSO login page
4. After successful login in the SSO login page, it will jump back to the apollo page with the authentication information. 5.
5. enter the SSO filter again, verify the authentication information, save the user's information, and write the user's credentials to a cookie or distributed session to avoid having to log in again next time
6. enter Apollo's code, Apollo's code will call UserInfoHolder.getUser to get the current logged-in user

Note that the above steps 1-5 are all SSO code, not Apollo code, Apollo code only requires you to implement step 6.

>Note: The runtime use of different implementations is achieved by [Profiles](http://docs.spring.io/autorepo/docs/spring-boot/current/reference/html/boot-features-profiles.html). For example, if your own sso implementation is in the `custom` profile, you can specify -Dapollo_profile=github,custom in the packaging script. profile. Also note that in [AuthConfiguration](https://github.com/apolloconfig/apollo/blob/master/apollo-portal/src/main/java/com/ctrip/framework/apollo/portal/spi/configuration/AuthConfiguration.java) to modify the default implementation of the condition
>, from `@ConditionalOnMissingProfile({"ctrip", "auth", "ldap"})` to `@ConditionalOnMissingProfile({"ctrip", "auth", "ldap", "custom"})`.

### Integrate without modifying Apollo source: use your own startup application

If you need to switch between company authentication and the built-in `auth` mode without changing Apollo source, keep the official components and move the assembly logic into your own Spring Boot startup application. The dependency must be a **plain JAR**, not the executable Spring Boot JAR from the distribution ZIP.

#### 1. Prepare a plain JAR dependency

Skip Spring Boot executable repackaging when building the base component, then install it into your local or internal Maven repository:

```bash
mvn -Dspring-boot.repackage.skip=true install
```

Include `apollo-portal` and its transitive dependencies through Maven. Do not use the executable distribution JAR as a regular dependency.

Align the Spring Boot dependencies of the startup project with the Apollo release it embeds. Import the `spring-boot-dependencies` BOM using the same `spring-boot.version` from Apollo's root `pom.xml` (currently `4.1.1` on master):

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

Without this BOM, Maven can resolve an older SLF4J transitively (for example `slf4j-api:1.7.36` through `httpclient5`), and both profiles fail during Logback startup.

#### 2. Exclude the official startup configuration from your scan

The following example shows the scan scope to preserve and the configuration to exclude. It retains common and OpenAPI configuration while preventing the official `PortalApplication` and the entire `AuthConfiguration` family from being registered:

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

Preserve the `portal.properties` property source and the Portal default port 8070 from `PortalApplication`, or provide equivalent settings in your startup application. Auto-configuration, transaction management, and AOP must also remain enabled.

Import `org.springframework.boot.autoconfigure.AutoConfigurationPackage` in the startup class so Portal JPA repositories, including `UserRepository`, are discovered.

Replace `com.yourcompany.apollo` with the package containing your startup class and company repositories.

Do not exclude only the two default nested classes, because the outer `AuthConfiguration` can still register them. Do not import the official `PortalApplication` from your own startup entry point either. This example assumes an executable JAR with an embedded server. In a WAR deployment, the servlet container can discover Portal's `ServletInitializer` independently of `@ComponentScan`, starting `PortalApplication` and restoring the excluded configuration; use an executable wrapper JAR or prevent that initializer from running.

#### 3. Assemble authentication through two mutually exclusive profiles

Put company authentication in your own configuration class and restrict it to `company & !auth`:

```java
@Configuration
@Profile("company & !auth")
@EnableMethodSecurity
class CompanyAuthConfiguration {
    // Provide company UserService and UserInfoHolder
    // Provide LogoutHandler and SsoHeartbeatHandler (use defaults if appropriate)
    // Register the SecurityFilterChain for the company SSO
}
```

Restore the official configuration when switching back to built-in authentication:

```java
@Configuration
@Profile("auth & !company")
@Import(AuthConfiguration.class)
class BuiltinAuthConfiguration {
}
```

Import both configuration classes explicitly from your startup entry point. Beans and filters for company authentication must also use the same mutually exclusive profile conditions.

After the company SSO validates a request, it must establish an authenticated Spring Security `SecurityContext` before `PortalUserSessionFilter` runs and restore that state on subsequent requests. Writing the user only into your own `ThreadLocal` is not enough. If your custom login filter sets `SecurityContextHolder` directly instead of using a standard authentication filter, also invoke Spring Security's session authentication strategy to rotate the session ID and call `SecurityContextRepository.saveContext` before redirecting; otherwise the pre-login session ID remains in use and the authentication can be lost on the redirect under Spring Security 7's defaults. If UserToken support is also required, include `UserTokenAuthenticationFilter` in the custom security chain and do not exclude the standalone `AuthFilterConfiguration`.

With UserToken support, make sure `UserService.findByUserId` maps the directory account status to `UserInfo.enabled`: use `1` for an active account (the field defaults to `0`). An unset value still allows Portal login, but token creation fails with `User is disabled`. Also note that a request authenticated only by a UserToken has no SSO session. Your custom `UserInfoHolder` must resolve the token owner from the Spring Security principal for permission checks (`UserTokenAuthenticationFilter` sets a `UserTokenAuthenticationToken` whose principal is the user ID). The same lookup is used when authenticating UserTokens, so it must also reject users who have lost Portal membership even while their directory account remains active; verify that removing membership blocks existing tokens. `UserInfo.email` must also be nonblank: `AppService` copies it into the app owner on create/update, and app writes can fail when it is blank. `UserInfoHolder` should provide a display name via `getName()`, not only the ID, so audit records attribute actions to the user instead of `anonymous`; bound that name to the audit column: stock MySQL limits `AuditLog.Operator` to 64 characters while `Users.UserDisplayName` allows 512, so truncate long names or fall back to a short stable ID. Before removing a former member's directory mapping, revoke their Create Application and Manage App Master roles; returning `null` from `findByUserId` also makes `ServerPermissionOpenApiService` reject removal of those roles, so clean up roles first or retain a record with `enabled=0` until cleanup finishes.

#### 4. Use one integrated package and restart to switch

```text
Company authentication: -Dspring.profiles.active=github,company
Built-in authentication: -Dspring.profiles.active=github,auth
```

Enable only one mode at a time. Switching requires a restart; it is not a runtime hot switch.

Before deployment, verify company login, logout, session expiration, calls to `/openapi/v1/*`, and built-in username/password login after switching back to `auth`. When upgrading Apollo, also review the startup scan scope, security chain, and dependency versions.

#### 5. Production checks for the company SSO chain

Before switching an existing Portal between built-in and company authentication, check the following:

- The company `SecurityFilterChain` must permit Apollo's bypass URLs, including `/openapi/**`, instead of redirecting them to the company SSO. This lets valid OpenAPI consumer-token requests reach `ConsumerAuthenticationFilter`. If UserToken support is enabled, include `UserTokenAuthenticationFilter` before the username/password filter. When a UserToken request also carries an existing Portal session, preserve the token principal; the company SSO filter must not replace it with the session user. Consumer-token clients should omit Portal session cookies: if a valid session is present, `PortalUserSessionFilter` marks the request as authenticated and `ConsumerAuthenticationFilter` skips consumer-token validation, so the call runs with the session user's permissions. If the Portal footer loads `/sso_heartbeat` in an iframe, configure `http.headers(headers -> headers.frameOptions(frameOptions -> frameOptions.sameOrigin()))` on the company chain, matching the built-in chains. Because `/openapi/**` is permitted, `PortalUserSessionFilter` treats any authenticated SSO identity as a Portal user; require an active, enabled Portal account (not merely a retained `enabled=0` record or a role assignment) before establishing or restoring the SSO identity, since role checks on `anyRequest()` do not cover `/openapi/**`.
- If a company `Filter` bean is added to the `SecurityFilterChain`, Boot also registers it with the servlet container, so it can validate the same request twice. Disable its servlet registration with `FilterRegistrationBean.setEnabled(false)`, as `AuthFilterConfiguration` does, or construct it inside the chain.
- New SSO members without app roles can still read private namespace values through `ItemController.getItem` when their environment is not listed in `configView.memberOnly.envs`; the stock MySQL seed lists only `pro`. Review that setting before expanding membership and verify access with a roleless account in each protected environment.
- Keep Spring Security's default anonymous principal name (`anonymousUser`). `PortalUserSessionFilter` treats a renamed anonymous principal as authenticated, and `UserTypeResolverFilter` still reports it as `ANONYMOUS`; verify that unauthenticated requests to `/openapi/**` return 401. Also ensure real SSO accounts have a non-null `Authentication.getName()` distinct from `anonymousUser`; `PortalUserSessionFilter` rejects both values even for authenticated users, so a valid `SESSION` cookie would look expired on every OpenAPI request.
- If you intentionally omit `UserTokenAuthenticationFilter`, also disable UserToken creation and rotation (for example, block `POST /openapi/v1/user-tokens` and `POST /openapi/v1/user-tokens/{tokenId}/rotate`) while keeping the list, revoke and delete endpoints reachable so existing tokens can still be inspected and revoked, or keep token authentication enabled whenever those operations remain exposed. Otherwise `PortalManagementController` still lets enabled company users create tokens that cannot authenticate in company mode.
- If the chain also configures a JWT resource server, skip JWT conversion/resolution for OpenAPI requests recognized by `UserTokenAuthenticationFilter.resolveUserToken`, as the built-in OIDC chain does. Otherwise a valid UserToken can be rejected before the user-token filter.
- If the custom chain accepts JWT-authenticated Portal users, note that `UserTypeResolverFilter` classifies an enabled Portal member's read-only JWT as `USER`. With `/openapi/**` permitted, `PortalManagementController` can then issue a UserToken with broader privileges without checking the JWT's scopes. Require appropriate JWT scopes or an interactive session for UserToken issuance, rotation and credential retrieval; a read-only JWT belonging to a super-admin can otherwise retrieve the full consumer token through `PortalManagementController.getConsumerTokenByAppId`. Verify that read-only JWTs cannot create, rotate or retrieve tokens.
- Do not invalidate the session on a GET logout: Spring Security skips CSRF checks for GET, and `SameSite=Lax` still sends cookies on a top-level cross-site navigation, so a third-party link could force a logout. Keep the Portal link, but have it show a confirmation form that submits a CSRF-protected POST to invalidate the company session and clear the Spring Security authentication; Apollo's `DefaultLogoutHandler` only redirects to `/`.
- Match the built-in chains' CSRF behavior. The built-in chains disable CSRF; if the custom chain keeps CSRF enabled, configure Spring Security for Angular's `XSRF-TOKEN` cookie and `X-XSRF-TOKEN` header, and verify Portal writes such as `POST /openapi/v1/user-tokens`. Token-only API clients such as `scripts/openapi/bash/openapi.sh` authenticate with an `Authorization` header and have no XSRF cookie, so they receive 403 on writes when CSRF is enabled. Either match the built-in chains (disable CSRF) or add a CSRF policy that exempts stateless token requests while retaining CSRF for session-cookie writes, and verify both paths.
- With browser sessions on `/openapi/**`, an expired `SESSION` cookie makes `PortalUserSessionFilter` redirect to `/signin` for non-OIDC profiles. Because `/signin` is in Apollo's bypass list, ensure the company chain handles `/signin` and redirects to the company SSO, or customize the session-expired entry point; otherwise the built-in password form is shown even though this company setup has no form-login handler. For API/OpenAPI requests, return 401 for an expired session instead of redirecting to an HTML SSO login page: an Angular client can follow the same-origin redirect inside the request and report a failed POST, such as token revocation, as successful. Use a page reload for interactive login, and verify the token state after retrying.
- Roles, super-admin status and UserTokens are keyed by user ID. Ensure company and built-in user IDs are stable and do not collide, and revoke tokens for accounts whose IDs are remapped. Check that existing automation's operator IDs resolve in both modes before cutover: consumer reads may still succeed while item writes fail because `ItemController.resolveOperator` validates the operator through the current `UserService`. That check only verifies that the operator record exists; a retained `enabled=0` record passes, so writes can be attributed to a departed employee. Require an active automation identity in both modes and verify the recorded modifier at cutover. Freeze UserToken issuance and rotation on all old instances before inventorying tokens to revoke, then drain token-authenticated and browser-session requests; otherwise a browser session can mint a token for a remapped ID after the inventory and it can survive the switch. Verify that old tokens are rejected before resuming; `UserTokenService.authenticate` saves last-use updates without a version check, so an in-flight save can overwrite a concurrent revocation. Ensure the mapped ID fits every table that stores it under the deployed schema: `Users.Username` and `UserToken.UserId` accept 64 characters, while the stock MySQL schema limits `Favorite.UserId` to 32; verify writes such as adding a favorite. Keep mapped user IDs free of path separators (`/` and `\`): `ConfigFileUtils` embeds owner IDs in full ZIP export paths, and `ConfigsImportService` splits on both separators, so an ID such as `DOMAIN\alice` can make the import treat the app ID as the environment and silently skip that app; verify a full ZIP export/import round trip. If `namespace.lock.switch` is enabled, remapping an editor's ID leaves pending changes locked under the old ID: `NamespaceAcquireLockAspect` rejects further edits, while `ReleaseService.checkLock` can let the same person publish their own changes under the new ID. Resolve pending edits through normal review or revert them before remapping IDs.
- Portal sessions use JDBC storage by default. Before switching profiles, invalidate existing sessions or isolate the session store, and verify that a cookie issued by the other profile no longer grants access. If you roll back to a profile, expire its previous sessions too and verify old cookies are rejected: `PortalUserSessionFilter` trusts a restored authentication without rechecking `Users.Enabled`, so a quick `auth -> company -> auth` switch can revive a disabled user's session if the original JDBC session survived. When sessions are persisted, use an `Authentication`/principal type supported by Spring Security's Jackson modules (for example `UsernamePasswordAuthenticationToken` with a String principal), or replace `SpringSessionConfig`'s `springSessionConversionService` so its private mapper includes a mix-in for your custom principal; a mix-in registered only on the application's mapper does not reach the JDBC session serializer. Verify that a second request restores the saved session. Keep `spring.session.store-type=jdbc` in the startup application's active configuration for both profiles; an application-level `application.yml` can otherwise shadow Portal's default and leave `SpringSessionConfig` out of the JDBC conversion setup.
- Portal's default session cookie uses `SameSite=Lax` (`server.servlet.session.cookie.same-site`). A cross-site POST callback, such as an OIDC `form_post` response, omits the session cookie and can lose the saved login state even on the node that handled the login. Use a supported GET callback, or, only for the company profile (for example in `application-company.yml`), set the session cookie to `SameSite=None` with `Secure` while retaining CSRF protection on company session writes; a global `SameSite=None` setting would also apply to `auth`, whose chain disables CSRF, allowing cross-site authenticated POSTs there. If a cross-site `form_post` callback is used, Spring Security's default CSRF matcher rejects the callback POST because the identity provider cannot supply Portal's XSRF token; exempt only the callback POST from that matcher, validate the OIDC `state`, and keep CSRF protection for Portal writes. Verify the callback in a browser.

#### 6. User management, upgrades and token cutover

- Portal's built-in user-management endpoints (create, update, enable/disable) require a `UserService` that supports those operations; the built-in implementation is `SpringSecurityUserService`. A read-only company `UserService` can handle login and search while those management endpoints reject the operations. Provision accounts in the company directory or provide the full service before switching.
- Before switching to `auth`, audit consumer tokens used only for directory lookups. Portal's View Permissions dialog and `ConsumerService.revokeConsumerRole` only cover app and namespace roles, so a consumer's `allowManageUsers` system role can remain hidden; check `allowManageUsers` and retire or recreate the consumer without that grant if it is no longer needed. `ConsumerService.deleteConsumer` invalidates the token and removes every role; before recreating such a consumer, inventory and restore its unrelated grants and migrate all clients to the replacement token. With `ManageUsers` and a valid `operator`, a consumer can create/update local users or enable accounts through `UserController` without a super-admin check; directory lookups that relied on that consumer may return 403 once the grant is gone, so migrate those lookups first. When restoring grants, note that `ConsumerService` reports either namespace permission as `NamespaceRole` and `assignNamespaceRoleToConsumer` grants both, so a modify-only consumer can regain release rights through the View Permissions dialog; check the underlying `ConsumerRole` bindings before deletion and avoid restoring single-permission grants through that combined action. Recreating a consumer through Portal also extends its expiry to 2099 because the UI omits `expires`, and rate limiting stays off unless `rateLimitEnabled` is true; record both limits before deletion and set them explicitly on the replacement.
- Also review UserTokens issued for directory lookups before switching to `auth`. When the owner will retain `ManageUsers`, a token carrying the system-wide `user:manage` operation can change its owner's local password through `UserController` without `system:admin`; revoke lookup-only tokens, including unrestricted ones.
- Before switching, verify at least one trusted administrator can sign in under each profile. If the `superAdmin` setting contains only the seeded `apollo` ID and no company SSO user maps to that ID, switching to `company` can lock everyone out of administrator tools, including editing `superAdmin` itself. Before adding a user to `superAdmin`, revoke or replace their unrestricted UserTokens; an empty operation list is treated as all operations, and the token validator checks the owner's current privileges, so an existing token would gain the new super-admin powers (including app deletion) without any ID change. Also reassess scoped tokens before promotion: a token limited to `config:modify` for one app can gain write access to previously inaccessible namespaces in that app once its owner becomes `superAdmin`, because `DefaultRolePermissionService.hasAnyPermission` grants the owner check without requiring `system:admin`; replace affected tokens. `PortalConfig.superAdmins()` splits the setting on commas and trims each entry; use comma-free, trimmed user IDs, since a comma-containing ID can grant administrator access to accounts matching its fragments while excluding the intended administrator. Verify the effective administrator list before switching.
- Before switching in either direction, reconcile disabled accounts across both identity stores and revoke tokens for accounts disabled in either store; a token valid in one mode can otherwise be reused after the switch. Also remove app/namespace roles from disabled users before disabling them, or remove the role through the super-admin API by user ID: the System Role page's user picker does not request `includeInactiveUsers`, so `SpringSecurityUserService` hides inactive users. Include cluster-wide grants too: `ModifyNamespacesInCluster` and `ReleaseNamespacesInCluster` survive app and individual namespace role removal, and `AbstractPermissionValidator` accepts them independently, restoring access to every namespace in the cluster on reactivation; check each environment and cluster with `removeClusterNamespaceRoleFromUser`. Keep disabled users visible to role lookups for this cleanup: `DefaultRolePermissionService.queryUsersWithRole` uses the same `findByUserIds` lookup as release email, so hiding disabled users there hides their grants and can make them effective again after reactivation. Assign a replacement before removing the last app Master (the UI blocks that removal), and filter disabled recipients specifically in the email path (`ConfigPublishEmailBuilder` resolves role recipients through `findByUserIds` without checking `enabled`, so disabled users who retain roles can still receive configuration diffs); verify the recipient list. A retained `enabled=0` record still passes `ServerPermissionOpenApiService.checkUserExists` on new grants, so a directory sync can reassign Manage App Master after cleanup; pause grants for departing IDs and recheck before removing their mapping, since a grant left behind after the mapping disappears cannot be removed through that API.
- Replacing an app Master leaves `App.OwnerName` unchanged. A full ZIP import into a fresh Portal calls `DefaultRoleInitializationService.initAppRoles`, granting the exported owner Master and default namespace modify/release roles again. Transfer ownership away from former members before export and verify the imported grants.
- When upgrading an existing Portal database (for example from 2.4 to 3.0), apply the versioned Portal DB schema migrations before testing UserTokens; otherwise login can succeed while token creation fails on missing tables such as `UserToken`.
- When upgrading a custom company integration from 2.4 to 3.0, rebuild SSO filters and handlers on JDK 17+ against `jakarta.servlet`; methods taking `javax.servlet` requests or responses no longer implement `LogoutHandler` or `SsoHeartbeatHandler` in 3.0.
- JDBC sessions are shared across Portal instances. After upgrading across Spring Boot major versions, verify that SSO callback state and sessions are restored on every node, not only on the node that handled login; see the release notes for the version-specific fixes.
