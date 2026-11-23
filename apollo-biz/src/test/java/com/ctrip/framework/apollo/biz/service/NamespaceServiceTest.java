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

import com.ctrip.framework.apollo.biz.AbstractUnitTest;
import com.ctrip.framework.apollo.biz.MockBeanFactory;
import com.ctrip.framework.apollo.biz.entity.Namespace;
import com.ctrip.framework.apollo.biz.repository.NamespaceRepository;
import com.ctrip.framework.apollo.common.entity.AppNamespace;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.core.ConfigConsts;

import org.junit.Test;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.SliceImpl;

import java.util.Arrays;
import java.util.List;
import com.ctrip.framework.apollo.common.dto.PublicNamespacePage;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.when;

public class NamespaceServiceTest extends AbstractUnitTest {

  @Mock
  private AppNamespaceService appNamespaceService;
  @Mock
  private NamespaceRepository namespaceRepository;

  @Spy
  @InjectMocks
  private NamespaceService namespaceService;

  private String testPublicAppNamespace = "publicAppNamespace";


  @Test(expected = BadRequestException.class)
  public void testFindPublicAppNamespaceWithWrongNamespace() {
    Pageable page = PageRequest.of(0, 10);

    when(appNamespaceService.findPublicNamespaceByName(testPublicAppNamespace)).thenReturn(null);

    namespaceService.findPublicAppNamespaceAllNamespaces(testPublicAppNamespace, page);
  }

  @Test
  public void testFindPublicAppNamespace() {

    AppNamespace publicAppNamespace =
        MockBeanFactory.mockAppNamespace(null, testPublicAppNamespace, true);
    when(appNamespaceService.findPublicNamespaceByName(testPublicAppNamespace))
        .thenReturn(publicAppNamespace);

    Namespace firstParentNamespace = MockBeanFactory.mockNamespace("app",
        ConfigConsts.CLUSTER_NAME_DEFAULT, testPublicAppNamespace);
    Namespace secondParentNamespace = MockBeanFactory.mockNamespace("app1",
        ConfigConsts.CLUSTER_NAME_DEFAULT, testPublicAppNamespace);

    Pageable page = PageRequest.of(0, 10);

    when(namespaceRepository.findByNamespaceName(testPublicAppNamespace, page)).thenReturn(
        new SliceImpl<>(Arrays.asList(firstParentNamespace, secondParentNamespace), page, false));

    doReturn(false).when(namespaceService).isChildNamespace(firstParentNamespace);
    doReturn(false).when(namespaceService).isChildNamespace(secondParentNamespace);

    List<Namespace> namespaces =
        namespaceService.findPublicAppNamespaceAllNamespaces(testPublicAppNamespace, page);

    assertEquals(List.of(firstParentNamespace, secondParentNamespace), namespaces);
  }

  @Test
  public void testFindPublicAppNamespaceUsesUnfilteredContinuation() {
    when(appNamespaceService.findPublicNamespaceByName(testPublicAppNamespace))
        .thenReturn(MockBeanFactory.mockAppNamespace(null, testPublicAppNamespace, true));
    Namespace parent = MockBeanFactory.mockNamespace("app", ConfigConsts.CLUSTER_NAME_DEFAULT,
        testPublicAppNamespace);
    parent.setId(11L);
    Namespace child = MockBeanFactory.mockNamespace("app", "gray", testPublicAppNamespace);
    child.setId(12L);
    Namespace nextChild = MockBeanFactory.mockNamespace("app", "gray-2", testPublicAppNamespace);
    nextChild.setId(15L);
    doReturn(false).when(namespaceService).isChildNamespace(parent);
    doReturn(true).when(namespaceService).isChildNamespace(child);
    doReturn(true).when(namespaceService).isChildNamespace(nextChild);
    Pageable batch = PageRequest.of(0, 2);
    when(namespaceRepository.findByNamespaceNameAndIdGreaterThanOrderByIdAsc(
        testPublicAppNamespace, 0L, batch))
        .thenReturn(new SliceImpl<>(List.of(parent, child), batch, true));
    when(namespaceRepository.findByNamespaceNameAndIdGreaterThanOrderByIdAsc(
        testPublicAppNamespace, 12L, batch))
        .thenReturn(new SliceImpl<>(List.of(nextChild), batch, false));

    PublicNamespacePage<Namespace> shortPage =
        namespaceService.findPublicAppNamespacePage(testPublicAppNamespace, 0L, 2);
    PublicNamespacePage<Namespace> lastPage =
        namespaceService.findPublicAppNamespacePage(testPublicAppNamespace, 12L, 2);

    assertEquals(List.of(parent), shortPage.namespaces());
    assertEquals(Long.valueOf(12L), shortPage.nextSourceId());
    assertTrue(lastPage.namespaces().isEmpty());
    assertEquals(Long.valueOf(PublicNamespacePage.END_OF_SOURCE), lastPage.nextSourceId());
  }

}
