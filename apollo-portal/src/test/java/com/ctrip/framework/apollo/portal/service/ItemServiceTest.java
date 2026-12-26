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

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.common.dto.ItemChangeSets;
import com.ctrip.framework.apollo.common.dto.ItemDTO;
import com.ctrip.framework.apollo.common.dto.NamespaceDTO;
import com.ctrip.framework.apollo.common.dto.ReleaseDTO;
import com.ctrip.framework.apollo.portal.api.AdminServiceAPI.ItemAPI;
import com.ctrip.framework.apollo.portal.api.AdminServiceAPI.NamespaceAPI;
import com.ctrip.framework.apollo.portal.api.AdminServiceAPI.ReleaseAPI;
import com.ctrip.framework.apollo.portal.component.txtresolver.ConfigTextResolver;
import com.ctrip.framework.apollo.portal.environment.Env;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class ItemServiceTest {

  @Mock
  private NamespaceAPI namespaceAPI;

  @Mock
  private ItemAPI itemAPI;

  @Mock
  private ReleaseAPI releaseAPI;

  @Mock
  private ConfigTextResolver fileTextResolver;

  @Mock
  private ConfigTextResolver propertyResolver;

  private ItemService itemService;

  @BeforeEach
  void setUp() {
    itemService =
        new ItemService(namespaceAPI, itemAPI, releaseAPI, fileTextResolver, propertyResolver);
  }

  @Test
  void revokeSendsAllDraftOnlyPropertyRowsToOlderAdminServices() {
    NamespaceDTO namespace = new NamespaceDTO();
    namespace.setId(42);
    ReleaseDTO release = new ReleaseDTO();
    release.setId(17);
    release.setConfigurations("{\"a\":\"1\"}");
    ItemDTO first = new ItemDTO("b", "2", "", 2);
    first.setId(12);
    ItemDTO last = new ItemDTO("b", "3", "", 4);
    last.setId(14);
    when(namespaceAPI.loadNamespace("app", Env.DEV, "default", "application"))
        .thenReturn(namespace);
    when(releaseAPI.loadLatestRelease("app", Env.DEV, "default", "application"))
        .thenReturn(release);
    when(itemAPI.findItems("app", Env.DEV, "default", "application")).thenReturn(
        List.of(new ItemDTO("a", "1", "", 1), first, new ItemDTO("", "", "# note", 3), last));

    itemService.revokeItem("app", Env.DEV, "default", "application", "editor");

    ArgumentCaptor<ItemChangeSets> changes = ArgumentCaptor.forClass(ItemChangeSets.class);
    verify(itemAPI).updateItemsByChangeSet(eq("app"), eq(Env.DEV), eq("default"), eq("application"),
        changes.capture());
    assertThat(changes.getValue().getDeleteItems()).extracting(ItemDTO::getId).containsExactly(12L,
        14L);
    assertThat(changes.getValue().getRevertToReleaseId()).isEqualTo(17L);
  }

  @Test
  void revokeTargetsTheActiveReleaseEvenForCommentOnlyChanges() {
    NamespaceDTO namespace = new NamespaceDTO();
    namespace.setId(42);
    ReleaseDTO release = new ReleaseDTO();
    release.setId(17);
    release.setConfigurations("{\"a\":\"1\"}");
    when(namespaceAPI.loadNamespace("app", Env.DEV, "default", "application"))
        .thenReturn(namespace);
    when(releaseAPI.loadLatestRelease("app", Env.DEV, "default", "application"))
        .thenReturn(release);
    when(itemAPI.findItems("app", Env.DEV, "default", "application"))
        .thenReturn(List.of(new ItemDTO("a", "1", "", 1)));

    itemService.revokeItem("app", Env.DEV, "default", "application", "editor");

    ArgumentCaptor<ItemChangeSets> changes = ArgumentCaptor.forClass(ItemChangeSets.class);
    verify(itemAPI).updateItemsByChangeSet(eq("app"), eq(Env.DEV), eq("default"), eq("application"),
        changes.capture());
    assertThat(changes.getValue().getRevertToReleaseId()).isEqualTo(17L);
    assertThat(changes.getValue().getCreateItems()).isEmpty();
    assertThat(changes.getValue().getUpdateItems()).isEmpty();
    assertThat(changes.getValue().getDeleteItems()).isEmpty();
  }

  @ParameterizedTest
  @ValueSource(strings = {"feature/with-path", "feature\\with-path", "qa3ui%2Fpath", "qa3ui%5Cpath",
      "literal%25key", "percent%key"})
  void loadItemShouldUseEncodedEndpointForRawKeysWithPathSeparatorsOrPercentSigns(String key) {
    ItemDTO item = new ItemDTO();
    item.setKey(key);
    when(itemAPI.loadItemByEncodeKey(Env.DEV, "app", "default", "application", key))
        .thenReturn(item);

    ItemDTO result = itemService.loadItem(Env.DEV, "app", "default", "application", key);

    assertThat(result).isSameAs(item);
    verify(itemAPI).loadItemByEncodeKey(Env.DEV, "app", "default", "application", key);
  }

  @Test
  void loadItemShouldUsePlainAdminEndpointForNormalKeys() {
    ItemDTO item = new ItemDTO();
    item.setKey("feature.enabled");
    when(itemAPI.loadItem(Env.DEV, "app", "default", "application", "feature.enabled"))
        .thenReturn(item);

    ItemDTO result =
        itemService.loadItem(Env.DEV, "app", "default", "application", "feature.enabled");

    assertThat(result).isSameAs(item);
    verify(itemAPI).loadItem(Env.DEV, "app", "default", "application", "feature.enabled");
  }
}
