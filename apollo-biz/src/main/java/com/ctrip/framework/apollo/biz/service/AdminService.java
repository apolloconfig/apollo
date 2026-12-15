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

import com.ctrip.framework.apollo.biz.entity.Cluster;
import com.ctrip.framework.apollo.biz.message.MessageSender;
import com.ctrip.framework.apollo.biz.message.Topics;
import com.ctrip.framework.apollo.biz.utils.ReleaseMessageKeyGenerator;
import com.ctrip.framework.apollo.common.entity.App;
import com.ctrip.framework.apollo.core.ConfigConsts;
import java.util.List;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AdminService {
  private static final Logger logger = LoggerFactory.getLogger(AdminService.class);

  private final AppService appService;
  private final AppNamespaceService appNamespaceService;
  private final ClusterService clusterService;
  private final NamespaceService namespaceService;
  private final ReleaseService releaseService;
  private final AccessKeyService accessKeyService;
  private final MessageSender messageSender;

  public AdminService(final AppService appService,
      final @Lazy AppNamespaceService appNamespaceService,
      final @Lazy ClusterService clusterService, final @Lazy NamespaceService namespaceService,
      final @Lazy ReleaseService releaseService, final @Lazy AccessKeyService accessKeyService,
      final @Lazy MessageSender messageSender) {
    this.appService = appService;
    this.appNamespaceService = appNamespaceService;
    this.clusterService = clusterService;
    this.namespaceService = namespaceService;
    this.releaseService = releaseService;
    this.accessKeyService = accessKeyService;
    this.messageSender = messageSender;
  }

  @Transactional
  public App createNewApp(App app) {
    String createBy = app.getDataChangeCreatedBy();
    App createdApp = appService.save(app);

    String appId = createdApp.getAppId();

    appNamespaceService.createDefaultAppNamespace(appId, createBy);

    clusterService.createDefaultCluster(appId, createBy);

    namespaceService.instanceOfAppNamespaces(appId, ConfigConsts.CLUSTER_NAME_DEFAULT, createBy);

    return createdApp;
  }

  @Transactional
  public void deleteApp(App app, String operator) {
    App managedApp = appService.findOneForUpdate(app.getId());
    if (managedApp == null || managedApp.isDeleted()) {
      return;
    }
    String appId = managedApp.getAppId();

    logger.info("{} is deleting App:{}", operator, appId);

    List<Cluster> managedClusters = clusterService.findParentClusters(appId);

    // 1. delete clusters
    if (Objects.nonNull(managedClusters)) {
      for (Cluster cluster : managedClusters) {
        clusterService.delete(cluster.getId(), operator);
      }
    }

    // 2. delete any remaining releases (for example from previously deleted gray branches)
    List<Object[]> remainingReleaseNamespaces =
        releaseService.findDistinctClusterAndNamespaceByAppId(appId);
    if (Objects.nonNull(remainingReleaseNamespaces) && !remainingReleaseNamespaces.isEmpty()) {
      releaseService.batchDelete(appId, operator);
      for (Object[] clusterAndNamespace : remainingReleaseNamespaces) {
        String clusterName = (String) clusterAndNamespace[0];
        String namespaceName = (String) clusterAndNamespace[1];
        messageSender.sendMessage(
            ReleaseMessageKeyGenerator.generate(appId, clusterName, namespaceName),
            Topics.APOLLO_RELEASE_TOPIC);
      }
    }

    // 3. delete appNamespace
    appNamespaceService.batchDelete(appId, operator);

    // 4. revoke access keys before deleting app so case-variant reuse cannot inherit stale secrets
    accessKeyService.batchDelete(appId, operator);

    // 5. delete app
    appService.delete(managedApp.getId(), operator);
  }
}
