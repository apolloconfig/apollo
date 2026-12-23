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
package com.ctrip.framework.apollo.portal.spi.configuration;

import com.ctrip.framework.apollo.common.condition.ConditionalOnMissingProfile;
import com.ctrip.framework.apollo.core.utils.StringUtils;
import com.ctrip.framework.apollo.portal.repository.AuthorityRepository;
import com.ctrip.framework.apollo.portal.repository.UserRepository;
import com.ctrip.framework.apollo.portal.spi.LogoutHandler;
import com.ctrip.framework.apollo.portal.spi.SsoHeartbeatHandler;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.UserService;
import com.ctrip.framework.apollo.portal.spi.defaultimpl.DefaultLogoutHandler;
import com.ctrip.framework.apollo.portal.spi.defaultimpl.DefaultSsoHeartbeatHandler;
import com.ctrip.framework.apollo.portal.spi.defaultimpl.DefaultUserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.defaultimpl.DefaultUserService;
import com.ctrip.framework.apollo.portal.filter.UserTokenAuthenticationFilter;
import com.ctrip.framework.apollo.portal.spi.ldap.ApolloLdapAuthenticationProvider;
import com.ctrip.framework.apollo.portal.spi.ldap.FilterLdapByGroupUserSearch;
import com.ctrip.framework.apollo.portal.spi.ldap.LdapUserService;
import com.ctrip.framework.apollo.portal.spi.oidc.ExcludeClientCredentialsClientRegistrationRepository;
import com.ctrip.framework.apollo.portal.spi.oidc.OidcAuthenticationSuccessEventListener;
import com.ctrip.framework.apollo.portal.spi.oidc.OidcLocalUserService;
import com.ctrip.framework.apollo.portal.spi.oidc.OidcLocalUserServiceImpl;
import com.ctrip.framework.apollo.portal.spi.oidc.OidcLogoutHandler;
import com.ctrip.framework.apollo.portal.spi.oidc.OidcUserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.springsecurity.ApolloPasswordEncoderFactory;
import com.ctrip.framework.apollo.portal.spi.springsecurity.SpringSecurityUserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.springsecurity.SpringSecurityUserService;

import java.nio.charset.StandardCharsets;
import java.text.MessageFormat;
import java.util.Collections;
import jakarta.persistence.EntityManagerFactory;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import javax.sql.DataSource;
import org.hibernate.dialect.Dialect;
import org.hibernate.engine.spi.SessionFactoryImplementor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.security.oauth2.client.autoconfigure.OAuth2ClientProperties;
import org.springframework.boot.security.oauth2.server.resource.autoconfigure.OAuth2ResourceServerProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.DependsOn;
import org.springframework.context.annotation.Lazy;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.ldap.core.ContextSource;
import org.springframework.ldap.core.LdapOperations;
import org.springframework.ldap.core.LdapTemplate;
import org.springframework.ldap.core.support.LdapContextSource;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.ldap.authentication.BindAuthenticator;
import org.springframework.security.ldap.authentication.LdapAuthenticationProvider;
import org.springframework.security.ldap.search.FilterBasedLdapUserSearch;
import org.springframework.security.ldap.userdetails.DefaultLdapAuthoritiesPopulator;
import org.springframework.security.oauth2.client.oidc.web.logout.OidcClientInitiatedLogoutSuccessHandler;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.server.resource.web.BearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.security.provisioning.JdbcUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.access.AccessDeniedHandlerImpl;
import org.springframework.security.web.authentication.AuthenticationConverter;
import org.springframework.security.web.authentication.AuthenticationFailureHandler;
import org.springframework.security.web.authentication.AuthenticationSuccessHandler;
import org.springframework.security.web.authentication.LoginUrlAuthenticationEntryPoint;
import org.springframework.security.web.authentication.SavedRequestAwareAuthenticationSuccessHandler;
import org.springframework.security.web.authentication.SimpleUrlAuthenticationFailureHandler;
import org.springframework.security.web.authentication.SimpleUrlAuthenticationSuccessHandler;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.authentication.logout.LogoutSuccessHandler;
import org.springframework.security.web.authentication.logout.SimpleUrlLogoutSuccessHandler;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.security.web.savedrequest.HttpSessionRequestCache;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.AnyRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;

@Configuration
public class AuthConfiguration {

  private static final String[] BY_PASS_URLS = {"/prometheus/**", "/metrics/**", "/openapi/**",
      "/vendor/**", "/styles/**", "/scripts/**", "/views/**", "/img/**", "/i18n/**", "/prefix-path",
      "/health", "/signin", "/login.html", "/v2/available", "/v2/signin", "/v2/login", "/v2/csrf",
      "/v2/assets/**", "/v2/favicon.svg"};

  private static final RequestMatcher SIGN_IN_CSRF_MATCHER =
      PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.POST, "/signin");

  private static final RequestMatcher MODERN_UI_ENTRY_POINT_MATCHER =
      new OrRequestMatcher(PathPatternRequestMatcher.withDefaults().matcher("/v2"),
          PathPatternRequestMatcher.withDefaults().matcher("/v2/**"));

  private static final RequestMatcher MODERN_UI_SAVED_REQUEST_MATCHER =
      new OrRequestMatcher(PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.GET, "/v2"),
          PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.GET, "/v2/"),
          PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.GET, "/v2/index.html"));

  private static final RequestMatcher LOGOUT_REQUEST_MATCHER = new OrRequestMatcher(
      PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.GET, "/user/logout"),
      PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.POST, "/user/logout"),
      PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.PUT, "/user/logout"),
      PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.DELETE, "/user/logout"),
      PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.GET, "/v2/logout"),
      PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.POST, "/v2/logout"));

  private static void configureFormLoginSecurity(HttpSecurity http) throws Exception {
    HttpSessionRequestCache requestCache = new HttpSessionRequestCache();
    requestCache.setRequestMatcher(MODERN_UI_SAVED_REQUEST_MATCHER);
    requestCache.setMatchingRequestParameterName(null);
    http.requestCache(cache -> cache.requestCache(requestCache));
    http.csrf(csrf -> csrf.csrfTokenRepository(new FormLoginCsrfTokenRepository())
        .requireCsrfProtectionMatcher(SIGN_IN_CSRF_MATCHER));
    http.formLogin(formLogin -> formLogin.loginPage("/signin")
        .successHandler(createFormLoginSuccessHandler(requestCache))
        .failureHandler(createFormLoginFailureHandler()).permitAll());
    http.httpBasic(Customizer.withDefaults());
    http.logout(
        logout -> logout.logoutRequestMatcher(LOGOUT_REQUEST_MATCHER).invalidateHttpSession(true)
            .clearAuthentication(true).logoutSuccessHandler(createFormLogoutSuccessHandler()));
    http.exceptionHandling(exceptionHandling -> exceptionHandling
        .defaultAuthenticationEntryPointFor(new LoginUrlAuthenticationEntryPoint("/v2/signin"),
            MODERN_UI_ENTRY_POINT_MATCHER)
        .defaultAuthenticationEntryPointFor(new LoginUrlAuthenticationEntryPoint("/signin"),
            AnyRequestMatcher.INSTANCE)
        .accessDeniedHandler(createFormLoginAccessDeniedHandler()));
  }

  private static boolean isModernUiAuthRequest(HttpServletRequest request) {
    if ("v2".equals(request.getParameter("ui")) || "v2".equals(request.getParameter("from"))) {
      return true;
    }
    String uri = request.getRequestURI();
    if (uri != null && uri.endsWith("/v2/logout")) {
      return true;
    }
    String referer = request.getHeader("Referer");
    return referer != null && (referer.contains("/v2/signin") || referer.contains("/v2/login"));
  }

  private static AuthenticationSuccessHandler createFormLoginSuccessHandler(
      HttpSessionRequestCache requestCache) {
    SavedRequestAwareAuthenticationSuccessHandler modernSavedRequestHandler =
        new SavedRequestAwareAuthenticationSuccessHandler();
    modernSavedRequestHandler.setRequestCache(requestCache);
    modernSavedRequestHandler.setDefaultTargetUrl("/v2/");
    modernSavedRequestHandler.setAlwaysUseDefaultTargetUrl(false);

    SimpleUrlAuthenticationSuccessHandler legacyHandler =
        new SimpleUrlAuthenticationSuccessHandler("/");
    legacyHandler.setAlwaysUseDefaultTargetUrl(true);

    return (request, response, authentication) -> {
      if (isModernUiAuthRequest(request)) {
        modernSavedRequestHandler.onAuthenticationSuccess(request, response, authentication);
        return;
      }
      requestCache.removeRequest(request, response);
      legacyHandler.onAuthenticationSuccess(request, response, authentication);
    };
  }

  private static AuthenticationFailureHandler createFormLoginFailureHandler() {
    SimpleUrlAuthenticationFailureHandler legacyFailureHandler =
        new SimpleUrlAuthenticationFailureHandler("/signin?#/error");
    SimpleUrlAuthenticationFailureHandler modernUiFailureHandler =
        new SimpleUrlAuthenticationFailureHandler("/v2/signin?error");
    return (request, response, exception) -> {
      if (isModernUiAuthRequest(request)) {
        modernUiFailureHandler.onAuthenticationFailure(request, response, exception);
        return;
      }
      legacyFailureHandler.onAuthenticationFailure(request, response, exception);
    };
  }

  private static LogoutSuccessHandler createFormLogoutSuccessHandler() {
    SimpleUrlLogoutSuccessHandler legacyLogoutHandler = new SimpleUrlLogoutSuccessHandler();
    legacyLogoutHandler.setDefaultTargetUrl("/signin?#/logout");
    SimpleUrlLogoutSuccessHandler modernUiLogoutHandler = new SimpleUrlLogoutSuccessHandler();
    modernUiLogoutHandler.setDefaultTargetUrl("/v2/signin?logout");
    return (request, response, authentication) -> {
      if (isModernUiAuthRequest(request)) {
        modernUiLogoutHandler.onLogoutSuccess(request, response, authentication);
        return;
      }
      legacyLogoutHandler.onLogoutSuccess(request, response, authentication);
    };
  }

  private static AccessDeniedHandler createFormLoginAccessDeniedHandler() {
    AccessDeniedHandler defaultHandler = new AccessDeniedHandlerImpl();
    return (request, response, accessDeniedException) -> {
      if (accessDeniedException instanceof CsrfException) {
        if (response.isCommitted()) {
          return;
        }
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setContentType(MediaType.TEXT_PLAIN_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.getWriter().write("Invalid or missing CSRF token");
        return;
      }
      defaultHandler.handle(request, response, accessDeniedException);
    };
  }

  /**
   * Session-backed CSRF token repository that skips creating or updating a session when a
   * protected form-login request is evaluated without a valid token.
   */
  private static final class FormLoginCsrfTokenRepository implements CsrfTokenRepository {

    private final CsrfTokenRepository delegate = new HttpSessionCsrfTokenRepository();

    @Override
    public CsrfToken generateToken(HttpServletRequest request) {
      return this.delegate.generateToken(request);
    }

    @Override
    public void saveToken(CsrfToken token, HttpServletRequest request,
        HttpServletResponse response) {
      if (token != null && SIGN_IN_CSRF_MATCHER.matches(request)) {
        return;
      }
      this.delegate.saveToken(token, request, response);
    }

    @Override
    public CsrfToken loadToken(HttpServletRequest request) {
      return this.delegate.loadToken(request);
    }
  }

  /**
   * Rejects the placeholder identity after custom authentication beans have been registered.
   */
  @Bean
  @Lazy(false)
  public SmartInitializingSingleton portalAuthenticationValidator(UserInfoHolder userInfoHolder) {
    return () -> {
      if (userInfoHolder instanceof DefaultUserInfoHolder) {
        throw new IllegalStateException("Portal authentication is not configured. "
            + "Activate auth, ldap or oidc in spring.profiles.active, or configure a custom "
            + "UserInfoHolder and authentication filter for SSO.");
      }
    };
  }

  /**
   * spring.profiles.active = auth
   */
  @Configuration
  @Profile("auth")
  static class SpringSecurityAuthAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean(SsoHeartbeatHandler.class)
    public SsoHeartbeatHandler defaultSsoHeartbeatHandler() {
      return new DefaultSsoHeartbeatHandler();
    }

    @Bean
    @ConditionalOnMissingBean(PasswordEncoder.class)
    public static PasswordEncoder passwordEncoder() {
      return ApolloPasswordEncoderFactory.createDelegatingPasswordEncoder();
    }

    @Bean
    @ConditionalOnMissingBean(UserInfoHolder.class)
    public UserInfoHolder springSecurityUserInfoHolder(
        ObjectProvider<UserService> userServiceProvider) {
      return new SpringSecurityUserInfoHolder(userServiceProvider);
    }

    @Bean
    @ConditionalOnMissingBean(LogoutHandler.class)
    public LogoutHandler logoutHandler() {
      return new DefaultLogoutHandler();
    }

    @Bean
    public static JdbcUserDetailsManager jdbcUserDetailsManager(DataSource datasource,
        EntityManagerFactory entityManagerFactory) throws Exception {
      char openQuote = '`';
      char closeQuote = '`';
      try {
        SessionFactoryImplementor sessionFactory =
            entityManagerFactory.unwrap(SessionFactoryImplementor.class);
        Dialect dialect = sessionFactory.getJdbcServices().getDialect();
        openQuote = dialect.openQuote();
        closeQuote = dialect.closeQuote();
      } catch (Throwable ex) {
        // ignore
      }
      JdbcUserDetailsManager jdbcUserDetailsManager = new JdbcUserDetailsManager(datasource);
      jdbcUserDetailsManager.setUsersByUsernameQuery(MessageFormat.format(
          "SELECT {0}Username{1}, {0}Password{1}, {0}Enabled{1} FROM {0}Users{1} WHERE {0}Username{1} = ?",
          openQuote, closeQuote));
      jdbcUserDetailsManager.setAuthoritiesByUsernameQuery(MessageFormat.format(
          "SELECT {0}Username{1}, {0}Authority{1} FROM {0}Authorities{1} WHERE {0}Username{1} = ?",
          openQuote, closeQuote));

      jdbcUserDetailsManager.setUserExistsSql(
          MessageFormat.format("SELECT {0}Username{1} FROM {0}Users{1} WHERE {0}Username{1} = ?",
              openQuote, closeQuote));
      jdbcUserDetailsManager.setCreateUserSql(MessageFormat.format(
          "INSERT INTO {0}Users{1} ({0}Username{1}, {0}Password{1}, {0}Enabled{1}) values (?,?,?)",
          openQuote, closeQuote));
      jdbcUserDetailsManager.setUpdateUserSql(MessageFormat.format(
          "UPDATE {0}Users{1} SET {0}Password{1} = ?, {0}Enabled{1} = ? WHERE {0}Id{1} = (SELECT u.{0}Id{1} FROM (SELECT {0}Id{1} FROM {0}Users{1} WHERE {0}Username{1} = ?) AS u)",
          openQuote, closeQuote));
      jdbcUserDetailsManager.setDeleteUserSql(MessageFormat.format(
          "DELETE FROM {0}Users{1} WHERE {0}Id{1} = (SELECT u.{0}Id{1} FROM (SELECT {0}Id{1} FROM {0}Users{1} WHERE {0}Username{1} = ?) AS u)",
          openQuote, closeQuote));
      jdbcUserDetailsManager.setCreateAuthoritySql(MessageFormat.format(
          "INSERT INTO {0}Authorities{1} ({0}Username{1}, {0}Authority{1}) values (?,?)", openQuote,
          closeQuote));
      jdbcUserDetailsManager.setDeleteUserAuthoritiesSql(MessageFormat.format(
          "DELETE FROM {0}Authorities{1} WHERE {0}Id{1} in (SELECT a.{0}Id{1} FROM (SELECT {0}Id{1} FROM {0}Authorities{1} WHERE {0}Username{1} = ?) AS a)",
          openQuote, closeQuote));
      jdbcUserDetailsManager.setChangePasswordSql(MessageFormat.format(
          "UPDATE {0}Users{1} SET {0}Password{1} = ? WHERE {0}Id{1} = (SELECT u.{0}Id{1} FROM (SELECT {0}Id{1} FROM {0}Users{1} WHERE {0}Username{1} = ?) AS u)",
          openQuote, closeQuote));

      return jdbcUserDetailsManager;
    }

    @Bean
    @DependsOn("jdbcUserDetailsManager")
    @ConditionalOnMissingBean(UserService.class)
    public UserService springSecurityUserService(PasswordEncoder passwordEncoder,
        UserRepository userRepository, AuthorityRepository authorityRepository) {
      return new SpringSecurityUserService(passwordEncoder, userRepository, authorityRepository);
    }

  }

  @Profile("auth")
  @Configuration
  @EnableWebSecurity
  @EnableMethodSecurity(prePostEnabled = true)
  static class SpringSecurityConfigurer {

    public static final String USER_ROLE = "user";

    @Bean
    @Order(99)
    public SecurityFilterChain authSecurityFilterChain(HttpSecurity http,
        UserTokenAuthenticationFilter userTokenAuthenticationFilter) throws Exception {
      http.headers(headers -> headers.frameOptions(frameOptions -> frameOptions.sameOrigin()));
      http.addFilterBefore(userTokenAuthenticationFilter,
          UsernamePasswordAuthenticationFilter.class);
      http.authorizeHttpRequests(authorizeHttpRequests -> authorizeHttpRequests
          .requestMatchers(BY_PASS_URLS).permitAll().anyRequest().hasAnyRole(USER_ROLE));
      configureFormLoginSecurity(http);
      return http.build();
    }

  }

  /**
   * spring.profiles.active = ldap
   */
  @Configuration
  @Profile("ldap")
  @EnableConfigurationProperties({LdapProperties.class, LdapExtendProperties.class})
  static class SpringSecurityLDAPAuthAutoConfiguration {

    private final LdapProperties properties;
    private final Environment environment;

    public SpringSecurityLDAPAuthAutoConfiguration(final LdapProperties properties,
        final Environment environment) {
      this.properties = properties;
      this.environment = environment;
    }

    @Bean
    @ConditionalOnMissingBean(SsoHeartbeatHandler.class)
    public SsoHeartbeatHandler defaultSsoHeartbeatHandler() {
      return new DefaultSsoHeartbeatHandler();
    }

    @Bean
    @ConditionalOnMissingBean(UserInfoHolder.class)
    public UserInfoHolder springSecurityUserInfoHolder(
        ObjectProvider<UserService> userServiceProvider) {
      return new SpringSecurityUserInfoHolder(userServiceProvider);
    }

    @Bean
    @ConditionalOnMissingBean(LogoutHandler.class)
    public LogoutHandler logoutHandler() {
      return new DefaultLogoutHandler();
    }

    @Bean
    @ConditionalOnMissingBean(UserService.class)
    public UserService springSecurityUserService(LdapTemplate ldapTemplate) {
      return new LdapUserService(ldapTemplate);
    }

    @Bean
    @ConditionalOnMissingBean
    public ContextSource ldapContextSource() {
      LdapContextSource source = new LdapContextSource();
      source.setUserDn(this.properties.getUsername());
      source.setPassword(this.properties.getPassword());
      source.setAnonymousReadOnly(this.properties.getAnonymousReadOnly());
      source.setBase(this.properties.getBase());
      source.setUrls(this.properties.determineUrls(this.environment));
      source.setBaseEnvironmentProperties(
          Collections.unmodifiableMap(this.properties.getBaseEnvironment()));
      return source;
    }

    @Bean
    @ConditionalOnMissingBean(LdapOperations.class)
    public LdapTemplate ldapTemplate(ContextSource contextSource) {
      LdapTemplate ldapTemplate = new LdapTemplate(contextSource);
      ldapTemplate.setIgnorePartialResultException(true);
      // LdapUserService bounds searches with countLimit; hitting that limit is the expected
      // end of a page, not an error, so searches must not fail with
      // SizeLimitExceededException when more entries match than the page needs.
      ldapTemplate.setIgnoreSizeLimitExceededException(true);
      return ldapTemplate;
    }
  }

  @Profile("ldap")
  @Configuration
  @EnableWebSecurity
  @EnableMethodSecurity(prePostEnabled = true)
  static class SpringSecurityLDAPConfigurer {

    private final LdapProperties ldapProperties;
    private final LdapContextSource ldapContextSource;

    private final LdapExtendProperties ldapExtendProperties;

    public SpringSecurityLDAPConfigurer(final LdapProperties ldapProperties,
        final LdapContextSource ldapContextSource,
        final LdapExtendProperties ldapExtendProperties) {
      this.ldapProperties = ldapProperties;
      this.ldapContextSource = ldapContextSource;
      this.ldapExtendProperties = ldapExtendProperties;
    }

    @Bean
    public FilterBasedLdapUserSearch userSearch() {
      if (ldapExtendProperties.getGroup() == null
          || StringUtils.isBlank(ldapExtendProperties.getGroup().getGroupSearch())) {
        FilterBasedLdapUserSearch filterBasedLdapUserSearch =
            new FilterBasedLdapUserSearch("", ldapProperties.getSearchFilter(), ldapContextSource);
        filterBasedLdapUserSearch.setSearchSubtree(true);
        return filterBasedLdapUserSearch;
      }

      FilterLdapByGroupUserSearch filterLdapByGroupUserSearch =
          new FilterLdapByGroupUserSearch(ldapProperties.getBase(),
              ldapProperties.getSearchFilter(), ldapExtendProperties.getGroup().getGroupBase(),
              ldapContextSource, ldapExtendProperties.getGroup().getGroupSearch(),
              ldapExtendProperties.getMapping().getRdnKey(),
              ldapExtendProperties.getGroup().getGroupMembership(),
              ldapExtendProperties.getMapping().getLoginId());
      filterLdapByGroupUserSearch.setSearchSubtree(true);
      return filterLdapByGroupUserSearch;
    }

    @Bean
    public LdapAuthenticationProvider ldapAuthProvider() {
      BindAuthenticator bindAuthenticator = new BindAuthenticator(ldapContextSource);
      bindAuthenticator.setUserSearch(userSearch());
      DefaultLdapAuthoritiesPopulator defaultAuthAutoConfiguration =
          new DefaultLdapAuthoritiesPopulator(ldapContextSource, null);
      defaultAuthAutoConfiguration.setIgnorePartialResultException(true);
      defaultAuthAutoConfiguration.setSearchSubtree(true);
      // Rewrite the logic of LdapAuthenticationProvider with ApolloLdapAuthenticationProvider,
      // use userId in LDAP system instead of userId input by user.
      return new ApolloLdapAuthenticationProvider(bindAuthenticator, defaultAuthAutoConfiguration,
          ldapExtendProperties);
    }

    @Bean
    @Order(99)
    public SecurityFilterChain ldapSecurityFilterChain(HttpSecurity http,
        LdapAuthenticationProvider ldapAuthenticationProvider,
        UserTokenAuthenticationFilter userTokenAuthenticationFilter) throws Exception {
      http.authenticationProvider(ldapAuthenticationProvider);
      http.headers(headers -> headers.frameOptions(frameOptions -> frameOptions.sameOrigin()));
      http.addFilterBefore(userTokenAuthenticationFilter,
          UsernamePasswordAuthenticationFilter.class);
      http.authorizeHttpRequests(authorizeHttpRequests -> authorizeHttpRequests
          .requestMatchers(BY_PASS_URLS).permitAll().anyRequest().authenticated());
      configureFormLoginSecurity(http);
      return http.build();
    }
  }

  @Profile("oidc")
  @EnableConfigurationProperties({OAuth2ClientProperties.class,
      OAuth2ResourceServerProperties.class, OidcExtendProperties.class})
  @Configuration
  static class OidcAuthAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean(SsoHeartbeatHandler.class)
    public SsoHeartbeatHandler defaultSsoHeartbeatHandler() {
      return new DefaultSsoHeartbeatHandler();
    }

    @Bean
    @ConditionalOnMissingBean(UserInfoHolder.class)
    public UserInfoHolder oidcUserInfoHolder(UserService userService,
        OidcExtendProperties oidcExtendProperties) {
      return new OidcUserInfoHolder(userService, oidcExtendProperties);
    }

    @Bean
    @ConditionalOnMissingBean(LogoutHandler.class)
    public LogoutHandler oidcLogoutHandler() {
      return new OidcLogoutHandler();
    }

    @Bean
    @ConditionalOnMissingBean(PasswordEncoder.class)
    public PasswordEncoder passwordEncoder() {
      return SpringSecurityAuthAutoConfiguration.passwordEncoder();
    }

    @Bean
    @ConditionalOnMissingBean(JdbcUserDetailsManager.class)
    public JdbcUserDetailsManager jdbcUserDetailsManager(DataSource datasource,
        EntityManagerFactory entityManagerFactory) throws Exception {
      return SpringSecurityAuthAutoConfiguration.jdbcUserDetailsManager(datasource,
          entityManagerFactory);
    }

    @Bean
    @ConditionalOnMissingBean(UserService.class)
    public OidcLocalUserService oidcLocalUserService(JdbcUserDetailsManager userDetailsManager,
        UserRepository userRepository) {
      return new OidcLocalUserServiceImpl(userDetailsManager, userRepository);
    }

    @Bean
    public OidcAuthenticationSuccessEventListener oidcAuthenticationSuccessEventListener(
        OidcLocalUserService oidcLocalUserService, OidcExtendProperties oidcExtendProperties) {
      return new OidcAuthenticationSuccessEventListener(oidcLocalUserService, oidcExtendProperties);
    }
  }

  @Profile("oidc")
  @EnableWebSecurity
  @EnableMethodSecurity(prePostEnabled = true)
  @Configuration
  static class OidcWebSecurityConfigurerAdapter {

    private final InMemoryClientRegistrationRepository clientRegistrationRepository;

    private final OAuth2ResourceServerProperties oauth2ResourceServerProperties;

    private final ObjectProvider<AuthenticationConverter> authenticationConverterProvider;

    private final ObjectProvider<BearerTokenResolver> bearerTokenResolverProvider;

    public OidcWebSecurityConfigurerAdapter(
        InMemoryClientRegistrationRepository clientRegistrationRepository,
        OAuth2ResourceServerProperties oauth2ResourceServerProperties,
        ObjectProvider<AuthenticationConverter> authenticationConverterProvider,
        ObjectProvider<BearerTokenResolver> bearerTokenResolverProvider) {
      this.clientRegistrationRepository = clientRegistrationRepository;
      this.oauth2ResourceServerProperties = oauth2ResourceServerProperties;
      this.authenticationConverterProvider = authenticationConverterProvider;
      this.bearerTokenResolverProvider = bearerTokenResolverProvider;
    }

    @Bean
    public SecurityFilterChain oidcSecurityFilterChain(HttpSecurity http,
        UserTokenAuthenticationFilter userTokenAuthenticationFilter) throws Exception {
      http.csrf(csrf -> csrf.disable());
      http.addFilterBefore(userTokenAuthenticationFilter,
          UsernamePasswordAuthenticationFilter.class);
      http.authorizeHttpRequests(requests -> requests.requestMatchers(BY_PASS_URLS).permitAll()
          .anyRequest().authenticated());
      http.oauth2Login(configure -> configure
          .clientRegistrationRepository(new ExcludeClientCredentialsClientRegistrationRepository(
              this.clientRegistrationRepository)));
      http.oauth2Client(Customizer.withDefaults());
      http.logout(configure -> {
        configure.logoutRequestMatcher(LOGOUT_REQUEST_MATCHER);
        OidcClientInitiatedLogoutSuccessHandler legacyLogoutSuccessHandler =
            new OidcClientInitiatedLogoutSuccessHandler(this.clientRegistrationRepository);
        legacyLogoutSuccessHandler.setPostLogoutRedirectUri("{baseUrl}");
        OidcClientInitiatedLogoutSuccessHandler modernUiLogoutSuccessHandler =
            new OidcClientInitiatedLogoutSuccessHandler(this.clientRegistrationRepository);
        modernUiLogoutSuccessHandler.setPostLogoutRedirectUri("{baseUrl}/v2/");
        modernUiLogoutSuccessHandler.setDefaultTargetUrl("/v2/");
        configure.logoutSuccessHandler((request, response, authentication) -> {
          if (isModernUiAuthRequest(request)) {
            modernUiLogoutSuccessHandler.onLogoutSuccess(request, response, authentication);
            return;
          }
          legacyLogoutSuccessHandler.onLogoutSuccess(request, response, authentication);
        });
      });
      // make jwt optional
      String jwtIssuerUri = this.oauth2ResourceServerProperties.getJwt().getIssuerUri();
      if (!StringUtils.isBlank(jwtIssuerUri)) {
        AuthenticationConverter delegateConverter =
            this.authenticationConverterProvider.getIfAvailable();
        if (delegateConverter != null) {
          http.oauth2ResourceServer(oauth2ResourceServer -> oauth2ResourceServer
              .authenticationConverter(createAuthenticationConverter(delegateConverter))
              .jwt(Customizer.withDefaults()));
        } else {
          BearerTokenResolver delegateResolver = resolveDelegateBearerTokenResolver();
          http.oauth2ResourceServer(oauth2ResourceServer -> oauth2ResourceServer
              .bearerTokenResolver(createBearerTokenResolver(delegateResolver))
              .jwt(Customizer.withDefaults()));
        }
      }
      return http.build();
    }

    BearerTokenResolver resolveDelegateBearerTokenResolver() {
      BearerTokenResolver configured = this.bearerTokenResolverProvider.getIfAvailable();
      return configured != null ? configured : new DefaultBearerTokenResolver();
    }

    /**
     * Wraps the delegate {@link AuthenticationConverter} to bypass JWT resolution for OpenAPI
     * requests carrying portal user access tokens (PAT), while preserving the configured request
     * authentication conversion.
     */
    static AuthenticationConverter createAuthenticationConverter(AuthenticationConverter delegate) {
      return request -> isUserTokenRequest(request) ? null : delegate.convert(request);
    }

    /**
     * Wraps the delegate {@link BearerTokenResolver} to bypass JWT resolution for OpenAPI requests
     * carrying portal user access tokens (PAT), while preserving configured JWT extraction.
     */
    static BearerTokenResolver createBearerTokenResolver(BearerTokenResolver delegate) {
      return request -> isUserTokenRequest(request) ? null : delegate.resolve(request);
    }

    static boolean isUserTokenRequest(HttpServletRequest request) {
      return UserTokenAuthenticationFilter.isOpenApiRequest(request)
          && UserTokenAuthenticationFilter.resolveUserToken(request) != null;
    }
  }

  /**
   * default profile
   */
  @Configuration
  @ConditionalOnMissingProfile({"ctrip", "auth", "ldap", "oidc"})
  static class DefaultAuthAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean(SsoHeartbeatHandler.class)
    public SsoHeartbeatHandler defaultSsoHeartbeatHandler() {
      return new DefaultSsoHeartbeatHandler();
    }

    @Bean
    @ConditionalOnMissingBean(UserInfoHolder.class)
    public DefaultUserInfoHolder defaultUserInfoHolder() {
      return new DefaultUserInfoHolder();
    }

    @Bean
    @ConditionalOnMissingBean(LogoutHandler.class)
    public DefaultLogoutHandler logoutHandler() {
      return new DefaultLogoutHandler();
    }

    @Bean
    @ConditionalOnMissingBean(UserService.class)
    public UserService defaultUserService() {
      return new DefaultUserService();
    }
  }

  @ConditionalOnMissingProfile({"auth", "ldap", "oidc"})
  @Configuration
  @EnableWebSecurity
  @EnableMethodSecurity(prePostEnabled = true)
  static class DefaultWebSecurityConfig {

    @Bean
    public SecurityFilterChain defaultSecurityFilterChain(HttpSecurity http) throws Exception {
      http.csrf(csrf -> csrf.disable());
      http.headers(headers -> headers.frameOptions(frameOptions -> frameOptions.sameOrigin()));
      return http.build();
    }
  }
}
