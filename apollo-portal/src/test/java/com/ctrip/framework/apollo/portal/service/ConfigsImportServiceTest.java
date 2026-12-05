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
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.common.dto.ClusterDTO;
import com.ctrip.framework.apollo.common.dto.NamespaceDTO;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.environment.Env;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** Tests namespace failure diagnostics for application and environment ZIP imports. */
@ExtendWith({MockitoExtension.class, OutputCaptureExtension.class})
class ConfigsImportServiceTest {

  private static final String APP = "test-app";
  private static final String CLUSTER = "default";
  private static final String NS = "application";
  private static final String FILE = "test-app+default+application.properties";

  @Mock
  private ItemService itemService;
  @Mock
  private ClusterService clusterService;
  @Mock
  private NamespaceService namespaceService;
  @Mock
  private UserInfoHolder userInfoHolder;
  @InjectMocks
  private ConfigsImportService service;

  @ParameterizedTest
  @ValueSource(booleans = {false, true})
  void zipImportFailureOmitsNamespaceContent(boolean allEnvironments, CapturedOutput output)
      throws IOException {
    UserInfo user = new UserInfo();
    user.setUserId("apollo");
    when(userInfoHolder.getUser()).thenReturn(user);
    when(namespaceService.loadNamespaceBaseInfo(APP, Env.DEV, CLUSTER, NS))
        .thenReturn(new NamespaceDTO());
    when(itemService.findItems(APP, Env.DEV, CLUSTER, NS))
        .thenThrow(new IllegalStateException("Lookup failed"));

    String entry = (allEnvironments ? "apollo/" : "") + APP + "/DEV/" + FILE;
    String content =
        "[{\"key\":\"test.key\",\"value\":\"private-value\",\"comment\":\"private-note\"}]";
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
      zip.putNextEntry(new ZipEntry(entry));
      zip.write(content.getBytes(StandardCharsets.UTF_8));
      zip.closeEntry();
    }

    try (ZipInputStream input = new ZipInputStream(new ByteArrayInputStream(bytes.toByteArray()))) {
      if (allEnvironments) {
        service.importDataFromZipFile(Collections.singletonList(Env.DEV), input, false);
      } else {
        when(clusterService.loadCluster(APP, Env.DEV, CLUSTER)).thenReturn(new ClusterDTO());
        service.importAppConfigFromZipFile(APP, Env.DEV, CLUSTER, input, false);
      }
    }

    assertThat(output.getAll()).contains("import namespace error", "DEV", FILE, "Lookup failed")
        .doesNotContain("private-value", "private-note");
  }
}
