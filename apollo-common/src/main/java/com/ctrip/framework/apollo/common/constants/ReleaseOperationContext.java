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
package com.ctrip.framework.apollo.common.constants;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * @author Jason Song(song_s@ctrip.com)
 */
public interface ReleaseOperationContext {
  String COMMENT_LINES = "commentLines";
  String PREVIOUS_COMMENT_LINES = "previousCommentLines";
  String REPEATED_KEY_LINES = "repeatedKeyLines";
  String PREVIOUS_REPEATED_KEY_LINES = "previousRepeatedKeyLines";
  String SOURCE_BRANCH = "sourceBranch";
  String RULES = "rules";
  String OLD_RULES = "oldRules";
  String BASE_RELEASE_ID = "baseReleaseId";
  String IS_EMERGENCY_PUBLISH = "isEmergencyPublish";
  String BRANCH_RELEASE_KEYS = "branchReleaseKeys";

  /** Exclude both editor snapshots without mutating stored or received history metadata. */
  static Map<String, Object> publicFields(Map<String, Object> context) {
    if (context == null) {
      return null;
    }
    Map<String, Object> result = new LinkedHashMap<>(context);
    result.remove(COMMENT_LINES);
    result.remove(PREVIOUS_COMMENT_LINES);
    result.remove(REPEATED_KEY_LINES);
    result.remove(PREVIOUS_REPEATED_KEY_LINES);
    return result;
  }
}
