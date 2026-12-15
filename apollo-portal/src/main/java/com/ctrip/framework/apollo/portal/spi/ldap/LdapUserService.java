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
package com.ctrip.framework.apollo.portal.spi.ldap;

import static java.util.stream.Collectors.collectingAndThen;
import static java.util.stream.Collectors.toCollection;
import static org.springframework.ldap.query.LdapQueryBuilder.query;

import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.ctrip.framework.apollo.portal.spi.UserService;
import com.google.common.base.Strings;
import com.google.common.collect.Sets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import javax.naming.directory.Attribute;
import javax.naming.directory.Attributes;
import javax.naming.ldap.LdapName;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Value;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.ldap.core.AttributesMapper;
import org.springframework.ldap.core.ContextMapper;
import org.springframework.ldap.core.DirContextAdapter;
import org.springframework.ldap.core.LdapTemplate;
import org.springframework.ldap.filter.AndFilter;
import org.springframework.ldap.filter.HardcodedFilter;
import org.springframework.ldap.query.ContainerCriteria;
import org.springframework.ldap.query.LdapQuery;
import org.springframework.ldap.query.LdapQueryBuilder;
import org.springframework.ldap.query.SearchScope;
import org.springframework.ldap.support.LdapEncoder;
import org.springframework.ldap.support.LdapUtils;
import org.springframework.util.CollectionUtils;

/**
 * Ldap user spi service
 *
 * Support OpenLdap,ApacheDS,ActiveDirectory use {@link LdapTemplate} as underlying implementation
 *
 * @author xm.lin xm.lin@anxincloud.com
 * @author idefav
 * @Description ldap user service
 * @date 18-8-9 下午4:42
 */
public class LdapUserService implements UserService {

  private static final Logger logger = LoggerFactory.getLogger(LdapUserService.class);

  /**
   * Server-side cap on the caller-supplied limit. The Portal user selectors request limit=100
   * and both search endpoints default to 10, so 100 does not affect any in-tree caller; API
   * consumers that need more can page with offset. Without a cap, any authenticated user could
   * export the whole directory (including inactive accounts) in one request by passing a huge
   * limit.
   */
  static final int MAX_LIMIT = 100;

  /**
   * Deepest offset+limit window a search may reach. Bounding the window also bounds how many
   * entries the LDAP server transfers to the Portal per request: a huge offset must not make
   * the server return the whole directory only for the Portal to slice it away. Searches that
   * need to go deeper should narrow the keyword instead.
   */
  static final int MAX_SEARCH_WINDOW = 10000;

  /**
   * Longest keyword accepted. Login ids and display names are far shorter than this, so a
   * longer keyword cannot match a real prefix; returning empty instead of building an
   * unbounded filter also bounds the escaped filter size (each character can expand to three
   * when escaped). Applies to the LDAP-filter branch and the group-search branch alike.
   */
  static final int MAX_KEYWORD_LENGTH = 256;

  private final LdapTemplate ldapTemplate;

  /**
   * ldap search base
   */
  @Value("${spring.ldap.base}")
  private String base;

  /**
   * user objectClass
   */
  @Value("${ldap.mapping.objectClass}")
  private String objectClassAttrName;

  /**
   * user LoginId
   */
  @Value("${ldap.mapping.loginId}")
  private String loginIdAttrName;

  /**
   * user displayName
   */
  @Value("${ldap.mapping.userDisplayName}")
  private String userDisplayNameAttrName;

  /**
   * email
   */
  @Value("${ldap.mapping.email}")
  private String emailAttrName;

  /**
   * Optional account status attribute. Missing or unmapped values keep users enabled.
   */
  @Value("${ldap.mapping.accountStatus:}")
  private String accountStatusAttrName;

  /**
   * rdn
   */
  @Value("${ldap.mapping.rdnKey:}")
  private String rdnKey;

  /**
   * memberOf
   */
  @Value("#{'${ldap.filter.memberOf:}'.split('\\|')}")
  private String[] memberOf;

  /**
   * group search base
   */
  @Value("${ldap.group.groupBase:}")
  private String groupBase;

  /**
   * group filter eg. (&(cn=apollo-admins)(&(member=*)))
   */
  @Value("${ldap.group.groupSearch:}")
  private String groupSearch;

  /**
   * group memberShip eg. member
   */
  @Value("${ldap.group.groupMembership:}")
  private String groupMembershipAttrName;

  private static final String MEMBER_OF_ATTR_NAME = "memberOf";
  private static final String MEMBER_UID_ATTR_NAME = "memberUid";
  private static final int ENABLED = 1;
  private static final int DISABLED = 0;
  private static final int USER_ACCOUNT_CONTROL_DISABLED = 0x2;

  public LdapUserService(final LdapTemplate ldapTemplate) {
    this.ldapTemplate = ldapTemplate;
  }

  /**
   * 用户信息Mapper
   */
  private final ContextMapper<UserInfo> ldapUserInfoMapper = (ctx) -> {
    DirContextAdapter contextAdapter = (DirContextAdapter) ctx;
    UserInfo userInfo = new UserInfo();
    userInfo.setUserId(contextAdapter.getStringAttribute(loginIdAttrName));
    userInfo.setName(contextAdapter.getStringAttribute(userDisplayNameAttrName));
    userInfo.setEmail(contextAdapter.getStringAttribute(emailAttrName));
    userInfo.setEnabled(resolveEnabled(contextAdapter));
    return userInfo;
  };

  /**
   * 查询条件
   */
  private ContainerCriteria ldapQueryCriteria() {
    ContainerCriteria criteria =
        query().searchScope(SearchScope.SUBTREE).where("objectClass").is(objectClassAttrName);
    if (memberOf.length > 0 && !StringUtils.isEmpty(memberOf[0])) {
      ContainerCriteria memberOfFilters = query().where(MEMBER_OF_ATTR_NAME).is(memberOf[0]);
      Arrays.stream(memberOf).skip(1)
          .forEach(filter -> memberOfFilters.or(MEMBER_OF_ATTR_NAME).is(filter));
      criteria.and(memberOfFilters);
    }
    return criteria;
  }

  /**
   * 根据entryDN查找用户信息
   *
   * @param member ldap EntryDN
   * @param userIds 用户ID列表
   */
  private UserInfo lookupUser(String member, List<String> userIds) {
    return ldapTemplate.lookup(member, (AttributesMapper<UserInfo>) attributes -> {
      UserInfo tmp = new UserInfo();
      Attribute emailAttribute = attributes.get(emailAttrName);
      if (emailAttribute != null && emailAttribute.get() != null) {
        tmp.setEmail(emailAttribute.get().toString());
      }
      Attribute loginIdAttribute = attributes.get(loginIdAttrName);
      if (loginIdAttribute != null && loginIdAttribute.get() != null) {
        tmp.setUserId(loginIdAttribute.get().toString());
      }
      Attribute userDisplayNameAttribute = attributes.get(userDisplayNameAttrName);
      if (userDisplayNameAttribute != null && userDisplayNameAttribute.get() != null) {
        tmp.setName(userDisplayNameAttribute.get().toString());
      }
      tmp.setEnabled(resolveEnabled(attributes));

      if (userIds != null) {
        if (userIds.stream().anyMatch(c -> c.equals(tmp.getUserId()))) {
          return tmp;
        }
        return null;
      }
      return tmp;

    });
  }

  private UserInfo searchUserById(String userId) {
    try {
      return ldapTemplate.searchForObject(query().where(loginIdAttrName).is(userId), ctx -> {
        UserInfo userInfo = new UserInfo();
        DirContextAdapter contextAdapter = (DirContextAdapter) ctx;
        userInfo.setEmail(contextAdapter.getStringAttribute(emailAttrName));
        userInfo.setName(contextAdapter.getStringAttribute(userDisplayNameAttrName));
        userInfo.setUserId(contextAdapter.getStringAttribute(loginIdAttrName));
        userInfo.setEnabled(resolveEnabled(contextAdapter));
        return userInfo;
      });
    } catch (EmptyResultDataAccessException ex) {
      // EmptyResultDataAccessException means no record found
      return null;
    }
  }

  /**
   * 按照group搜索用户
   *
   * @param groupBase group search base
   * @param groupSearch group filter
   * @param keyword user search keywords
   * @param userIds user id list
   */
  private List<UserInfo> searchUserInfoByGroup(String groupBase, String groupSearch, String keyword,
      List<String> userIds) {

    return ldapTemplate.searchForObject(groupBase, groupSearch, ctx -> {
      List<UserInfo> userInfos = new ArrayList<>();

      if (!MEMBER_UID_ATTR_NAME.equals(groupMembershipAttrName)) {
        String[] members = ((DirContextAdapter) ctx).getStringAttributes(groupMembershipAttrName);
        for (String item : members) {
          LdapName ldapName = LdapUtils.newLdapName(item);
          LdapName memberRdn = LdapUtils.removeFirst(ldapName, LdapUtils.newLdapName(base));
          if (keyword != null) {
            String rdnValue = LdapUtils.getValue(memberRdn, rdnKey).toString();
            if (rdnValue.toLowerCase().contains(keyword.toLowerCase())) {
              UserInfo userInfo = lookupUser(memberRdn.toString(), userIds);
              userInfos.add(userInfo);
            }
          } else {
            UserInfo userInfo = lookupUser(memberRdn.toString(), userIds);
            if (userInfo != null) {
              userInfos.add(userInfo);
            }
          }

        }
        return userInfos;
      }

      Set<String> memberUids =
          Sets.newHashSet(((DirContextAdapter) ctx).getStringAttributes(groupMembershipAttrName));
      if (!CollectionUtils.isEmpty(userIds)) {
        memberUids = Sets.intersection(memberUids, Sets.newHashSet(userIds));
      }
      for (String memberUid : memberUids) {
        UserInfo userInfo = searchUserById(memberUid);
        if (userInfo != null) {
          if (keyword != null) {
            if (userInfo.getUserId().toLowerCase().contains(keyword.toLowerCase())) {
              userInfos.add(userInfo);
            }
          } else {
            userInfos.add(userInfo);
          }
        }
      }
      return userInfos;
    });
  }

  @Override
  public List<UserInfo> searchUsers(String keyword, int offset, int limit,
      boolean includeInactiveUsers) {
    if (limit <= 0) {
      return Collections.emptyList();
    }
    int normalizedOffset = Math.max(offset, 0);
    if (normalizedOffset >= MAX_SEARCH_WINDOW) {
      return Collections.emptyList();
    }
    if (keyword != null && keyword.length() > MAX_KEYWORD_LENGTH) {
      return Collections.emptyList();
    }
    // Clamp rather than reject: an oversized limit still returns the first capped page, and
    // offset+limit is clamped to the search window so the fetch stays bounded.
    int effectiveLimit = Math.min(Math.min(limit, MAX_LIMIT), MAX_SEARCH_WINDOW - normalizedOffset);
    if (StringUtils.isNotBlank(groupSearch)) {
      List<UserInfo> users = searchUserInfoByGroup(groupBase, groupSearch, keyword, null).stream()
          .filter(user -> user != null && user.getUserId() != null)
          .collect(collectingAndThen(
              toCollection(() -> new TreeSet<>(Comparator.comparing(UserInfo::getUserId))),
              ArrayList::new));
      if (users.size() >= MAX_SEARCH_WINDOW) {
        logger.warn("LDAP group user search matched at least {} users; results beyond the "
            + "search window are not reachable, narrow the keyword", MAX_SEARCH_WINDOW);
      }
      return filterSortAndPage(users, normalizedOffset, effectiveLimit, includeInactiveUsers);
    }
    AndFilter filter = new AndFilter();
    filter.and(ldapQueryCriteria().filter());
    if (!Strings.isNullOrEmpty(keyword)) {
      // The keyword is a literal prefix: LdapEncoder.filterEncode escapes the LDAP filter
      // metacharacters (RFC 4515) so a keyword such as "*" or "*0*" cannot widen the search.
      // LikeFilter cannot be used here because it treats every '*' in its value as a wildcard
      // and would re-escape the backslashes introduced by escaping, so the prefix filter is
      // built explicitly. The attribute names come from server configuration, not from the
      // caller.
      String escapedKeyword = LdapEncoder.filterEncode(keyword);
      filter.and(new HardcodedFilter("(|(" + loginIdAttrName + "=" + escapedKeyword + "*)("
          + userDisplayNameAttrName + "=" + escapedKeyword + "*))"));
    }
    LdapQueryBuilder queryBuilder = query().searchScope(SearchScope.SUBTREE);
    // Inactive filtering happens after mapping because the account-status semantics (disabled
    // values, userAccountControl bit) cannot be expressed as a generic LDAP filter. When such
    // filtering is needed, fetching only offset+limit entries first could under-return a page
    // full of disabled accounts, so matches are fetched up to the search window and filtered
    // before paging. Otherwise the LDAP search itself is bounded with countLimit. Either way
    // the number of entries transferred per request is bounded; a keyword matching more than
    // the window may under-return and should be narrowed.
    boolean filterInactive = !includeInactiveUsers && !Strings.isNullOrEmpty(accountStatusAttrName);
    if (filterInactive) {
      queryBuilder.countLimit(MAX_SEARCH_WINDOW);
    } else {
      queryBuilder.countLimit(normalizedOffset + effectiveLimit);
    }
    LdapQuery ldapQuery = queryBuilder.filter(filter);
    List<UserInfo> users = ldapTemplate.search(ldapQuery, ldapUserInfoMapper);
    if (filterInactive) {
      if (users.size() >= MAX_SEARCH_WINDOW) {
        logger.warn(
            "LDAP user search matched at least {} users before inactive filtering; "
                + "results beyond the search window are not reachable, narrow the keyword",
            MAX_SEARCH_WINDOW);
      }
      return filterSortAndPage(users, normalizedOffset, effectiveLimit, includeInactiveUsers);
    }
    // LDAP defines no result order, and the fetched window is the server's arbitrary first
    // offset+limit entries in storage order, not in userId order. Slice first, then sort only
    // the sliced page for stable display: sorting the whole fetched window before slicing
    // would return the lexicographically largest entries of the prefix on every page,
    // duplicating earlier entries and dropping smaller ones on later pages. This still cannot
    // make deep pages globally exact (the window itself is arbitrary), only stable within
    // each page.
    List<UserInfo> paged = page(users, normalizedOffset, effectiveLimit);
    if (!paged.isEmpty()) {
      sortByUserId(paged);
    }
    return paged;
  }

  private List<UserInfo> filterSortAndPage(List<UserInfo> users, int offset, int limit,
      boolean includeInactiveUsers) {
    List<UserInfo> filtered = new ArrayList<>();
    for (UserInfo user : users) {
      if (user == null) {
        continue;
      }
      if (!includeInactiveUsers && user.getEnabled() == DISABLED
          && !Strings.isNullOrEmpty(accountStatusAttrName)) {
        continue;
      }
      filtered.add(user);
    }
    // LDAP defines no result order; sort so offset/limit pages are stable.
    sortByUserId(filtered);
    return page(filtered, offset, limit);
  }

  private static void sortByUserId(List<UserInfo> users) {
    users.sort(
        Comparator.comparing(UserInfo::getUserId, Comparator.nullsLast(Comparator.naturalOrder())));
  }

  private List<UserInfo> page(List<UserInfo> users, int offset, int limit) {
    if (offset >= users.size()) {
      return Collections.emptyList();
    }
    int end = (int) Math.min((long) offset + limit, users.size());
    return new ArrayList<>(users.subList(offset, end));
  }

  @Override
  public UserInfo findByUserId(String userId) {
    if (StringUtils.isNotBlank(groupSearch)) {
      List<UserInfo> lists =
          searchUserInfoByGroup(groupBase, groupSearch, null, Collections.singletonList(userId));
      if (lists != null && !lists.isEmpty() && lists.get(0) != null) {
        return lists.get(0);
      }
      return null;
    }

    try {
      return ldapTemplate.searchForObject(ldapQueryCriteria().and(loginIdAttrName).is(userId),
          ldapUserInfoMapper);
    } catch (EmptyResultDataAccessException ex) {
      // EmptyResultDataAccessException means no record found
      return null;
    }
  }

  @Override
  public List<UserInfo> findByUserIds(List<String> userIds) {
    if (CollectionUtils.isEmpty(userIds)) {
      return Collections.emptyList();
    }
    if (StringUtils.isNotBlank(groupSearch)) {
      return searchUserInfoByGroup(groupBase, groupSearch, null, userIds);
    }
    ContainerCriteria criteria = query().where(loginIdAttrName).is(userIds.get(0));
    userIds.stream().skip(1).forEach(userId -> criteria.or(loginIdAttrName).is(userId));
    return ldapTemplate.search(ldapQueryCriteria().and(criteria), ldapUserInfoMapper);
  }

  private int resolveEnabled(DirContextAdapter contextAdapter) {
    if (Strings.isNullOrEmpty(accountStatusAttrName)) {
      return ENABLED;
    }
    return resolveEnabled(contextAdapter.getStringAttribute(accountStatusAttrName));
  }

  private int resolveEnabled(Attributes attributes) throws javax.naming.NamingException {
    if (Strings.isNullOrEmpty(accountStatusAttrName)) {
      return ENABLED;
    }
    Attribute accountStatusAttribute = attributes.get(accountStatusAttrName);
    if (accountStatusAttribute == null || accountStatusAttribute.get() == null) {
      return ENABLED;
    }
    return resolveEnabled(accountStatusAttribute.get().toString());
  }

  private int resolveEnabled(String accountStatus) {
    if (Strings.isNullOrEmpty(accountStatus)) {
      return ENABLED;
    }
    String normalizedStatus = accountStatus.trim().toLowerCase();
    if (Strings.isNullOrEmpty(normalizedStatus)) {
      return ENABLED;
    }
    if ("useraccountcontrol".equalsIgnoreCase(accountStatusAttrName)) {
      try {
        int userAccountControl = Integer.parseInt(normalizedStatus);
        return (userAccountControl & USER_ACCOUNT_CONTROL_DISABLED) == 0 ? ENABLED : DISABLED;
      } catch (NumberFormatException ignored) {
        return ENABLED;
      }
    }
    if ("0".equals(normalizedStatus) || "false".equals(normalizedStatus)
        || "no".equals(normalizedStatus) || "disabled".equals(normalizedStatus)
        || "disable".equals(normalizedStatus) || "inactive".equals(normalizedStatus)
        || "locked".equals(normalizedStatus) || "lock".equals(normalizedStatus)
        || ("true".equals(normalizedStatus)
            && "nsaccountlock".equalsIgnoreCase(accountStatusAttrName))) {
      return DISABLED;
    }
    return ENABLED;
  }

}
