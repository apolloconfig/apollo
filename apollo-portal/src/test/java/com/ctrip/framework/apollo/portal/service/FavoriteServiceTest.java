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
package com.ctrip.framework.apollo.portal.service;

import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.openapi.v1.controller.PortalManagementController;
import com.ctrip.framework.apollo.portal.AbstractIntegrationTest;
import com.ctrip.framework.apollo.portal.component.UserIdentityContextHolder;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import com.ctrip.framework.apollo.portal.entity.po.Favorite;
import com.ctrip.framework.apollo.portal.repository.FavoriteRepository;

import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.jdbc.Sql;

public class FavoriteServiceTest extends AbstractIntegrationTest {

  @Autowired
  private FavoriteService favoriteService;
  @Autowired
  private FavoriteRepository favoriteRepository;
  @Autowired
  private PortalManagementController portalManagementController;

  private String testUser = "apollo";

  @Before
  public void before() {

  }

  @Test
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testAddNormalFavorite() {
    String testApp = "testApp";
    Favorite favorite = instanceOfFavorite(testUser, testApp);
    favoriteService.addFavorite(favorite, testUser);

    List<Favorite> createdFavorites =
        favoriteService.search(testUser, testApp, PageRequest.of(0, 10), testUser);

    Assert.assertEquals(1, createdFavorites.size());

    Assert.assertEquals(FavoriteService.POSITION_DEFAULT, createdFavorites.get(0).getPosition());
    Assert.assertEquals(testUser, createdFavorites.get(0).getUserId());
    Assert.assertEquals(testApp, createdFavorites.get(0).getAppId());

  }

  @Test(expected = BadRequestException.class)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testAddFavoriteErrorUser() {
    String testApp = "testApp";
    Favorite favorite = instanceOfFavorite("errorUser", testApp);
    favoriteService.addFavorite(favorite, testUser);
  }

  @Test
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testSearchByUserId() {
    List<Favorite> favorites =
        favoriteService.search(testUser, null, PageRequest.of(0, 10), testUser);
    Assert.assertEquals(4, favorites.size());
  }

  @Test
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testSearchByAppId() {
    List<Favorite> favorites =
        favoriteService.search(null, "test0621-04", PageRequest.of(0, 10), testUser);
    Assert.assertEquals(3, favorites.size());
  }

  @Test
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testSearchByAppIdAndUserId() {
    List<Favorite> favorites =
        favoriteService.search(testUser, "test0621-04", PageRequest.of(0, 10), testUser);
    Assert.assertEquals(1, favorites.size());
  }

  @Test(expected = BadRequestException.class)
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testSearchWithErrorParams() {
    favoriteService.search(null, null, PageRequest.of(0, 10), testUser);
  }

  @Test
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testDeleteFavorite() {
    long legalFavoriteId = 21L;
    favoriteService.deleteFavorite(legalFavoriteId, testUser);
    Assert.assertNull(favoriteRepository.findById(legalFavoriteId).orElse(null));
  }

  @Test(expected = BadRequestException.class)
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testDeleteFavoriteFail() {
    long anotherPersonFavoriteId = 23L;
    favoriteService.deleteFavorite(anotherPersonFavoriteId, testUser);
    Assert.assertNull(favoriteRepository.findById(anotherPersonFavoriteId).orElse(null));
  }

  @Test(expected = BadRequestException.class)
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testAdjustFavoriteError() {
    long anotherPersonFavoriteId = 23;
    favoriteService.adjustFavoriteToFirst(anotherPersonFavoriteId, testUser);
  }

  @Test
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testAdjustFavorite() {
    long toAdjustFavoriteId = 20;
    favoriteService.adjustFavoriteToFirst(toAdjustFavoriteId, testUser);

    List<Favorite> favorites =
        favoriteService.search(testUser, null, PageRequest.of(0, 10), testUser);
    Favorite firstFavorite = favorites.get(0);
    Favorite secondFavorite = favorites.get(1);

    Assert.assertEquals(toAdjustFavoriteId, firstFavorite.getId());
    Assert.assertEquals(firstFavorite.getPosition() + 1, secondFavorite.getPosition());
  }

  @Test
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testAddFavoriteIgnoresInputIdAndMetadata() {
    long existingFavoriteId = 23L;
    Date customCreatedTime = new Date(0L);
    Favorite favorite = instanceOfFavorite(testUser, "new-app-favorite");
    favorite.setId(existingFavoriteId);
    favorite.setPosition(1L);
    favorite.setDataChangeCreatedTime(customCreatedTime);

    Favorite created = favoriteService.addFavorite(favorite, testUser);

    Assert.assertNotNull(created);
    Assert.assertNotEquals(existingFavoriteId, created.getId());
    Assert.assertTrue(created.getId() > 0);
    Assert.assertEquals(testUser, created.getUserId());
    Assert.assertEquals("new-app-favorite", created.getAppId());
    Assert.assertEquals(FavoriteService.POSITION_DEFAULT, created.getPosition());
    Assert.assertFalse(created.isDeleted());
    Assert.assertEquals(0L, created.getDeletedAt());
    Assert.assertNotNull(created.getDataChangeCreatedTime());
    Assert.assertTrue(created.getDataChangeCreatedTime().after(customCreatedTime));

    Favorite existing = favoriteRepository.findById(existingFavoriteId).orElse(null);
    Assert.assertNotNull(existing);
    Assert.assertEquals("apollo3", existing.getUserId());
    Assert.assertEquals("test0621-04", existing.getAppId());
  }

  @Test
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testAddFavoriteIgnoresInputDeletedFlag() {
    long existingFavoriteId = 22L;
    Favorite favorite = instanceOfFavorite(testUser, "new-app-favorite-2");
    favorite.setId(existingFavoriteId);
    favorite.setDeleted(true);
    favorite.setDataChangeCreatedTime(new Date(0L));

    Favorite created = favoriteService.addFavorite(favorite, testUser);

    Assert.assertNotNull(created);
    Assert.assertNotEquals(existingFavoriteId, created.getId());
    Assert.assertFalse(created.isDeleted());
    Assert.assertEquals(0L, created.getDeletedAt());

    Favorite existing = favoriteRepository.findById(existingFavoriteId).orElse(null);
    Assert.assertNotNull(existing);
    Assert.assertEquals("apollo2", existing.getUserId());
    Assert.assertEquals("test0621-04", existing.getAppId());
  }

  @Test
  @Sql(scripts = "/sql/favorites/favorites.sql",
      executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
  @Sql(scripts = "/sql/cleanup.sql", executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
  public void testAddFavoriteEndpointsIgnoreServerManagedFields() {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_JSON);
    String legacyBody =
        "{\"id\":23,\"userId\":\"apollo\",\"appId\":\"new-app-legacy\",\"isDeleted\":true,"
            + "\"deletedAt\":123456789,\"position\":1,"
            + "\"dataChangeCreatedTime\":\"2020-01-01T00:00:00.000+00:00\"}";

    ResponseEntity<Favorite> legacyResponse = restTemplate.postForEntity(url("/favorites"),
        new HttpEntity<>(legacyBody, headers), Favorite.class);

    Assert.assertEquals(HttpStatus.OK, legacyResponse.getStatusCode());
    Favorite legacyCreated = legacyResponse.getBody();
    Assert.assertNotNull(legacyCreated);
    Assert.assertNotEquals(23L, legacyCreated.getId());
    Assert.assertEquals(testUser, legacyCreated.getUserId());
    Assert.assertEquals("new-app-legacy", legacyCreated.getAppId());
    Assert.assertFalse(legacyCreated.isDeleted());
    Assert.assertEquals(0L, legacyCreated.getDeletedAt());
    Assert.assertEquals(FavoriteService.POSITION_DEFAULT, legacyCreated.getPosition());

    Favorite existing23 = favoriteRepository.findById(23L).orElse(null);
    Assert.assertNotNull(existing23);
    Assert.assertEquals("apollo3", existing23.getUserId());
    Assert.assertEquals("test0621-04", existing23.getAppId());

    Map<String, Object> openApiBody = new HashMap<>();
    openApiBody.put("id", 22L);
    openApiBody.put("userId", testUser);
    openApiBody.put("appId", "new-app-openapi");
    openApiBody.put("deleted", true);
    openApiBody.put("position", 1L);
    openApiBody.put("dataChangeCreatedTime", "2020-01-01T00:00:00.000+00:00");

    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    ResponseEntity<Object> openApiResponse;
    try {
      openApiResponse = portalManagementController.addFavorite(openApiBody);
    } finally {
      UserIdentityContextHolder.clear();
    }

    Assert.assertEquals(HttpStatus.OK, openApiResponse.getStatusCode());
    Assert.assertTrue(openApiResponse.getBody() instanceof Favorite);
    Favorite openApiCreated = (Favorite) openApiResponse.getBody();
    Assert.assertNotEquals(22L, openApiCreated.getId());
    Assert.assertEquals(testUser, openApiCreated.getUserId());
    Assert.assertEquals("new-app-openapi", openApiCreated.getAppId());
    Assert.assertFalse(openApiCreated.isDeleted());
    Assert.assertEquals(0L, openApiCreated.getDeletedAt());
    Assert.assertEquals(FavoriteService.POSITION_DEFAULT, openApiCreated.getPosition());

    Favorite existing22 = favoriteRepository.findById(22L).orElse(null);
    Assert.assertNotNull(existing22);
    Assert.assertEquals("apollo2", existing22.getUserId());
    Assert.assertEquals("test0621-04", existing22.getAppId());
  }


  private Favorite instanceOfFavorite(String userId, String appId) {
    Favorite favorite = new Favorite();
    favorite.setAppId(appId);
    favorite.setUserId(userId);
    favorite.setDataChangeCreatedBy(userId);
    favorite.setDataChangeLastModifiedBy(userId);
    return favorite;
  }

}
