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
package com.ctrip.framework.apollo.portal.filter;

import static org.hamcrest.Matchers.endsWith;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.ctrip.framework.apollo.openapi.entity.ConsumerToken;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuditUtil;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuthUtil;
import com.ctrip.framework.apollo.portal.entity.po.UserToken;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.spi.configuration.AuthFilterConfiguration;
import com.ctrip.framework.apollo.portal.util.UserTokenAuditUtil;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Date;
import jakarta.servlet.FilterChain;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.LoginUrlAuthenticationEntryPoint;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.SpringExtension;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@ExtendWith(SpringExtension.class)
@SpringBootTest(classes = PortalOpenApiAuthenticationScenariosTest.TestApplication.class,
    webEnvironment = WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
// Restrict helper beans (controllers + security config) to a synthetic profile so other tests
// scanning the same base package do not accidentally pick them up.
@ActiveProfiles({"auth", "portal-scenarios-test"})
public class PortalOpenApiAuthenticationScenariosTest {

  private static final String PORTAL_URI = "/apps/test/envs/DEV/clusters/default";
  private static final String OPEN_API_URI = "/openapi/v1/envs/DEV/apps/test/clusters/default";

  @SpringBootApplication
  @Import({AuthFilterConfiguration.class, TestSecurityConfiguration.class,
      TestControllerConfiguration.class})
  static class TestApplication {

  }

  @Configuration
  @EnableWebSecurity
  // Keep this test-only WebSecurityConfigurer from leaking into other SpringBootTests.
  @Profile("portal-scenarios-test")
  static class TestSecurityConfiguration {

    @Bean
    @Order(0)
    public SecurityFilterChain testSecurityFilterChain(HttpSecurity http,
        UserTokenAuthenticationFilter userTokenAuthenticationFilter) throws Exception {
      // Production also protects /error; container error dispatches must exercise this chain.
      http.securityMatcher("/signin", "/apps/**", "/openapi/**", "/error");
      http.csrf(csrf -> csrf.disable());
      http.addFilterBefore(userTokenAuthenticationFilter,
          UsernamePasswordAuthenticationFilter.class);
      http.authorizeHttpRequests(
          authorizeHttpRequests -> authorizeHttpRequests.requestMatchers("/signin").permitAll()
              .requestMatchers("/openapi/**").permitAll().anyRequest().hasRole("user"));
      http.formLogin(formLogin -> formLogin.loginPage("/signin"));
      http.exceptionHandling(exceptionHandling -> exceptionHandling
          .authenticationEntryPoint(new LoginUrlAuthenticationEntryPoint("/signin")));
      http.httpBasic(Customizer.withDefaults());
      return http.build();
    }

    @Bean
    public UserDetailsService userDetailsService() {
      return new InMemoryUserDetailsManager(
          User.withUsername("apollo").password("{noop}password").roles("user").build());
    }

    @Bean
    public UserTokenAuthUtil userTokenAuthUtil() {
      return new UserTokenAuthUtil();
    }
  }

  @Configuration
  // Controllers under test live behind the same synthetic profile for the same reason as above.
  @Profile("portal-scenarios-test")
  static class TestControllerConfiguration {

    @RestController
    @Profile("portal-scenarios-test")
    static class PortalTestController {

      @GetMapping("/apps/{appId}/envs/{env}/clusters/{clusterName}")
      public ResponseEntity<String> loadPortalCluster(@PathVariable String appId,
          @PathVariable String env, @PathVariable String clusterName) {
        return ResponseEntity.ok(SecurityContextHolder.getContext().getAuthentication().getName());
      }
    }

    @RestController
    @Profile("portal-scenarios-test")
    static class OpenApiTestController {

      @GetMapping("/openapi/v1/envs/{env}/apps/{appId}/clusters/{clusterName}")
      public ResponseEntity<String> loadOpenApiCluster(@PathVariable String env,
          @PathVariable String appId, @PathVariable String clusterName) {
        return ResponseEntity.ok(SecurityContextHolder.getContext().getAuthentication().getName());
      }
    }
  }

  @Autowired
  private MockMvc mockMvc;

  @Value("${local.server.port}")
  private int port;

  private final HttpClient httpClient = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build();

  @MockitoBean
  private ConsumerAuthUtil consumerAuthUtil;

  @MockitoBean
  private ConsumerAuditUtil consumerAuditUtil;

  @MockitoBean
  private UserTokenService userTokenService;

  @MockitoBean
  private UserTokenAuditUtil userTokenAuditUtil;

  @AfterEach
  public void tearDown() {
    reset(consumerAuthUtil, consumerAuditUtil, userTokenService, userTokenAuditUtil);
  }

  // Scenario 2.1-1: Portal endpoint with valid session returns 200 OK.
  @Test
  public void portalRequestWithValidSession_shouldReturnOk() throws Exception {
    mockMvc.perform(get(PORTAL_URI).with(user("apollo").roles("user"))).andExpect(status().isOk());
  }

  // Scenario 2.1-2: Portal endpoint with expired session redirects to /signin (auth/ldap) or
  // returns 401 (oidc).
  @Test
  public void portalRequestWithExpiredSession_shouldRedirectToSignin() throws Exception {
    assertExpiredSessionHandling(PORTAL_URI);
  }

  @Test
  public void portalRequestWithUserToken_shouldNotAuthenticateAsPortalUser() throws Exception {
    String tokenValue = UserTokenService.TOKEN_PREFIX + "abc_secret";

    mockMvc.perform(get(PORTAL_URI).header("Authorization", "Bearer " + tokenValue))
        .andExpect(status().is3xxRedirection())
        .andExpect(header().string("Location", endsWith("/signin")));

    verify(userTokenService, never()).authenticate(eq(tokenValue), any(HttpServletRequest.class));
    verify(userTokenAuditUtil, never()).audit(any(HttpServletRequest.class), any(UserToken.class));
  }

  // Scenario 2.2-1: Portal user hitting OpenAPI with valid session returns 200 OK.
  @Test
  public void openApiRequestWithPortalSession_shouldReturnOk() throws Exception {
    mockMvc.perform(get(OPEN_API_URI).with(user("apollo").roles("user")))
        .andExpect(status().isOk());
  }

  // Scenario 2.2-2: OpenAPI with expired portal session redirects (auth/ldap) or returns 401
  // (oidc).
  @Test
  public void openApiRequestWithExpiredSession_shouldFollowProfileSpecificHandling()
      throws Exception {
    assertExpiredSessionHandling(OPEN_API_URI);
  }

  @ParameterizedTest
  @CsvSource({"auth, 204", "ldap, 204", "oidc, 401", "custom, 302"})
  void onlyFormLoginShouldPassValidAnonymousSessionsToConsumerAuthentication(String profile,
      int expectedStatus) throws Exception {
    MockEnvironment environment = new MockEnvironment();
    environment.setActiveProfiles(profile);
    MockHttpServletRequest request = new MockHttpServletRequest("GET", OPEN_API_URI);
    request.setCookies(new Cookie("SESSION", "pre-login"));
    request.setRequestedSessionId("pre-login");
    request.setRequestedSessionIdValid(true);
    MockHttpServletResponse response = new MockHttpServletResponse();

    new PortalUserSessionFilter(environment).doFilter(request, response,
        (req, res) -> response.setStatus(HttpServletResponse.SC_NO_CONTENT));

    assertEquals(expectedStatus, response.getStatus());
  }

  // Scenario 2.2-3: External system with valid token gets 200 OK.
  @Test
  public void openApiRequestWithValidToken_shouldReturnOk() throws Exception {
    ConsumerToken token = new ConsumerToken();
    token.setConsumerId(1L);
    token.setToken("valid-token");
    token.setRateLimit(0);
    token.setExpires(new Date(System.currentTimeMillis() + 60_000));

    when(consumerAuthUtil.getConsumerToken("valid-token")).thenReturn(token);
    when(consumerAuditUtil.audit(any(HttpServletRequest.class), eq(1L))).thenReturn(true);

    mockMvc.perform(get(OPEN_API_URI).header("Authorization", "valid-token"))
        .andExpect(status().isOk());
  }

  @Test
  public void openApiRequestWithValidUserToken_shouldReturnOkAndSkipConsumerAuth()
      throws Exception {
    String tokenValue = UserTokenService.TOKEN_PREFIX + "abc_secret";
    UserToken userToken = new UserToken();
    userToken.setId(1L);
    userToken.setUserId("apollo");
    userToken.setTokenPrefix("abc");
    userToken.setRateLimit(0);

    when(userTokenService.authenticate(eq(tokenValue), any(HttpServletRequest.class)))
        .thenReturn(userToken);
    when(userTokenAuditUtil.audit(any(HttpServletRequest.class), eq(userToken))).thenReturn(true);

    mockMvc.perform(get(OPEN_API_URI).header("Authorization", "Bearer " + tokenValue))
        .andExpect(status().isOk());

    verify(consumerAuthUtil, never()).getConsumerToken(any());
  }

  @Test
  void openApiRequestWithUserTokenShouldPreservePortalSessionIdentity() throws Exception {
    String tokenValue = UserTokenService.TOKEN_PREFIX + "abc_secret";
    UserToken userToken = new UserToken();
    userToken.setId(1L);
    userToken.setUserId("token-owner");
    userToken.setTokenPrefix("abc");
    when(userTokenService.authenticate(eq(tokenValue), any(HttpServletRequest.class)))
        .thenReturn(userToken);

    MockHttpSession session = new MockHttpSession();
    mockMvc.perform(get(PORTAL_URI).session(session).with(user("session-user").roles("user")))
        .andExpect(status().isOk()).andExpect(content().string("session-user"));

    mockMvc
        .perform(get(OPEN_API_URI).session(session).header(HttpHeaders.AUTHORIZATION,
            "Bearer " + tokenValue))
        .andExpect(status().isOk()).andExpect(content().string("token-owner"));

    mockMvc.perform(get(PORTAL_URI).session(session)).andExpect(status().isOk())
        .andExpect(content().string("session-user"));
  }

  // Scenario 2.2-4: Unauthenticated call without token gets 401 Unauthorized.
  @Test
  public void openApiRequestWithoutLoginOrToken_shouldReturn401() throws Exception {
    when(consumerAuthUtil.getConsumerToken(null)).thenReturn(null);

    mockMvc.perform(get(OPEN_API_URI))
        .andExpect(status().isUnauthorized());
  }

  // MockMvc does not dispatch sendError responses through the container's /error endpoint.
  @ParameterizedTest
  @NullAndEmptySource
  @ValueSource(strings = {"invalid-consumer-token", "apollo_pat_invalid_secret"})
  void openApiHttpRequestWithInvalidConsumerToken_shouldReturnJson401(String token)
      throws Exception {
    HttpResponse<String> response = httpGet(OPEN_API_URI, token);

    assertJsonUnauthorized(response, "Unauthorized");
    verify(consumerAuthUtil).getConsumerToken(token);
    verify(consumerAuditUtil, never()).audit(any(), anyLong());
  }

  @Test
  void openApiHttpRequestWithInvalidUserToken_shouldReturnJson401() throws Exception {
    String token = UserTokenService.TOKEN_PREFIX + "invalid_secret";

    HttpResponse<String> response = httpGet(OPEN_API_URI, "Bearer " + token);

    assertJsonUnauthorized(response, "Unauthorized user token");
    verify(userTokenService).authenticate(eq(token), any(HttpServletRequest.class));
    verify(consumerAuthUtil, never()).getConsumerToken(any());
  }

  @Test
  void portalHttpRequestWithoutSession_shouldStillRedirectToSignin() throws Exception {
    HttpResponse<String> response = httpGet(PORTAL_URI, null);

    assertEquals(HttpServletResponse.SC_FOUND, response.statusCode());
    assertTrue(response.headers().firstValue(HttpHeaders.LOCATION).orElse("").endsWith("/signin"));
  }

  private HttpResponse<String> httpGet(String path, String token) throws Exception {
    HttpRequest.Builder request = HttpRequest
        .newBuilder(URI.create("http://localhost:" + port + path)).timeout(Duration.ofSeconds(10));
    if (token != null) {
      request.header(HttpHeaders.AUTHORIZATION, token);
    }
    return httpClient.send(request.GET().build(), HttpResponse.BodyHandlers.ofString());
  }

  private void assertJsonUnauthorized(HttpResponse<String> response, String message) {
    assertEquals(HttpServletResponse.SC_UNAUTHORIZED, response.statusCode());
    assertTrue(response.headers().firstValue(HttpHeaders.LOCATION).isEmpty());
    assertTrue(response.headers().firstValue(HttpHeaders.CONTENT_TYPE).orElse("")
        .startsWith(MediaType.APPLICATION_JSON_VALUE));
    assertEquals("{\"message\":\"" + message + "\"}", response.body());
  }

  private void assertExpiredSessionHandling(String uri) throws Exception {
    assertAuthExpiredSessionRedirectsToSignin(uri, "SESSION");
    assertOidcExpiredSessionIsUnauthorized(uri, "SESSION");
  }

  private void assertAuthExpiredSessionRedirectsToSignin(String uri, String cookieName)
      throws Exception {
    mockMvc.perform(get(uri).cookie(new Cookie(cookieName, "expired")).with(request -> {
      request.setRequestedSessionIdValid(false);
      return request;
    })).andExpect(status().is3xxRedirection())
        .andExpect(header().string("Location", endsWith("/signin")));
  }

  private void assertOidcExpiredSessionIsUnauthorized(String uri, String cookieName)
      throws Exception {
    MockEnvironment oidcEnvironment = new MockEnvironment();
    oidcEnvironment.setActiveProfiles("oidc");
    PortalUserSessionFilter oidcFilter = new PortalUserSessionFilter(oidcEnvironment);

    MockHttpServletRequest request = new MockHttpServletRequest("GET", uri);
    request.setCookies(new Cookie(cookieName, "expired"));
    request.setRequestedSessionIdValid(false);
    MockHttpServletResponse response = new MockHttpServletResponse();
    FilterChain chain = new MockFilterChain();

    oidcFilter.doFilter(request, response, chain);
    org.junit.jupiter.api.Assertions.assertEquals(HttpServletResponse.SC_UNAUTHORIZED,
        response.getStatus());
  }
}
