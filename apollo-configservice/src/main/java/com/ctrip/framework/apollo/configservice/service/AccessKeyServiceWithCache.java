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
package com.ctrip.framework.apollo.configservice.service;

import com.ctrip.framework.apollo.biz.config.BizConfig;
import com.ctrip.framework.apollo.biz.entity.AccessKey;
import com.ctrip.framework.apollo.biz.repository.AccessKeyRepository;
import com.ctrip.framework.apollo.common.constants.AccessKeyMode;
import com.ctrip.framework.apollo.core.utils.ApolloThreadFactory;
import com.ctrip.framework.apollo.tracer.Tracer;
import com.ctrip.framework.apollo.tracer.spi.Transaction;
import com.google.common.collect.ListMultimap;
import com.google.common.collect.Lists;
import com.google.common.collect.Maps;
import com.google.common.collect.MultimapBuilder.ListMultimapBuilder;
import com.google.common.collect.Multimaps;
import com.google.common.collect.Sets;
import com.google.common.collect.Sets.SetView;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.ApplicationEventPublisherAware;
import org.springframework.util.CollectionUtils;

/**
 * @author nisiyong
 */
@Service
public class AccessKeyServiceWithCache
    implements InitializingBean, DisposableBean, ApplicationEventPublisherAware {

  /** Evict cached configuration before requests can observe the loss of an access key. */
  public record KeyDeleted(String appId) {}

  private ApplicationEventPublisher events;

  @Override
  public void setApplicationEventPublisher(ApplicationEventPublisher events) {
    this.events = events;
  }

  private static Logger logger = LoggerFactory.getLogger(AccessKeyServiceWithCache.class);
  private static final int ACCESS_KEY_SCAN_PAGE_SIZE = 500;

  private final AccessKeyRepository accessKeyRepository;
  private final BizConfig bizConfig;

  private int scanInterval;
  private TimeUnit scanIntervalTimeUnit;
  private int rebuildInterval;
  private TimeUnit rebuildIntervalTimeUnit;
  private ScheduledExecutorService scheduledExecutorService;
  private Date lastTimeScanned;

  private ListMultimap<String, AccessKey> accessKeyCache;
  private ConcurrentMap<Long, AccessKey> accessKeyIdCache;

  public AccessKeyServiceWithCache(final AccessKeyRepository accessKeyRepository,
      final BizConfig bizConfig) {
    this.accessKeyRepository = accessKeyRepository;
    this.bizConfig = bizConfig;

    initialize();
  }

  private void initialize() {
    scheduledExecutorService = new ScheduledThreadPoolExecutor(1,
        ApolloThreadFactory.create("AccessKeyServiceWithCache", true));
    lastTimeScanned = new Date(0L);

    ListMultimap<String, AccessKey> multimap =
        ListMultimapBuilder.treeKeys(String.CASE_INSENSITIVE_ORDER).arrayListValues().build();
    accessKeyCache = Multimaps.synchronizedListMultimap(multimap);
    accessKeyIdCache = Maps.newConcurrentMap();
  }

  public List<String> getAvailableSecrets(String appId) {
    return getSecrets(appId, key -> key.isEnabled() && key.getMode() == AccessKeyMode.FILTER);
  }

  public List<String> getObservableSecrets(String appId) {
    return getSecrets(appId, key -> key.isEnabled() && key.getMode() == AccessKeyMode.OBSERVER);
  }

  public List<String> getSecrets(String appId, Predicate<AccessKey> filter) {
    List<AccessKey> snapshot;
    // Guava synchronized multimap requires locking the wrapper while copying the live view.
    synchronized (accessKeyCache) {
      List<AccessKey> accessKeys = accessKeyCache.get(appId);
      if (CollectionUtils.isEmpty(accessKeys)) {
        return Collections.emptyList();
      }
      snapshot = List.copyOf(accessKeys);
    }

    return snapshot.stream().filter(filter).map(AccessKey::getSecret).collect(Collectors.toList());
  }

  @Override
  public void afterPropertiesSet() throws Exception {
    populateDataBaseInterval();
    scanNewAndUpdatedAccessKeys(); // block the startup process until load finished

    scheduledExecutorService.scheduleWithFixedDelay(this::scanNewAndUpdatedAccessKeys, scanInterval,
        scanInterval, scanIntervalTimeUnit);

    scheduledExecutorService.scheduleAtFixedRate(this::rebuildAccessKeyCache, rebuildInterval,
        rebuildInterval, rebuildIntervalTimeUnit);
  }

  @Override
  public void destroy() {
    if (scheduledExecutorService != null) {
      scheduledExecutorService.shutdownNow();
    }
  }

  private void scanNewAndUpdatedAccessKeys() {
    Transaction transaction =
        Tracer.newTransaction("Apollo.AccessKeyServiceWithCache", "scanNewAndUpdatedAccessKeys");
    try {
      loadNewAndUpdatedAccessKeys();
      transaction.setStatus(Transaction.SUCCESS);
    } catch (Throwable ex) {
      transaction.setStatus(ex);
      logger.error("Load new/updated app access keys failed", ex);
    } finally {
      transaction.complete();
    }
  }

  private void rebuildAccessKeyCache() {
    Transaction transaction =
        Tracer.newTransaction("Apollo.AccessKeyServiceWithCache", "rebuildCache");
    try {
      deleteAccessKeyCache();
      transaction.setStatus(Transaction.SUCCESS);
    } catch (Throwable ex) {
      transaction.setStatus(ex);
      logger.error("Rebuild cache failed", ex);
    } finally {
      transaction.complete();
    }
  }

  private void loadNewAndUpdatedAccessKeys() {
    boolean hasMore = true;
    Date currentTime = new Date();
    Date scanStartTime = lastTimeScanned.equals(new Date(0L)) ? lastTimeScanned
        : new Date(lastTimeScanned.getTime() - 1000);
    Date cursorTime = scanStartTime;
    long cursorId = -1L;

    while (hasMore && !Thread.currentThread().isInterrupted()) {
      List<AccessKey> accessKeys = accessKeyRepository.findPageByDataChangeLastModifiedTimeRange(
          cursorTime, cursorId, currentTime, PageRequest.of(0, ACCESS_KEY_SCAN_PAGE_SIZE));

      int scanned = accessKeys.size();
      mergeAccessKeys(accessKeys);
      if (scanned > 0) {
        logger.info("Loaded {} new/updated Accesskey from startTime {} after id {}", scanned,
            cursorTime, cursorId);
      }

      hasMore = scanned == ACCESS_KEY_SCAN_PAGE_SIZE;
      if (hasMore) {
        AccessKey last = accessKeys.get(scanned - 1);
        // Preserve the entity's exact Timestamp/Date (including sub-millisecond precision).
        cursorTime = last.getDataChangeLastModifiedTime();
        cursorId = last.getId();
      } else {
        if (!accessKeyIdCache.isEmpty()) {
          List<Long> deletedIds = accessKeyRepository
              .findDeletedIdsByDataChangeLastModifiedTimeRange(scanStartTime, currentTime);
          if (!CollectionUtils.isEmpty(deletedIds)) {
            handleDeletedAccessKeys(Sets.newHashSet(deletedIds));
          }
        }
        lastTimeScanned = currentTime;
      }
    }
  }

  private void mergeAccessKeys(List<AccessKey> accessKeys) {
    for (AccessKey accessKey : accessKeys) {
      AccessKey thatInCache = accessKeyIdCache.get(accessKey.getId());

      accessKeyIdCache.put(accessKey.getId(), accessKey);
      // Readers snapshot under this same lock; replace old+new as one mutation
      // so they never see both keys (or a gap) for the same id.
      boolean replaced = false;
      synchronized (accessKeyCache) {
        if (thatInCache != null && accessKey.getDataChangeLastModifiedTime()
            .compareTo(thatInCache.getDataChangeLastModifiedTime()) >= 0) {
          accessKeyCache.remove(accessKey.getAppId(), thatInCache);
          replaced = true;
        }
        accessKeyCache.put(accessKey.getAppId(), accessKey);
      }
      if (replaced) {
        logger.info("Found Accesskey changes, old: {}, new: {}", thatInCache, accessKey);
      }
    }
  }

  private void deleteAccessKeyCache() {
    List<Long> ids = Lists.newArrayList(accessKeyIdCache.keySet());
    if (CollectionUtils.isEmpty(ids)) {
      return;
    }

    List<List<Long>> partitionIds = Lists.partition(ids, 500);
    for (List<Long> toRebuildIds : partitionIds) {
      Iterable<AccessKey> accessKeys = accessKeyRepository.findAllById(toRebuildIds);

      Set<Long> foundIds = Sets.newHashSet();
      for (AccessKey accessKey : accessKeys) {
        foundIds.add(accessKey.getId());
      }

      // handle deleted
      SetView<Long> deletedIds = Sets.difference(Sets.newHashSet(toRebuildIds), foundIds);
      handleDeletedAccessKeys(deletedIds);
    }
  }

  private void handleDeletedAccessKeys(Set<Long> deletedIds) {
    if (CollectionUtils.isEmpty(deletedIds)) {
      return;
    }
    for (Long deletedId : deletedIds) {
      AccessKey deleted = accessKeyIdCache.get(deletedId);
      if (deleted == null) {
        continue;
      }

      // Synchronous listeners run before removal. On failure keep the key and retry later.
      if (events != null) {
        events.publishEvent(new KeyDeleted(deleted.getAppId()));
      }
      accessKeyCache.remove(deleted.getAppId(), deleted);
      accessKeyIdCache.remove(deletedId);
      logger.info("Found AccessKey deleted, {}", deleted);
    }
  }

  private void populateDataBaseInterval() {
    scanInterval = bizConfig.accessKeyCacheScanInterval();
    scanIntervalTimeUnit = bizConfig.accessKeyCacheScanIntervalTimeUnit();
    rebuildInterval = bizConfig.accessKeyCacheRebuildInterval();
    rebuildIntervalTimeUnit = bizConfig.accessKeyCacheRebuildIntervalTimeUnit();
  }
}
