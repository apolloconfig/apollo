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
package com.ctrip.framework.apollo.common.utils;

import static org.junit.Assert.*;

import org.junit.Test;

public class InputValidatorTest {

  @Test
  public void testValidClusterName() throws Exception {
    checkClusterName("some.cluster-_name.123", true);
    checkClusterName("some.cluster-_name.123.yml", true);
    checkClusterName("some.&.name", false);
    checkClusterName("", false);
    checkClusterName(null, false);
    checkClusterName(".", false);
  }

  @Test
  public void testValidAppNamespaceName() throws Exception {
    checkAppNamespaceName("some.cluster-_name.123", true);
    checkAppNamespaceName("some.&.name", false);
    checkAppNamespaceName("", false);
    checkAppNamespaceName(null, false);
    checkAppNamespaceName("some.name.json", false);
    checkAppNamespaceName("some.name.yml", false);
    checkAppNamespaceName("some.name.yaml", false);
    checkAppNamespaceName("some.name.xml", false);
    checkAppNamespaceName("some.name.properties", false);
    checkAppNamespaceName("..xml", false);
  }

  @Test
  public void testClusterNameSemanticsUnchanged() throws Exception {
    checkClusterName("myApp", true);
    checkClusterName("app-1_test.v2", true);
    checkClusterName("a", true);
    checkClusterName("a.", true);
    checkClusterName("a..b", true);
    checkClusterName("-a", true);
    checkClusterName("_a", true);
    checkClusterName("9a", true);
    checkClusterName("..", false);
    checkClusterName(".abc", false);
    checkClusterName("a!", false);
    checkClusterName("!", false);
    checkClusterName("a b", false);
    checkClusterName("a/b", false);
  }

  @Test
  public void testAppNamespaceSemanticsUnchanged() throws Exception {
    checkAppNamespaceName("application", true);
    checkAppNamespaceName("app-1_test.v2", true);
    checkAppNamespaceName("a.jsonx", true);
    checkAppNamespaceName("properties", true);
    checkAppNamespaceName(".abc", false);
    checkAppNamespaceName("a!", false);
    checkAppNamespaceName("a.properties", false);
  }

  @Test
  public void testLongNonMatchingInputIsRejectedQuickly() throws Exception {
    // Warm up class loading and JIT so the timing below measures matching.
    checkClusterName("warmup!", false);
    checkAppNamespaceName("warmup.json", false);

    // A long run of valid characters followed by an illegal one used to
    // backtrack quadratically (tens of seconds at this length). The bound is
    // deliberately loose: linear matching finishes in milliseconds.
    String evilClusterName = repeat('a', 50000) + "!";
    long start = System.nanoTime();
    assertFalse(InputValidator.isValidClusterNamespace(evilClusterName));
    assertElapsedBelowMillis(start, 5000);

    String evilAppNamespace = repeat('a', 50000) + ".json";
    start = System.nanoTime();
    assertFalse(InputValidator.isValidAppNamespace(evilAppNamespace));
    assertElapsedBelowMillis(start, 5000);

    // The @Pattern DTOs use the same constant, so they inherit the fix.
    start = System.nanoTime();
    assertFalse(java.util.regex.Pattern.compile(InputValidator.CLUSTER_NAMESPACE_VALIDATOR)
        .matcher(evilClusterName).matches());
    assertElapsedBelowMillis(start, 5000);
  }

  @Test
  public void testLongValidInputStillAccepted() throws Exception {
    assertTrue(InputValidator.isValidClusterNamespace(repeat('a', 100000)));
    assertTrue(InputValidator.isValidClusterNamespace(repeat('a', 50000) + ".-_"));
    assertTrue(InputValidator.isValidAppNamespace(repeat('a', 100000)));
  }

  private void assertElapsedBelowMillis(long startNanos, long boundMillis) {
    long elapsedMillis = (System.nanoTime() - startNanos) / 1000000;
    assertTrue("validation took " + elapsedMillis + "ms, expected below " + boundMillis + "ms",
        elapsedMillis < boundMillis);
  }

  private String repeat(char c, int count) {
    StringBuilder builder = new StringBuilder(count);
    for (int i = 0; i < count; i++) {
      builder.append(c);
    }
    return builder.toString();
  }

  private void checkClusterName(String name, boolean valid) {
    assertEquals(valid, InputValidator.isValidClusterNamespace(name));
  }

  private void checkAppNamespaceName(String name, boolean valid) {
    assertEquals(valid, InputValidator.isValidAppNamespace(name));
  }
}
