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
package com.ctrip.framework.apollo.adminservice.controller;

import com.ctrip.framework.apollo.biz.repository.AppNamespaceRepository;
import com.ctrip.framework.apollo.biz.service.NamespaceService;
import com.ctrip.framework.apollo.common.dto.AppNamespaceDTO;
import com.ctrip.framework.apollo.common.dto.NamespaceDTO;
import com.ctrip.framework.apollo.common.dto.PublicNamespacePage;
import com.ctrip.framework.apollo.common.entity.AppNamespace;

import org.junit.Assert;
import org.junit.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.web.client.HttpClientErrorException;

public class AppNamespaceControllerTest extends AbstractControllerTest {

  // an AppNamespace with a namespace in the cluster, from test-itemset.sql
  private static final String APP_ID = "someAppId";
  private static final String CLUSTER = "default";
  private static final String NAMESPACE = "someNamespace";

  @Autowired
  private AppNamespaceRepository namespaceRepository;
  @Autowired
  private NamespaceService namespaceService;
  @Autowired
  private JdbcTemplate jdbcTemplate;

  @Test
  @Sql("/controller/test-public-namespace-pages.sql")
  @Sql(scripts = "/controller/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testPublicNamespaceCursorContinuesPastFilteredAndDeletedRows() {
    String path = url("/appnamespaces/{name}/namespaces?afterId={afterId}&size=2");
    String namespace = "paging.public";
    ResponseEntity<NamespaceDTO[]> shortPage =
        restTemplate.getForEntity(path, NamespaceDTO[].class, namespace, 0);
    String nextId = shortPage.getHeaders().getFirst(PublicNamespacePage.NEXT_ID_HEADER);
    Assert.assertEquals("900002", nextId);
    Assert.assertEquals(1, shortPage.getBody().length);
    Assert.assertEquals("parent", shortPage.getBody()[0].getClusterName());

    jdbcTemplate.update("UPDATE \"Namespace\" SET IsDeleted = true WHERE Id = ?",
        Long.valueOf(nextId));
    ResponseEntity<NamespaceDTO[]> emptyPage =
        restTemplate.getForEntity(path, NamespaceDTO[].class, namespace, nextId);
    nextId = emptyPage.getHeaders().getFirst(PublicNamespacePage.NEXT_ID_HEADER);
    Assert.assertEquals("900004", nextId);
    Assert.assertEquals(0, emptyPage.getBody().length);

    ResponseEntity<NamespaceDTO[]> lastPage =
        restTemplate.getForEntity(path, NamespaceDTO[].class, namespace, nextId);
    Assert.assertEquals("0", lastPage.getHeaders().getFirst(PublicNamespacePage.NEXT_ID_HEADER));
    Assert.assertEquals(1, lastPage.getBody().length);
    Assert.assertEquals("later", lastPage.getBody()[0].getClusterName());
  }

  @Test
  @Sql(scripts = "/controller/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testCreate() {
    String appId = "6666";
    String name = "testnamespace";
    String comment = "comment";
    AppNamespaceDTO dto = new AppNamespaceDTO();
    dto.setAppId(appId);
    dto.setName(name);
    dto.setComment(comment);
    dto.setDataChangeCreatedBy("apollo");

    AppNamespaceDTO resultDto = restTemplate
        .postForEntity(url("/apps/{appId}/appnamespaces"), dto, AppNamespaceDTO.class, appId)
        .getBody();

    Assert.assertNotNull(resultDto);
    Assert.assertEquals(appId, resultDto.getAppId());
    Assert.assertTrue(resultDto.getId() > 0);

    AppNamespace savedAppNs = namespaceRepository.findByAppIdAndName(appId, name);
    Assert.assertNotNull(savedAppNs);
    Assert.assertNotNull(savedAppNs.getDataChangeCreatedTime());
    Assert.assertNotNull(savedAppNs.getDataChangeLastModifiedTime());
    Assert.assertNotNull(savedAppNs.getDataChangeLastModifiedBy());
    Assert.assertNotNull(savedAppNs.getDataChangeCreatedBy());
  }

  @Test
  @Sql(scripts = "/controller/test-itemset.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/controller/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testDeleteWithoutAppNamespaceId() {
    restTemplate.delete(url("/apps/{appId}/appnamespaces/{namespaceName}?operator={operator}"),
        APP_ID, NAMESPACE, "apollo");

    Assert.assertNull(namespaceRepository.findByAppIdAndName(APP_ID, NAMESPACE));
    Assert.assertNull(namespaceService.findOne(APP_ID, CLUSTER, NAMESPACE));
  }

  @Test
  @Sql(scripts = "/controller/test-itemset.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/controller/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testDeleteRefusesAppNamespaceRecreatedAfterItsIdWasRead() {
    long readId = namespaceRepository.findByAppIdAndName(APP_ID, NAMESPACE).getId();
    // another caller deletes the AppNamespace with that id, and it is created again
    restTemplate.delete(deleteByIdUrl(), APP_ID, NAMESPACE, "apollo", readId);
    Assert.assertNull(namespaceRepository.findByAppIdAndName(APP_ID, NAMESPACE));
    AppNamespaceDTO dto = new AppNamespaceDTO();
    dto.setAppId(APP_ID);
    dto.setName(NAMESPACE);
    dto.setDataChangeCreatedBy("apollo");
    AppNamespaceDTO recreated = restTemplate
        .postForEntity(url("/apps/{appId}/appnamespaces"), dto, AppNamespaceDTO.class, APP_ID)
        .getBody();

    try {
      restTemplate.delete(deleteByIdUrl(), APP_ID, NAMESPACE, "apollo", readId);
      Assert.fail("Should throw");
    } catch (HttpClientErrorException e) {
      Assert.assertEquals(HttpStatus.BAD_REQUEST, e.getStatusCode());
      Assert.assertTrue(e.getResponseBodyAsString().contains("it may have been recreated"));
    }

    Assert.assertEquals(recreated.getId(),
        namespaceRepository.findByAppIdAndName(APP_ID, NAMESPACE).getId());
    Assert.assertNotNull(namespaceService.findOne(APP_ID, CLUSTER, NAMESPACE));

    restTemplate.delete(deleteByIdUrl(), APP_ID, NAMESPACE, "apollo", recreated.getId());

    Assert.assertNull(namespaceRepository.findByAppIdAndName(APP_ID, NAMESPACE));
    Assert.assertNull(namespaceService.findOne(APP_ID, CLUSTER, NAMESPACE));
  }

  @Test
  @Sql(scripts = "/controller/test-itemset.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/controller/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testDeleteIfIdMatches() {
    long readId = namespaceRepository.findByAppIdAndName(APP_ID, NAMESPACE).getId();

    try {
      restTemplate.delete(deleteIfIdMatchesUrl(), APP_ID, NAMESPACE, readId + 1, "apollo");
      Assert.fail("Should throw");
    } catch (HttpClientErrorException e) {
      Assert.assertEquals(HttpStatus.BAD_REQUEST, e.getStatusCode());
      Assert.assertTrue(e.getResponseBodyAsString().contains("it may have been recreated"));
    }
    Assert.assertNotNull(namespaceService.findOne(APP_ID, CLUSTER, NAMESPACE));

    restTemplate.delete(deleteIfIdMatchesUrl(), APP_ID, NAMESPACE, readId, "apollo");

    Assert.assertNull(namespaceRepository.findByAppIdAndName(APP_ID, NAMESPACE));
    Assert.assertNull(namespaceService.findOne(APP_ID, CLUSTER, NAMESPACE));
  }

  @Test
  @Sql(scripts = "/controller/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testDeleteIfIdMatchesKeepsAppNamespaceWhoseNameDiffersOnlyInCase() {
    // the default H2 schema compares names by case, so it stores both
    AppNamespaceDTO other = create(APP_ID, "DB-Config");
    AppNamespaceDTO target = create(APP_ID, "db-config");

    restTemplate.delete(deleteIfIdMatchesUrl(), APP_ID, "db-config", target.getId(), "apollo");

    Assert.assertNull(namespaceRepository.findByAppIdAndName(APP_ID, "db-config"));
    Assert.assertEquals(other.getId(),
        namespaceRepository.findByAppIdAndName(APP_ID, "DB-Config").getId());
  }

  @Test
  @Sql(scripts = "/controller/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testGetMatchesTheNameAsTheDatabaseDoes() {
    // the default H2 schema compares names by case
    AppNamespaceDTO stored = create(APP_ID, "DB-Config");

    Assert.assertNull(
        restTemplate.getForObject(getUrl(), AppNamespaceDTO.class, APP_ID, "db-config"));
    AppNamespaceDTO found =
        restTemplate.getForObject(getUrl(), AppNamespaceDTO.class, APP_ID, "DB-Config");
    Assert.assertEquals(stored.getId(), found.getId());
    Assert.assertEquals("DB-Config", found.getName());
  }

  private AppNamespaceDTO create(String appId, String namespaceName) {
    AppNamespaceDTO dto = new AppNamespaceDTO();
    dto.setAppId(appId);
    dto.setName(namespaceName);
    dto.setDataChangeCreatedBy("apollo");
    return restTemplate
        .postForEntity(url("/apps/{appId}/appnamespaces"), dto, AppNamespaceDTO.class, appId)
        .getBody();
  }

  private String getUrl() {
    return url("/apps/{appId}/appnamespaces/{namespaceName}");
  }

  private String deleteByIdUrl() {
    return url("/apps/{appId}/appnamespaces/{namespaceName}?operator={operator}"
        + "&appNamespaceId={appNamespaceId}");
  }

  private String deleteIfIdMatchesUrl() {
    return url("/apps/{appId}/appnamespaces?namespaceName={namespaceName}"
        + "&appNamespaceId={appNamespaceId}&operator={operator}");
  }
}
