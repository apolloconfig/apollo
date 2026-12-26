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

import com.ctrip.framework.apollo.biz.entity.Release;
import jakarta.persistence.LockModeType;

import java.util.Collection;
import java.util.List;
import java.util.Set;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * @author Jason Song(song_s@ctrip.com)
 */
public interface ReleaseRepository extends JpaRepository<Release, Long> {

  Release findFirstByAppIdAndClusterNameAndNamespaceNameAndIsAbandonedFalseOrderByIdDesc(
      @Param("appId") String appId, @Param("clusterName") String clusterName,
      @Param("namespaceName") String namespaceName);

  @Lock(LockModeType.PESSIMISTIC_READ)
  Release findFirstLockedByAppIdAndClusterNameAndNamespaceNameAndIsAbandonedFalseOrderByIdDesc(
      String appId, String clusterName, String namespaceName);

  Release findByIdAndIsAbandonedFalse(long id);

  Release findByReleaseKey(String releaseKey);

  List<Release> findByAppIdAndClusterNameAndNamespaceNameOrderByIdDesc(String appId,
      String clusterName, String namespaceName, Pageable page);

  List<Release> findByAppIdAndClusterNameAndNamespaceNameAndIsAbandonedFalseOrderByIdDesc(
      String appId, String clusterName, String namespaceName, Pageable page);

  List<Release> findByAppIdAndClusterNameAndNamespaceNameAndIsAbandonedFalseAndIdBetweenOrderByIdDesc(
      String appId, String clusterName, String namespaceName, long fromId, long toId);

  List<Release> findByReleaseKeyIn(Set<String> releaseKeys);

  List<Release> findByIdIn(Set<Long> releaseIds);

  @Modifying
  @Query("update Release set isDeleted = true, "
      + "deletedAt = :#{T(java.lang.System).currentTimeMillis()}, "
      + "dataChangeLastModifiedBy = ?4 where appId=?1 and clusterName=?2 "
      + "and namespaceName = ?3 and isDeleted = false")
  int batchDelete(String appId, String clusterName, String namespaceName, String operator);

  @Modifying
  @Query(value = "DELETE FROM `Release` WHERE `Id` IN (:ids) "
      + "AND NOT EXISTS (SELECT 1 FROM `ReleaseHistory` h "
      + "WHERE h.`ReleaseId` = `Release`.`Id`) "
      + "AND NOT EXISTS (SELECT 1 FROM `ReleaseHistory` h "
      + "WHERE h.`PreviousReleaseId` = `Release`.`Id`) "
      + "AND NOT EXISTS (SELECT 1 FROM `GrayReleaseRule` g "
      + "WHERE g.`IsDeleted` = false AND g.`BranchStatus` = 1 "
      + "AND g.`ReleaseId` = `Release`.`Id`)", nativeQuery = true)
  int deletePhysicallyIfUnreferencedByIdIn(@Param("ids") Collection<Long> ids);

  // For release history conversion program, need to delete after conversion it done
  List<Release> findByAppIdAndClusterNameAndNamespaceNameOrderByIdAsc(String appId,
      String clusterName, String namespaceName);
}
