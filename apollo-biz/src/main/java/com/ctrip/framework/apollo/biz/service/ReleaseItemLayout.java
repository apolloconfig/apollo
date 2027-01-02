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
import com.google.common.collect.Iterables;
import com.google.gson.Gson;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/** Keeps standalone comments and blank rows separate from the published key/value map. */
record ReleaseItemLayout(Map<Integer, String> comments, Map<Integer, String> repeatedKeys) {
  private static final Gson GSON = new Gson();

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

  static ReleaseItemLayout capture(List<Item> items) {
    Set<String> keys = new HashSet<>();
    Map<Integer, String> comments = new LinkedHashMap<>();
    Map<Integer, String> repeatedKeys = new LinkedHashMap<>();
    int line = 0;
    for (Item item : items) {
      line++;
      if (StringUtils.isEmpty(item.getKey())) {
        // Retain the existing offsets relative to the deduplicated release map.
        comments.put(line - repeatedKeys.size(), Objects.toString(item.getComment(), ""));
      } else if (!keys.add(item.getKey())) {
        // Only repeated keys need a separate physical position. Never snapshot their values.
        repeatedKeys.put(line, item.getKey());
      }
    }
    return new ReleaseItemLayout(comments, repeatedKeys);
  }

  private record Row(String key, String comment) {}

  boolean matches(List<Item> items, Set<String> publishedKeys) {
    ReleaseItemLayout current = capture(items);
    if (!comments.equals(current.comments)) {
      return false;
    }
    if (repeatedKeys.equals(current.repeatedKeys)) {
      return true;
    }

    // Some occurrences may have disappeared or been added since publication.
    Map<String, Integer> counts = new HashMap<>();
    for (Item item : items) {
      if (!StringUtils.isEmpty(item.getKey())) {
        counts.merge(item.getKey(), 1, Integer::sum);
      }
    }
    List<Row> expected = rowsFor(publishedKeys, counts);
    if (expected.size() != items.size()) {
      return false;
    }
    for (int i = 0; i < items.size(); i++) {
      if (!Objects.equals(expected.get(i).key(), items.get(i).getKey())) {
        return false;
      }
    }
    return true;
  }

  private List<Row> rowsFor(Set<String> publishedKeys, Map<String, Integer> remaining) {
    Map<String, Integer> lastOccurrence = new HashMap<>();
    repeatedKeys.forEach((line, key) -> lastOccurrence.merge(key, line, Math::max));
    List<Row> result = new ArrayList<>();
    var orderedKeys = publishedKeys.iterator();
    int logicalLine = 0;
    int total = publishedKeys.size() + comments.size() + repeatedKeys.size();
    for (int line = 1; line <= total; line++) {
      String key = repeatedKeys.get(line);
      if (key == null) {
        String text = comments.get(++logicalLine);
        if (text != null) {
          result.add(new Row("", text));
          continue;
        }
        if (!orderedKeys.hasNext()) {
          throw new BadRequestException("Invalid comment positions in release history");
        }
        key = orderedKeys.next();
      }

      // Skip missing occurrences. Keep extra draft rows at the final slot for that key.
      int available = remaining.getOrDefault(key, 0);
      int count =
          line < lastOccurrence.getOrDefault(key, line) ? Math.min(available, 1) : available;
      for (int i = 0; i < count; i++) {
        result.add(new Row(key, null));
      }
      remaining.put(key, available - count);
    }
    return result;
  }

  static void restore(long namespaceId, List<Item> current, String configurations,
      ReleaseItemLayout layout, ItemChangeSets changes) {
    // Match edits by row ID so a repeated key never overwrites another editor row.
    Map<Long, ItemDTO> updates = new HashMap<>();
    changes.getUpdateItems().forEach(row -> updates.put(row.getId(), row));
    Set<Long> deleted = new HashSet<>();
    changes.getDeleteItems().forEach(row -> deleted.add(row.getId()));

    Map<String, String> published = GSON.fromJson(configurations, GsonType.CONFIG);
    // Older Portals send one ID per key. Resolve those IDs against the locked rows so we
    // only expand deletions for draft-only keys the editor actually requested to remove.
    Set<String> removedKeys = new HashSet<>();
    for (Item row : current) {
      if (deleted.contains(row.getId()) && !StringUtils.isEmpty(row.getKey())
          && !published.containsKey(row.getKey())) {
        removedKeys.add(row.getKey());
      }
    }

    Map<String, Deque<ItemDTO>> keys = new LinkedHashMap<>();
    Deque<ItemDTO> existing = new ArrayDeque<>();
    for (ItemDTO row : BeanUtils.batchTransform(ItemDTO.class, current)) {
      if (deleted.contains(row.getId())) {
        continue;
      }
      if (StringUtils.isEmpty(row.getKey())) {
        existing.add(row);
      } else if (removedKeys.contains(row.getKey())) {
        changes.addDeleteItem(row);
      } else {
        keys.computeIfAbsent(row.getKey(), key -> new ArrayDeque<>())
            .add(updates.getOrDefault(row.getId(), row));
      }
    }
    for (ItemDTO row : changes.getCreateItems()) {
      keys.computeIfAbsent(row.getKey(), key -> new ArrayDeque<>()).add(row);
    }

    if (!keys.keySet().equals(published.keySet())) {
      throw new BadRequestException("The namespace has changed. Refresh before reverting.");
    }
    if (layout == null) {
      restoreLegacyOrder(published.keySet(), keys, existing, changes, updates.keySet());
      return;
    }
    Map<String, Integer> counts = new HashMap<>();
    keys.forEach((key, rows) -> counts.put(key, rows.size()));
    int line = 0;
    for (Row row : layout.rowsFor(published.keySet(), counts)) {
      line++;
      if (row.comment() != null) {
        restoreComment(namespaceId, line, row.comment(), existing, changes);
      } else {
        move(keys.get(row.key()).removeFirst(), line, changes, updates.keySet());
      }
    }
    existing.forEach(changes::addDeleteItem);
  }

  private static void restoreLegacyOrder(Set<String> published, Map<String, Deque<ItemDTO>> keys,
      Deque<ItemDTO> comments, ItemChangeSets changes, Set<Long> updating) {
    // Legacy releases have key order but no comment history. Keep the current comment slots.
    List<ItemDTO> rows = new ArrayList<>(comments);
    keys.values().forEach(rows::addAll);
    rows.sort(Comparator.comparingInt(ItemDTO::getLineNum).thenComparingLong(ItemDTO::getId));
    List<Integer> slots = new ArrayList<>();
    List<ItemDTO> ordered = new ArrayList<>();
    Set<String> current = new LinkedHashSet<>();
    int line = 0;
    for (ItemDTO row : rows) {
      // Recreated keys have id zero and take precedence on collisions.
      line = Math.max(line + 1, row.getLineNum());
      if (StringUtils.isEmpty(row.getKey())) {
        move(row, line, changes, updating);
      } else {
        slots.add(line);
        ordered.add(row);
        current.add(row.getKey());
      }
    }
    if (!Iterables.elementsEqual(current, published)) {
      ordered.clear();
      published.forEach(key -> ordered.addAll(keys.get(key)));
    }
    for (int i = 0; i < slots.size(); i++) {
      move(ordered.get(i), slots.get(i), changes, updating);
    }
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
