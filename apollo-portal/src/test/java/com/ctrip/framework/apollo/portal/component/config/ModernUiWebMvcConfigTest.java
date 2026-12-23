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
package com.ctrip.framework.apollo.portal.component.config;

import static org.assertj.core.api.Assertions.assertThat;

import com.ctrip.framework.apollo.openapi.service.ConsumerService;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuditUtil;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuthUtil;
import com.ctrip.framework.apollo.portal.controller.ModernUiSignInController;
import com.ctrip.framework.apollo.portal.controller.SignInController;
import com.ctrip.framework.apollo.portal.repository.AuthorityRepository;
import com.ctrip.framework.apollo.portal.repository.UserRepository;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.spi.configuration.AuthConfiguration;
import com.ctrip.framework.apollo.portal.spi.configuration.AuthFilterConfiguration;
import com.ctrip.framework.apollo.portal.util.UserTokenAuditUtil;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import jakarta.persistence.EntityManagerFactory;
import java.io.IOException;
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
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.AuthenticationProvider;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Verifies dedicated {@code /v2/signin}, {@code /v2/csrf}, {@code /v2/logout}, and {@code /v2/}
 * coexistence routing while keeping legacy {@code /} and {@code /signin} completely unchanged.
 */
@SpringBootTest(classes = ModernUiWebMvcConfigTest.TestConfiguration.class,
    webEnvironment = WebEnvironment.RANDOM_PORT,
    properties = {"server.tomcat.use-relative-redirects=true",
        "server.servlet.session.cookie.name=SESSION",
        "server.servlet.session.cookie.same-site=Lax"})
@ActiveProfiles({"auth", "modern-ui-routing-test"})
@MockitoBean(types = {ConsumerService.class, ConsumerAuditUtil.class, UserTokenService.class,
    UserTokenAuditUtil.class, DataSource.class, EntityManagerFactory.class, UserRepository.class,
    AuthorityRepository.class})
class ModernUiWebMvcConfigTest {

  private static final Pattern CSRF_INPUT_PATTERN =
      Pattern.compile("<input\\s+type=\"hidden\"\\s+name=\"_csrf\"\\s+value=\"([^\"]+)\"\\s*/?>");
  private static final Pattern CSRF_META_PATTERN =
      Pattern.compile("<meta\\s+name=\"apollo-csrf-token\"\\s+content=\"([^\"]+)\">");
  private static final Pattern CSRF_JSON_PATTERN =
      Pattern.compile("\"token\"\\s*:\\s*\"([^\"]+)\"");

  @Value("${local.server.port}")
  private int port;

  private final HttpClient httpClient = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build();

  @Test
  void shouldRedirectUnauthV2ToModernSignInAndSupportFullV2AuthLifecycle() throws Exception {
    // 1. Unauthenticated GET /v2/ redirects to /v2/signin (NOT legacy /signin)
    HttpResponse<String> unauthV2 = send(request("/v2/"));
    assertThat(unauthV2.statusCode()).isEqualTo(302);
    assertThat(unauthV2.headers().firstValue(HttpHeaders.LOCATION)).contains("/v2/signin");
    String sessionCookie = extractSessionCookie(unauthV2);

    // 2. Unauthenticated GET /v2/assets/* is permitted so the React login page loads its bundle
    HttpResponse<String> v2Asset = send(request("/v2/assets/test.js"));
    assertThat(v2Asset.statusCode()).isEqualTo(200);
    assertThat(v2Asset.body()).isEqualTo("modern-ui-asset");

    // 3. GET /v2/signin serves v2 index HTML with CSRF meta tags and no-store header
    HttpResponse<String> v2SignInPage =
        send(request("/v2/signin").header(HttpHeaders.COOKIE, sessionCookie));
    assertThat(v2SignInPage.statusCode()).isEqualTo(200);
    assertThat(v2SignInPage.headers().firstValue(HttpHeaders.CACHE_CONTROL).orElseThrow())
        .contains("no-store");
    assertThat(v2SignInPage.body()).contains("<meta name=\"apollo-csrf-param\" content=\"_csrf\">");
    String csrf = URLEncoder.encode(extractPattern(CSRF_META_PATTERN, v2SignInPage.body()),
        StandardCharsets.UTF_8);

    // 4. Invalid credentials with ui=v2 redirect to /v2/signin?error
    HttpResponse<String> badLogin =
        send(request("/signin").header(HttpHeaders.COOKIE, sessionCookie)
            .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_FORM_URLENCODED_VALUE)
            .POST(HttpRequest.BodyPublishers
                .ofString("username=apollo&password=wrong&ui=v2&_csrf=" + csrf)));
    assertThat(badLogin.statusCode()).isEqualTo(302);
    assertThat(badLogin.headers().firstValue(HttpHeaders.LOCATION).orElseThrow())
        .endsWith("/v2/signin?error");

    // 5. Valid credentials with ui=v2 redirect cleanly to /v2/
    HttpResponse<String> login = send(request("/signin").header(HttpHeaders.COOKIE, sessionCookie)
        .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_FORM_URLENCODED_VALUE)
        .POST(HttpRequest.BodyPublishers
            .ofString("username=apollo&password=admin&ui=v2&_csrf=" + csrf)));
    assertThat(login.statusCode()).isEqualTo(302);
    assertThat(login.headers().firstValue(HttpHeaders.LOCATION).orElseThrow()).endsWith("/v2/");
    String authCookie = extractSessionCookie(login);

    // 6. Authenticated GET /v2 -> /v2/ and GET /v2/ -> forwards to /v2/index.html
    HttpResponse<String> v2Redirect = send(request("/v2").header(HttpHeaders.COOKIE, authCookie));
    assertThat(v2Redirect.statusCode()).isEqualTo(302);
    assertThat(v2Redirect.headers().firstValue(HttpHeaders.LOCATION).orElseThrow())
        .endsWith("/v2/");

    HttpResponse<String> v2Index = send(request("/v2/").header(HttpHeaders.COOKIE, authCookie));
    assertThat(v2Index.statusCode()).isEqualTo(200);
    assertThat(v2Index.body()).isEqualTo("modern-ui-index");

    // 7. GET /v2/logout invalidates session and redirects to /v2/signin?logout
    HttpResponse<String> logout =
        send(request("/v2/logout").header(HttpHeaders.COOKIE, authCookie));
    assertThat(logout.statusCode()).isEqualTo(302);
    assertThat(logout.headers().firstValue(HttpHeaders.LOCATION).orElseThrow())
        .endsWith("/v2/signin?logout");
  }

  @Test
  void shouldExposeUnauthenticatedV2AvailabilityEndpoint() throws Exception {
    HttpResponse<String> availableRes = send(request("/v2/available"));
    assertThat(availableRes.statusCode()).isEqualTo(200);
    assertThat(availableRes.headers().firstValue(HttpHeaders.CACHE_CONTROL).orElseThrow())
        .contains("no-store");
    assertThat(availableRes.body()).contains("\"available\":true");

    ModernUiSignInController unavailableController = new ModernUiSignInController(null);
    assertThat(unavailableController.modernUiAvailable().getBody()).containsEntry("available",
        false);
  }

  @Test
  void shouldSupportDirectV2CsrfBootstrapAndDirectUiV2Login() throws Exception {
    HttpResponse<String> csrfRes = send(request("/v2/csrf"));
    assertThat(csrfRes.statusCode()).isEqualTo(200);
    assertThat(csrfRes.headers().firstValue(HttpHeaders.CACHE_CONTROL).orElseThrow())
        .contains("no-store");
    String sessionCookie = extractSessionCookie(csrfRes);
    String csrf = URLEncoder.encode(extractPattern(CSRF_JSON_PATTERN, csrfRes.body()),
        StandardCharsets.UTF_8);

    // Direct login with ui=v2 and no SavedRequest still lands on /v2/
    HttpResponse<String> login = send(request("/signin").header(HttpHeaders.COOKIE, sessionCookie)
        .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_FORM_URLENCODED_VALUE)
        .POST(HttpRequest.BodyPublishers
            .ofString("username=apollo&password=admin&ui=v2&_csrf=" + csrf)));
    assertThat(login.statusCode()).isEqualTo(302);
    assertThat(login.headers().firstValue(HttpHeaders.LOCATION).orElseThrow()).endsWith("/v2/");
  }

  @Test
  void shouldPreserveLegacySignInFailureAndLogoutBehavior() throws Exception {
    HttpResponse<String> unauthApi = send(request("/api-probe"));
    assertThat(unauthApi.statusCode()).isEqualTo(302);
    assertThat(unauthApi.headers().firstValue(HttpHeaders.LOCATION)).contains("/signin");

    HttpResponse<String> signinPage = send(request("/signin"));
    String sessionCookie = extractSessionCookie(signinPage);
    String csrf = URLEncoder.encode(extractPattern(CSRF_INPUT_PATTERN, signinPage.body()),
        StandardCharsets.UTF_8);

    // Legacy failure goes to /signin?#/error
    HttpResponse<String> badLegacy = send(request("/signin")
        .header(HttpHeaders.COOKIE, sessionCookie)
        .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_FORM_URLENCODED_VALUE)
        .POST(HttpRequest.BodyPublishers.ofString("username=apollo&password=wrong&_csrf=" + csrf)));
    assertThat(badLegacy.statusCode()).isEqualTo(302);
    assertThat(badLegacy.headers().firstValue(HttpHeaders.LOCATION).orElseThrow())
        .endsWith("/signin?#/error");

    // Legacy login redirects to /
    HttpResponse<String> login = send(request("/signin").header(HttpHeaders.COOKIE, sessionCookie)
        .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_FORM_URLENCODED_VALUE)
        .POST(HttpRequest.BodyPublishers.ofString("username=apollo&password=admin&_csrf=" + csrf)));
    assertThat(login.statusCode()).isEqualTo(302);
    assertThat(login.headers().firstValue(HttpHeaders.LOCATION)).contains("/");

    // Legacy logout redirects to /signin?#/logout
    String authCookie = extractSessionCookie(login);
    HttpResponse<String> logout =
        send(request("/user/logout").header(HttpHeaders.COOKIE, authCookie));
    assertThat(logout.statusCode()).isEqualTo(302);
    assertThat(logout.headers().firstValue(HttpHeaders.LOCATION).orElseThrow())
        .endsWith("/signin?#/logout");
  }

  @Test
  void shouldNotLetCachedV2RequestHijackLegacySignIn() throws Exception {
    // Unauthenticated visit to /v2/ caches /v2/ in the session
    HttpResponse<String> unauthV2 = send(request("/v2/"));
    assertThat(unauthV2.statusCode()).isEqualTo(302);
    assertThat(unauthV2.headers().firstValue(HttpHeaders.LOCATION)).contains("/v2/signin");
    String sessionCookie = extractSessionCookie(unauthV2);

    // User instead logs in through legacy /signin (without ui=v2) -> MUST land on /, NOT /v2/
    HttpResponse<String> legacySigninPage =
        send(request("/signin").header(HttpHeaders.COOKIE, sessionCookie));
    assertThat(legacySigninPage.statusCode()).isEqualTo(200);
    String csrf = URLEncoder.encode(extractPattern(CSRF_INPUT_PATTERN, legacySigninPage.body()),
        StandardCharsets.UTF_8);

    HttpResponse<String> legacyLogin = send(request("/signin")
        .header(HttpHeaders.COOKIE, sessionCookie)
        .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_FORM_URLENCODED_VALUE)
        .POST(HttpRequest.BodyPublishers.ofString("username=apollo&password=admin&_csrf=" + csrf)));
    assertThat(legacyLogin.statusCode()).isEqualTo(302);
    assertThat(legacyLogin.headers().firstValue(HttpHeaders.LOCATION)).contains("/");
  }

  private HttpRequest.Builder request(String path) {
    return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
        .timeout(Duration.ofSeconds(10));
  }

  private HttpResponse<String> send(HttpRequest.Builder request) throws Exception {
    return httpClient.send(request.build(), HttpResponse.BodyHandlers.ofString());
  }

  private static String extractPattern(Pattern pattern, String text) {
    Matcher matcher = pattern.matcher(text);
    assertThat(matcher.find()).as("Expected pattern %s in %s", pattern, text).isTrue();
    return matcher.group(1);
  }

  private static String extractSessionCookie(HttpResponse<?> response) {
    List<String> cookies = response.headers().allValues(HttpHeaders.SET_COOKIE);
    return cookies.stream().map(value -> value.split(";", 2)[0])
        .filter(cookie -> cookie.startsWith("SESSION=")).findFirst()
        .orElseThrow(() -> new AssertionError("Missing SESSION Set-Cookie header: " + cookies));
  }

  @Configuration(proxyBeanMethods = false)
  @Profile("modern-ui-routing-test")
  @ImportAutoConfiguration({TomcatServletWebServerAutoConfiguration.class,
      DispatcherServletAutoConfiguration.class, WebMvcAutoConfiguration.class,
      ErrorMvcAutoConfiguration.class, SecurityAutoConfiguration.class,
      SecurityFilterAutoConfiguration.class})
  @Import({AuthConfiguration.class, AuthFilterConfiguration.class, UserTokenAuthUtil.class,
      ConsumerAuthUtil.class, SignInController.class, ModernUiWebMvcConfig.class})
  static class TestConfiguration {

    @Bean
    ModernUiSignInController modernUiSignInController() throws IOException {
      return new ModernUiSignInController(new ByteArrayResource(
          "<!doctype html><html><head><title>Apollo v2</title></head><body><div id=\"root\"></div></body></html>"
              .getBytes(StandardCharsets.UTF_8)));
    }

    @Bean
    AuthenticationProvider authenticationProvider() {
      return new DaoAuthenticationProvider(new InMemoryUserDetailsManager(
          User.withUsername("apollo").password("{noop}admin").roles("user").build()));
    }

    @RestController
    @Profile("modern-ui-routing-test")
    static class StubController {

      @GetMapping("/v2/index.html")
      String v2Index() {
        return "modern-ui-index";
      }

      @GetMapping("/v2/assets/test.js")
      String v2Asset() {
        return "modern-ui-asset";
      }

      @GetMapping("/api-probe")
      String apiProbe() {
        return "ok";
      }
    }
  }
}
