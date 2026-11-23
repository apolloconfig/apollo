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
package com.ctrip.framework.apollo.portal.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.ctrip.framework.apollo.common.dto.NamespaceDTO;
import com.ctrip.framework.apollo.common.dto.PublicNamespacePage;
import com.ctrip.framework.apollo.core.dto.ServiceDTO;
import com.ctrip.framework.apollo.portal.component.AdminServiceAddressLocator;
import com.ctrip.framework.apollo.portal.component.RestTemplateFactory;
import com.ctrip.framework.apollo.portal.component.RetryableRestTemplate;
import com.ctrip.framework.apollo.portal.component.config.PortalConfig;
import com.ctrip.framework.apollo.portal.environment.Env;
import com.ctrip.framework.apollo.portal.environment.PortalMetaDomainService;
import com.google.gson.Gson;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

/**
 * Tests how the first public Namespace cursor batch picks an AdminService replica.
 */
@ExtendWith(MockitoExtension.class)
class NamespaceAPIPublicPageTest {

  private static final String PUBLIC_NAMESPACE = "public-namespace";
  private static final String PATH = "/appnamespaces/public-namespace/namespaces?afterId=0&size=50";

  @Mock
  private RestTemplateFactory restTemplateFactory;
  @Mock
  private AdminServiceAddressLocator adminServiceAddressLocator;
  @Mock
  private PortalMetaDomainService portalMetaDomainService;
  @Mock
  private PortalConfig portalConfig;

  private AdminServiceAPI.NamespaceAPI namespaceAPI;
  private MockRestServiceServer server;

  @BeforeEach
  void setUp() {
    RestTemplate http = new RestTemplate();
    server = MockRestServiceServer.bindTo(http).build();
    when(restTemplateFactory.getObject()).thenReturn(http);
    RetryableRestTemplate retryable = new RetryableRestTemplate(restTemplateFactory,
        adminServiceAddressLocator, portalMetaDomainService, portalConfig);
    ReflectionTestUtils.invokeMethod(retryable, "postConstruct");
    namespaceAPI = new AdminServiceAPI.NamespaceAPI();
    namespaceAPI.restTemplate = retryable;
  }

  @Test
  void firstPageShouldPreferCursorCapableReplica() {
    when(adminServiceAddressLocator.getServiceList(Env.DEV))
        .thenReturn(List.of(adminService("http://legacy.example.com"),
            adminService("http://cursor.example.com")));
    server.expect(requestTo("http://legacy.example.com" + PATH))
        .andExpect(method(HttpMethod.GET))
        .andRespond(withSuccess(new Gson().toJson(List.of(namespace("legacy-app"))),
            MediaType.APPLICATION_JSON));
    server.expect(requestTo("http://cursor.example.com" + PATH))
        .andExpect(method(HttpMethod.GET))
        .andRespond(withSuccess(new Gson().toJson(List.of(namespace("cursor-app"))),
            MediaType.APPLICATION_JSON).header(PublicNamespacePage.NEXT_ID_HEADER, "7"));

    PublicNamespacePage<NamespaceDTO> page =
        namespaceAPI.getPublicAppNamespacePage(Env.DEV, PUBLIC_NAMESPACE, 0L, 50);

    assertThat(page.nextSourceId()).isEqualTo(7L);
    assertThat(page.namespaces()).extracting(NamespaceDTO::getAppId).containsExactly("cursor-app");
    server.verify();
  }

  @Test
  void firstPageShouldFallBackToLegacyReplicaWhenNoCursorReplicaResponds() {
    when(adminServiceAddressLocator.getServiceList(Env.DEV))
        .thenReturn(List.of(adminService("http://legacy.example.com")));
    server.expect(requestTo("http://legacy.example.com" + PATH))
        .andExpect(method(HttpMethod.GET))
        .andRespond(withSuccess(new Gson().toJson(List.of(namespace("legacy-app"))),
            MediaType.APPLICATION_JSON));

    PublicNamespacePage<NamespaceDTO> page =
        namespaceAPI.getPublicAppNamespacePage(Env.DEV, PUBLIC_NAMESPACE, 0L, 50);

    assertThat(page.nextSourceId()).isNull();
    assertThat(page.namespaces()).extracting(NamespaceDTO::getAppId).containsExactly("legacy-app");
    server.verify();
  }

  private ServiceDTO adminService(String homepageUrl) {
    ServiceDTO service = new ServiceDTO();
    service.setHomepageUrl(homepageUrl);
    return service;
  }

  private NamespaceDTO namespace(String appId) {
    NamespaceDTO namespace = new NamespaceDTO();
    namespace.setAppId(appId);
    namespace.setClusterName("default");
    namespace.setNamespaceName("application");
    return namespace;
  }
}
