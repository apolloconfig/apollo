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

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.stereotype.Controller;
import org.springframework.util.Assert;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.util.HtmlUtils;

/**
 * Renders the built-in form login page and embeds the request CSRF token when available.
 *
 * @author lepdou 2017-08-30
 */
@Controller
public class SignInController {

  static final String CSRF_TOKEN_PLACEHOLDER = "<!--CSRF_TOKEN_INPUT-->";
  private static final MediaType TEXT_HTML_UTF8 =
      new MediaType(MediaType.TEXT_HTML, StandardCharsets.UTF_8);

  private final String loginPageTemplate;

  public SignInController(@Value("classpath:static/login.html") Resource loginPage)
      throws IOException {
    loginPageTemplate = loginPage.getContentAsString(StandardCharsets.UTF_8);
    Assert.state(loginPageTemplate.contains(CSRF_TOKEN_PLACEHOLDER),
        "Login page template is missing CSRF token placeholder");
  }

  @GetMapping({"/signin", "/login.html"})
  public ResponseEntity<String> login(HttpServletRequest request) {
    Object attribute = request.getAttribute(CsrfToken.class.getName());
    if (!(attribute instanceof CsrfToken)) {
      attribute = request.getAttribute("_csrf");
    }
    String input = attribute instanceof CsrfToken token ? csrfInput(token) : "";
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(TEXT_HTML_UTF8)
        .body(loginPageTemplate.replace(CSRF_TOKEN_PLACEHOLDER, input));
  }

  private static String csrfInput(CsrfToken token) {
    String name = token.getParameterName();
    String value = token.getToken();
    if (!StringUtils.hasText(name) || !StringUtils.hasText(value)) {
      return "";
    }
    return "<input type=\"hidden\" name=\"" + HtmlUtils.htmlEscape(name) + "\" value=\""
        + HtmlUtils.htmlEscape(value) + "\">";
  }
}
