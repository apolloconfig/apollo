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
import com.ctrip.framework.apollo.portal.util.RelativeDateFormat;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageRequest;

/** Verifies the event time shown after cleanup transfers a Properties layout. */
class ReleaseHistoryTimeTest {

  @Test
  void retainedHistoryUsesEventTimeInsteadOfCleanupTime() {
    ReleaseHistoryAPI api = mock(ReleaseHistoryAPI.class);
    ReleaseHistoryService service = new ReleaseHistoryService(api, mock(ReleaseService.class),
        mock(AdditionalUserInfoEnrichService.class));
    ReleaseHistoryDTO event = new ReleaseHistoryDTO();
    event.setReleaseId(2L);
    event.setOperation(ReleaseOperation.ROLLBACK);
    Date eventTime = Date.from(Instant.parse("2024-01-02T03:04:05Z"));
    event.setDataChangeCreatedTime(eventTime);
    event.setDataChangeLastModifiedTime(Date.from(Instant.parse("2025-06-07T08:09:10Z")));
    when(api.findByReleaseIdAndOperation(Env.DEV, 2L, ReleaseOperation.ROLLBACK, 0, 1))
        .thenReturn(new PageDTO<>(List.of(event), PageRequest.of(0, 1), 1));

    ReleaseHistoryBO result =
        service.findLatestByReleaseIdAndOperation(Env.DEV, 2L, ReleaseOperation.ROLLBACK);

    assertThat(result.getReleaseTime()).isEqualTo(eventTime);
    assertThat(result.getReleaseTimeFormatted()).isEqualTo(RelativeDateFormat.format(eventTime));

    // Older responses may omit the creation time.
    event.setDataChangeCreatedTime(null);
    ReleaseHistoryBO legacy =
        service.findLatestByReleaseIdAndOperation(Env.DEV, 2L, ReleaseOperation.ROLLBACK);
    assertThat(legacy.getReleaseTime()).isEqualTo(event.getDataChangeLastModifiedTime());
  }
}
