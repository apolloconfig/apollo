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
package com.ctrip.framework.apollo.configservice;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.health.actuate.endpoint.HealthEndpoint;
import org.springframework.boot.health.autoconfigure.actuate.endpoint.HealthEndpointAutoConfiguration;
import org.springframework.boot.health.autoconfigure.registry.HealthContributorRegistryAutoConfiguration;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.boot.health.contributor.Status;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.FileSystemResource;

/**
 * Verifies that only /health/strict puts UNKNOWN above UP in the shipped application.yml.
 */
class StrictHealthGroupConfigurationTest {

  @Test
  void unknownComponentShouldOutrankUpOnlyInStrictGroup() throws Exception {
    contextRunner().withBean("up", HealthIndicator.class, () -> () -> Health.up().build())
        .withBean("unknown", HealthIndicator.class, () -> () -> Health.unknown().build())
        .run(context -> {
          HealthEndpoint endpoint = context.getBean(HealthEndpoint.class);
          assertThat(endpoint.health().getStatus()).isEqualTo(Status.UP);
          assertThat(endpoint.healthForPath("strict").getStatus()).isEqualTo(Status.UNKNOWN);
        });
  }

  @Test
  void downComponentShouldOutrankUnknownInStrictGroup() throws Exception {
    contextRunner().withBean("down", HealthIndicator.class, () -> () -> Health.down().build())
        .withBean("unknown", HealthIndicator.class, () -> () -> Health.unknown().build())
        .run(context -> assertThat(
            context.getBean(HealthEndpoint.class).healthForPath("strict").getStatus())
            .isEqualTo(Status.DOWN));
  }

  private static ApplicationContextRunner contextRunner() throws Exception {
    List<PropertySource<?>> applicationYml = new YamlPropertySourceLoader().load("application.yml",
        new FileSystemResource("src/main/resources/application.yml"));

    return new ApplicationContextRunner().withInitializer(
        context -> applicationYml.forEach(context.getEnvironment().getPropertySources()::addLast))
        .withConfiguration(AutoConfigurations.of(HealthContributorRegistryAutoConfiguration.class,
            HealthEndpointAutoConfiguration.class));
  }
}
