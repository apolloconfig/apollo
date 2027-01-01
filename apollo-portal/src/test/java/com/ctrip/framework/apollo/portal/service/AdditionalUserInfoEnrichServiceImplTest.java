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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.portal.enricher.AdditionalUserInfoEnricher;
import com.ctrip.framework.apollo.portal.enricher.adapter.UserInfoEnrichedAdapter;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.spi.UserService;
import java.util.Arrays;
import java.util.Collections;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/** Unit tests for {@link AdditionalUserInfoEnrichServiceImpl}. */
@ExtendWith(MockitoExtension.class)
class AdditionalUserInfoEnrichServiceImplTest {

  @Mock
  private UserService userService;
  @Mock
  private AdditionalUserInfoEnricher enricher;
  @Mock
  private UserInfoEnrichedAdapter adapter;

  @Test
  @SuppressWarnings("unchecked")
  void shouldSkipNullEntriesAndNullUserIdsAndKeepLastDuplicate() {
    when(adapter.getFirstUserId()).thenReturn("user-1");
    UserInfo first = userInfo("user-1", "First");
    UserInfo last = userInfo("user-1", "Last");
    UserInfo other = userInfo("user-2", "Other");
    when(userService.findByUserIds(anyList()))
        .thenReturn(Arrays.asList(null, new UserInfo(), first, last, other));

    AdditionalUserInfoEnrichServiceImpl service = new AdditionalUserInfoEnrichServiceImpl(userService,
        Collections.singletonList(enricher));

    service.enrichAdditionalUserInfo(Collections.singletonList("value"), value -> adapter);

    ArgumentCaptor<Map<String, UserInfo>> mapCaptor = ArgumentCaptor.forClass(Map.class);
    verify(enricher).enrichAdditionalUserInfo(eq(adapter), mapCaptor.capture());
    Map<String, UserInfo> userInfoMap = mapCaptor.getValue();
    assertEquals(2, userInfoMap.size());
    assertSame(last, userInfoMap.get("user-1"));
    assertSame(other, userInfoMap.get("user-2"));
    assertFalse(userInfoMap.containsKey(null));
  }

  private static UserInfo userInfo(String userId, String name) {
    UserInfo userInfo = new UserInfo(userId);
    userInfo.setName(name);
    return userInfo;
  }
}
