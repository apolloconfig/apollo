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
package com.ctrip.framework.apollo.openapi.service;

import static com.ctrip.framework.apollo.portal.service.SystemRoleManagerService.CREATE_APPLICATION_ROLE_NAME;
import static com.ctrip.framework.apollo.portal.service.SystemRoleManagerService.MANAGE_USERS_ROLE_NAME;
import static java.util.stream.Collectors.toList;

import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.common.exception.NotFoundException;
import com.ctrip.framework.apollo.core.ConfigConsts;
import com.ctrip.framework.apollo.openapi.entity.Consumer;
import com.ctrip.framework.apollo.openapi.entity.ConsumerAudit;
import com.ctrip.framework.apollo.openapi.entity.ConsumerRole;
import com.ctrip.framework.apollo.openapi.entity.ConsumerToken;
import com.ctrip.framework.apollo.openapi.model.OpenConsumerRoleDTO;
import com.ctrip.framework.apollo.openapi.repository.ConsumerAuditRepository;
import com.ctrip.framework.apollo.openapi.repository.ConsumerRepository;
import com.ctrip.framework.apollo.openapi.repository.ConsumerRoleRepository;
import com.ctrip.framework.apollo.openapi.repository.ConsumerTokenRepository;
import com.ctrip.framework.apollo.portal.component.config.PortalConfig;
import com.ctrip.framework.apollo.portal.constant.RoleType;
import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.entity.po.Role;
import com.ctrip.framework.apollo.portal.entity.vo.consumer.ConsumerInfo;
import com.ctrip.framework.apollo.portal.repository.RoleRepository;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.spi.UserService;
import com.ctrip.framework.apollo.portal.util.RoleUtils;
import com.ctrip.framework.apollo.portal.environment.Env;
import com.google.common.base.Charsets;
import com.google.common.base.Joiner;
import com.google.common.base.Preconditions;
import com.google.common.base.Splitter;
import com.google.common.base.Strings;
import com.google.common.hash.Hashing;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Map;
import java.util.Objects;
import org.apache.commons.lang3.time.FastDateFormat;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Arrays;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.util.CollectionUtils;

/**
 * @author Jason Song(song_s@ctrip.com)
 */
@Service
public class ConsumerService {

  private static final FastDateFormat TIMESTAMP_FORMAT =
      FastDateFormat.getInstance("yyyyMMddHHmmss");
  private static final Joiner KEY_JOINER = Joiner.on("|");

  private final ConsumerTokenRepository consumerTokenRepository;
  private final ConsumerRepository consumerRepository;
  private final ConsumerAuditRepository consumerAuditRepository;
  private final ConsumerRoleRepository consumerRoleRepository;
  private final PortalConfig portalConfig;
  private final RolePermissionService rolePermissionService;
  private final UserService userService;
  private final RoleRepository roleRepository;

  public ConsumerService(final ConsumerTokenRepository consumerTokenRepository,
      final ConsumerRepository consumerRepository,
      final ConsumerAuditRepository consumerAuditRepository,
      final ConsumerRoleRepository consumerRoleRepository, final PortalConfig portalConfig,
      final RolePermissionService rolePermissionService, final UserService userService,
      final RoleRepository roleRepository) {
    this.consumerTokenRepository = consumerTokenRepository;
    this.consumerRepository = consumerRepository;
    this.consumerAuditRepository = consumerAuditRepository;
    this.consumerRoleRepository = consumerRoleRepository;
    this.portalConfig = portalConfig;
    this.rolePermissionService = rolePermissionService;
    this.userService = userService;
    this.roleRepository = roleRepository;
  }


  public Consumer createConsumer(Consumer consumer, String operator) {
    validateOperator(operator);
    String appId = consumer.getAppId();

    Consumer managedConsumer = consumerRepository.findByAppId(appId);
    if (managedConsumer != null) {
      throw new BadRequestException("Consumer already exist");
    }

    String ownerName = consumer.getOwnerName();
    UserInfo owner = userService.findByUserId(ownerName);
    if (owner == null) {
      throw BadRequestException.userNotExists(ownerName);
    }
    consumer.setOwnerEmail(owner.getEmail());

    consumer.setDataChangeCreatedBy(operator);
    consumer.setDataChangeLastModifiedBy(operator);

    return consumerRepository.save(consumer);
  }

  public ConsumerToken generateAndSaveConsumerToken(Consumer consumer, Integer rateLimit,
      Date expires, String operator) {
    validateOperator(operator);
    Preconditions.checkArgument(consumer != null, "Consumer can not be null");

    ConsumerToken consumerToken = generateConsumerToken(consumer, rateLimit, expires, operator);
    consumerToken.setId(0);

    return consumerTokenRepository.save(consumerToken);
  }

  public ConsumerToken getConsumerTokenByAppId(String appId) {
    Consumer consumer = consumerRepository.findByAppId(appId);
    if (consumer == null) {
      return null;
    }

    return consumerTokenRepository.findByConsumerId(consumer.getId());
  }

  public ConsumerToken getConsumerTokenByToken(String token) {
    if (Strings.isNullOrEmpty(token)) {
      return null;
    }
    return consumerTokenRepository.findTopByTokenAndExpiresAfter(token, new Date());
  }

  public Long getConsumerIdByToken(String token) {
    ConsumerToken consumerToken = getConsumerTokenByToken(token);
    return consumerToken == null ? null : consumerToken.getConsumerId();
  }

  public Consumer getConsumerByConsumerId(long consumerId) {
    return consumerRepository.findById(consumerId).orElse(null);
  }

  @Transactional
  public List<ConsumerRole> assignNamespaceRoleToConsumer(String token, String appId,
      String namespaceName, String operator) {
    validateOperator(operator);
    return assignNamespaceRoleToConsumer(token, appId, namespaceName, null, operator);
  }

  @Transactional
  public List<ConsumerRole> assignNamespaceRoleToConsumer(String token, String appId,
      String namespaceName, String env, String operator) {
    validateOperator(operator);
    Long consumerId = getConsumerIdByToken(token);
    if (consumerId == null) {
      throw new BadRequestException("Token is Illegal");
    }

    String modifyRoleName = RoleUtils.buildModifyNamespaceRoleName(appId, namespaceName, env);
    String releaseRoleName = RoleUtils.buildReleaseNamespaceRoleName(appId, namespaceName, env);
    Role namespaceModifyRole = rolePermissionService.findRoleByRoleName(modifyRoleName);
    Role namespaceReleaseRole = rolePermissionService.findRoleByRoleName(releaseRoleName);

    if ((namespaceModifyRole == null || namespaceReleaseRole == null)
        && !Strings.isNullOrEmpty(env)) {
      Role[] fallbackPair = findUniqueCaseInsensitiveNamespaceRolePair(appId, namespaceName, env,
          modifyRoleName, releaseRoleName);
      // Preserve exact historical bindings (including FWS). Initialization creates
      // canonical roles for new aliases, e.g. PROD -> PRO.
      Env canonical = Env.transformEnv(env);
      if (fallbackPair == null && canonical != Env.UNKNOWN
          && !canonical.getName().equalsIgnoreCase(env) && env.equals(env.trim())) {
        String alias = canonical.getName();
        fallbackPair = findUniqueCaseInsensitiveNamespaceRolePair(appId, namespaceName, alias,
            RoleUtils.buildModifyNamespaceRoleName(appId, namespaceName, alias),
            RoleUtils.buildReleaseNamespaceRoleName(appId, namespaceName, alias));
      }
      if (fallbackPair != null) {
        namespaceModifyRole = fallbackPair[0];
        namespaceReleaseRole = fallbackPair[1];
      }
    }

    if (namespaceModifyRole == null || namespaceReleaseRole == null) {
      throw new BadRequestException(
          "Namespace's role does not exist. Please check whether namespace has created.");
    }

    long namespaceModifyRoleId = namespaceModifyRole.getId();
    long namespaceReleaseRoleId = namespaceReleaseRole.getId();

    ConsumerRole managedModifyRole =
        consumerRoleRepository.findByConsumerIdAndRoleId(consumerId, namespaceModifyRoleId);
    ConsumerRole managedReleaseRole =
        consumerRoleRepository.findByConsumerIdAndRoleId(consumerId, namespaceReleaseRoleId);
    if (managedModifyRole != null && managedReleaseRole != null) {
      return Arrays.asList(managedModifyRole, managedReleaseRole);
    }

    ConsumerRole namespaceModifyConsumerRole =
        createConsumerRole(consumerId, namespaceModifyRoleId, operator);
    ConsumerRole namespaceReleaseConsumerRole =
        createConsumerRole(consumerId, namespaceReleaseRoleId, operator);

    ConsumerRole createdModifyConsumerRole =
        consumerRoleRepository.save(namespaceModifyConsumerRole);
    ConsumerRole createdReleaseConsumerRole =
        consumerRoleRepository.save(namespaceReleaseConsumerRole);

    return Arrays.asList(createdModifyConsumerRole, createdReleaseConsumerRole);
  }

  private Role[] findUniqueCaseInsensitiveNamespaceRolePair(String appId, String namespaceName,
      String env, String modifyRoleName, String releaseRoleName) {
    Map<String, Role> modifyByEnv = indexMatchingNamespaceRolesByEnv(
        roleRepository.findByRoleNameIgnoreCase(modifyRoleName), appId, namespaceName, env);
    Map<String, Role> releaseByEnv = indexMatchingNamespaceRolesByEnv(
        roleRepository.findByRoleNameIgnoreCase(releaseRoleName), appId, namespaceName, env);

    String matchedEnv = null;
    for (String candidateEnv : modifyByEnv.keySet()) {
      if (!releaseByEnv.containsKey(candidateEnv)) {
        continue;
      }
      if (matchedEnv != null) {
        throw new BadRequestException("Ambiguous namespace environment role");
      }
      matchedEnv = candidateEnv;
    }
    if (matchedEnv == null) {
      return null;
    }
    return new Role[] {modifyByEnv.get(matchedEnv), releaseByEnv.get(matchedEnv)};
  }

  private Map<String, Role> indexMatchingNamespaceRolesByEnv(List<Role> candidates, String appId,
      String namespaceName, String env) {
    if (CollectionUtils.isEmpty(candidates)) {
      return Collections.emptyMap();
    }
    Map<String, Role> rolesByEnv = new HashMap<>();
    for (Role candidate : candidates) {
      if (candidate == null || candidate.isDeleted()) {
        continue;
      }
      ParsedConsumerRole parsed = parseConsumerRole(candidate.getRoleName());
      if (parsed == null || !"NamespaceRole".equals(parsed.type)
          || !Objects.equals(parsed.appId, appId)
          || !Objects.equals(parsed.namespaceName, namespaceName) || parsed.env == null
          || !parsed.env.equalsIgnoreCase(env)) {
        continue;
      }
      rolesByEnv.putIfAbsent(parsed.env, candidate);
    }
    return rolesByEnv;
  }

  private ConsumerInfo convert(Consumer consumer, String token, boolean allowCreateApplication,
      boolean allowManageUsers, Integer rateLimit) {
    ConsumerInfo consumerInfo = new ConsumerInfo();
    consumerInfo.setConsumerId(consumer.getId());
    consumerInfo.setAppId(consumer.getAppId());
    consumerInfo.setName(consumer.getName());
    consumerInfo.setOwnerName(consumer.getOwnerName());
    consumerInfo.setOwnerEmail(consumer.getOwnerEmail());
    consumerInfo.setOrgId(consumer.getOrgId());
    consumerInfo.setOrgName(consumer.getOrgName());
    consumerInfo.setRateLimit(rateLimit);

    consumerInfo.setToken(token);
    consumerInfo.setAllowCreateApplication(allowCreateApplication);
    consumerInfo.setAllowManageUsers(allowManageUsers);
    return consumerInfo;
  }

  public ConsumerInfo getConsumerInfoByAppId(String appId) {
    ConsumerToken consumerToken = getConsumerTokenByAppId(appId);
    if (null == consumerToken) {
      return null;
    }
    Consumer consumer = consumerRepository.findByAppId(appId);
    if (consumer == null) {
      return null;
    }
    return convert(consumer, consumerToken.getToken(), isAllowCreateApplication(consumer.getId()),
        isAllowManageUsers(consumer.getId()), getRateLimit(consumer.getId()));
  }

  private boolean isAllowCreateApplication(Long consumerId) {
    return isAllowCreateApplication(Collections.singletonList(consumerId)).get(0);
  }

  private boolean isAllowManageUsers(Long consumerId) {
    return isAllowManageUsers(Collections.singletonList(consumerId)).get(0);
  }

  private Integer getRateLimit(Long consumerId) {
    List<Integer> list = getRateLimit(Collections.singletonList(consumerId));
    if (CollectionUtils.isEmpty(list)) {
      return 0;
    }
    return list.get(0);
  }

  private List<Boolean> isAllowCreateApplication(List<Long> consumerIdList) {
    return hasSystemRole(consumerIdList, CREATE_APPLICATION_ROLE_NAME);
  }

  private List<Boolean> isAllowManageUsers(List<Long> consumerIdList) {
    return hasSystemRole(consumerIdList, MANAGE_USERS_ROLE_NAME);
  }

  private List<Boolean> hasSystemRole(List<Long> consumerIdList, String roleName) {
    Role role = rolePermissionService.findRoleByRoleName(roleName);
    if (role == null) {
      List<Boolean> list = new ArrayList<>(consumerIdList.size());
      for (Long ignored : consumerIdList) {
        list.add(false);
      }
      return list;
    }

    long roleId = role.getId();
    List<ConsumerRole> consumerRoles =
        consumerRoleRepository.findByConsumerIdInAndRoleId(consumerIdList, roleId);
    Set<Long> consumerIdsWithRole = CollectionUtils.isEmpty(consumerRoles) ? Collections.emptySet()
        : consumerRoles.stream().map(ConsumerRole::getConsumerId).collect(Collectors.toSet());

    return consumerIdList.stream().map(consumerIdsWithRole::contains).collect(toList());
  }

  private List<Integer> getRateLimit(List<Long> consumerIds) {
    List<ConsumerToken> consumerTokens = consumerTokenRepository.findByConsumerIdIn(consumerIds);
    Map<Long, Integer> consumerRateLimits = consumerTokens.stream().collect(Collectors.toMap(
        ConsumerToken::getConsumerId,
        consumerToken -> consumerToken.getRateLimit() != null ? consumerToken.getRateLimit() : 0));

    return consumerIds.stream().map(id -> consumerRateLimits.getOrDefault(id, 0)).collect(toList());
  }

  public ConsumerRole assignCreateApplicationRoleToConsumer(String token, String operator) {
    return assignSystemRoleToConsumer(token, CREATE_APPLICATION_ROLE_NAME, operator);
  }

  public ConsumerRole assignManageUsersRoleToConsumer(String token, String operator) {
    return assignSystemRoleToConsumer(token, MANAGE_USERS_ROLE_NAME, operator);
  }

  private ConsumerRole assignSystemRoleToConsumer(String token, String roleName, String operator) {
    validateOperator(operator);
    Long consumerId = getConsumerIdByToken(token);
    if (consumerId == null) {
      throw new BadRequestException("Token is Illegal");
    }
    Role role = rolePermissionService.findRoleByRoleName(roleName);
    if (role == null) {
      throw NotFoundException.roleNotFound(roleName);
    }

    long roleId = role.getId();
    ConsumerRole consumerRole =
        consumerRoleRepository.findByConsumerIdAndRoleId(consumerId, roleId);
    if (consumerRole != null) {
      return consumerRole;
    }

    ConsumerRole toCreate = createConsumerRole(consumerId, roleId, operator);
    return consumerRoleRepository.save(toCreate);
  }


  @Transactional
  public ConsumerRole assignAppRoleToConsumer(String token, String appId, String operator) {
    validateOperator(operator);
    Long consumerId = getConsumerIdByToken(token);
    return assignAppRoleToConsumer(consumerId, appId, operator);
  }

  @Transactional
  public ConsumerRole assignAppRoleToConsumer(Long consumerId, String appId, String operator) {
    validateOperator(operator);
    if (consumerId == null) {
      throw new BadRequestException("Token is Illegal");
    }

    Role masterRole =
        rolePermissionService.findRoleByRoleName(RoleUtils.buildAppMasterRoleName(appId));
    if (masterRole == null) {
      throw new BadRequestException(
          "App's role does not exist. Please check whether app has created.");
    }

    long roleId = masterRole.getId();
    ConsumerRole managedModifyRole =
        consumerRoleRepository.findByConsumerIdAndRoleId(consumerId, roleId);
    if (managedModifyRole != null) {
      return managedModifyRole;
    }

    ConsumerRole consumerRole = createConsumerRole(consumerId, roleId, operator);
    return consumerRoleRepository.save(consumerRole);
  }

  @Transactional
  public void createConsumerAudits(Iterable<ConsumerAudit> consumerAudits) {
    consumerAuditRepository.saveAll(consumerAudits);
  }

  @Transactional
  public ConsumerToken createConsumerToken(ConsumerToken entity) {
    entity.setId(0); // for protection
    return consumerTokenRepository.save(entity);
  }

  private ConsumerToken generateConsumerToken(Consumer consumer, Integer rateLimit, Date expires,
      String createdBy) {
    long consumerId = consumer.getId();
    Date createdTime = new Date();

    if (rateLimit == null || rateLimit < 0) {
      rateLimit = 0;
    }

    ConsumerToken consumerToken = new ConsumerToken();
    consumerToken.setConsumerId(consumerId);
    consumerToken.setRateLimit(rateLimit);
    consumerToken.setExpires(expires);
    consumerToken.setDataChangeCreatedBy(createdBy);
    consumerToken.setDataChangeCreatedTime(createdTime);
    consumerToken.setDataChangeLastModifiedBy(createdBy);
    consumerToken.setDataChangeLastModifiedTime(createdTime);

    generateAndEnrichToken(consumer, consumerToken);

    return consumerToken;
  }

  void generateAndEnrichToken(Consumer consumer, ConsumerToken consumerToken) {

    Preconditions.checkArgument(consumer != null);

    if (consumerToken.getDataChangeCreatedTime() == null) {
      consumerToken.setDataChangeCreatedTime(new Date());
    }
    consumerToken.setToken(generateToken(consumer.getAppId(),
        consumerToken.getDataChangeCreatedTime(), portalConfig.consumerTokenSalt()));
  }

  @SuppressWarnings("UnstableApiUsage")
  String generateToken(String consumerAppId, Date generationTime, String consumerTokenSalt) {
    return Hashing.sha256().hashString(
        KEY_JOINER.join(consumerAppId, TIMESTAMP_FORMAT.format(generationTime), consumerTokenSalt),
        Charsets.UTF_8).toString();
  }

  ConsumerRole createConsumerRole(Long consumerId, Long roleId, String operator) {
    validateOperator(operator);
    ConsumerRole consumerRole = new ConsumerRole();

    consumerRole.setConsumerId(consumerId);
    consumerRole.setRoleId(roleId);
    consumerRole.setDataChangeCreatedBy(operator);
    consumerRole.setDataChangeLastModifiedBy(operator);

    return consumerRole;
  }

  private void validateOperator(String operator) {
    if (Strings.isNullOrEmpty(operator) || operator.trim().isEmpty()) {
      throw new BadRequestException("operator should not be null or empty");
    }
  }

  public Set<String> findAppIdsAuthorizedByConsumerId(long consumerId) {
    List<ConsumerRole> consumerRoles = this.findConsumerRolesByConsumerId(consumerId);
    List<Long> roleIds = consumerRoles.stream().map(ConsumerRole::getRoleId).collect(toList());

    return this.findAppIdsByRoleIds(roleIds);
  }

  private List<ConsumerRole> findConsumerRolesByConsumerId(long consumerId) {
    return this.consumerRoleRepository.findByConsumerId(consumerId);
  }

  private Set<String> findAppIdsByRoleIds(List<Long> roleIds) {
    Iterable<Role> roleIterable = this.roleRepository.findAllById(roleIds);

    Set<String> appIds = new HashSet<>();

    roleIterable.forEach(role -> {
      if (!role.isDeleted()) {
        String roleName = role.getRoleName();
        String appId = RoleUtils.extractAppIdFromRoleName(roleName);
        if (appId != null) {
          appIds.add(appId);
        }
      }
    });

    return appIds;
  }

  List<Consumer> findAllConsumer(Pageable page) {
    return this.consumerRepository.findAll(page).getContent();
  }

  public List<ConsumerInfo> findConsumerInfoList(Pageable page) {
    List<Consumer> consumerList = findAllConsumer(page);
    List<Long> consumerIdList = consumerList.stream().map(Consumer::getId).collect(toList());
    List<Boolean> allowCreateApplicationList = isAllowCreateApplication(consumerIdList);
    List<Boolean> allowManageUsersList = isAllowManageUsers(consumerIdList);
    List<Integer> rateLimitList = getRateLimit(consumerIdList);

    List<ConsumerInfo> consumerInfoList = new ArrayList<>(consumerList.size());

    for (int i = 0; i < consumerList.size(); i++) {
      Consumer consumer = consumerList.get(i);
      // without token
      ConsumerInfo consumerInfo = convert(consumer, null, allowCreateApplicationList.get(i),
          allowManageUsersList.get(i), rateLimitList.get(i));
      consumerInfoList.add(consumerInfo);
    }

    return consumerInfoList;
  }

  public List<OpenConsumerRoleDTO> findConsumerRoleDetailsByConsumerId(long consumerId) {
    validateConsumerExists(consumerId);
    List<ConsumerRole> consumerRoles = consumerRoleRepository.findByConsumerId(consumerId);
    if (CollectionUtils.isEmpty(consumerRoles)) {
      return Collections.emptyList();
    }
    List<Long> roleIds = consumerRoles.stream().map(ConsumerRole::getRoleId).collect(toList());
    Iterable<Role> roleIterable = roleRepository.findAllById(roleIds);

    Set<OpenConsumerRoleDTO> result = new LinkedHashSet<>();
    for (Role role : roleIterable) {
      if (role.isDeleted()) {
        continue;
      }
      ParsedConsumerRole parsed = parseConsumerRole(role.getRoleName());
      if (parsed != null) { // null = 系统级角色或无法识别，跳过
        result.add(parsed.toDto());
      }
    }
    return new ArrayList<>(result);
  }

  /**
   * 按原始 roleName 解析出的授权范围，各字段与 {@link OpenConsumerRoleDTO} 一一对应。
   */
  private static final class ParsedConsumerRole {

    private final String type;
    private final String appId;
    private final String namespaceName;
    private final String env;

    private ParsedConsumerRole(String type, String appId, String namespaceName, String env) {
      this.type = type;
      this.appId = appId;
      this.namespaceName = namespaceName;
      this.env = env;
    }

    private OpenConsumerRoleDTO toDto() {
      return new OpenConsumerRoleDTO().type(type).appId(appId).namespaceName(namespaceName)
          .env(env);
    }
  }

  /**
   * 解析 roleName，无法识别（含系统级角色）时返回 null。
   *
   * <p>roleName 按 {@link ConfigConsts#CLUSTER_NAMESPACE_SEPARATOR} 拆分，不做 trim：返回值始终原样保留
   * 存储内容，这样撤销时可以按“列表里看到的范围”精确命中同一条绑定。前导/尾随空格会被当成独立的段，
   * 不会被折叠掉。
   */
  private ParsedConsumerRole parseConsumerRole(String roleName) {
    if (Strings.isNullOrEmpty(roleName)) {
      return null;
    }
    String appId = RoleUtils.extractAppIdFromRoleName(roleName);
    if (Strings.isNullOrEmpty(appId)) {
      return null;
    }

    List<String> parts =
        Splitter.on(ConfigConsts.CLUSTER_NAMESPACE_SEPARATOR).splitToList(roleName);
    String roleType = parts.get(0);
    String type;
    if (RoleType.MASTER.equals(roleType) && parts.size() == 2) {
      type = "AppRole";
    } else if ((RoleType.MODIFY_NAMESPACE.equals(roleType)
        || RoleType.RELEASE_NAMESPACE.equals(roleType))
        && (parts.size() == 3 || parts.size() == 4)) {
      type = "NamespaceRole";
    } else {
      return null;
    }
    for (String part : parts) {
      if (part.isEmpty()) {
        return null;
      }
    }

    if ("AppRole".equals(type)) {
      return new ParsedConsumerRole(type, appId, null, null);
    }
    return new ParsedConsumerRole(type, appId, parts.get(2),
        parts.size() == 4 ? parts.get(3) : null);
  }

  @Transactional
  public void revokeConsumerRole(long consumerId, String type, String appId, String namespaceName,
      String env, String operator) {
    validateOperator(operator);
    validateConsumerExists(consumerId);
    if (Strings.isNullOrEmpty(appId) || appId.trim().isEmpty()) {
      throw BadRequestException.appIdIsBlank();
    }

    if ("NamespaceRole".equals(type)) {
      if (Strings.isNullOrEmpty(namespaceName) || namespaceName.trim().isEmpty()) {
        throw new BadRequestException("Params(NamespaceName) can not be empty.");
      }
      // 历史授权可能包含纯空白环境，按原始值匹配；空字符串没有对应的可识别角色。
      if (env != null && env.isEmpty()) {
        throw BadRequestException.invalidEnvFormat(env);
      }
    } else if (!"AppRole".equals(type)) {
      throw new BadRequestException("Invalid role type: %s", type);
    }

    // 在该 consumer 自己的绑定里精确匹配，避免用重建的 roleName 误伤其他环境/命名空间的授权
    Set<Long> matchedRoleIds = new LinkedHashSet<>();
    for (Role role : findRolesBoundToConsumer(consumerId)) {
      ParsedConsumerRole parsed = parseConsumerRole(role.getRoleName());
      if (parsed != null && matchesRequestedScope(parsed, type, appId, namespaceName, env)) {
        matchedRoleIds.add(role.getId());
      }
    }
    if (matchedRoleIds.isEmpty()) {
      throw new BadRequestException("Role not exist, nothing to revoke.");
    }
    // batchDelete 会清空持久化上下文，因此先把命中的 roleId 收集完，最后一次性批量删除
    consumerRoleRepository.batchDeleteByConsumerIdAndRoleIds(consumerId,
        new ArrayList<>(matchedRoleIds), operator);
  }

  /**
   * 判断某条绑定的解析结果是否就是调用方要撤销的那一条。
   *
   * <p>namespaceName 和 env 必须按原始字符串精确比较，避免合并大小写不同或带别名的环境授权。
   */
  private boolean matchesRequestedScope(ParsedConsumerRole parsed, String type, String appId,
      String namespaceName, String env) {
    if (!parsed.type.equals(type) || !parsed.appId.equals(appId)) {
      return false;
    }
    if ("AppRole".equals(type)) {
      return true;
    }
    if (!Objects.equals(parsed.namespaceName, namespaceName)) {
      return false;
    }
    if (env == null) {
      // 不传 env 表示“所有环境”的那条授权，不能命中任何一个具体环境的绑定
      return parsed.env == null;
    }
    return Objects.equals(parsed.env, env);
  }

  /**
   * 取出该 consumer 当前仍然有效的绑定所对应的角色。
   */
  private List<Role> findRolesBoundToConsumer(long consumerId) {
    List<ConsumerRole> consumerRoles = consumerRoleRepository.findByConsumerId(consumerId);
    if (CollectionUtils.isEmpty(consumerRoles)) {
      return Collections.emptyList();
    }
    List<Long> roleIds = consumerRoles.stream().map(ConsumerRole::getRoleId).collect(toList());
    List<Role> roles = new ArrayList<>();
    for (Role role : roleRepository.findAllById(roleIds)) {
      if (!role.isDeleted()) {
        roles.add(role);
      }
    }
    return roles;
  }

  private void validateConsumerExists(long consumerId) {
    if (consumerId <= 0) {
      throw new BadRequestException("ConsumerId must be positive.");
    }
    if (!consumerRepository.existsById(consumerId)) {
      throw new NotFoundException("Consumer not exist");
    }
  }


  @Transactional
  public void deleteConsumer(String appId) {
    Consumer consumer = consumerRepository.findByAppId(appId);
    if (consumer == null) {
      throw new BadRequestException("ConsumerApp not exist");
    }
    long consumerId = consumer.getId();
    List<ConsumerRole> consumerRoleList = consumerRoleRepository.findByConsumerId(consumerId);
    ConsumerToken consumerToken = consumerTokenRepository.findByConsumerId(consumerId);

    consumerRoleRepository.deleteAll(consumerRoleList);
    consumerRepository.delete(consumer);

    if (Objects.nonNull(consumerToken)) {
      consumerTokenRepository.delete(consumerToken);
    }
  }

}
