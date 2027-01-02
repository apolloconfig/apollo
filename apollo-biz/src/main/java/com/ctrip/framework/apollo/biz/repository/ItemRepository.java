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
package com.ctrip.framework.apollo.biz.repository;

import com.ctrip.framework.apollo.biz.entity.Item;

import com.ctrip.framework.apollo.common.dto.ItemInfoDTO;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.repository.query.Param;

import java.util.Date;
import java.util.List;

public interface ItemRepository extends JpaRepository<Item, Long> {

  Item findByNamespaceIdAndKey(Long namespaceId, String key);

  List<Item> findByNamespaceIdOrderByLineNumAsc(Long namespaceId);

  List<Item> findByNamespaceId(Long namespaceId);

  List<Item> findByNamespaceIdAndDataChangeLastModifiedTimeGreaterThan(Long namespaceId, Date date);

  Page<Item> findByKey(String key, Pageable pageable);

  Page<Item> findByNamespaceId(Long namespaceId, Pageable pageable);

  Item findFirst1ByNamespaceIdOrderByLineNumDesc(Long namespaceId);

  // Read the current line number even if validation opened a snapshot before the namespace lock.
  @Query(value = "SELECT `LineNum` FROM `Item` WHERE `NamespaceId` = ?1 AND `IsDeleted` = false "
      + "ORDER BY `LineNum` DESC LIMIT 1 FOR UPDATE", nativeQuery = true)
  Integer findLastLineForUpdate(long namespaceId);

  @Query("SELECT new com.ctrip.framework.apollo.common.dto.ItemInfoDTO(n.appId, n.clusterName, n.namespaceName, i.key, i.value) "
      + "FROM Item i RIGHT JOIN Namespace n ON i.namespaceId = n.id "
      + "WHERE i.key LIKE %:key% AND i.value LIKE %:value% AND i.isDeleted = false")
  Page<ItemInfoDTO> findItemsByKeyAndValueLike(@Param("key") String key,
      @Param("value") String value, Pageable pageable);

  @Query("SELECT new com.ctrip.framework.apollo.common.dto.ItemInfoDTO(n.appId, n.clusterName, n.namespaceName, i.key, i.value) "
      + "FROM Item i RIGHT JOIN Namespace n ON i.namespaceId = n.id "
      + "WHERE i.key LIKE %:key% AND i.isDeleted = false")
  Page<ItemInfoDTO> findItemsByKeyLike(@Param("key") String key, Pageable pageable);

  @Query("SELECT new com.ctrip.framework.apollo.common.dto.ItemInfoDTO(n.appId, n.clusterName, n.namespaceName, i.key, i.value) "
      + "FROM Item i RIGHT JOIN Namespace n ON i.namespaceId = n.id "
      + "WHERE i.value LIKE %:value% AND i.isDeleted = false")
  Page<ItemInfoDTO> findItemsByValueLike(@Param("value") String value, Pageable pageable);

  @Modifying
  @Query("update Item set isDeleted = true, "
      + "deletedAt = :#{T(java.lang.System).currentTimeMillis()}, "
      + "dataChangeLastModifiedBy = ?2 where namespaceId = ?1 and isDeleted = false")
  int deleteByNamespaceId(long namespaceId, String operator);

  @Query("select count(*) from Item where namespaceId = :namespaceId and key <>''")
  int countByNamespaceIdAndFilterKeyEmpty(@Param("namespaceId") long namespaceId);

}
