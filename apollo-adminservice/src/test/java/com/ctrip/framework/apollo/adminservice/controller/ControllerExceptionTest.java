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

import com.ctrip.framework.apollo.biz.service.AdminService;
import com.ctrip.framework.apollo.biz.service.AccessKeyService;
import com.ctrip.framework.apollo.biz.service.AppService;
import com.ctrip.framework.apollo.biz.entity.AccessKey;
import com.ctrip.framework.apollo.biz.config.BizConfig;
import com.ctrip.framework.apollo.common.dto.AppDTO;
import com.ctrip.framework.apollo.common.entity.App;
import com.ctrip.framework.apollo.common.exception.NotFoundException;
import com.ctrip.framework.apollo.common.exception.ServiceException;
import org.junit.Assert;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;

import java.util.ArrayList;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@RunWith(MockitoJUnitRunner.class)
public class ControllerExceptionTest {

  @InjectMocks
  private AppController appController;

  @Mock
  private AppService appService;

  @Mock
  private AdminService adminService;
  @Mock
  private AccessKeyService accessKeyService;
  @Mock
  private BizConfig bizConfig;

  @Test(expected = NotFoundException.class)
  public void testFindNotExists() {
    when(appService.findOne(any(String.class))).thenReturn(null);
    appController.get("unexist");
  }

  @Test(expected = NotFoundException.class)
  public void testDeleteNotExists() {
    when(appService.findOne(any(String.class))).thenReturn(null);
    appController.delete("unexist", null);
  }

  @Test
  public void testFindEmpty() {
    when(appService.findAll(any(Pageable.class))).thenReturn(new ArrayList<>());
    Pageable pageable = PageRequest.of(0, 10);
    List<AppDTO> appDTOs = appController.find(null, pageable);
    Assert.assertNotNull(appDTOs);
    Assert.assertEquals(0, appDTOs.size());

    appDTOs = appController.find("", pageable);
    Assert.assertNotNull(appDTOs);
    Assert.assertEquals(0, appDTOs.size());
  }

  @Test
  public void testFindByName() {
    Pageable pageable = PageRequest.of(0, 10);
    List<AppDTO> appDTOs = appController.find("unexist", pageable);
    Assert.assertNotNull(appDTOs);
    Assert.assertEquals(0, appDTOs.size());
  }

  @Test(expected = ServiceException.class)
  public void createFailed() {
    AppDTO dto = generateSampleDTOData();

    when(appService.isAppIdUnique(any(String.class))).thenReturn(true);
    when(adminService.createNewApp(any(App.class)))
        .thenThrow(new ServiceException("create app failed"));

    try {
      appController.create(dto);
    } finally {
      verify(accessKeyService, never()).create(any(String.class), any(AccessKey.class));
    }
  }

  @Test
  public void createAutoProvisionAccessKey() {
    AppDTO dto = generateSampleDTOData();
    App app = new App();
    app.setAppId(dto.getAppId());
    app.setDataChangeCreatedBy(dto.getDataChangeCreatedBy());

    when(appService.isAppIdUnique(any(String.class))).thenReturn(true);
    when(adminService.createNewApp(any(App.class))).thenReturn(app);
    when(bizConfig.isAccessKeyAutoProvisionEnabled()).thenReturn(true);

    appController.create(dto);

    verify(accessKeyService).create(eq(dto.getAppId()), any(AccessKey.class));
  }

  @Test
  public void createAutoProvisionAccessKeyFailedShouldNotAffectAppCreation() {
    AppDTO dto = generateSampleDTOData();
    App app = new App();
    app.setAppId(dto.getAppId());
    app.setDataChangeCreatedBy(dto.getDataChangeCreatedBy());

    when(appService.isAppIdUnique(any(String.class))).thenReturn(true);
    when(adminService.createNewApp(any(App.class))).thenReturn(app);
    when(bizConfig.isAccessKeyAutoProvisionEnabled()).thenReturn(true);
    when(accessKeyService.create(any(String.class), any(AccessKey.class)))
        .thenThrow(new RuntimeException("simulated accesskey provision failure"));

    AppDTO created = appController.create(dto);

    Assert.assertEquals(dto.getAppId(), created.getAppId());
    verify(accessKeyService).create(eq(dto.getAppId()), any(AccessKey.class));
  }

  private AppDTO generateSampleDTOData() {
    AppDTO dto = new AppDTO();
    dto.setAppId("someAppId");
    dto.setName("someName");
    dto.setOwnerName("someOwner");
    dto.setOwnerEmail("someOwner@ctrip.com");
    dto.setDataChangeLastModifiedBy("test");
    dto.setDataChangeCreatedBy("test");
    return dto;
  }
}
