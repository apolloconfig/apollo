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
package com.ctrip.framework.apollo.portal.entity.vo.usertoken;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * Tests for {@link UserTokenScope} null/empty guards. A restriction set must never match a
 * null or empty candidate: besides being wrong, {@code Set.of(...)} throws a
 * NullPointerException on {@code contains(null)}.
 */
class UserTokenScopeTest {

  @Test
  void allowsEnvReturnsFalseForNullWhenEnvsRestricted() {
    UserTokenScope scope = new UserTokenScope();
    scope.setEnvs(Set.of("DEV"));

    assertFalse(scope.allowsEnv(null));
  }

  @Test
  void allowsEnvReturnsFalseForEmptyWhenEnvsRestricted() {
    UserTokenScope scope = new UserTokenScope();
    scope.setEnvs(new HashSet<>(Arrays.asList("DEV", "")));

    assertFalse(scope.allowsEnv(""));
    assertFalse(scope.allowsEnv(null));
  }

  @Test
  void allowsEnvReturnsFalseForNullEvenWhenSetContainsNull() {
    UserTokenScope scope = new UserTokenScope();
    Set<String> envs = new HashSet<>();
    envs.add("DEV");
    envs.add(null);
    scope.setEnvs(envs);

    assertFalse(scope.allowsEnv(null));
  }

  @Test
  void allowsAppReturnsFalseForNullWhenAppIdsRestricted() {
    UserTokenScope scope = new UserTokenScope();
    scope.setAppIds(Set.of("app"));

    assertFalse(scope.allowsApp(null));
  }

  @Test
  void allowsAppReturnsFalseForEmptyWhenAppIdsRestricted() {
    UserTokenScope scope = new UserTokenScope();
    scope.setAppIds(new HashSet<>(Arrays.asList("app", "")));

    assertFalse(scope.allowsApp(""));
    assertFalse(scope.allowsApp(null));
  }

  @Test
  void allowsEnvAndAppStillAllowMatchingValues() {
    UserTokenScope scope = new UserTokenScope();
    scope.setEnvs(Set.of("DEV"));
    scope.setAppIds(Set.of("app"));

    assertTrue(scope.allowsEnv("DEV"));
    assertFalse(scope.allowsEnv("PROD"));
    assertTrue(scope.allowsApp("app"));
    assertFalse(scope.allowsApp("other-app"));
  }

  @Test
  void allowsEnvAndAppAllowNullWhenUnrestricted() {
    UserTokenScope scope = new UserTokenScope();

    assertTrue(scope.allowsEnv(null));
    assertTrue(scope.allowsApp(null));
  }

  @Test
  void allowsNamespaceInAnyClusterIgnoresClusterButChecksOtherScopeDimensions() {
    UserTokenScope scope = new UserTokenScope();
    UserTokenNamespaceScope namespaceScope = new UserTokenNamespaceScope();
    namespaceScope.setAppId("app");
    namespaceScope.setEnv("DEV");
    namespaceScope.setClusterName("gray");
    namespaceScope.setNamespaceName("application");
    scope.setNamespaces(List.of(namespaceScope));

    assertTrue(scope.allowsNamespaceInAnyCluster("app", "DEV", "application"));
    assertFalse(scope.allowsNamespaceInAnyCluster("other-app", "DEV", "application"));
    assertFalse(scope.allowsNamespaceInAnyCluster("app", "PRO", "application"));
    assertFalse(scope.allowsNamespaceInAnyCluster("app", "DEV", "other-namespace"));
  }
}
