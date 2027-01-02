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
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.common.constants.ReleaseOperation;
import com.ctrip.framework.apollo.common.dto.PageDTO;
import com.ctrip.framework.apollo.common.dto.ReleaseHistoryDTO;
import com.ctrip.framework.apollo.portal.api.AdminServiceAPI.ReleaseHistoryAPI;
import com.ctrip.framework.apollo.portal.entity.bo.ReleaseHistoryBO;
import com.ctrip.framework.apollo.portal.environment.Env;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageRequest;

/** Exercises Portal with both unfiltered legacy responses and already filtered history. */
class ReleaseHistoryVisibilityTest {
  private final ReleaseHistoryAPI api = mock(ReleaseHistoryAPI.class);
  private final ReleaseHistoryService service = new ReleaseHistoryService(api,
      mock(ReleaseService.class), mock(AdditionalUserInfoEnrichService.class));
  private final ObjectMapper json = new ObjectMapper();

  @Test
  void legacyPublicationExposesOnlyPublicMetadataInNamespaceHistory() throws Exception {
    ReleaseHistoryDTO event = json.readValue("""
        {"releaseId":7,"operation":0,"dataChangeCreatedTime":1700000000000,
         "operationContext":{"isEmergencyPublish":false,
           "commentLines":{"2":"# sample note"},"repeatedKeyLines":{"3":"a"}}}
        """, ReleaseHistoryDTO.class);
    when(api.findReleaseHistoriesByNamespace("sample", Env.DEV, "default", "application", 0, 10))
        .thenReturn(new PageDTO<>(List.of(event), PageRequest.of(0, 10), 1));

    List<ReleaseHistoryBO> histories =
        service.findNamespaceReleaseHistory("sample", Env.DEV, "default", "application", 0, 10);

    assertThat(histories).hasSize(1);
    assertThat(histories.get(0).getOperationContext())
        .isEqualTo(Map.of("isEmergencyPublish", false));
    assertThat(json.writeValueAsString(histories)).doesNotContain("# sample note");
    assertThat(event.getOperationContext()).containsKeys("commentLines", "repeatedKeyLines");
  }

  @Test
  void legacyRetainedHistoryHidesBothLayoutsOnAllLookupPaths() throws Exception {
    ReleaseHistoryDTO event = json.readValue("""
        {"releaseId":8,"previousReleaseId":7,"operation":4,"dataChangeCreatedTime":1700000000000,
         "operationContext":{"isEmergencyPublish":true,"sourceBranch":"preview","baseReleaseId":4,
           "commentLines":{"1":"# current"},"repeatedKeyLines":{"3":"a"},
           "previousCommentLines":{"2":"# previous"},"previousRepeatedKeyLines":{"4":"b"}}}
        """, ReleaseHistoryDTO.class);
    event.setOperationContext(Map.copyOf(event.getOperationContext()));
    PageDTO<ReleaseHistoryDTO> page = new PageDTO<>(List.of(event), PageRequest.of(0, 1), 1);
    int operation = ReleaseOperation.GRAY_RELEASE_MERGE_TO_MASTER;
    when(api.findByReleaseIdAndOperation(Env.DEV, 8, operation, 0, 1)).thenReturn(page);
    when(api.findByPreviousReleaseIdAndOperation(Env.DEV, 7, operation, 0, 1)).thenReturn(page);
    when(api.findReleaseHistoriesByNamespace("sample", Env.DEV, "default", "application", 0, 1))
        .thenReturn(page);

    List<ReleaseHistoryBO> results = List.of(
        service.findLatestByReleaseIdAndOperation(Env.DEV, 8, operation),
        service.findLatestByPreviousReleaseIdAndOperation(Env.DEV, 7, operation), service
            .findNamespaceReleaseHistory("sample", Env.DEV, "default", "application", 0, 1).get(0));

    Map<String, Object> visible =
        Map.of("isEmergencyPublish", true, "sourceBranch", "preview", "baseReleaseId", 4);
    assertThat(results)
        .allSatisfy(result -> assertThat(result.getOperationContext()).isEqualTo(visible));
    assertThat(json.writeValueAsString(results)).doesNotContain("# current", "# previous");
    assertThat(event.getOperationContext()).hasSize(7);
  }

  @Test
  void filteredAndEmptyContextsRemainCompatible() throws Exception {
    ReleaseHistoryDTO event = json.readValue("""
        {"releaseId":7,"operation":1,"dataChangeCreatedTime":1700000000000}
        """, ReleaseHistoryDTO.class);
    when(api.findByReleaseIdAndOperation(Env.DEV, 7, ReleaseOperation.ROLLBACK, 0, 1))
        .thenReturn(new PageDTO<>(List.of(event), PageRequest.of(0, 1), 1));

    assertThat(service.findLatestByReleaseIdAndOperation(Env.DEV, 7, ReleaseOperation.ROLLBACK)
        .getOperationContext()).isNull();
    event.setOperationContext(Map.of("previousCommentLines", Map.of("1", "# prior")));
    assertThat(service.findLatestByReleaseIdAndOperation(Env.DEV, 7, ReleaseOperation.ROLLBACK)
        .getOperationContext()).isEmpty();
    Map<String, Object> metadata = Map.of("branchReleaseKeys", List.of("a", "b"), "rules",
        List.of(Map.of("appId", "sample")), "oldRules", List.of(), "extra", true);
    event.setOperationContext(metadata);
    assertThat(service.findLatestByReleaseIdAndOperation(Env.DEV, 7, ReleaseOperation.ROLLBACK)
        .getOperationContext()).isEqualTo(metadata);
  }
}
