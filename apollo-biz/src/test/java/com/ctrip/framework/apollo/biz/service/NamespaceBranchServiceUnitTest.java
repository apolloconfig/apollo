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
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.biz.entity.Cluster;
import com.ctrip.framework.apollo.biz.entity.GrayReleaseRule;
import com.ctrip.framework.apollo.biz.entity.Release;
import com.ctrip.framework.apollo.biz.repository.GrayReleaseRuleRepository;
import com.ctrip.framework.apollo.common.constants.NamespaceBranchStatus;
import com.ctrip.framework.apollo.common.constants.ReleaseOperation;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;

@RunWith(MockitoJUnitRunner.class)
public class NamespaceBranchServiceUnitTest {

  private static final String APP_ID = "app";
  private static final String CLUSTER = "default";
  private static final String NAMESPACE = "application";
  private static final String BRANCH = "branch";

  @Mock
  private AuditService auditService;
  @Mock
  private GrayReleaseRuleRepository grayReleaseRuleRepository;
  @Mock
  private ClusterService clusterService;
  @Mock
  private ReleaseService releaseService;
  @Mock
  private NamespaceService namespaceService;
  @Mock
  private ReleaseHistoryService releaseHistoryService;

  private NamespaceBranchService service;

  @Before
  public void setUp() {
    service = new NamespaceBranchService(auditService, grayReleaseRuleRepository, clusterService,
        releaseService, namespaceService, releaseHistoryService);
  }

  @Test
  public void updateBranchGrayRulesRetriesWhenFirstReleaseBecomesUnavailable() {
    Release stale = new Release();
    stale.setId(101L);
    Release current = new Release();
    current.setId(102L);
    when(releaseService.findLatestActiveRelease(APP_ID, BRANCH, NAMESPACE)).thenReturn(stale,
        current);
    when(releaseService.isBranchReleaseUnavailable(101L)).thenReturn(true);
    when(releaseService.isBranchReleaseUnavailable(102L)).thenReturn(false);

    GrayReleaseRule rule = activeRule();
    service.updateBranchGrayRules(APP_ID, CLUSTER, NAMESPACE, BRANCH, rule);

    assertEquals(Long.valueOf(102L), rule.getReleaseId());
    verify(grayReleaseRuleRepository).save(rule);
  }

  @Test
  public void updateBranchGrayRulesThrowsWhenReleaseUnavailableAcrossRetries() {
    Release stale = new Release();
    stale.setId(101L);
    when(releaseService.findLatestActiveRelease(APP_ID, BRANCH, NAMESPACE)).thenReturn(stale);
    when(releaseService.isBranchReleaseUnavailable(101L)).thenReturn(true);

    assertThrows(BadRequestException.class,
        () -> service.updateBranchGrayRules(APP_ID, CLUSTER, NAMESPACE, BRANCH, activeRule()));
  }

  @Test
  public void deleteBranchLocksRechecksAndReusesBranchReleaseId() {
    Cluster parentCluster = new Cluster();
    parentCluster.setId(10L);
    parentCluster.setAppId(APP_ID);
    parentCluster.setName(CLUSTER);

    Cluster branchCluster = new Cluster();
    branchCluster.setId(20L);
    branchCluster.setAppId(APP_ID);
    branchCluster.setName(BRANCH);
    branchCluster.setParentClusterId(10L);

    when(clusterService.findOne(APP_ID, BRANCH)).thenReturn(branchCluster);
    when(clusterService.findOne(APP_ID, CLUSTER)).thenReturn(parentCluster);

    Release stale = new Release();
    stale.setId(101L);
    Release current = new Release();
    current.setId(102L);
    when(releaseService.findLatestActiveRelease(APP_ID, BRANCH, NAMESPACE)).thenReturn(stale,
        current);
    when(releaseService.isBranchReleaseUnavailable(101L)).thenReturn(true);
    when(releaseService.isBranchReleaseUnavailable(102L)).thenReturn(false);

    service.deleteBranch(APP_ID, CLUSTER, NAMESPACE, BRANCH, NamespaceBranchStatus.DELETED,
        "apollo");

    verify(releaseService, times(2)).findLatestActiveRelease(APP_ID, BRANCH, NAMESPACE);
    verify(releaseService).isBranchReleaseUnavailable(101L);
    verify(releaseService).isBranchReleaseUnavailable(102L);
    verify(grayReleaseRuleRepository)
        .save(argThat(rule -> Long.valueOf(102L).equals(rule.getReleaseId())));
    verify(releaseHistoryService).createReleaseHistory(eq(APP_ID), eq(CLUSTER), eq(NAMESPACE),
        eq(BRANCH), eq(102L), eq(102L), eq(ReleaseOperation.ABANDON_GRAY_RELEASE), eq(null),
        eq("apollo"));
  }

  private GrayReleaseRule activeRule() {
    GrayReleaseRule rule = new GrayReleaseRule();
    rule.setAppId(APP_ID);
    rule.setClusterName(CLUSTER);
    rule.setNamespaceName(NAMESPACE);
    rule.setBranchName(BRANCH);
    rule.setBranchStatus(NamespaceBranchStatus.ACTIVE);
    rule.setRules("[]");
    rule.setDataChangeLastModifiedBy("apollo");
    return rule;
  }
}
