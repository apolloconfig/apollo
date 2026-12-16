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


import com.ctrip.framework.apollo.biz.entity.AccessKey;
import java.util.Date;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface AccessKeyRepository
    extends JpaRepository<AccessKey, Long>, AccessKeyRepositoryCustom {

  long countByAppId(String appId);

  AccessKey findOneByAppIdAndId(String appId, long id);

  List<AccessKey> findByAppId(String appId);

  List<AccessKey> findByAppIdIgnoreCase(String appId);

  List<AccessKey> findFirst500ByDataChangeLastModifiedTimeGreaterThanOrderByDataChangeLastModifiedTimeAsc(
      Date date);

  List<AccessKey> findFirst500ByDataChangeLastModifiedTimeGreaterThanEqualAndDataChangeLastModifiedTimeLessThanOrderByDataChangeLastModifiedTimeAsc(
      Date start, Date end);

  @Query("SELECT a FROM AccessKey a " + "WHERE a.dataChangeLastModifiedTime >= :startTime "
      + "  AND a.dataChangeLastModifiedTime < :endTime "
      + "  AND (a.dataChangeLastModifiedTime > :startTime OR a.id > :startId) "
      + "ORDER BY a.dataChangeLastModifiedTime ASC, a.id ASC")
  List<AccessKey> findPageByDataChangeLastModifiedTimeRange(@Param("startTime") Date startTime,
      @Param("startId") long startId, @Param("endTime") Date endTime, Pageable pageable);

  List<AccessKey> findByDataChangeLastModifiedTime(Date date);
}
