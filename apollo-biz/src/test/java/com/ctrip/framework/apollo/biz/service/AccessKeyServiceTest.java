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
package com.ctrip.framework.apollo.biz.service;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import com.ctrip.framework.apollo.biz.AbstractIntegrationTest;
import com.ctrip.framework.apollo.biz.entity.AccessKey;
import com.ctrip.framework.apollo.biz.repository.AccessKeyRepository;
import com.ctrip.framework.apollo.biz.repository.AppRepository;
import com.ctrip.framework.apollo.common.entity.App;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import java.util.Date;
import java.util.List;
import org.junit.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * @author nisiyong
 */
public class AccessKeyServiceTest extends AbstractIntegrationTest {

  @Autowired
  private AccessKeyService accessKeyService;
  @Autowired
  private AccessKeyRepository accessKeyRepository;
  @Autowired
  private AppRepository appRepository;

  @Test
  public void testCreate() {
    String appId = "someAppId";
    saveApp(appId);
    String secret = "someSecret";
    AccessKey entity = assembleAccessKey(appId, secret);

    AccessKey accessKey = accessKeyService.create(appId, entity);

    assertNotNull(accessKey);
  }

  @Test
  public void testCreateWithException() {
    String appId = "someAppId";
    saveApp(appId);
    String secret = "someSecret";
    int maxCount = 5;

    for (int i = 0; i < maxCount; i++) {
      AccessKey entity = assembleAccessKey(appId, secret);
      accessKeyService.create(appId, entity);
    }

    BadRequestException exception = assertThrows(BadRequestException.class,
        () -> accessKeyService.create(appId, assembleAccessKey(appId, secret)));
    assertEquals("AccessKeys count limit exceeded", exception.getMessage());
  }

  @Test
  public void testCreateRejectsMissingOrDeletedApp() {
    assertThrows(BadRequestException.class,
        () -> accessKeyService.create("missingApp", assembleAccessKey("missingApp", "s")));

    App deleted = saveApp("deletedApp");
    deleted.setDeleted(true);
    appRepository.save(deleted);
    assertThrows(BadRequestException.class,
        () -> accessKeyService.create("deletedApp", assembleAccessKey("deletedApp", "s")));
  }

  @Test
  public void testBatchDeleteDisablesAndSoftDeletesOrphanCaseVariantKeys() {
    App app = saveApp("Billing");
    AccessKey entity = assembleAccessKey("Billing", "billing-secret");
    entity.setEnabled(true);
    entity.setDataChangeCreatedBy("apollo");
    AccessKey created = accessKeyService.create("Billing", entity);

    app.setDeleted(true);
    appRepository.save(app);

    Date start = new Date(System.currentTimeMillis() - 60_000L);
    accessKeyService.batchDelete("billing", "apollo");
    Date end = new Date(System.currentTimeMillis() + 60_000L);

    assertTrue(accessKeyService.findByAppId("Billing").isEmpty());
    List<Long> deletedIds =
        accessKeyRepository.findDeletedIdsByDataChangeLastModifiedTimeRange(start, end);
    assertEquals(List.of(created.getId()), deletedIds);
  }

  @Test
  public void testBatchDeletePreservesCaseVariantKeysOwnedByDistinctLiveApp() {
    saveApp("Billing");
    saveApp("billing");

    AccessKey upperKey = assembleAccessKey("Billing", "upper-secret");
    upperKey.setEnabled(true);
    upperKey.setDataChangeCreatedBy("apollo");
    accessKeyService.create("Billing", upperKey);

    AccessKey lowerKey = assembleAccessKey("billing", "lower-secret");
    lowerKey.setEnabled(true);
    lowerKey.setDataChangeCreatedBy("apollo");
    AccessKey savedLowerKey = accessKeyService.create("billing", lowerKey);

    accessKeyService.batchDelete("Billing", "apollo");

    assertTrue(accessKeyService.findByAppId("Billing").isEmpty());
    List<AccessKey> surviving = accessKeyService.findByAppId("billing");
    assertEquals(1, surviving.size());
    assertEquals(savedLowerKey.getId(), surviving.get(0).getId());
    assertTrue(surviving.get(0).isEnabled());
  }

  @Test
  public void testUpdateAllowsDisablingOrphanedKeyButRejectsEnabling() {
    String appId = "orphanedApp";
    App app = saveApp(appId);
    AccessKey entity = assembleAccessKey(appId, "orphan-secret");
    entity.setEnabled(true);
    entity.setDataChangeCreatedBy("apollo");
    AccessKey created = accessKeyService.create(appId, entity);

    app.setDeleted(true);
    appRepository.save(app);

    AccessKey reEnable = new AccessKey();
    reEnable.setId(created.getId());
    reEnable.setMode(created.getMode());
    reEnable.setEnabled(true);
    reEnable.setDataChangeLastModifiedBy("apollo");
    assertThrows(BadRequestException.class, () -> accessKeyService.update(appId, reEnable));

    AccessKey disable = new AccessKey();
    disable.setId(created.getId());
    disable.setMode(created.getMode());
    disable.setEnabled(false);
    disable.setDataChangeLastModifiedBy("apollo");
    AccessKey disabled = accessKeyService.update(appId, disable);
    assertFalse(disabled.isEnabled());

    accessKeyService.delete(appId, created.getId(), "apollo");
    assertTrue(accessKeyService.findByAppId(appId).isEmpty());
  }

  private App saveApp(String appId) {
    App app = new App();
    app.setAppId(appId);
    app.setName(appId);
    app.setOrgId("TEST");
    app.setOrgName("Test");
    app.setOwnerName("apollo");
    app.setOwnerEmail("apollo@example.com");
    app.setDataChangeCreatedBy("apollo");
    app.setDataChangeLastModifiedBy("apollo");
    return appRepository.save(app);
  }

  private AccessKey assembleAccessKey(String appId, String secret) {
    AccessKey accessKey = new AccessKey();
    accessKey.setAppId(appId);
    accessKey.setSecret(secret);
    return accessKey;
  }
}
