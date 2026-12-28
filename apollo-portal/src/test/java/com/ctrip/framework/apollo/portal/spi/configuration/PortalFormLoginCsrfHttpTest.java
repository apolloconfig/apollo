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

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.openapi.entity.ConsumerToken;
import com.ctrip.framework.apollo.openapi.service.ConsumerService;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuditUtil;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuthUtil;
import com.ctrip.framework.apollo.portal.controller.SignInController;
import com.ctrip.framework.apollo.portal.repository.AuthorityRepository;
import com.ctrip.framework.apollo.portal.repository.UserRepository;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.util.UserTokenAuditUtil;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import jakarta.persistence.EntityManagerFactory;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.security.autoconfigure.SecurityAutoConfiguration;
import org.springframework.boot.security.autoconfigure.web.servlet.SecurityFilterAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.tomcat.autoconfigure.servlet.TomcatServletWebServerAutoConfiguration;
import org.springframework.boot.webmvc.autoconfigure.DispatcherServletAutoConfiguration;
import org.springframework.boot.webmvc.autoconfigure.WebMvcAutoConfiguration;
import org.springframework.boot.webmvc.autoconfigure.error.ErrorMvcAutoConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.AuthenticationProvider;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RestController;

/**
 * Verifies end-to-end form login CSRF enforcement through an embedded Tomcat container.
 */
@SpringBootTest(classes = PortalFormLoginCsrfHttpTest.TestConfiguration.class,
    webEnvironment = WebEnvironment.RANDOM_PORT,
    properties = {"server.tomcat.use-relative-redirects=true",
        "server.servlet.session.cookie.name=SESSION",
        "server.servlet.session.cookie.same-site=Lax"})
@ActiveProfiles({"auth", "portal-form-login-csrf-http-test"})
@MockitoBean(types = {ConsumerAuditUtil.class, UserTokenService.class, UserTokenAuditUtil.class,
    DataSource.class, EntityManagerFactory.class, UserRepository.class, AuthorityRepository.class})
class PortalFormLoginCsrfHttpTest {

  private static final Pattern CSRF_INPUT_PATTERN =
      Pattern.compile("<input\\s+type=\"hidden\"\\s+name=\"_csrf\"\\s+value=\"([^\"]+)\"\\s*/?>");

  @Value("${local.server.port}")
  private int port;

  @MockitoBean
  private ConsumerService consumerService;

  private final HttpClient httpClient = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build();

  @Test
  void shouldRejectMissingCsrfWithoutSettingCookie() throws Exception {
    HttpResponse<String> response = send(signIn("username=apollo&password=admin"));
    assertThat(response.statusCode()).isEqualTo(403);
    assertThat(response.headers().allValues(HttpHeaders.SET_COOKIE)).isEmpty();
  }

  @ParameterizedTest
  @ValueSource(strings = {"/signin", "/login.html"})
  void loginPageSessionShouldStillRequireAndAcceptConsumerToken(String loginPath) throws Exception {
    String cookie = extractSessionCookie(loginPage(loginPath));
    ConsumerToken token = new ConsumerToken();
    token.setConsumerId(42L);
    when(consumerService.getConsumerTokenByToken("valid-token")).thenReturn(token);

    HttpRequest.Builder api =
        request("/openapi/v1/test-consumer").header(HttpHeaders.COOKIE, cookie);
    HttpResponse<String> anonymous = send(api);
    assertThat(anonymous.statusCode()).isEqualTo(401);
    assertThat(anonymous.headers().firstValue(HttpHeaders.LOCATION)).isEmpty();

    HttpResponse<String> consumer = send(api.header(HttpHeaders.AUTHORIZATION, "valid-token"));
    assertThat(consumer.statusCode()).isEqualTo(200);
    assertThat(consumer.body()).isEqualTo("42");
  }

  @ParameterizedTest
  @ValueSource(strings = {"/signin?error", "/login.html?logout"})
  void shouldRotateSessionAndRejectReusedTokenWithoutLoggingUserOut(String loginPath)
      throws Exception {
    HttpResponse<String> page = loginPage(loginPath);
    String initialCookie = extractSessionCookie(page);
    String token = URLEncoder.encode(extractCsrfToken(page.body()), StandardCharsets.UTF_8);
    HttpRequest.Builder form = signIn("username=apollo&password=admin&_csrf=" + token);
    HttpResponse<String> login = send(form.header(HttpHeaders.COOKIE, initialCookie));
    assertThat(login.statusCode()).isEqualTo(302);
    assertThat(login.headers().firstValue(HttpHeaders.LOCATION)).contains("/");
    String cookie = extractSessionCookie(login);
    assertThat(cookie).isNotEqualTo(initialCookie);

    assertThat(send(form.setHeader(HttpHeaders.COOKIE, cookie)).statusCode()).isEqualTo(403);
    HttpResponse<String> user = send(request("/test-user").header(HttpHeaders.COOKIE, cookie));
    assertThat(user.statusCode()).isEqualTo(200);
    assertThat(user.body()).isEqualTo("apollo");
    HttpResponse<String> action = send(request("/test-action").header(HttpHeaders.COOKIE, cookie)
        .POST(HttpRequest.BodyPublishers.noBody()));
    assertThat(action.statusCode()).isEqualTo(200);
    assertThat(action.body()).isEqualTo("ok");

    HttpResponse<String> logout = send(request("/user/logout").header(HttpHeaders.COOKIE, cookie)
        .header(HttpHeaders.ACCEPT, MediaType.TEXT_HTML_VALUE));
    assertThat(logout.statusCode()).isEqualTo(302);
    assertThat(logout.headers().firstValue(HttpHeaders.LOCATION).orElseThrow())
        .endsWith("/signin?#/logout");
    for (String path : List.of("/test-user", "/openapi/v1/test-consumer")) {
      HttpResponse<String> expired = send(request(path).header(HttpHeaders.COOKIE, cookie));
      assertThat(expired.statusCode()).as(path).isEqualTo(302);
      assertThat(expired.headers().firstValue(HttpHeaders.LOCATION).orElseThrow())
          .endsWith("/signin");
    }
  }

  private HttpResponse<String> loginPage(String path) throws Exception {
    HttpResponse<String> page = send(request(path));
    assertThat(page.statusCode()).isEqualTo(200);
    assertThat(page.headers().firstValue(HttpHeaders.CACHE_CONTROL).orElseThrow())
        .contains("no-store");
    assertThat(page.headers().firstValue(HttpHeaders.CONTENT_TYPE).orElseThrow())
        .containsIgnoringCase("text/html").containsIgnoringCase("charset=UTF-8");
    return page;
  }

  private HttpRequest.Builder signIn(String body) {
    return request("/signin")
        .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_FORM_URLENCODED_VALUE)
        .POST(HttpRequest.BodyPublishers.ofString(body));
  }

  private HttpRequest.Builder request(String path) {
    return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
        .timeout(Duration.ofSeconds(10));
  }

  private HttpResponse<String> send(HttpRequest.Builder request) throws Exception {
    return httpClient.send(request.build(), HttpResponse.BodyHandlers.ofString());
  }

  private static String extractCsrfToken(String html) {
    Matcher matcher = CSRF_INPUT_PATTERN.matcher(html);
    assertThat(matcher.find()).as("Expected hidden _csrf input in login HTML").isTrue();
    return matcher.group(1);
  }

  private static String extractSessionCookie(HttpResponse<?> response) {
    List<String> cookies = response.headers().allValues(HttpHeaders.SET_COOKIE);
    return cookies.stream().map(value -> value.split(";", 2)[0])
        .filter(cookie -> cookie.startsWith("SESSION=")).findFirst()
        .orElseThrow(() -> new AssertionError("Missing SESSION Set-Cookie header: " + cookies));
  }

  @Configuration(proxyBeanMethods = false)
  @Profile("portal-form-login-csrf-http-test")
  @ImportAutoConfiguration({TomcatServletWebServerAutoConfiguration.class,
      DispatcherServletAutoConfiguration.class, WebMvcAutoConfiguration.class,
      ErrorMvcAutoConfiguration.class, SecurityAutoConfiguration.class,
      SecurityFilterAutoConfiguration.class})
  @Import({AuthConfiguration.class, AuthFilterConfiguration.class, UserTokenAuthUtil.class,
      ConsumerAuthUtil.class, SignInController.class})
  static class TestConfiguration {

    @Bean
    AuthenticationProvider authenticationProvider() {
      return new DaoAuthenticationProvider(new InMemoryUserDetailsManager(
          User.withUsername("apollo").password("{noop}admin").roles("user").build()));
    }

    @RestController
    @Profile("portal-form-login-csrf-http-test")
    static class ProtectedTestController {

      @GetMapping("/openapi/v1/test-consumer")
      String currentConsumer(@RequestAttribute(ConsumerAuthUtil.CONSUMER_ID) long consumerId) {
        return Long.toString(consumerId);
      }

      @GetMapping("/test-user")
      String currentUser(Authentication authentication) {
        return authentication.getName();
      }

      @PostMapping("/test-action")
      String performAction() {
        return "ok";
      }
    }
  }
}
