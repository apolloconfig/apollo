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
package com.ctrip.framework.apollo.biz.service;

import com.ctrip.framework.apollo.biz.entity.Item;
import com.ctrip.framework.apollo.common.constants.GsonType;
import com.ctrip.framework.apollo.common.dto.ItemChangeSets;
import com.ctrip.framework.apollo.common.dto.ItemDTO;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.common.utils.BeanUtils;
import com.ctrip.framework.apollo.core.utils.StringUtils;
import com.google.gson.Gson;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/** Keeps standalone comments and blank rows separate from the published key/value map. */
final class ReleaseItemLayout {
  private static final Gson GSON = new Gson();

  private ReleaseItemLayout() {}

  static Map<String, String> configurations(List<Item> items) {
    Map<String, String> configurations = new LinkedHashMap<>();
    for (Item item : items) {
      if (StringUtils.isEmpty(item.getKey())) {
        continue;
      }
      configurations.put(item.getKey(), item.getValue());
    }

    return configurations;
  }

  static Map<Integer, String> capture(List<Item> items) {
    // Use display order, since stored line numbers can be sparse or duplicated.
    Map<Integer, String> comments = new LinkedHashMap<>();
    int line = 0;
    for (Item item : items) {
      line++;
      if (StringUtils.isEmpty(item.getKey())) {
        comments.put(line, Objects.toString(item.getComment(), ""));
      }
    }
    return comments;
  }

  static void restore(long namespaceId, List<Item> current, String configurations,
      Map<Integer, String> comments, ItemChangeSets changes) {
    Map<String, ItemDTO> keys = new LinkedHashMap<>();
    Deque<ItemDTO> existing = new ArrayDeque<>();
    for (ItemDTO row : BeanUtils.batchTransform(ItemDTO.class, current)) {
      if (StringUtils.isEmpty(row.getKey())) {
        existing.add(row);
      } else {
        keys.put(row.getKey(), row);
      }
    }

    // Apply line changes to the very same DTOs as the Portal's value changes.
    Set<Long> updating = new HashSet<>();
    for (ItemDTO row : changes.getUpdateItems()) {
      keys.put(row.getKey(), row);
      updating.add(row.getId());
    }
    changes.getDeleteItems().forEach(row -> keys.remove(row.getKey()));
    changes.getCreateItems().forEach(row -> keys.put(row.getKey(), row));

    if (comments == null) {
      // Without a snapshot, never infer deleted comments from other releases or commits.
      if (!changes.getCreateItems().isEmpty()) {
        List<ItemDTO> rows = new ArrayList<>(existing);
        rows.addAll(keys.values());
        // Recreated keys have id zero and take precedence over rows shifted into their slot.
        rows.sort(Comparator.comparingInt(ItemDTO::getLineNum).thenComparingLong(ItemDTO::getId));
        int lastLine = 0;
        for (ItemDTO row : rows) {
          lastLine = Math.max(lastLine + 1, row.getLineNum());
          move(row, lastLine, changes, updating);
        }
      }
      return;
    }

    Map<String, String> published = GSON.fromJson(configurations, GsonType.CONFIG);
    if (!keys.keySet().equals(published.keySet())) {
      throw new BadRequestException("The namespace has changed. Refresh before reverting.");
    }
    var orderedKeys = published.keySet().iterator();
    int total = published.size() + comments.size();
    for (int line = 1; line <= total; line++) {
      String text = comments.get(line);
      if (text != null) {
        restoreComment(namespaceId, line, text, existing, changes);
      } else {
        if (!orderedKeys.hasNext()) {
          throw new BadRequestException("Invalid comment positions in release history");
        }
        move(keys.get(orderedKeys.next()), line, changes, updating);
      }
    }
    existing.forEach(changes::addDeleteItem);
  }

  private static void restoreComment(long namespaceId, int line, String text,
      Deque<ItemDTO> existing, ItemChangeSets changes) {
    ItemDTO row = existing.poll();
    if (row == null) {
      row = new ItemDTO("", "", text, line);
      row.setNamespaceId(namespaceId);
      changes.addCreateItem(row);
    } else if (row.getLineNum() != line || !text.equals(row.getComment())) {
      row.setLineNum(line);
      row.setComment(text);
      changes.addUpdateItem(row);
    }
  }

  private static void move(ItemDTO row, int line, ItemChangeSets changes, Set<Long> updating) {
    if (row.getLineNum() != line) {
      row.setLineNum(line);
      if (row.getId() != 0 && !updating.contains(row.getId())) {
        changes.addUpdateItem(row);
      }
    }
  }
}
