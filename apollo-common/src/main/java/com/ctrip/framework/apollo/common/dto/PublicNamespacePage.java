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
package com.ctrip.framework.apollo.common.dto;

import java.util.List;

/**
 * A batch of parent namespaces with a cursor based on the last unfiltered namespace ID.
 * The next cursor is zero at the end of the source, or {@code null} for older AdminServices.
 */
public record PublicNamespacePage<T>(List<T> namespaces, Long nextSourceId) {

  // Match the AdminService Pageable limit for the offset-based endpoint.
  public static final int MAX_PAGE_SIZE = 2000;
  public static final long END_OF_SOURCE = 0L;
  public static final String NEXT_ID_HEADER = "X-Apollo-Namespace-Next-Id";
}
