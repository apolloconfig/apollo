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

import com.ctrip.framework.apollo.biz.config.BizConfig;
import com.ctrip.framework.apollo.biz.entity.Audit;
import com.ctrip.framework.apollo.biz.entity.Cluster;
import com.ctrip.framework.apollo.biz.entity.Item;
import com.ctrip.framework.apollo.biz.entity.Namespace;
import com.ctrip.framework.apollo.biz.entity.Release;
import com.ctrip.framework.apollo.biz.message.MessageSender;
import com.ctrip.framework.apollo.biz.message.Topics;
import com.ctrip.framework.apollo.biz.repository.NamespaceRepository;
import com.ctrip.framework.apollo.biz.utils.ReleaseMessageKeyGenerator;
import com.ctrip.framework.apollo.common.constants.GsonType;
import com.ctrip.framework.apollo.common.constants.NamespaceBranchStatus;
import com.ctrip.framework.apollo.common.entity.AppNamespace;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.common.exception.NotFoundException;
import com.ctrip.framework.apollo.common.exception.ServiceException;
import com.ctrip.framework.apollo.common.utils.BeanUtils;
import com.ctrip.framework.apollo.core.ConfigConsts;
import com.ctrip.framework.apollo.core.enums.ConfigFileFormat;
import com.ctrip.framework.apollo.core.utils.StringUtils;
import com.google.common.collect.Iterables;
import com.google.common.collect.Maps;
import com.google.gson.Gson;
import org.springframework.context.annotation.Lazy;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.util.CollectionUtils;

import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

@Service
public class NamespaceService {

  private static final Gson GSON = new Gson();
  private static final TransactionSynchronization NAMESPACE_LOCK_HELD =
      new TransactionSynchronization() {};

  private final NamespaceRepository namespaceRepository;
  private final AuditService auditService;
  private final AppNamespaceService appNamespaceService;
  private final ItemService itemService;
  private final CommitService commitService;
  private final ReleaseService releaseService;
  private final ClusterService clusterService;
  private final NamespaceBranchService namespaceBranchService;
  private final ReleaseHistoryService releaseHistoryService;
  private final NamespaceLockService namespaceLockService;
  private final InstanceService instanceService;
  private final MessageSender messageSender;
  private final BizConfig bizConfig;

  public NamespaceService(final ReleaseHistoryService releaseHistoryService,
      final NamespaceRepository namespaceRepository, final AuditService auditService,
      final @Lazy AppNamespaceService appNamespaceService, final MessageSender messageSender,
      final @Lazy ItemService itemService, final CommitService commitService,
      final @Lazy ReleaseService releaseService, final @Lazy ClusterService clusterService,
      final @Lazy NamespaceBranchService namespaceBranchService,
      final NamespaceLockService namespaceLockService, final InstanceService instanceService,
      final BizConfig bizConfig) {
    this.releaseHistoryService = releaseHistoryService;
    this.namespaceRepository = namespaceRepository;
    this.auditService = auditService;
    this.appNamespaceService = appNamespaceService;
    this.messageSender = messageSender;
    this.itemService = itemService;
    this.commitService = commitService;
    this.releaseService = releaseService;
    this.clusterService = clusterService;
    this.namespaceBranchService = namespaceBranchService;
    this.namespaceLockService = namespaceLockService;
    this.instanceService = instanceService;
    this.bizConfig = bizConfig;
  }


  Namespace findOneForUpdate(String appId, String clusterName, String namespaceName) {
    Namespace namespace = namespaceRepository.findLockedByAppIdAndClusterNameAndNamespaceName(appId,
        clusterName, namespaceName);
    if (namespace == null) {
      throw NotFoundException.namespaceNotFound(appId, clusterName, namespaceName);
    }
    return rememberLock(namespace);
  }

  private Namespace rememberLock(Namespace namespace) {
    if (TransactionSynchronizationManager.isSynchronizationActive()) {
      TransactionSynchronizationManager.registerSynchronization(NAMESPACE_LOCK_HELD);
    }
    return namespace;
  }

  record ReleaseRoute(Namespace namespace, List<String> childClusters) {}

  private boolean holdsNamespaceLock() {
    return TransactionSynchronizationManager.isSynchronizationActive()
        && TransactionSynchronizationManager.getSynchronizations().contains(NAMESPACE_LOCK_HELD);
  }

  ReleaseRoute rollbackRoute(long releaseId) {
    // A nested operation must not suspend a lock holder to borrow a second connection.
    if (holdsNamespaceLock()) {
      return null;
    }
    Namespace key = namespaceRepository.findReleaseNamespace(releaseId);
    return key == null ? null : releaseRoute(key);
  }

  ReleaseRoute releaseRoute(Namespace key) {
    if (holdsNamespaceLock()) {
      return null;
    }
    return new ReleaseRoute(key, namespaceRepository.findPropertiesChildClusterNames(key.getAppId(),
        key.getClusterName(), key.getNamespaceName()));
  }

  Namespace lockForRollback(long releaseId, ReleaseRoute route) {
    Namespace key = route == null ? null : route.namespace();
    // Releases created in the current transaction are only visible on its own connection.
    Namespace parent = key == null ? namespaceRepository.findLockedByReleaseId(releaseId)
        : namespaceRepository.findLockedByAppIdAndClusterNameAndNamespaceName(key.getAppId(),
            key.getClusterName(), key.getNamespaceName());
    if (parent == null) {
      throw NotFoundException.releaseNotFound(releaseId);
    }
    return rememberLock(parent);
  }

  Namespace findChildForRelease(Namespace parent, ReleaseRoute route) {
    if (route == null) {
      // The enclosing transaction may own locks or a release not visible to another connection.
      Namespace child = namespaceRepository.findLockedPropertiesChild(parent.getAppId(),
          parent.getClusterName(), parent.getNamespaceName());
      return child != null || isPropertiesNamespace(parent) ? child : findChildNamespace(parent);
    }

    // The parent is locked. Use only single-table locking reads until all candidates are locked.
    Set<Long> lockedIds = new HashSet<>();
    for (String cluster : route.childClusters()) {
      Namespace locked = namespaceRepository.findLockedByAppIdAndClusterNameAndNamespaceName(
          parent.getAppId(), cluster, parent.getNamespaceName());
      if (locked != null) {
        lockedIds.add(locked.getId());
      }
    }

    // Routing hints can go stale, e.g. a branch was created or removed since the lookup.
    Namespace child = findChildNamespace(parent);
    if (child != null && !lockedIds.contains(child.getId()) && isPropertiesNamespace(parent)) {
      return findOneForUpdate(child.getAppId(), child.getClusterName(), child.getNamespaceName());
    }
    return child;
  }

  public Namespace findOne(Long namespaceId) {
    return namespaceRepository.findById(namespaceId).orElse(null);
  }

  public Namespace findOne(String appId, String clusterName, String namespaceName) {
    return namespaceRepository.findByAppIdAndClusterNameAndNamespaceName(appId, clusterName,
        namespaceName);
  }

  /**
   * the returned content's size is not fixed. so please carefully used.
   */
  public Page<Namespace> findByItem(String itemKey, Pageable pageable) {
    Page<Item> items = itemService.findItemsByKey(itemKey, pageable);

    if (!items.hasContent()) {
      return Page.empty();
    }

    Set<Long> namespaceIds = BeanUtils.toPropertySet("namespaceId", items.getContent());

    return new PageImpl<>(namespaceRepository.findByIdIn(namespaceIds));
  }

  public Namespace findPublicNamespaceForAssociatedNamespace(String clusterName,
      String namespaceName) {
    AppNamespace appNamespace = appNamespaceService.findPublicNamespaceByName(namespaceName);
    if (appNamespace == null) {
      throw BadRequestException.namespaceNotExists("", clusterName, namespaceName);
    }

    String appId = appNamespace.getAppId();

    Namespace namespace = findOne(appId, clusterName, namespaceName);

    // default cluster's namespace
    if (Objects.equals(clusterName, ConfigConsts.CLUSTER_NAME_DEFAULT)) {
      return namespace;
    }

    // custom cluster's namespace not exist.
    // return default cluster's namespace
    if (namespace == null) {
      return findOne(appId, ConfigConsts.CLUSTER_NAME_DEFAULT, namespaceName);
    }

    // custom cluster's namespace exist and has published.
    // return custom cluster's namespace
    Release latestActiveRelease = releaseService.findLatestActiveRelease(namespace);
    if (latestActiveRelease != null) {
      return namespace;
    }

    Namespace defaultNamespace = findOne(appId, ConfigConsts.CLUSTER_NAME_DEFAULT, namespaceName);

    // custom cluster's namespace exist but never published.
    // and default cluster's namespace not exist.
    // return custom cluster's namespace
    if (defaultNamespace == null) {
      return namespace;
    }

    // custom cluster's namespace exist but never published.
    // and default cluster's namespace exist and has published.
    // return default cluster's namespace
    Release defaultNamespaceLatestActiveRelease =
        releaseService.findLatestActiveRelease(defaultNamespace);
    if (defaultNamespaceLatestActiveRelease != null) {
      return defaultNamespace;
    }

    // custom cluster's namespace exist but never published.
    // and default cluster's namespace exist but never published.
    // return custom cluster's namespace
    return namespace;
  }

  public List<Namespace> findPublicAppNamespaceAllNamespaces(String namespaceName, Pageable page) {
    AppNamespace publicAppNamespace = appNamespaceService.findPublicNamespaceByName(namespaceName);

    if (publicAppNamespace == null) {
      throw new BadRequestException(
          String.format("Public appNamespace not exists. NamespaceName = %s", namespaceName));
    }

    List<Namespace> namespaces = namespaceRepository.findByNamespaceName(namespaceName, page);

    return filterChildNamespace(namespaces);
  }

  private List<Namespace> filterChildNamespace(List<Namespace> namespaces) {
    List<Namespace> result = new LinkedList<>();

    if (CollectionUtils.isEmpty(namespaces)) {
      return result;
    }

    for (Namespace namespace : namespaces) {
      if (!isChildNamespace(namespace)) {
        result.add(namespace);
      }
    }

    return result;
  }

  public int countPublicAppNamespaceAssociatedNamespaces(String publicNamespaceName) {
    AppNamespace publicAppNamespace =
        appNamespaceService.findPublicNamespaceByName(publicNamespaceName);

    if (publicAppNamespace == null) {
      throw new BadRequestException(
          String.format("Public appNamespace not exists. NamespaceName = %s", publicNamespaceName));
    }

    return namespaceRepository.countByNamespaceNameAndAppIdNot(publicNamespaceName,
        publicAppNamespace.getAppId());
  }

  public List<Namespace> findNamespaces(String appId, String clusterName) {
    List<Namespace> namespaces =
        namespaceRepository.findByAppIdAndClusterNameOrderByIdAsc(appId, clusterName);
    if (namespaces == null) {
      return Collections.emptyList();
    }
    return namespaces;
  }

  public List<Namespace> findByAppIdAndNamespaceName(String appId, String namespaceName) {
    return namespaceRepository.findByAppIdAndNamespaceNameOrderByIdAsc(appId, namespaceName);
  }

  public Namespace findChildNamespace(String appId, String parentClusterName,
      String namespaceName) {
    List<Namespace> namespaces = findByAppIdAndNamespaceName(appId, namespaceName);
    if (CollectionUtils.isEmpty(namespaces) || namespaces.size() == 1) {
      return null;
    }

    List<Cluster> childClusters = clusterService.findChildClusters(appId, parentClusterName);
    if (CollectionUtils.isEmpty(childClusters)) {
      return null;
    }

    Set<String> childClusterNames =
        childClusters.stream().map(Cluster::getName).collect(Collectors.toSet());
    // the child namespace is the intersection of the child clusters and child namespaces
    for (Namespace namespace : namespaces) {
      if (childClusterNames.contains(namespace.getClusterName())) {
        return namespace;
      }
    }

    return null;
  }

  public Namespace findChildNamespace(Namespace parentNamespace) {
    String appId = parentNamespace.getAppId();
    String parentClusterName = parentNamespace.getClusterName();
    String namespaceName = parentNamespace.getNamespaceName();

    return findChildNamespace(appId, parentClusterName, namespaceName);

  }

  public Namespace findParentNamespace(String appId, String clusterName, String namespaceName) {
    return findParentNamespace(new Namespace(appId, clusterName, namespaceName));
  }

  public Namespace findParentNamespace(Namespace namespace) {
    String appId = namespace.getAppId();
    String namespaceName = namespace.getNamespaceName();

    Cluster cluster = clusterService.findOne(appId, namespace.getClusterName());
    if (cluster != null && cluster.getParentClusterId() > 0) {
      Cluster parentCluster = clusterService.findOne(cluster.getParentClusterId());
      return findOne(appId, parentCluster.getName(), namespaceName);
    }

    return null;
  }

  boolean isPropertiesNamespace(Namespace namespace) {
    String name = namespace.getNamespaceName();
    AppNamespace definition = appNamespaceService.findOne(namespace.getAppId(), name);
    if (definition == null) {
      definition = appNamespaceService.findPublicNamespaceByName(name);
    }
    return definition != null
        && ConfigFileFormat.Properties.getValue().equalsIgnoreCase(definition.getFormat());
  }

  public boolean isChildNamespace(String appId, String clusterName, String namespaceName) {
    return isChildNamespace(new Namespace(appId, clusterName, namespaceName));
  }

  public boolean isChildNamespace(Namespace namespace) {
    return findParentNamespace(namespace) != null;
  }

  public boolean isNamespaceUnique(String appId, String cluster, String namespace) {
    Objects.requireNonNull(appId, "AppId must not be null");
    Objects.requireNonNull(cluster, "Cluster must not be null");
    Objects.requireNonNull(namespace, "Namespace must not be null");
    return Objects.isNull(
        namespaceRepository.findByAppIdAndClusterNameAndNamespaceName(appId, cluster, namespace));
  }

  @Transactional
  public void deleteByAppIdAndClusterName(String appId, String clusterName, String operator) {

    List<Namespace> toDeleteNamespaces = findNamespaces(appId, clusterName);

    for (Namespace namespace : toDeleteNamespaces) {

      deleteNamespace(namespace, operator);

    }
  }

  @Transactional
  public Namespace deleteNamespace(Namespace namespace, String operator) {
    // An earlier parent in the same bulk deletion may already have deleted this managed child.
    if (namespace.isDeleted()) {
      return namespace;
    }
    String appId = namespace.getAppId();
    String clusterName = namespace.getClusterName();
    String namespaceName = namespace.getNamespaceName();

    // Reverts lock the namespace before touching items. Use the same order for deletion.
    Namespace locked = findOneForUpdate(appId, clusterName, namespaceName);
    if (locked.getId() != namespace.getId()) {
      throw NotFoundException.namespaceNotFound(appId, clusterName, namespaceName);
    }
    namespace = locked;
    itemService.batchDelete(namespace.getId(), operator);
    commitService.batchDelete(appId, clusterName, namespace.getNamespaceName(), operator);

    // Child namespace releases should retain as long as the parent namespace exists, because parent
    // namespaces' release
    // histories need them
    if (!isChildNamespace(namespace)) {
      releaseService.batchDelete(appId, clusterName, namespace.getNamespaceName(), operator);
    }

    // delete child namespace
    Namespace childNamespace = findChildNamespace(namespace);
    if (childNamespace != null) {
      namespaceBranchService.deleteBranch(appId, clusterName, namespaceName,
          childNamespace.getClusterName(), NamespaceBranchStatus.DELETED, operator);
      // delete child namespace's releases. Notice: delete child namespace will not delete child
      // namespace's releases
      releaseService.batchDelete(appId, childNamespace.getClusterName(), namespaceName, operator);
    }

    releaseHistoryService.batchDelete(appId, clusterName, namespaceName, operator);

    instanceService.batchDeleteInstanceConfig(appId, clusterName, namespaceName);

    namespaceLockService.unlock(namespace.getId());

    namespace.setDeleted(true);
    namespace.setDataChangeLastModifiedBy(operator);

    auditService.audit(Namespace.class.getSimpleName(), namespace.getId(), Audit.OP.DELETE,
        operator);

    Namespace deleted = namespaceRepository.save(namespace);

    // Publish release message to do some clean up in config service, such as updating the cache
    messageSender.sendMessage(
        ReleaseMessageKeyGenerator.generate(appId, clusterName, namespaceName),
        Topics.APOLLO_RELEASE_TOPIC);

    return deleted;
  }

  @Transactional
  public Namespace save(Namespace entity) {
    if (!isNamespaceUnique(entity.getAppId(), entity.getClusterName(), entity.getNamespaceName())) {
      throw new ServiceException("namespace not unique");
    }

    if (bizConfig.isNamespaceNumLimitEnabled()
        && !bizConfig.namespaceNumLimitWhite().contains(entity.getAppId())) {
      int nowCount = namespaceRepository.countByAppIdAndClusterName(entity.getAppId(),
          entity.getClusterName());
      if (nowCount >= bizConfig.namespaceNumLimit()) {
        throw new ServiceException(
            "namespace[appId = " + entity.getAppId() + ", cluster= " + entity.getClusterName()
                + "] nowCount= " + nowCount + ", maxCount =" + bizConfig.namespaceNumLimit());
      }
    }

    entity.setId(0);// protection
    Namespace namespace = namespaceRepository.save(entity);

    auditService.audit(Namespace.class.getSimpleName(), namespace.getId(), Audit.OP.INSERT,
        namespace.getDataChangeCreatedBy());

    return namespace;
  }

  @Transactional
  public Namespace update(Namespace namespace) {
    Namespace managedNamespace = namespaceRepository.findByAppIdAndClusterNameAndNamespaceName(
        namespace.getAppId(), namespace.getClusterName(), namespace.getNamespaceName());
    BeanUtils.copyEntityProperties(namespace, managedNamespace);
    managedNamespace = namespaceRepository.save(managedNamespace);

    auditService.audit(Namespace.class.getSimpleName(), managedNamespace.getId(), Audit.OP.UPDATE,
        managedNamespace.getDataChangeLastModifiedBy());

    return managedNamespace;
  }

  @Transactional
  public void instanceOfAppNamespaces(String appId, String clusterName, String createBy) {

    List<AppNamespace> appNamespaces = appNamespaceService.findByAppId(appId);

    for (AppNamespace appNamespace : appNamespaces) {
      Namespace ns = new Namespace();
      ns.setAppId(appId);
      ns.setClusterName(clusterName);
      ns.setNamespaceName(appNamespace.getName());
      ns.setDataChangeCreatedBy(createBy);
      ns.setDataChangeLastModifiedBy(createBy);
      namespaceRepository.save(ns);
      auditService.audit(Namespace.class.getSimpleName(), ns.getId(), Audit.OP.INSERT, createBy);
    }

  }

  public Map<String, Boolean> namespacePublishInfo(String appId) {
    List<Cluster> clusters = clusterService.findParentClusters(appId);
    if (CollectionUtils.isEmpty(clusters)) {
      throw BadRequestException.appNotExists(appId);
    }

    Map<String, Boolean> clusterHasNotPublishedItems = Maps.newHashMap();

    for (Cluster cluster : clusters) {
      String clusterName = cluster.getName();
      List<Namespace> namespaces = findNamespaces(appId, clusterName);

      for (Namespace namespace : namespaces) {
        boolean isNamespaceNotPublished = isNamespaceNotPublished(namespace);

        if (isNamespaceNotPublished) {
          clusterHasNotPublishedItems.put(clusterName, true);
          break;
        }
      }

      clusterHasNotPublishedItems.putIfAbsent(clusterName, false);
    }

    return clusterHasNotPublishedItems;
  }

  private boolean isNamespaceNotPublished(Namespace namespace) {

    Release latestRelease = releaseService.findLatestActiveRelease(namespace);
    long namespaceId = namespace.getId();

    if (latestRelease == null) {
      Item lastItem = itemService.findLastOne(namespaceId);
      return lastItem != null;
    }

    // A query for recently modified rows cannot see deleted keys or comments.
    List<Item> items = itemService.findItemsWithOrdered(namespaceId);
    Map<String, String> publishedConfiguration =
        GSON.fromJson(latestRelease.getConfigurations(), GsonType.CONFIG);
    // Both maps iterate in display order. Map.equals would miss a line-number-only edit.
    if (!Iterables.elementsEqual(ReleaseItemLayout.configurations(items).entrySet(),
        publishedConfiguration.entrySet())) {
      return true;
    }

    ReleaseItemLayout layout = releaseHistoryService.findItemLayout(latestRelease.getId());
    if (layout != null) {
      return !layout.matches(items, publishedConfiguration.keySet());
    }

    // Older releases have no layout. Keep the timestamp check for surviving comments.
    Date lastPublishTime = latestRelease.getDataChangeLastModifiedTime();
    return lastPublishTime != null && items.stream()
        .anyMatch(item -> StringUtils.isEmpty(item.getKey())
            && item.getDataChangeLastModifiedTime() != null
            && item.getDataChangeLastModifiedTime().after(lastPublishTime));
  }


}
