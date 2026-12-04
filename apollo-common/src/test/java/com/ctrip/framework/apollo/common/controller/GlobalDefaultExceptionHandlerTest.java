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
package com.ctrip.framework.apollo.common.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.ctrip.framework.apollo.tracer.Tracer;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageConverters;
import org.springframework.http.converter.json.GsonHttpMessageConverter;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockServletContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * Unit tests for {@link GlobalDefaultExceptionHandler}.
 */
public class GlobalDefaultExceptionHandlerTest {

  private GlobalDefaultExceptionHandler exceptionHandler;
  private AnnotationConfigWebApplicationContext webApplicationContext;
  private MockMvc mockMvc;

  @BeforeEach
  public void setUp() {
    exceptionHandler = new GlobalDefaultExceptionHandler();
    webApplicationContext = new AnnotationConfigWebApplicationContext();
    webApplicationContext.setServletContext(new MockServletContext());
    webApplicationContext.register(TestWebMvcConfig.class);
    webApplicationContext.refresh();
    mockMvc = MockMvcBuilders.webAppContextSetup(webApplicationContext).build();
  }

  @AfterEach
  public void tearDown() {
    if (webApplicationContext != null) {
      webApplicationContext.close();
    }
  }

  @Test
  public void shouldReturnNotFoundAndSkipTracerErrorForNoResourceFoundException() {
    MockHttpServletRequest request = new MockHttpServletRequest("GET", "/img/missing.png");
    NoResourceFoundException ex =
        new NoResourceFoundException(HttpMethod.GET, "/img/missing.png", "img/missing.png");

    try (MockedStatic<Tracer> tracer = mockStatic(Tracer.class)) {
      ResponseEntity<Map<String, Object>> response = exceptionHandler.notFound(request, ex);

      assertEquals(HttpStatus.NOT_FOUND, response.getStatusCode());
      assertEquals(MediaType.APPLICATION_JSON, response.getHeaders().getContentType());
      Map<String, Object> body = response.getBody();
      assertNotNull(body);
      assertEquals(404, body.get("status"));
      assertEquals(ex.getMessage(), body.get("message"));
      assertNotNull(body.get("timestamp"));
      assertFalse(body.get("timestamp").toString().isEmpty());
      assertEquals(NoResourceFoundException.class.getName(), body.get("exception"));
      tracer.verify(() -> Tracer.logError(any(Throwable.class)), never());
    }
  }

  @Test
  public void shouldReturnNotFoundAndSkipTracerErrorForNoHandlerFoundException() {
    MockHttpServletRequest request = new MockHttpServletRequest("GET", "/non-existent");
    NoHandlerFoundException ex =
        new NoHandlerFoundException("GET", "/non-existent", new HttpHeaders());

    try (MockedStatic<Tracer> tracer = mockStatic(Tracer.class)) {
      ResponseEntity<Map<String, Object>> response = exceptionHandler.notFound(request, ex);

      assertEquals(HttpStatus.NOT_FOUND, response.getStatusCode());
      assertEquals(MediaType.APPLICATION_JSON, response.getHeaders().getContentType());
      Map<String, Object> body = response.getBody();
      assertNotNull(body);
      assertEquals(404, body.get("status"));
      assertEquals(ex.getMessage(), body.get("message"));
      assertNotNull(body.get("timestamp"));
      assertFalse(body.get("timestamp").toString().isEmpty());
      assertEquals(NoHandlerFoundException.class.getName(), body.get("exception"));
      tracer.verify(() -> Tracer.logError(any(Throwable.class)), never());
    }
  }

  @Test
  public void shouldStillLogTracerErrorForUnhandledException() {
    MockHttpServletRequest request = new MockHttpServletRequest("GET", "/boom");
    RuntimeException ex = new RuntimeException("boom");

    try (MockedStatic<Tracer> tracer = mockStatic(Tracer.class)) {
      ResponseEntity<Map<String, Object>> response = exceptionHandler.exception(request, ex);

      assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, response.getStatusCode());
      tracer.verify(() -> Tracer.logError(ex), times(1));
    }
  }

  @Test
  public void mockMvcShouldReturnNotFoundForMissingStaticImageUnderWebMvcConfig() throws Exception {
    try (MockedStatic<Tracer> tracer = mockStatic(Tracer.class)) {
      mockMvc.perform(get("/img/missing.png")).andExpect(status().isNotFound())
          .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
          .andExpect(jsonPath("$.status").value(404)).andExpect(jsonPath("$.message").isNotEmpty())
          .andExpect(jsonPath("$.timestamp").isNotEmpty())
          .andExpect(jsonPath("$.exception").value(NoResourceFoundException.class.getName()));
      tracer.verify(() -> Tracer.logError(any(Throwable.class)), never());
    }
  }

  @Test
  public void mockMvcShouldReturnNotFoundForUnmappedPath() throws Exception {
    try (MockedStatic<Tracer> tracer = mockStatic(Tracer.class)) {
      mockMvc.perform(get("/non-existent-endpoint")).andExpect(status().isNotFound())
          .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
          .andExpect(jsonPath("$.status").value(404)).andExpect(jsonPath("$.message").isNotEmpty())
          .andExpect(jsonPath("$.timestamp").isNotEmpty())
          .andExpect(jsonPath("$.exception").value(NoHandlerFoundException.class.getName()));
      tracer.verify(() -> Tracer.logError(any(Throwable.class)), never());
    }
  }

  @Configuration
  @EnableWebMvc
  @Import({WebMvcConfig.class, GlobalDefaultExceptionHandler.class})
  static class TestWebMvcConfig implements WebMvcConfigurer {

    @Override
    public void configureMessageConverters(HttpMessageConverters.ServerBuilder builder) {
      builder.withJsonConverter(
          new GsonHttpMessageConverter(new HttpMessageConverterConfiguration().gson()));
    }
  }
}
