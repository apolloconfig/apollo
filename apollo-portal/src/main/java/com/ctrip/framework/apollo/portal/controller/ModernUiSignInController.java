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
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.stereotype.Controller;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ResponseBody;
import org.springframework.web.util.HtmlUtils;

/**
 * Serves the modern Portal UI sign-in entry ({@code /v2/signin}), CSRF bootstrap endpoint
 * ({@code /v2/csrf}), and availability probe ({@code /v2/available}) while preserving legacy
 * {@code /signin} behavior.
 */
@Controller
public class ModernUiSignInController {

  private static final MediaType TEXT_HTML_UTF8 =
      new MediaType(MediaType.TEXT_HTML, StandardCharsets.UTF_8);

  private final String modernIndexTemplate;

  public ModernUiSignInController(@Value("classpath:static/v2/index.html") Resource modernIndexPage)
      throws IOException {
    this.modernIndexTemplate = modernIndexPage != null && modernIndexPage.exists()
        ? modernIndexPage.getContentAsString(StandardCharsets.UTF_8)
        : null;
  }

  @GetMapping(value = "/v2/available", produces = MediaType.APPLICATION_JSON_VALUE)
  @ResponseBody
  public ResponseEntity<Map<String, Boolean>> modernUiAvailable() {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore())
        .body(Map.of("available", this.modernIndexTemplate != null));
  }

  @GetMapping({"/v2/signin", "/v2/login"})
  public ResponseEntity<String> modernSignIn(HttpServletRequest request) {
    if (this.modernIndexTemplate == null) {
      return ResponseEntity.notFound().build();
    }
    CsrfToken token = resolveCsrfToken(request);
    String html = injectCsrfMeta(this.modernIndexTemplate, token);
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(TEXT_HTML_UTF8)
        .body(html);
  }

  @GetMapping(value = "/v2/csrf", produces = MediaType.APPLICATION_JSON_VALUE)
  @ResponseBody
  public ResponseEntity<Map<String, String>> modernCsrf(HttpServletRequest request) {
    CsrfToken token = resolveCsrfToken(request);
    Map<String, String> payload = new LinkedHashMap<>();
    if (token != null) {
      payload.put("parameterName",
          StringUtils.hasText(token.getParameterName()) ? token.getParameterName() : "_csrf");
      payload.put("headerName",
          StringUtils.hasText(token.getHeaderName()) ? token.getHeaderName() : "X-CSRF-TOKEN");
      payload.put("token", token.getToken() != null ? token.getToken() : "");
    } else {
      payload.put("parameterName", "_csrf");
      payload.put("headerName", "X-CSRF-TOKEN");
      payload.put("token", "");
    }
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(payload);
  }

  private static CsrfToken resolveCsrfToken(HttpServletRequest request) {
    Object attribute = request.getAttribute(CsrfToken.class.getName());
    if (!(attribute instanceof CsrfToken)) {
      attribute = request.getAttribute("_csrf");
    }
    return attribute instanceof CsrfToken token ? token : null;
  }

  static String injectCsrfMeta(String html, CsrfToken token) {
    if (token == null) {
      return html;
    }
    String paramName = token.getParameterName();
    String tokenValue = token.getToken();
    if (!StringUtils.hasText(paramName) || !StringUtils.hasText(tokenValue)) {
      return html;
    }
    String metaTags = "<meta name=\"apollo-csrf-param\" content=\""
        + HtmlUtils.htmlEscape(paramName) + "\">" + "<meta name=\"apollo-csrf-token\" content=\""
        + HtmlUtils.htmlEscape(tokenValue) + "\">";
    int headClose = html.toLowerCase().indexOf("</head>");
    if (headClose >= 0) {
      return html.substring(0, headClose) + metaTags + html.substring(headClose);
    }
    return metaTags + html;
  }
}
