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
package com.ctrip.framework.apollo.configservice.service.config;

import java.util.concurrent.locks.ReentrantReadWriteLock;
import org.springframework.core.annotation.Order;
import org.springframework.context.event.EventListener;
import com.ctrip.framework.apollo.configservice.service.AccessKeyServiceWithCache.KeyDeleted;
import com.ctrip.framework.apollo.biz.grayReleaseRule.GrayReleaseRulesHolder;
import com.ctrip.framework.apollo.biz.config.BizConfig;
import com.google.common.base.Strings;
import com.google.common.cache.CacheBuilder;
import com.google.common.cache.CacheLoader;
import com.google.common.cache.LoadingCache;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.Lists;

import com.ctrip.framework.apollo.biz.entity.Release;
import com.ctrip.framework.apollo.biz.entity.ReleaseMessage;
import com.ctrip.framework.apollo.biz.message.Topics;
import com.ctrip.framework.apollo.biz.service.ReleaseMessageService;
import com.ctrip.framework.apollo.biz.service.ReleaseService;
import com.ctrip.framework.apollo.biz.utils.ReleaseMessageKeyGenerator;
import com.ctrip.framework.apollo.core.ConfigConsts;
import com.ctrip.framework.apollo.core.dto.ApolloNotificationMessages;
import com.ctrip.framework.apollo.tracer.Tracer;
import com.ctrip.framework.apollo.tracer.spi.Transaction;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.cache.GuavaCacheMetrics;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;

import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.List;
import java.util.concurrent.TimeUnit;

import jakarta.annotation.PostConstruct;
import org.springframework.util.CollectionUtils;

/**
 * config service with guava cache
 *
 * @author Jason Song(song_s@ctrip.com)
 */
public class ConfigServiceWithCache extends AbstractConfigService {
  private static final Logger logger = LoggerFactory.getLogger(ConfigServiceWithCache.class);
  private static final long DEFAULT_EXPIRED_AFTER_ACCESS_IN_MINUTES = 60;// 1 hour
  private static final String TRACER_EVENT_CACHE_INVALIDATE = "ConfigCache.Invalidate";
  private static final String TRACER_EVENT_CACHE_LOAD = "ConfigCache.LoadFromDB";
  private static final String TRACER_EVENT_CACHE_LOAD_ID = "ConfigCache.LoadFromDBById";
  private static final String TRACER_EVENT_CACHE_GET = "ConfigCache.Get";
  private static final String TRACER_EVENT_CACHE_GET_ID = "ConfigCache.GetById";
  private static final String TRACER_EVENT_CACHE_LOAD_RELEASE_KEY =
      "ConfigCache.LoadFromDBByReleaseKey";

  private final ReleaseService releaseService;
  private final ReleaseMessageService releaseMessageService;
  private final BizConfig bizConfig;
  private final MeterRegistry meterRegistry;

  // Wait for in-flight loads so an old result cannot repopulate a just-evicted cache.
  private final ReentrantReadWriteLock eviction = new ReentrantReadWriteLock();

  @EventListener
  @Order(0)
  public void onKeyDeleted(KeyDeleted event) {
    eviction.writeLock().lock();
    try {
      String prefix = event.appId() + ConfigConsts.CLUSTER_NAMESPACE_SEPARATOR;
      configCache.asMap().keySet()
          .removeIf(key -> key.regionMatches(true, 0, prefix, 0, prefix.length()));
      configIdCache.asMap().entrySet().removeIf(entry -> entry.getValue()
          .map(release -> event.appId().equalsIgnoreCase(release.getAppId())).orElse(false));
    } finally {
      eviction.writeLock().unlock();
    }
  }

  private LoadingCache<String, ConfigCacheEntry> configCache;

  private LoadingCache<Long, Optional<Release>> configIdCache;

  private LoadingCache<String, Optional<Long>> releaseKeyCache;

  private ConfigCacheEntry nullConfigCacheEntry;

  public ConfigServiceWithCache(final ReleaseService releaseService,
      final ReleaseMessageService releaseMessageService,
      final GrayReleaseRulesHolder grayReleaseRulesHolder, final BizConfig bizConfig,
      final MeterRegistry meterRegistry) {
    super(grayReleaseRulesHolder);
    this.releaseService = releaseService;
    this.releaseMessageService = releaseMessageService;
    this.bizConfig = bizConfig;
    this.meterRegistry = meterRegistry;
    nullConfigCacheEntry = new ConfigCacheEntry(ConfigConsts.NOTIFICATION_ID_PLACEHOLDER, null);
  }

  @PostConstruct
  void initialize() {
    buildConfigCache();
    buildConfigIdCache();
    buildReleaseKeyCache();
  }

  @Override
  protected Release findActiveOne(long id, ApolloNotificationMessages clientMessages) {
    eviction.readLock().lock();
    try {
      Tracer.logEvent(TRACER_EVENT_CACHE_GET_ID, String.valueOf(id));
      return configIdCache.getUnchecked(id).orElse(null);
    } finally {
      eviction.readLock().unlock();
    }
  }

  @Override
  protected Release findLatestActiveRelease(String appId, String clusterName, String namespaceName,
      ApolloNotificationMessages clientMessages) {
    eviction.readLock().lock();
    try {
      String messageKey = ReleaseMessageKeyGenerator.generate(appId, clusterName, namespaceName);
      String cacheKey = messageKey;

      if (bizConfig.isConfigServiceCacheKeyIgnoreCase()) {
        cacheKey = cacheKey.toLowerCase();
      }

      Tracer.logEvent(TRACER_EVENT_CACHE_GET, cacheKey);

      ConfigCacheEntry cacheEntry = configCache.getUnchecked(cacheKey);

      // cache is out-dated
      if (clientMessages != null && clientMessages.has(messageKey)
          && clientMessages.get(messageKey) > cacheEntry.getNotificationId()) {
        // invalidate the cache and try to load from db again
        invalidate(cacheKey);
        cacheEntry = configCache.getUnchecked(cacheKey);
      }

      return cacheEntry.getRelease();
    } finally {
      eviction.readLock().unlock();
    }
  }

  private void invalidate(String key) {
    configCache.invalidate(key);
    Tracer.logEvent(TRACER_EVENT_CACHE_INVALIDATE, key);
  }

  @Override
  public void handleMessage(ReleaseMessage message, String channel) {
    logger.info("message received - channel: {}, message: {}", channel, message);
    if (!Topics.APOLLO_RELEASE_TOPIC.equals(channel)
        || Strings.isNullOrEmpty(message.getMessage())) {
      return;
    }
    String key = bizConfig.isConfigServiceCacheKeyIgnoreCase() ? message.getMessage().toLowerCase()
        : message.getMessage();
    eviction.readLock().lock();
    try {
      invalidate(key);
      // Only a removal needs the more expensive sweep of case variants on MySQL.
      if (configCache.getUnchecked(key).getRelease() == null) {
        configCache.asMap().keySet()
            .removeIf(other -> !key.equals(other) && key.equalsIgnoreCase(other));
      }
    } catch (RuntimeException ex) {
      logger.warn("Failed to refresh config cache for {}", key, ex);
    } finally {
      eviction.readLock().unlock();
    }
  }

  @Override
  public Map<String, Release> findReleasesByReleaseKeys(Set<String> releaseKeys) {
    eviction.readLock().lock();
    try {
      ImmutableMap<String, Optional<Long>> releaseKeyMap = releaseKeyCache.getAll(releaseKeys);
      if (CollectionUtils.isEmpty(releaseKeyMap)) {
        return Collections.emptyMap();
      }

      Map<String, Long> validReleaseKeyIdMap = new HashMap<>();
      for (Map.Entry<String, Optional<Long>> entry : releaseKeyMap.entrySet()) {
        entry.getValue().ifPresent(id -> validReleaseKeyIdMap.put(entry.getKey(), id));
      }
      if (validReleaseKeyIdMap.isEmpty()) {
        return Collections.emptyMap();
      }

      Map<Long, Optional<Release>> releasesMap =
          configIdCache.getAll(validReleaseKeyIdMap.values());
      if (CollectionUtils.isEmpty(releasesMap)) {
        return Collections.emptyMap();
      }

      Map<String, Release> releases = new HashMap<>();
      for (Map.Entry<String, Long> entry : validReleaseKeyIdMap.entrySet()) {
        Optional<Release> releaseOpt = releasesMap.get(entry.getValue());
        releaseOpt.ifPresent(release -> releases.put(entry.getKey(), release));
      }

      return releases.isEmpty() ? Collections.emptyMap() : ImmutableMap.copyOf(releases);
    } catch (Exception e) {
      Tracer.logError(e);
      logger.error("Failed to invoke findReleasesByReleaseKeys {}", releaseKeys, e);
      return null;
    } finally {
      eviction.readLock().unlock();
    }
  }

  private void buildConfigCache() {
    CacheBuilder configCacheBuilder = CacheBuilder.newBuilder()
        .expireAfterAccess(DEFAULT_EXPIRED_AFTER_ACCESS_IN_MINUTES, TimeUnit.MINUTES);
    if (bizConfig.isConfigServiceCacheStatsEnabled()) {
      configCacheBuilder.recordStats();
    }

    configCache = configCacheBuilder.build(new CacheLoader<String, ConfigCacheEntry>() {
      @Override
      public ConfigCacheEntry load(String key) throws Exception {
        List<String> namespaceInfo = ReleaseMessageKeyGenerator.messageToList(key);
        if (CollectionUtils.isEmpty(namespaceInfo)) {
          Tracer.logError(
              new IllegalArgumentException(String.format("Invalid cache load key %s", key)));
          return nullConfigCacheEntry;
        }

        Transaction transaction = Tracer.newTransaction(TRACER_EVENT_CACHE_LOAD, key);
        try {
          ReleaseMessage latestReleaseMessage =
              releaseMessageService.findLatestReleaseMessageForMessages(Lists.newArrayList(key));
          Release latestRelease = releaseService.findLatestActiveRelease(namespaceInfo.get(0),
              namespaceInfo.get(1), namespaceInfo.get(2));

          transaction.setStatus(Transaction.SUCCESS);

          long notificationId =
              latestReleaseMessage == null ? ConfigConsts.NOTIFICATION_ID_PLACEHOLDER
                  : latestReleaseMessage.getId();

          if (notificationId == ConfigConsts.NOTIFICATION_ID_PLACEHOLDER && latestRelease == null) {
            return nullConfigCacheEntry;
          }

          return new ConfigCacheEntry(notificationId, latestRelease);
        } catch (Throwable ex) {
          transaction.setStatus(ex);
          throw ex;
        } finally {
          transaction.complete();
        }
      }
    });

    if (bizConfig.isConfigServiceCacheStatsEnabled()) {
      GuavaCacheMetrics.monitor(meterRegistry, configCache, "config_cache");
    }

  }

  private void buildReleaseKeyCache() {
    CacheBuilder releaseKeyCacheBuilder = CacheBuilder.newBuilder()
        .expireAfterAccess(DEFAULT_EXPIRED_AFTER_ACCESS_IN_MINUTES, TimeUnit.MINUTES);
    if (bizConfig.isConfigServiceCacheStatsEnabled()) {
      releaseKeyCacheBuilder.recordStats();
    }
    releaseKeyCache = releaseKeyCacheBuilder.build(new CacheLoader<String, Optional<Long>>() {
      @Override
      public Optional<Long> load(String key) throws Exception {
        Transaction transaction =
            Tracer.newTransaction(TRACER_EVENT_CACHE_LOAD_RELEASE_KEY, String.valueOf(key));
        try {
          Release release = releaseService.findByReleaseKey(key);

          transaction.setStatus(Transaction.SUCCESS);
          if (release != null) {
            return Optional.ofNullable(release.getId());
          }
          return Optional.empty();
        } catch (Throwable ex) {
          transaction.setStatus(ex);
          throw ex;
        } finally {
          transaction.complete();
        }
      }
    });

    if (bizConfig.isConfigServiceCacheStatsEnabled()) {
      GuavaCacheMetrics.monitor(meterRegistry, releaseKeyCache, "releaseKey_cache");
    }
  }

  private void buildConfigIdCache() {
    CacheBuilder configIdCacheBuilder = CacheBuilder.newBuilder()
        .expireAfterAccess(DEFAULT_EXPIRED_AFTER_ACCESS_IN_MINUTES, TimeUnit.MINUTES);
    if (bizConfig.isConfigServiceCacheStatsEnabled()) {
      configIdCacheBuilder.recordStats();
    }
    configIdCache = configIdCacheBuilder.build(new CacheLoader<Long, Optional<Release>>() {
      @Override
      public Optional<Release> load(Long key) throws Exception {
        Transaction transaction =
            Tracer.newTransaction(TRACER_EVENT_CACHE_LOAD_ID, String.valueOf(key));
        try {
          Release release = releaseService.findActiveOne(key);

          transaction.setStatus(Transaction.SUCCESS);

          return Optional.ofNullable(release);
        } catch (Throwable ex) {
          transaction.setStatus(ex);
          throw ex;
        } finally {
          transaction.complete();
        }
      }
    });

    if (bizConfig.isConfigServiceCacheStatsEnabled()) {
      GuavaCacheMetrics.monitor(meterRegistry, configIdCache, "config_id_cache");
    }
  }

  private static class ConfigCacheEntry {
    private final long notificationId;
    private final Release release;

    public ConfigCacheEntry(long notificationId, Release release) {
      this.notificationId = notificationId;
      this.release = release;
    }

    public long getNotificationId() {
      return notificationId;
    }

    public Release getRelease() {
      return release;
    }
  }
}
