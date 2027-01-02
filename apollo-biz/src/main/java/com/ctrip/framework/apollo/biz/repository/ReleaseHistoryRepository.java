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

import com.ctrip.framework.apollo.biz.entity.ReleaseHistory;
import jakarta.persistence.LockModeType;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * @author Jason Song(song_s@ctrip.com)
 */
public interface ReleaseHistoryRepository extends JpaRepository<ReleaseHistory, Long> {
  Page<ReleaseHistory> findByAppIdAndClusterNameAndNamespaceNameOrderByIdDesc(String appId,
      String clusterName, String namespaceName, Pageable pageable);

  Page<ReleaseHistory> findByReleaseIdAndOperationOrderByIdDesc(long releaseId, int operation,
      Pageable pageable);

  Page<ReleaseHistory> findByPreviousReleaseIdAndOperationOrderByIdDesc(long previousReleaseId,
      int operation, Pageable pageable);

  Page<ReleaseHistory> findByReleaseIdAndOperationInOrderByIdDesc(long releaseId,
      Set<Integer> operations, Pageable pageable);

  @Lock(LockModeType.PESSIMISTIC_READ)
  ReleaseHistory findFirstLockedByReleaseIdAndOperationInOrderByIdDesc(long releaseId,
      Set<Integer> operations);

  @Modifying
  @Query("update ReleaseHistory set isDeleted = true, "
      + "deletedAt = :#{T(java.lang.System).currentTimeMillis()}, "
      + "dataChangeLastModifiedBy = ?4 where appId=?1 and clusterName=?2 "
      + "and namespaceName = ?3 and isDeleted = false")
  int batchDelete(String appId, String clusterName, String namespaceName, String operator);

  Page<ReleaseHistory> findByAppIdAndClusterNameAndNamespaceNameAndBranchNameOrderByIdDesc(
      String appId, String clusterName, String namespaceName, String branchName, Pageable pageable);

  @Query("select h from ReleaseHistory h where h.releaseId in :ids "
      + "or h.previousReleaseId in :ids order by h.id")
  List<ReleaseHistory> findReferencingReleases(@Param("ids") Collection<Long> ids, Pageable page);

  @Query("select min(ref.historyId) from ("
      + "select h.releaseId as releaseId, min(h.id) as historyId from ReleaseHistory h "
      + "where h.releaseId in :ids group by h.releaseId union all "
      + "select h.previousReleaseId as releaseId, min(h.id) as historyId from ReleaseHistory h "
      + "where h.previousReleaseId in :ids group by h.previousReleaseId"
      + ") ref group by ref.releaseId")
  Set<Long> findOldestReferenceIds(@Param("ids") Collection<Long> ids);

  @Lock(LockModeType.PESSIMISTIC_WRITE)
  List<ReleaseHistory> findFirst100ByAppIdAndClusterNameAndNamespaceNameAndBranchNameAndIdLessThanEqualOrderByIdAsc(
      String appId, String clusterName, String namespaceName, String branchName, long maxId);

  @Modifying
  @Query(value = "DELETE FROM `ReleaseHistory` WHERE `Id` IN (:ids)", nativeQuery = true)
  int deletePhysicallyByIdIn(@Param("ids") Collection<Long> ids);

}
