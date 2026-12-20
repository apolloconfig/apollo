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
package com.ctrip.framework.apollo.portal.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.DefaultCsrfToken;

class SignInControllerTest {

  @Test
  void shouldOmitInputWhenCsrfIsDisabled() throws IOException {
    SignInController controller = new SignInController(new ClassPathResource("static/login.html"));
    assertThat(controller.login(new MockHttpServletRequest()).getBody())
        .contains("<form id=\"login-form\"")
        .doesNotContain(SignInController.CSRF_TOKEN_PLACEHOLDER, "name=\"_csrf\"");
  }

  @Test
  void shouldEscapeNameAndValueAndPreferSpringSecurityToken() throws IOException {
    SignInController controller = new SignInController(new ClassPathResource("static/login.html"));
    MockHttpServletRequest request = new MockHttpServletRequest();
    request.setAttribute("_csrf", new DefaultCsrfToken("X-CSRF-TOKEN", "_csrf", "fallback"));
    assertThat(controller.login(request).getBody()).contains("value=\"fallback\"");

    request.setAttribute(CsrfToken.class.getName(),
        new DefaultCsrfToken("X-CSRF-TOKEN", "name\"&", "\"quoted\"&<val>"));
    assertThat(controller.login(request).getBody())
        .contains("name=\"name&quot;&amp;\" value=\"&quot;quoted&quot;&amp;&lt;val&gt;\"")
        .doesNotContain("fallback", SignInController.CSRF_TOKEN_PLACEHOLDER);
  }

  @Test
  void shouldRejectLoginTemplateMissingPlaceholder() {
    ByteArrayResource invalidTemplate =
        new ByteArrayResource("<form></form>".getBytes(StandardCharsets.UTF_8));
    assertThatThrownBy(() -> new SignInController(invalidTemplate))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("CSRF token placeholder");
  }
}
