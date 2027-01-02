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

import static org.junit.Assert.assertSame;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.biz.message.MessageSender;
import com.ctrip.framework.apollo.biz.message.Topics;
import com.ctrip.framework.apollo.biz.utils.ReleaseMessageKeyGenerator;
import com.ctrip.framework.apollo.common.entity.App;
import java.util.Collections;
import java.util.Date;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.Mockito;
import org.mockito.junit.MockitoJUnitRunner;

/**
 * Unit tests for {@link AdminService#createNewApp}.
 */
@RunWith(MockitoJUnitRunner.class)
public class AdminServiceUnitTest {

  private static final String APP_ID = "unitTestApp";
  private static final String OPERATOR = "operator";

  @Mock
  private AppService appService;
  @Mock
  private AppNamespaceService appNamespaceService;
  @Mock
  private ClusterService clusterService;
  @Mock
  private NamespaceService namespaceService;
  @Mock
  private ReleaseService releaseService;
  @Mock
  private AccessKeyService accessKeyService;
  @Mock
  private MessageSender messageSender;

  private AdminService adminService;

  @Before
  public void setUp() {
    adminService = new AdminService(appService, appNamespaceService, clusterService,
        namespaceService, releaseService, accessKeyService, messageSender);
  }

  @Test
  public void createNewApp_createsDefaultAppStructure() {
    App saved = savedApp();
    when(appService.save(any(App.class))).thenReturn(saved);

    adminService.createNewApp(inputApp());

    verify(appNamespaceService).createDefaultAppNamespace(APP_ID, OPERATOR);
    verify(clusterService).createDefaultCluster(APP_ID, OPERATOR);
    verify(namespaceService).instanceOfAppNamespaces(APP_ID, "default", OPERATOR);
  }

  @Test
  public void createNewApp_returnsSavedAppEntity() {
    App saved = savedApp();
    when(appService.save(any(App.class))).thenReturn(saved);

    App created = adminService.createNewApp(inputApp());
    assertSame(saved, created);
  }

  @Test
  public void deleteApp_revokesAccessKeysBeforeDeletingApp() {
    App app = savedApp();
    when(appService.findOneForUpdate(1L)).thenReturn(app);
    when(releaseService.findDistinctClusterAndNamespaceByAppId(APP_ID))
        .thenReturn(Collections.emptyList());

    adminService.deleteApp(app, OPERATOR);

    verify(appNamespaceService).batchDelete(APP_ID, OPERATOR);
    verify(accessKeyService).batchDelete(APP_ID, OPERATOR);
    verify(appService).delete(1L, OPERATOR);
  }

  @Test
  public void deleteApp_softDeletesRemainingReleasesBeforeRevokingKeys() {
    App app = savedApp();
    when(appService.findOneForUpdate(1L)).thenReturn(app);
    when(releaseService.findDistinctClusterAndNamespaceByAppId(APP_ID))
        .thenReturn(Collections.singletonList(new Object[] {"gray-branch", "application"}));

    adminService.deleteApp(app, OPERATOR);

    InOrder inOrder = Mockito.inOrder(releaseService, messageSender, accessKeyService, appService);
    inOrder.verify(releaseService).batchDelete(APP_ID, OPERATOR);
    inOrder.verify(messageSender).sendMessage(
        ReleaseMessageKeyGenerator.generate(APP_ID, "gray-branch", "application"),
        Topics.APOLLO_RELEASE_TOPIC);
    inOrder.verify(accessKeyService).batchDelete(APP_ID, OPERATOR);
    inOrder.verify(appService).delete(1L, OPERATOR);
  }

  private App inputApp() {
    App app = new App();
    app.setAppId(APP_ID);
    app.setName("n");
    app.setOwnerName(OPERATOR);
    app.setOwnerEmail("o@x.com");
    app.setDataChangeCreatedBy(OPERATOR);
    app.setDataChangeLastModifiedBy(OPERATOR);
    app.setDataChangeCreatedTime(new Date());
    return app;
  }

  private App savedApp() {
    App app = inputApp();
    app.setId(1L);
    return app;
  }
}
