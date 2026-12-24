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

import com.ctrip.framework.apollo.openapi.service.ConsumerService;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuditUtil;
import com.ctrip.framework.apollo.openapi.util.ConsumerAuthUtil;
import com.ctrip.framework.apollo.portal.repository.AuthorityRepository;
import com.ctrip.framework.apollo.portal.repository.UserRepository;
import com.ctrip.framework.apollo.portal.service.UserTokenService;
import com.ctrip.framework.apollo.portal.util.UserTokenAuditUtil;
import com.ctrip.framework.apollo.portal.util.UserTokenAuthUtil;
import jakarta.persistence.EntityManagerFactory;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.actuate.autoconfigure.endpoint.EndpointAutoConfiguration;
import org.springframework.boot.actuate.autoconfigure.endpoint.jackson.JacksonEndpointAutoConfiguration;
import org.springframework.boot.actuate.autoconfigure.endpoint.web.WebEndpointAutoConfiguration;
import org.springframework.boot.actuate.autoconfigure.web.server.ManagementContextAutoConfiguration;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.health.autoconfigure.actuate.endpoint.HealthEndpointAutoConfiguration;
import org.springframework.boot.health.autoconfigure.registry.HealthContributorRegistryAutoConfiguration;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.boot.security.autoconfigure.SecurityAutoConfiguration;
import org.springframework.boot.security.autoconfigure.web.servlet.SecurityFilterAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.tomcat.autoconfigure.servlet.TomcatServletWebServerAutoConfiguration;
import org.springframework.boot.webmvc.autoconfigure.DispatcherServletAutoConfiguration;
import org.springframework.boot.webmvc.autoconfigure.WebMvcAutoConfiguration;
import org.springframework.boot.webmvc.autoconfigure.actuate.endpoint.web.WebMvcHealthEndpointExtensionAutoConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Profile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

/**
 * Verifies that /health/strict answers without a login when the portal requires one.
 */
@SpringBootTest(classes = PortalStrictHealthHttpTest.TestConfiguration.class,
    webEnvironment = WebEnvironment.RANDOM_PORT,
    properties = "spring.config.location=classpath:/application.yaml,"
        + "file:src/main/resources/application.yml")
@ActiveProfiles({"auth", "portal-strict-health-http-test"})
@MockitoBean(types = {ConsumerService.class, ConsumerAuditUtil.class, UserTokenService.class,
    UserTokenAuditUtil.class, DataSource.class, EntityManagerFactory.class, UserRepository.class,
    AuthorityRepository.class})
class PortalStrictHealthHttpTest {

  @Value("${local.server.port}")
  private int port;

  private final HttpClient httpClient = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build();

  @Test
  void anonymousRequestShouldSeeUnknownOnlyInStrictGroup() throws Exception {
    HttpResponse<String> health = get("/health");
    assertThat(health.statusCode()).isEqualTo(200);
    assertThat(health.body()).contains("\"UP\"");

    HttpResponse<String> strict = get("/health/strict");
    assertThat(strict.statusCode()).isEqualTo(200);
    assertThat(strict.body()).contains("\"UNKNOWN\"").doesNotContain("components");
  }

  @Test
  void anonymousRequestShouldNotReachStrictGroupComponents() throws Exception {
    HttpResponse<String> component = get("/health/strict/unknown");
    assertThat(component.statusCode()).isEqualTo(302);
  }

  private HttpResponse<String> get(String path) throws Exception {
    return httpClient.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
        .timeout(Duration.ofSeconds(10)).build(), HttpResponse.BodyHandlers.ofString());
  }

  /**
   * Registers the portal's security beans, and one health indicator that is up and one unknown.
   */
  @Configuration(proxyBeanMethods = false)
  @Profile("portal-strict-health-http-test")
  @ImportAutoConfiguration({TomcatServletWebServerAutoConfiguration.class,
      DispatcherServletAutoConfiguration.class, WebMvcAutoConfiguration.class,
      SecurityAutoConfiguration.class, SecurityFilterAutoConfiguration.class,
      EndpointAutoConfiguration.class, JacksonEndpointAutoConfiguration.class,
      WebEndpointAutoConfiguration.class, ManagementContextAutoConfiguration.class,
      HealthContributorRegistryAutoConfiguration.class, HealthEndpointAutoConfiguration.class,
      WebMvcHealthEndpointExtensionAutoConfiguration.class})
  @Import({AuthConfiguration.class, AuthFilterConfiguration.class, UserTokenAuthUtil.class,
      ConsumerAuthUtil.class})
  static class TestConfiguration {

    @Bean
    HealthIndicator up() {
      return () -> Health.up().build();
    }

    @Bean
    HealthIndicator unknown() {
      return () -> Health.unknown().build();
    }
  }
}
