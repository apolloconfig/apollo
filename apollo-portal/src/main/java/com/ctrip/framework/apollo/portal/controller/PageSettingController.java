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
package com.ctrip.framework.apollo.portal.controller;

import com.ctrip.framework.apollo.portal.component.config.PortalConfig;
import com.ctrip.framework.apollo.portal.entity.vo.PageSetting;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * @deprecated Portal UI uses /openapi/v1 endpoints. This legacy WebAPI controller is kept for
 *     compatibility.
 */
@Deprecated
@RestController
public class PageSettingController {

  private final PortalConfig portalConfig;

  public PageSettingController(final PortalConfig portalConfig) {
    this.portalConfig = portalConfig;
  }

  @GetMapping("/page-settings")
  public PageSetting getPageSetting() {
    PageSetting setting = new PageSetting();

    setting.setWikiAddress(portalConfig.wikiAddress());
    setting.setCanAppAdminCreatePrivateNamespace(portalConfig.canAppAdminCreatePrivateNamespace());
    setting.setHomeRecentVisitedAppsEnabled(portalConfig.isHomeRecentVisitedAppsEnabled());
    setting.setHomePublicNamespaceQuickEntryEnabled(
        portalConfig.isHomePublicNamespaceQuickEntryEnabled());

    return setting;
  }

}
