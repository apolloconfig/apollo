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

import com.ctrip.framework.apollo.biz.entity.Audit;
import com.ctrip.framework.apollo.biz.entity.GrayReleaseRule;
import com.ctrip.framework.apollo.biz.entity.Item;
import com.ctrip.framework.apollo.biz.entity.Namespace;
import com.ctrip.framework.apollo.biz.entity.NamespaceLock;
import com.ctrip.framework.apollo.biz.entity.Release;
import com.ctrip.framework.apollo.biz.entity.ReleaseHistory;
import com.ctrip.framework.apollo.biz.repository.ReleaseRepository;
import com.ctrip.framework.apollo.biz.service.NamespaceService.ReleaseChild;
import com.ctrip.framework.apollo.biz.service.NamespaceService.ReleaseRoute;
import com.ctrip.framework.apollo.biz.utils.ReleaseKeyGenerator;
import com.ctrip.framework.apollo.common.constants.GsonType;
import com.ctrip.framework.apollo.common.constants.ReleaseOperation;
import com.ctrip.framework.apollo.common.constants.ReleaseOperationContext;
import com.ctrip.framework.apollo.common.dto.ItemChangeSets;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.common.exception.NotFoundException;
import com.ctrip.framework.apollo.common.utils.GrayReleaseRuleItemTransformer;
import com.google.common.base.Strings;
import com.google.common.collect.Lists;
import com.google.common.collect.Maps;
import com.google.common.collect.Sets;
import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;
import java.lang.reflect.Type;
import java.util.Collection;
import java.util.Collections;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Consumer;
import org.apache.commons.lang3.time.FastDateFormat;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.CollectionUtils;

/**
 * @author Jason Song(song_s@ctrip.com)
 */
@Service
public class ReleaseService {

  private static final FastDateFormat TIMESTAMP_FORMAT =
      FastDateFormat.getInstance("yyyyMMddHHmmss");
  private static final Gson GSON = new Gson();
  private static final Set<Integer> BRANCH_RELEASE_OPERATIONS = Sets.newHashSet(
      ReleaseOperation.GRAY_RELEASE, ReleaseOperation.MASTER_NORMAL_RELEASE_MERGE_TO_GRAY,
      ReleaseOperation.MATER_ROLLBACK_MERGE_TO_GRAY);
  private static final Pageable FIRST_ITEM = PageRequest.of(0, 1);
  private static final Type OPERATION_CONTEXT_TYPE_REFERENCE =
      new TypeToken<Map<String, Object>>() {}.getType();

  private final ReleaseRepository releaseRepository;
  private final ItemService itemService;
  private final AuditService auditService;
  private final NamespaceLockService namespaceLockService;
  private final NamespaceService namespaceService;
  private final NamespaceBranchService namespaceBranchService;
  private final ReleaseHistoryService releaseHistoryService;
  private final ItemSetService itemSetService;
  private final TransactionTemplate transactions;

  public ReleaseService(final ReleaseRepository releaseRepository, final ItemService itemService,
      final AuditService auditService, final NamespaceLockService namespaceLockService,
      final NamespaceService namespaceService, final NamespaceBranchService namespaceBranchService,
      final ReleaseHistoryService releaseHistoryService, final ItemSetService itemSetService,
      final TransactionTemplate transactions) {
    this.releaseRepository = releaseRepository;
    this.itemService = itemService;
    this.auditService = auditService;
    this.namespaceLockService = namespaceLockService;
    this.namespaceService = namespaceService;
    this.namespaceBranchService = namespaceBranchService;
    this.releaseHistoryService = releaseHistoryService;
    this.itemSetService = itemSetService;
    this.transactions = transactions;
  }

  public Release findOne(long releaseId) {
    return releaseRepository.findById(releaseId).orElse(null);
  }


  public Release findActiveOne(long releaseId) {
    return releaseRepository.findByIdAndIsAbandonedFalse(releaseId);
  }

  public List<Release> findByReleaseIds(Set<Long> releaseIds) {
    Iterable<Release> releases = releaseRepository.findAllById(releaseIds);
    if (releases == null) {
      return Collections.emptyList();
    }
    return Lists.newArrayList(releases);
  }

  public List<Release> findByReleaseKeys(Set<String> releaseKeys) {
    return releaseRepository.findByReleaseKeyIn(releaseKeys);
  }

  public Release findByReleaseKey(String releaseKey) {
    return releaseRepository.findByReleaseKey(releaseKey);
  }

  public Release findLatestActiveRelease(Namespace namespace) {
    return findLatestActiveRelease(namespace.getAppId(), namespace.getClusterName(),
        namespace.getNamespaceName());

  }

  public Release findLatestActiveRelease(String appId, String clusterName, String namespaceName) {
    return releaseRepository
        .findFirstByAppIdAndClusterNameAndNamespaceNameAndIsAbandonedFalseOrderByIdDesc(appId,
            clusterName, namespaceName);
  }

  public List<Release> findAllReleases(String appId, String clusterName, String namespaceName,
      Pageable page) {
    List<Release> releases =
        releaseRepository.findByAppIdAndClusterNameAndNamespaceNameOrderByIdDesc(appId, clusterName,
            namespaceName, page);
    if (releases == null) {
      return Collections.emptyList();
    }
    return releases;
  }

  public List<Release> findActiveReleases(String appId, String clusterName, String namespaceName,
      Pageable page) {
    List<Release> releases =
        releaseRepository.findByAppIdAndClusterNameAndNamespaceNameAndIsAbandonedFalseOrderByIdDesc(
            appId, clusterName, namespaceName, page);
    if (releases == null) {
      return Collections.emptyList();
    }
    return releases;
  }

  private List<Release> findActiveReleasesBetween(String appId, String clusterName,
      String namespaceName, long fromReleaseId, long toReleaseId) {
    List<Release> releases = releaseRepository
        .findByAppIdAndClusterNameAndNamespaceNameAndIsAbandonedFalseAndIdBetweenOrderByIdDesc(
            appId, clusterName, namespaceName, fromReleaseId, toReleaseId);
    if (releases == null) {
      return Collections.emptyList();
    }
    return releases;
  }

  @Transactional
  public Release mergeBranchChangeSetsAndRelease(Namespace namespace, String branchName,
      String releaseName, String releaseComment, boolean isEmergencyPublish,
      ItemChangeSets changeSets) {

    namespace = namespaceService.findOneForUpdate(namespace.getAppId(), namespace.getClusterName(),
        namespace.getNamespaceName());
    checkLock(namespace, isEmergencyPublish, changeSets.getDataChangeLastModifiedBy());

    itemSetService.updateSet(namespace, changeSets);

    Release branchRelease =
        findLatestActiveRelease(namespace.getAppId(), branchName, namespace.getNamespaceName());
    long branchReleaseId = branchRelease == null ? 0 : branchRelease.getId();

    Map<String, Object> operationContext = Maps.newLinkedHashMap();
    Map<String, String> operateNamespaceItems = getNamespaceItems(namespace, operationContext);
    operationContext.put(ReleaseOperationContext.SOURCE_BRANCH, branchName);
    operationContext.put(ReleaseOperationContext.BASE_RELEASE_ID, branchReleaseId);
    operationContext.put(ReleaseOperationContext.IS_EMERGENCY_PUBLISH, isEmergencyPublish);

    return masterRelease(namespace, releaseName, releaseComment, operateNamespaceItems,
        changeSets.getDataChangeLastModifiedBy(), ReleaseOperation.GRAY_RELEASE_MERGE_TO_MASTER,
        operationContext);

  }

  public Release publish(Namespace namespace, String releaseName, String releaseComment,
      String operator, boolean isEmergencyPublish) {
    return publishAndNotify(namespace, releaseName, releaseComment, operator, isEmergencyPublish,
        () -> {
        });
  }

  public Release publishAndNotify(Namespace namespace, String releaseName, String releaseComment,
      String operator, boolean isEmergencyPublish, Runnable notify) {
    ReleaseRoute route = namespaceService.releaseRoute(namespace);
    return transactions.execute(status -> {
      Release release =
          publish(namespace, releaseName, releaseComment, operator, isEmergencyPublish, route);
      notify.run();
      return release;
    });
  }

  private Release publish(Namespace namespace, String releaseName, String releaseComment,
      String operator, boolean isEmergencyPublish, ReleaseRoute route) {
    namespace = namespaceService.findOneForUpdate(namespace.getAppId(), namespace.getClusterName(),
        namespace.getNamespaceName());
    ReleaseChild childNamespace = namespaceService.findChildForRelease(namespace, route);
    checkLock(namespace, isEmergencyPublish, operator);

    Namespace parentNamespace = namespaceService.findParentNamespace(namespace);

    // branch release
    if (parentNamespace != null) {
      return publishBranchNamespace(parentNamespace, namespace, getNamespaceItems(namespace, null),
          releaseName, releaseComment, operator, isEmergencyPublish);
    }

    Release previousRelease = null;
    if (childNamespace != null) {
      previousRelease = findLatestActiveRelease(namespace);
    }

    // master release
    Map<String, Object> operationContext = Maps.newLinkedHashMap();
    Map<String, String> operateNamespaceItems = getNamespaceItems(namespace, operationContext);
    operationContext.put(ReleaseOperationContext.IS_EMERGENCY_PUBLISH, isEmergencyPublish);

    Release release = masterRelease(namespace, releaseName, releaseComment, operateNamespaceItems,
        operator, ReleaseOperation.NORMAL_RELEASE, operationContext);

    // merge to branch and auto release
    if (childNamespace != null) {
      mergeFromMasterAndPublishBranch(namespace, childNamespace, operateNamespaceItems, releaseName,
          releaseComment, operator, previousRelease, release, isEmergencyPublish);
    }

    return release;
  }

  private Release publishBranchNamespace(Namespace parentNamespace, Namespace childNamespace,
      Map<String, String> childNamespaceItems, String releaseName, String releaseComment,
      String operator, boolean isEmergencyPublish, Set<String> grayDelKeys) {
    Release parentLatestRelease = findLatestActiveRelease(parentNamespace);
    Map<String, String> parentConfigurations = parentLatestRelease != null
        ? GSON.fromJson(parentLatestRelease.getConfigurations(), GsonType.CONFIG)
        : new LinkedHashMap<>();
    long baseReleaseId = parentLatestRelease == null ? 0 : parentLatestRelease.getId();

    Map<String, String> configsToPublish =
        mergeConfiguration(parentConfigurations, childNamespaceItems);

    if (!(grayDelKeys == null || grayDelKeys.isEmpty())) {
      for (String key : grayDelKeys) {
        configsToPublish.remove(key);
      }
    }

    return branchRelease(parentNamespace, childNamespace, releaseName, releaseComment,
        configsToPublish, baseReleaseId, operator, ReleaseOperation.GRAY_RELEASE,
        isEmergencyPublish, childNamespaceItems.keySet(),
        new BranchBase(findLatestActiveRelease(childNamespace), false));

  }

  @Transactional
  public Release grayDeletionPublish(Namespace namespace, String releaseName, String releaseComment,
      String operator, boolean isEmergencyPublish, Set<String> grayDelKeys) {

    namespace = namespaceService.findOneForUpdate(namespace.getAppId(), namespace.getClusterName(),
        namespace.getNamespaceName());
    checkLock(namespace, isEmergencyPublish, operator);

    Map<String, String> operateNamespaceItems = getNamespaceItems(namespace, null);

    Namespace parentNamespace = namespaceService.findParentNamespace(namespace);

    // branch release
    if (parentNamespace != null) {
      return publishBranchNamespace(parentNamespace, namespace, operateNamespaceItems, releaseName,
          releaseComment, operator, isEmergencyPublish, grayDelKeys);
    }
    throw new NotFoundException("Parent namespace not found");
  }

  private void checkLock(Namespace namespace, boolean isEmergencyPublish, String operator) {
    if (!isEmergencyPublish) {
      NamespaceLock lock = namespaceLockService.findLock(namespace.getId());
      if (lock != null && lock.getDataChangeCreatedBy().equals(operator)) {
        throw new BadRequestException("Config can not be published by yourself.");
      }
    }
  }

  private void mergeFromMasterAndPublishBranch(Namespace parentNamespace, ReleaseChild child,
      Map<String, String> parentNamespaceItems, String releaseName, String releaseComment,
      String operator, Release masterPreviousRelease, Release parentRelease,
      boolean isEmergencyPublish) {
    Namespace childNamespace = child.namespace();
    BranchBase previous = readBranchBase(child);
    Map<String, String> childReleaseConfiguration = previous.configurations();
    Collection<String> branchReleaseKeys = getBranchReleaseKeys(previous);

    Map<String, String> parentNamespaceOldConfiguration = masterPreviousRelease == null ? null
        : GSON.fromJson(masterPreviousRelease.getConfigurations(), GsonType.CONFIG);

    Map<String, String> childNamespaceToPublishConfigs =
        calculateChildNamespaceToPublishConfiguration(parentNamespaceOldConfiguration,
            parentNamespaceItems, childReleaseConfiguration, branchReleaseKeys);

    // compare
    if (!childNamespaceToPublishConfigs.equals(childReleaseConfiguration)) {
      branchRelease(parentNamespace, childNamespace, releaseName, releaseComment,
          childNamespaceToPublishConfigs, parentRelease.getId(), operator,
          ReleaseOperation.MASTER_NORMAL_RELEASE_MERGE_TO_GRAY, isEmergencyPublish,
          branchReleaseKeys, previous);
    }

  }

  private record BranchBase(Release release, boolean currentRead) {
    long id() {
      return release == null ? 0 : release.getId();
    }

    Map<String, String> configurations() {
      return release == null ? Collections.emptyMap()
          : GSON.fromJson(release.getConfigurations(), GsonType.CONFIG);
    }
  }

  private BranchBase readBranchBase(ReleaseChild branch) {
    // Only a late or nested lock can follow an earlier snapshot. With a prelocked branch,
    // a locking read on an empty release range would needlessly lock the insertion gap.
    Namespace child = branch.namespace();
    if (!branch.requiresCurrentRead()) {
      return new BranchBase(findLatestActiveRelease(child), false);
    }
    Release latest = releaseRepository
        .findFirstLockedByAppIdAndClusterNameAndNamespaceNameAndIsAbandonedFalseOrderByIdDesc(
            child.getAppId(), child.getClusterName(), child.getNamespaceName());
    return new BranchBase(latest, true);
  }

  private Collection<String> getBranchReleaseKeys(BranchBase previous) {
    if (previous.release() == null) {
      return null;
    }

    ReleaseHistory history = previous.currentRead()
        ? releaseHistoryService.findLatestLockedBranchHistory(previous.id(),
            BRANCH_RELEASE_OPERATIONS)
        : releaseHistoryService.findByReleaseIdAndOperationInOrderByIdDesc(previous.id(),
            BRANCH_RELEASE_OPERATIONS, FIRST_ITEM).stream().findFirst().orElse(null);
    if (history == null) {
      return null;
    }

    String operationContextJson = history.getOperationContext();
    if (Strings.isNullOrEmpty(operationContextJson)
        || !operationContextJson.contains(ReleaseOperationContext.BRANCH_RELEASE_KEYS)) {
      return null;
    }

    Map<String, Object> operationContext =
        GSON.fromJson(operationContextJson, OPERATION_CONTEXT_TYPE_REFERENCE);

    if (operationContext == null) {
      return null;
    }

    return (Collection<String>) operationContext.get(ReleaseOperationContext.BRANCH_RELEASE_KEYS);
  }

  private Release publishBranchNamespace(Namespace parentNamespace, Namespace childNamespace,
      Map<String, String> childNamespaceItems, String releaseName, String releaseComment,
      String operator, boolean isEmergencyPublish) {
    return publishBranchNamespace(parentNamespace, childNamespace, childNamespaceItems, releaseName,
        releaseComment, operator, isEmergencyPublish, null);

  }

  private Release masterRelease(Namespace namespace, String releaseName, String releaseComment,
      Map<String, String> configurations, String operator, int releaseOperation,
      Map<String, Object> operationContext) {
    Release lastActiveRelease = findLatestActiveRelease(namespace);
    long previousReleaseId = lastActiveRelease == null ? 0 : lastActiveRelease.getId();
    Release release =
        createRelease(namespace, releaseName, releaseComment, configurations, operator);

    releaseHistoryService.createReleaseHistory(namespace.getAppId(), namespace.getClusterName(),
        namespace.getNamespaceName(), namespace.getClusterName(), release.getId(),
        previousReleaseId, releaseOperation, operationContext, operator);

    return release;
  }

  private Release branchRelease(Namespace parentNamespace, Namespace childNamespace,
      String releaseName, String releaseComment, Map<String, String> configurations,
      long baseReleaseId, String operator, int releaseOperation, boolean isEmergencyPublish,
      Collection<String> branchReleaseKeys, BranchBase previous) {

    Map<String, Object> releaseOperationContext = Maps.newLinkedHashMap();
    releaseOperationContext.put(ReleaseOperationContext.BASE_RELEASE_ID, baseReleaseId);
    releaseOperationContext.put(ReleaseOperationContext.IS_EMERGENCY_PUBLISH, isEmergencyPublish);
    releaseOperationContext.put(ReleaseOperationContext.BRANCH_RELEASE_KEYS, branchReleaseKeys);

    Release release =
        createRelease(childNamespace, releaseName, releaseComment, configurations, operator);

    // update gray release rules
    GrayReleaseRule grayReleaseRule =
        namespaceBranchService.updateRulesReleaseId(childNamespace.getAppId(),
            parentNamespace.getClusterName(), childNamespace.getNamespaceName(),
            childNamespace.getClusterName(), release.getId(), operator);

    if (grayReleaseRule != null) {
      releaseOperationContext.put(ReleaseOperationContext.RULES,
          GrayReleaseRuleItemTransformer.batchTransformFromJSON(grayReleaseRule.getRules()));
    }

    releaseHistoryService.createReleaseHistory(parentNamespace.getAppId(),
        parentNamespace.getClusterName(), parentNamespace.getNamespaceName(),
        childNamespace.getClusterName(), release.getId(), previous.id(), releaseOperation,
        releaseOperationContext, operator);

    return release;
  }

  private Map<String, String> mergeConfiguration(Map<String, String> baseConfigurations,
      Map<String, String> coverConfigurations) {
    int expectedSize = baseConfigurations.size() + coverConfigurations.size();
    Map<String, String> result = Maps.newLinkedHashMapWithExpectedSize(expectedSize);

    // copy base configuration
    result.putAll(baseConfigurations);

    // update and publish
    result.putAll(coverConfigurations);

    return result;
  }

  private Map<String, String> getNamespaceItems(Namespace namespace,
      Map<String, Object> operationContext) {
    List<Item> items = itemService.findItemsWithOrdered(namespace.getId());
    if (operationContext != null && namespaceService.isPropertiesNamespace(namespace)) {
      ReleaseItemLayout layout = ReleaseItemLayout.capture(items);
      operationContext.put(ReleaseOperationContext.COMMENT_LINES, layout.comments());
      if (!layout.repeatedKeys().isEmpty()) {
        operationContext.put(ReleaseOperationContext.REPEATED_KEY_LINES, layout.repeatedKeys());
      }
    }
    return ReleaseItemLayout.configurations(items);
  }

  private Release createRelease(Namespace namespace, String name, String comment,
      Map<String, String> configurations, String operator) {
    Release release = new Release();
    release.setReleaseKey(ReleaseKeyGenerator.generateReleaseKey(namespace));
    release.setDataChangeCreatedTime(new Date());
    release.setDataChangeCreatedBy(operator);
    release.setDataChangeLastModifiedBy(operator);
    release.setName(name);
    release.setComment(comment);
    release.setAppId(namespace.getAppId());
    release.setClusterName(namespace.getClusterName());
    release.setNamespaceName(namespace.getNamespaceName());
    release.setConfigurations(GSON.toJson(configurations));
    release = releaseRepository.save(release);

    namespaceLockService.unlock(namespace.getId());
    auditService.audit(Release.class.getSimpleName(), release.getId(), Audit.OP.INSERT,
        release.getDataChangeCreatedBy());

    return release;
  }

  @Transactional
  public void revertItems(String appId, String clusterName, String namespaceName,
      ItemChangeSets changes) {
    // The editor lock permits concurrent requests from the same user.
    Namespace namespace = namespaceService.findOneForUpdate(appId, clusterName, namespaceName);
    if (!namespaceService.isPropertiesNamespace(namespace)) {
      itemSetService.updateSet(namespace, changes);
      return;
    }

    Release active = findLatestActiveRelease(namespace);
    if (active == null || !Objects.equals(changes.getRevertToReleaseId(), active.getId())) {
      throw new BadRequestException("The active release has changed. Refresh before reverting.");
    }

    if (!namespaceService.isChildNamespace(namespace)) {
      ReleaseItemLayout layout = releaseHistoryService.findItemLayout(active.getId());
      ReleaseItemLayout.restore(namespace.getId(),
          itemService.findItemsWithOrdered(namespace.getId()), active.getConfigurations(), layout,
          changes);
    }
    itemSetService.updateSet(namespace, changes);
  }

  public void rollbackAndNotify(long releaseId, long toReleaseId, String operator,
      Consumer<Release> notify) {
    // Resolve the release key and candidate branches before opening the write transaction.
    // The HTTP path can return the lookup connection before acquiring the namespace locks.
    ReleaseRoute route = namespaceService.rollbackRoute(releaseId);
    transactions.executeWithoutResult(status -> {
      Release release = toReleaseId > -1 ? rollbackTo(releaseId, toReleaseId, operator, route)
          : rollback(releaseId, operator, route);
      notify.accept(release);
    });
  }

  public Release rollback(long releaseId, String operator) {
    ReleaseRoute route = namespaceService.rollbackRoute(releaseId);
    return transactions.execute(status -> rollback(releaseId, operator, route));
  }

  private Release rollback(long releaseId, String operator, ReleaseRoute route) {
    Namespace parent = namespaceService.lockForRollback(releaseId, route);
    ReleaseChild child = namespaceService.findChildForRelease(parent, route);
    Release release = findOne(releaseId);
    if (release == null) {
      throw NotFoundException.releaseNotFound(releaseId);
    }
    if (release.isAbandoned()) {
      throw new BadRequestException("release is not active");
    }

    String appId = release.getAppId();
    String clusterName = release.getClusterName();
    String namespaceName = release.getNamespaceName();

    PageRequest page = PageRequest.of(0, 2);
    List<Release> twoLatestActiveReleases =
        findActiveReleases(appId, clusterName, namespaceName, page);
    if (twoLatestActiveReleases == null || twoLatestActiveReleases.size() < 2) {
      throw new BadRequestException(
          "Can't rollback namespace(appId=%s, clusterName=%s, namespaceName=%s) because there is only one active release",
          appId, clusterName, namespaceName);
    }

    release.setAbandoned(true);
    release.setDataChangeLastModifiedBy(operator);

    releaseRepository.save(release);

    releaseHistoryService.createReleaseHistory(appId, clusterName, namespaceName, clusterName,
        twoLatestActiveReleases.get(1).getId(), release.getId(), ReleaseOperation.ROLLBACK, null,
        operator);

    // publish child namespace if namespace has child
    rollbackChildNamespace(parent, child, twoLatestActiveReleases, operator);

    return release;
  }

  public Release rollbackTo(long releaseId, long toReleaseId, String operator) {
    ReleaseRoute route = namespaceService.rollbackRoute(releaseId);
    return transactions.execute(status -> rollbackTo(releaseId, toReleaseId, operator, route));
  }

  private Release rollbackTo(long releaseId, long toReleaseId, String operator,
      ReleaseRoute route) {
    if (releaseId == toReleaseId) {
      throw new BadRequestException("current release equal to target release");
    }

    Namespace parent = namespaceService.lockForRollback(releaseId, route);
    ReleaseChild child = namespaceService.findChildForRelease(parent, route);
    Release release = findOne(releaseId);
    Release toRelease = findOne(toReleaseId);

    if (release == null) {
      throw NotFoundException.releaseNotFound(releaseId);
    }
    if (toRelease == null) {
      throw NotFoundException.releaseNotFound(toReleaseId);
    }
    if (release.isAbandoned() || toRelease.isAbandoned()) {
      throw new BadRequestException("release is not active");
    }

    String appId = release.getAppId();
    String clusterName = release.getClusterName();
    String namespaceName = release.getNamespaceName();

    // the target release must belong to the same namespace as the current release, otherwise its
    // configuration would be used to publish the current namespace (see rollbackChildNamespace)
    checkSameNamespace(release, toRelease);

    List<Release> releases =
        findActiveReleasesBetween(appId, clusterName, namespaceName, toReleaseId, releaseId);

    for (int i = 0; i < releases.size() - 1; i++) {
      releases.get(i).setAbandoned(true);
      releases.get(i).setDataChangeLastModifiedBy(operator);
    }

    releaseRepository.saveAll(releases);

    releaseHistoryService.createReleaseHistory(appId, clusterName, namespaceName, clusterName,
        toReleaseId, release.getId(), ReleaseOperation.ROLLBACK, null, operator);

    // publish child namespace if namespace has child
    rollbackChildNamespace(parent, child, Lists.newArrayList(release, toRelease), operator);

    return release;
  }

  /**
   * The rollback target must belong to the same app, cluster and namespace as the release being
   * rolled back. Otherwise a caller that is only authorized for one namespace could read another
   * namespace's configuration, because the target release's configuration is used to publish the
   * caller's own child namespace.
   */
  private void checkSameNamespace(Release release, Release toRelease) {
    if (!Objects.equals(release.getAppId(), toRelease.getAppId())
        || !Objects.equals(release.getClusterName(), toRelease.getClusterName())
        || !Objects.equals(release.getNamespaceName(), toRelease.getNamespaceName())) {
      throw new BadRequestException(
          "target release must belong to the same appId, clusterName and namespaceName as the current release");
    }
  }

  private void rollbackChildNamespace(Namespace parentNamespace, ReleaseChild child,
      List<Release> parentNamespaceTwoLatestActiveRelease, String operator) {
    if (parentNamespace == null || child == null) {
      return;
    }

    Namespace childNamespace = child.namespace();
    BranchBase previous = readBranchBase(child);
    Map<String, String> childReleaseConfiguration = previous.configurations();
    Collection<String> branchReleaseKeys = getBranchReleaseKeys(previous);

    Release abandonedRelease = parentNamespaceTwoLatestActiveRelease.get(0);
    Release parentNamespaceNewLatestRelease = parentNamespaceTwoLatestActiveRelease.get(1);

    Map<String, String> parentNamespaceAbandonedConfiguration =
        GSON.fromJson(abandonedRelease.getConfigurations(), GsonType.CONFIG);

    Map<String, String> parentNamespaceNewLatestConfiguration =
        GSON.fromJson(parentNamespaceNewLatestRelease.getConfigurations(), GsonType.CONFIG);

    Map<String, String> childNamespaceNewConfiguration =
        calculateChildNamespaceToPublishConfiguration(parentNamespaceAbandonedConfiguration,
            parentNamespaceNewLatestConfiguration, childReleaseConfiguration, branchReleaseKeys);

    // compare
    if (!childNamespaceNewConfiguration.equals(childReleaseConfiguration)) {
      branchRelease(parentNamespace, childNamespace,
          TIMESTAMP_FORMAT.format(new Date()) + "-master-rollback-merge-to-gray", "",
          childNamespaceNewConfiguration, parentNamespaceNewLatestRelease.getId(), operator,
          ReleaseOperation.MATER_ROLLBACK_MERGE_TO_GRAY, false, branchReleaseKeys, previous);
    }
  }

  private Map<String, String> calculateChildNamespaceToPublishConfiguration(
      Map<String, String> parentNamespaceOldConfiguration,
      Map<String, String> parentNamespaceNewConfiguration,
      Map<String, String> childNamespaceLatestActiveConfiguration,
      Collection<String> branchReleaseKeys) {
    // first. calculate child namespace modified configs

    Map<String, String> childNamespaceModifiedConfiguration =
        calculateBranchModifiedItemsAccordingToRelease(parentNamespaceOldConfiguration,
            childNamespaceLatestActiveConfiguration, branchReleaseKeys);

    // second. append child namespace modified configs to parent namespace new latest configuration
    return mergeConfiguration(parentNamespaceNewConfiguration, childNamespaceModifiedConfiguration);
  }

  private Map<String, String> calculateBranchModifiedItemsAccordingToRelease(
      Map<String, String> masterReleaseConfigs, Map<String, String> branchReleaseConfigs,
      Collection<String> branchReleaseKeys) {

    Map<String, String> modifiedConfigs = new LinkedHashMap<>();

    if (CollectionUtils.isEmpty(branchReleaseConfigs)) {
      return modifiedConfigs;
    }

    // new logic, retrieve modified configurations based on branch release keys
    if (branchReleaseKeys != null) {
      for (String branchReleaseKey : branchReleaseKeys) {
        if (branchReleaseConfigs.containsKey(branchReleaseKey)) {
          modifiedConfigs.put(branchReleaseKey, branchReleaseConfigs.get(branchReleaseKey));
        }
      }

      return modifiedConfigs;
    }

    // old logic, retrieve modified configurations by comparing branchReleaseConfigs with
    // masterReleaseConfigs
    if (CollectionUtils.isEmpty(masterReleaseConfigs)) {
      return branchReleaseConfigs;
    }

    for (Map.Entry<String, String> entry : branchReleaseConfigs.entrySet()) {

      if (!Objects.equals(entry.getValue(), masterReleaseConfigs.get(entry.getKey()))) {
        modifiedConfigs.put(entry.getKey(), entry.getValue());
      }
    }

    return modifiedConfigs;

  }

  @Transactional
  public int batchDelete(String appId, String clusterName, String namespaceName, String operator) {
    return releaseRepository.batchDelete(appId, clusterName, namespaceName, operator);
  }

}
