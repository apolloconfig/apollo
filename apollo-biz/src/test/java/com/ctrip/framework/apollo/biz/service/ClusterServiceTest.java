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

import com.ctrip.framework.apollo.biz.AbstractIntegrationTest;
import com.ctrip.framework.apollo.biz.entity.Cluster;
import com.ctrip.framework.apollo.common.entity.App;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.common.exception.ServiceException;

import org.junit.Assert;
import org.junit.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.Date;

public class ClusterServiceTest extends AbstractIntegrationTest {

  @Autowired
  private AdminService adminService;

  @Autowired
  private ClusterService clusterService;

  @Test(expected = ServiceException.class)
  public void testCreateDuplicateCluster() {
    String appId = "someAppId";
    App app = new App();
    app.setAppId(appId);
    app.setName("someAppName");
    String owner = "someOwnerName";
    app.setOwnerName(owner);
    app.setOwnerEmail("someOwnerName@ctrip.com");
    app.setDataChangeCreatedBy(owner);
    app.setDataChangeLastModifiedBy(owner);
    app.setDataChangeCreatedTime(new Date());

    adminService.createNewApp(app);

    clusterService.createDefaultCluster(appId, owner);
  }

  @Test
  public void testRejectsCaseVariantClusterName() {
    String appId = "cluster-case-app";
    Cluster east = new Cluster();
    east.setAppId(appId);
    east.setName("East");
    east.setDataChangeCreatedBy("apollo");
    east.setDataChangeLastModifiedBy("apollo");
    clusterService.saveWithoutInstanceOfAppNamespaces(east);

    Assert.assertFalse(clusterService.isClusterNameUnique(appId, "east"));

    Cluster duplicate = new Cluster();
    duplicate.setAppId(appId);
    duplicate.setName("east");
    duplicate.setDataChangeCreatedBy("apollo");
    duplicate.setDataChangeLastModifiedBy("apollo");
    Assert.assertThrows(BadRequestException.class,
        () -> clusterService.saveWithoutInstanceOfAppNamespaces(duplicate));
  }
}
