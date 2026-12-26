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

import com.ctrip.framework.apollo.biz.entity.Namespace;

import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Set;

public interface NamespaceRepository extends JpaRepository<Namespace, Long> {

  List<Namespace> findByAppIdAndClusterNameOrderByIdAsc(String appId, String clusterName);

  Namespace findByAppIdAndClusterNameAndNamespaceName(String appId, String clusterName,
      String namespaceName);

  @Lock(LockModeType.PESSIMISTIC_WRITE)
  Namespace findLockedByAppIdAndClusterNameAndNamespaceName(String appId, String clusterName,
      String namespaceName);

  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("select n from Namespace n where exists (select r.id from Release r where r.id = ?1 "
      + "and r.appId = n.appId and r.clusterName = n.clusterName "
      + "and r.namespaceName = n.namespaceName)")
  Namespace findLockedByReleaseId(long releaseId);

  // Read only the routing key. Reading Release in the writer transaction would establish
  // a repeatable-read snapshot before it has locked both namespaces.
  @Transactional(propagation = Propagation.NOT_SUPPORTED)
  @Query("select new com.ctrip.framework.apollo.biz.entity.Namespace("
      + "r.appId, r.clusterName, r.namespaceName) from Release r where r.id = ?1")
  Namespace findReleaseNamespace(long releaseId);

  String PROPERTIES_CHILDREN =
      " from Namespace n join Cluster c on c.appId = n.appId and c.name = n.clusterName "
          + "join Cluster p on p.id = c.parentClusterId and p.appId = c.appId "
          + "join AppNamespace d on d.name = n.namespaceName "
          + "where n.appId = ?1 and p.name = ?2 and n.namespaceName = ?3 "
          + "and (d.appId = n.appId or d.isPublic = true) and lower(d.format) = 'properties'";

  // Hibernate locks only n in the join. Read the routing hints outside the writer so the
  // other tables cannot establish an InnoDB read view before the child lock is granted.
  @Transactional(propagation = Propagation.NOT_SUPPORTED)
  @Query("select distinct n.clusterName" + PROPERTIES_CHILDREN + " order by n.clusterName")
  List<String> findPropertiesChildClusterNames(String appId, String parentCluster,
      String namespaceName);

  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("select n" + PROPERTIES_CHILDREN)
  Namespace findLockedPropertiesChild(String appId, String parentCluster, String namespaceName);

  @Modifying
  @Query("update Namespace set isDeleted = true, "
      + "deletedAt = :#{T(java.lang.System).currentTimeMillis()}, "
      + "dataChangeLastModifiedBy = ?3 where appId=?1 and clusterName=?2 and isDeleted = false")
  int batchDelete(String appId, String clusterName, String operator);

  List<Namespace> findByAppIdAndNamespaceNameOrderByIdAsc(String appId, String namespaceName);

  List<Namespace> findByNamespaceName(String namespaceName, Pageable page);

  List<Namespace> findByIdIn(Set<Long> namespaceIds);

  int countByNamespaceNameAndAppIdNot(String namespaceName, String appId);

  int countByAppIdAndClusterName(String appId, String clusterName);

}
