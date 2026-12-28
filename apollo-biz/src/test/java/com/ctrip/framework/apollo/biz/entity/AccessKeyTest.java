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
package com.ctrip.framework.apollo.biz.entity;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

/** Tests the diagnostic representation of an access key. */
class AccessKeyTest {

  @Test
  void toStringOmitsSecret() {
    AccessKey accessKey = new AccessKey();
    accessKey.setAppId("example-app");
    accessKey.setSecret("example-test-value");

    String diagnostic = accessKey.toString();

    assertTrue(diagnostic.contains("appId=example-app"));
    assertFalse(diagnostic.contains(accessKey.getSecret()));
  }
}
