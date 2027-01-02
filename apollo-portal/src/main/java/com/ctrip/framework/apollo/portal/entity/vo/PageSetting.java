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
package com.ctrip.framework.apollo.portal.entity.vo;

public class PageSetting {

  private String wikiAddress;

  private boolean canAppAdminCreatePrivateNamespace;

  private boolean localUserManagementSupported;

  private boolean homeRecentVisitedAppsEnabled = true;

  private boolean homePublicNamespaceQuickEntryEnabled = true;

  public String getWikiAddress() {
    return wikiAddress;
  }

  public void setWikiAddress(String wikiAddress) {
    this.wikiAddress = wikiAddress;
  }

  public boolean isCanAppAdminCreatePrivateNamespace() {
    return canAppAdminCreatePrivateNamespace;
  }

  public void setCanAppAdminCreatePrivateNamespace(boolean canAppAdminCreatePrivateNamespace) {
    this.canAppAdminCreatePrivateNamespace = canAppAdminCreatePrivateNamespace;
  }

  public boolean isLocalUserManagementSupported() {
    return localUserManagementSupported;
  }

  public void setLocalUserManagementSupported(boolean localUserManagementSupported) {
    this.localUserManagementSupported = localUserManagementSupported;
  }

  public boolean isHomeRecentVisitedAppsEnabled() {
    return homeRecentVisitedAppsEnabled;
  }

  public void setHomeRecentVisitedAppsEnabled(boolean homeRecentVisitedAppsEnabled) {
    this.homeRecentVisitedAppsEnabled = homeRecentVisitedAppsEnabled;
  }

  public boolean isHomePublicNamespaceQuickEntryEnabled() {
    return homePublicNamespaceQuickEntryEnabled;
  }

  public void setHomePublicNamespaceQuickEntryEnabled(
      boolean homePublicNamespaceQuickEntryEnabled) {
    this.homePublicNamespaceQuickEntryEnabled = homePublicNamespaceQuickEntryEnabled;
  }
}
