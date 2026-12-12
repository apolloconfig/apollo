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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.portal.entity.bo.UserInfo;
import com.unboundid.ldap.listener.InMemoryDirectoryServer;
import com.unboundid.ldap.listener.InMemoryDirectoryServerConfig;
import com.unboundid.ldap.listener.InMemoryListenerConfig;
import com.unboundid.ldap.sdk.Attribute;
import com.unboundid.ldap.sdk.Entry;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.mockito.ArgumentCaptor;
import org.springframework.ldap.core.ContextMapper;
import org.springframework.ldap.core.LdapTemplate;
import org.springframework.ldap.core.support.LdapContextSource;
import org.springframework.ldap.query.LdapQuery;

/**
 * Embedded-LDAP regression tests for {@link LdapUserService#searchUsers}: the keyword must be
 * matched as a literal prefix (LDAP filter metacharacters escaped), and offset, limit and
 * includeInactiveUsers must be honoured, and limit/offset must be capped server-side so one
 * request cannot export the whole directory. Directory: user00..user39 active,
 * departed00..departed09 disabled (employeeType mapped as accountStatus), one active user whose
 * uid literally contains a '*', and bulk000..bulk149 (objectClass person, so only visible when a
 * test switches the mapped objectClass) for the limit-cap tests.
 */
@Timeout(120)
class LdapUserServiceSearchTest {

  private static InMemoryDirectoryServer server;
  private static LdapTemplate ldapTemplate;

  private LdapUserService ldapUserService;

  @BeforeAll
  static void startDirectory() throws Exception {
    InMemoryDirectoryServerConfig config = new InMemoryDirectoryServerConfig("dc=example,dc=com");
    config.setListenerConfigs(InMemoryListenerConfig.createLDAPConfig("ldap", 0));
    // The default schema has no posixGroup/memberUid; these tests exercise service logic.
    config.setSchema(null);
    config.addAdditionalBindCredentials("cn=admin,dc=example,dc=com", "password");
    server = new InMemoryDirectoryServer(config);
    server.startListening();

    server.add(new Entry("dc=example,dc=com", new Attribute("objectClass", "domain"),
        new Attribute("dc", "example")));
    server.add(new Entry("ou=people,dc=example,dc=com",
        new Attribute("objectClass", "organizationalUnit"), new Attribute("ou", "people")));
    server.add(new Entry("ou=groups,dc=example,dc=com",
        new Attribute("objectClass", "organizationalUnit"), new Attribute("ou", "groups")));
    for (int i = 0; i < 40; i++) {
      server.add(user(String.format("user%02d", i), "Active Person", "active"));
    }
    for (int i = 0; i < 10; i++) {
      server.add(user(String.format("departed%02d", i), "Former Person", "disabled"));
    }
    server.add(new Entry("uid=zstar\\*user,ou=people,dc=example,dc=com",
        new Attribute("objectClass", "inetOrgPerson"), new Attribute("uid", "zstar*user"),
        new Attribute("cn", "Zstar Person"), new Attribute("sn", "Person"),
        new Attribute("displayName", "Zstar Person"), new Attribute("mail", "zstar@example.com"),
        new Attribute("employeeType", "active")));
    String[] members = new String[6];
    for (int i = 0; i < 5; i++) {
      members[i] = String.format("uid=user%02d,ou=people,dc=example,dc=com", i);
    }
    members[5] = "uid=departed00,ou=people,dc=example,dc=com";
    server.add(new Entry("cn=apollo-users,ou=groups,dc=example,dc=com",
        new Attribute("objectClass", "groupOfNames"), new Attribute("cn", "apollo-users"),
        new Attribute("member", members)));
    server.add(new Entry("cn=apollo-posix,ou=groups,dc=example,dc=com",
        new Attribute("objectClass", "posixGroup"), new Attribute("cn", "apollo-posix"),
        new Attribute("gidNumber", "1001"),
        new Attribute("memberUid", "user00", "user01", "departed00")));
    for (int i = 0; i < 150; i++) {
      String uid = String.format("bulk%03d", i);
      Entry entry = new Entry("uid=" + uid + ",ou=people,dc=example,dc=com",
          new Attribute("objectClass", "person"), new Attribute("uid", uid),
          new Attribute("cn", "Bulk Person"), new Attribute("sn", "Person"),
          new Attribute("displayName", "Bulk Person"), new Attribute("mail", uid + "@example.com"),
          new Attribute("employeeType", "active"));
      if (i < 3) {
        entry.addAttribute(new Attribute("memberOf", "cn=team-a,ou=groups,dc=example,dc=com"));
      }
      server.add(entry);
    }

    LdapContextSource contextSource = new LdapContextSource();
    contextSource.setUrl("ldap://localhost:" + server.getListenPort());
    contextSource.setBase("dc=example,dc=com");
    contextSource.setUserDn("cn=admin,dc=example,dc=com");
    contextSource.setPassword("password");
    contextSource.afterPropertiesSet();
    ldapTemplate = new LdapTemplate(contextSource);
    // Mirrors the Portal AuthConfiguration.
    ldapTemplate.setIgnorePartialResultException(true);
    ldapTemplate.setIgnoreSizeLimitExceededException(true);
  }

  @AfterAll
  static void stopDirectory() {
    if (server != null) {
      server.shutDown(true);
    }
  }

  @BeforeEach
  void setUp() throws Exception {
    ldapUserService = new LdapUserService(ldapTemplate);
    setField("base", "dc=example,dc=com");
    setField("objectClassAttrName", "inetOrgPerson");
    setField("loginIdAttrName", "uid");
    setField("userDisplayNameAttrName", "displayName");
    setField("emailAttrName", "mail");
    setField("accountStatusAttrName", "employeeType");
    setField("rdnKey", "uid");
    setField("memberOf", new String[] {""});
    setField("groupBase", "");
    setField("groupSearch", "");
    setField("groupMembershipAttrName", "member");
  }

  @Test
  void wildcardKeywordDoesNotReturnWholeDirectory() {
    assertEquals(Collections.emptyList(), ids(ldapUserService.searchUsers("*", 0, 10, false)));
    assertEquals(Collections.emptyList(), ids(ldapUserService.searchUsers("*", 0, 10, true)));
  }

  @Test
  void substringWildcardInjectionIsLiteral() {
    assertEquals(Collections.emptyList(), ids(ldapUserService.searchUsers("*0*", 0, 10, true)));
    // '0' appears inside uids but is not a prefix of any uid or display name.
    assertEquals(Collections.emptyList(), ids(ldapUserService.searchUsers("0", 0, 10, true)));
  }

  @Test
  void literalStarInKeywordMatchesLiterally() {
    assertEquals(Collections.singletonList("zstar*user"),
        ids(ldapUserService.searchUsers("zstar*", 0, 10, false)));
    assertEquals(Collections.singletonList("zstar*user"),
        ids(ldapUserService.searchUsers("zstar", 0, 10, false)));
  }

  @Test
  void filterMetacharactersDoNotBreakOrWidenSearch() {
    assertTrue(ldapUserService.searchUsers("a)(|(uid=*)(uid=", 0, 10, true).isEmpty());
    assertTrue(ldapUserService.searchUsers("user\\", 0, 10, true).isEmpty());
    assertTrue(ldapUserService.searchUsers("(user", 0, 10, true).isEmpty());
    assertTrue(ldapUserService.searchUsers("user\u0000", 0, 10, true).isEmpty());
  }

  @Test
  void emptyKeywordIsBoundedByLimitAndExcludesInactive() {
    assertEquals(Arrays.asList("user00", "user01", "user02", "user03", "user04", "user05", "user06",
        "user07", "user08", "user09"), ids(ldapUserService.searchUsers("", 0, 10, false)));
    assertEquals(
        Arrays.asList("departed00", "departed01", "departed02", "departed03", "departed04"),
        ids(ldapUserService.searchUsers("", 0, 5, true)));
  }

  @Test
  void limitAndOffsetAreHonoured() {
    assertEquals(Arrays.asList("user10", "user11", "user12"),
        ids(ldapUserService.searchUsers("user1", 0, 3, false)));
    assertEquals(Arrays.asList("user13", "user14", "user15"),
        ids(ldapUserService.searchUsers("user1", 3, 3, false)));
    assertEquals(Collections.singletonList("user19"),
        ids(ldapUserService.searchUsers("user1", 9, 3, false)));
    assertTrue(ldapUserService.searchUsers("user1", 10, 3, false).isEmpty());
    assertTrue(ldapUserService.searchUsers("user1", 0, 0, false).isEmpty());
    assertEquals(Arrays.asList("user10", "user11", "user12"),
        ids(ldapUserService.searchUsers("user1", -5, 3, false)));
  }

  @Test
  void inactiveUsersFilteredUnlessIncluded() {
    assertTrue(ldapUserService.searchUsers("departed", 0, 10, false).isEmpty());
    List<UserInfo> departed = ldapUserService.searchUsers("departed", 0, 10, true);
    assertEquals(10, departed.size());
    for (UserInfo user : departed) {
      assertEquals(0, user.getEnabled());
    }
    assertEquals(Arrays.asList("departed03", "departed04", "departed05"),
        ids(ldapUserService.searchUsers("departed", 3, 3, true)));
  }

  @Test
  void normalPrefixSearchStillWorks() {
    assertEquals(Collections.singletonList("user01"),
        ids(ldapUserService.searchUsers("user01", 0, 10, false)));
    assertEquals(Arrays.asList("user00", "user01", "user02"),
        ids(ldapUserService.searchUsers("Active", 0, 3, false)));
    assertTrue(ldapUserService.searchUsers("zzz", 0, 10, false).isEmpty());
    List<UserInfo> one = ldapUserService.searchUsers("user01", 0, 10, false);
    assertEquals("user01@example.com", one.get(0).getEmail());
    assertEquals(1, one.get(0).getEnabled());
  }

  @Test
  void groupSearchHonoursPagingAndInactiveFilter() throws Exception {
    setField("groupBase", "ou=groups");
    setField("groupSearch", "(cn=apollo-users)");

    assertEquals(Arrays.asList("user00", "user01"),
        ids(ldapUserService.searchUsers("", 0, 2, false)));
    assertEquals(Arrays.asList("user02", "user03"),
        ids(ldapUserService.searchUsers("", 2, 2, false)));
    assertEquals(Arrays.asList("departed00", "user00", "user01", "user02", "user03", "user04"),
        ids(ldapUserService.searchUsers("", 0, 10, true)));
    assertTrue(ldapUserService.searchUsers("*", 0, 10, false).isEmpty());
    assertEquals(Arrays.asList("user00", "user01", "user02", "user03", "user04"),
        ids(ldapUserService.searchUsers("user0", 0, 10, false)));
    assertTrue(ldapUserService.searchUsers("departed", 0, 10, false).isEmpty());
    assertEquals(Collections.singletonList("departed00"),
        ids(ldapUserService.searchUsers("departed", 0, 10, true)));
  }

  @Test
  void oversizedLimitIsCappedServerSide() throws Exception {
    setField("objectClassAttrName", "person");
    // 150 entries match; a caller-supplied huge limit must not export all of them.
    List<UserInfo> capped = ldapUserService.searchUsers("", 0, 1000000, true);
    assertEquals(100, capped.size());
    List<String> cappedIds = ids(capped);
    List<String> sorted = new ArrayList<>(cappedIds);
    Collections.sort(sorted);
    assertEquals(sorted, cappedIds);
    assertEquals(100, ldapUserService.searchUsers("bulk", 0, 101, true).size());
    assertEquals(100, ldapUserService.searchUsers("bulk", 0, 100, true).size());
    assertEquals(100, ldapUserService.searchUsers("", 0, 1000000, false).size());
    // A legitimate limit at or below the cap is unaffected.
    assertEquals(Arrays.asList("bulk000", "bulk001", "bulk002"),
        ids(ldapUserService.searchUsers("bulk00", 0, 3, false)));
    assertEquals(Collections.singletonList("bulk149"),
        ids(ldapUserService.searchUsers("bulk149", 0, 100, true)));
  }

  @Test
  void oversizedOffsetReturnsEmptyWithoutUnboundedFetch() throws Exception {
    setField("objectClassAttrName", "person");
    assertTrue(ldapUserService.searchUsers("", 100000000, 10, true).isEmpty());
    assertTrue(ldapUserService.searchUsers("", 10000, 10, true).isEmpty());
    assertTrue(ldapUserService.searchUsers("", Integer.MAX_VALUE, 1000000, true).isEmpty());
  }

  @Test
  void searchWindowIsBoundedAtTheLdapQueryLevel() throws Exception {
    LdapTemplate template = mock(LdapTemplate.class);
    List<UserInfo> many = new ArrayList<>();
    for (int i = 0; i < 200; i++) {
      UserInfo user = new UserInfo();
      user.setUserId(String.format("stub%03d", i));
      user.setEnabled(1);
      many.add(user);
    }
    when(template.search(any(LdapQuery.class), any(ContextMapper.class))).thenReturn(many);
    LdapUserService service = new LdapUserService(template);
    setField(service, "base", "dc=example,dc=com");
    setField(service, "objectClassAttrName", "inetOrgPerson");
    setField(service, "loginIdAttrName", "uid");
    setField(service, "userDisplayNameAttrName", "displayName");
    setField(service, "emailAttrName", "mail");
    setField(service, "accountStatusAttrName", "employeeType");
    setField(service, "rdnKey", "uid");
    setField(service, "memberOf", new String[] {""});
    setField(service, "groupBase", "");
    setField(service, "groupSearch", "");
    setField(service, "groupMembershipAttrName", "member");

    // Oversized limit: the LDAP countLimit itself is capped, not just the response page.
    assertEquals(100, service.searchUsers("", 0, 1000000, true).size());
    ArgumentCaptor<LdapQuery> captor = ArgumentCaptor.forClass(LdapQuery.class);
    verify(template).search(captor.capture(), any(ContextMapper.class));
    assertEquals(Integer.valueOf(100), captor.getValue().countLimit());

    // offset+limit beyond the search window is clamped to the window.
    reset(template);
    when(template.search(any(LdapQuery.class), any(ContextMapper.class))).thenReturn(many);
    service.searchUsers("", 9995, 100, true);
    captor = ArgumentCaptor.forClass(LdapQuery.class);
    verify(template).search(captor.capture(), any(ContextMapper.class));
    assertEquals(Integer.valueOf(10000), captor.getValue().countLimit());

    // The inactive-filtering branch fetches before filtering, but that fetch is bounded too.
    reset(template);
    when(template.search(any(LdapQuery.class), any(ContextMapper.class))).thenReturn(many);
    assertEquals(100, service.searchUsers("", 0, 1000000, false).size());
    captor = ArgumentCaptor.forClass(LdapQuery.class);
    verify(template).search(captor.capture(), any(ContextMapper.class));
    assertEquals(Integer.valueOf(10000), captor.getValue().countLimit());

    // An offset at or beyond the window does not query LDAP at all.
    reset(template);
    assertTrue(service.searchUsers("", 100000000, 10, true).isEmpty());
    verify(template, never()).search(any(LdapQuery.class), any(ContextMapper.class));
  }

  @Test
  void unsortedServerOrderDoesNotDuplicatePages() throws Exception {
    // Real directories return entries in storage/entryID order, not userId order. The mock
    // therefore honours countLimit by returning only the first countLimit entries of a
    // reverse-ordered directory: sorting the whole fetched prefix before slicing would
    // return the lexicographically largest entries on every page.
    List<UserInfo> reverse = new ArrayList<>();
    for (int i = 9; i >= 0; i--) {
      UserInfo user = new UserInfo();
      user.setUserId(String.format("user%02d", i));
      user.setEnabled(1);
      reverse.add(user);
    }
    LdapTemplate template = mock(LdapTemplate.class);
    when(template.search(any(LdapQuery.class), any(ContextMapper.class))).thenAnswer(invocation -> {
      LdapQuery ldapQuery = invocation.getArgument(0);
      int countLimit = ldapQuery.countLimit() == null ? reverse.size() : ldapQuery.countLimit();
      return new ArrayList<>(reverse.subList(0, Math.min(countLimit, reverse.size())));
    });
    LdapUserService service = new LdapUserService(template);
    setField(service, "base", "dc=example,dc=com");
    setField(service, "objectClassAttrName", "inetOrgPerson");
    setField(service, "loginIdAttrName", "uid");
    setField(service, "userDisplayNameAttrName", "displayName");
    setField(service, "emailAttrName", "mail");
    setField(service, "accountStatusAttrName", "employeeType");
    setField(service, "rdnKey", "uid");
    setField(service, "memberOf", new String[] {""});
    setField(service, "groupBase", "");
    setField(service, "groupSearch", "");
    setField(service, "groupMembershipAttrName", "member");

    assertEquals(Arrays.asList("user07", "user08", "user09"),
        ids(service.searchUsers("", 0, 3, true)));
    assertEquals(Arrays.asList("user04", "user05", "user06"),
        ids(service.searchUsers("", 3, 3, true)));
    assertEquals(Arrays.asList("user01", "user02", "user03"),
        ids(service.searchUsers("", 6, 3, true)));
    assertEquals(Collections.singletonList("user00"), ids(service.searchUsers("", 9, 3, true)));
  }

  @Test
  void oversizedKeywordReturnsEmptyWithoutQueryingLdap() throws Exception {
    LdapTemplate template = mock(LdapTemplate.class);
    when(template.search(any(LdapQuery.class), any(ContextMapper.class)))
        .thenReturn(Collections.emptyList());
    LdapUserService service = new LdapUserService(template);
    setField(service, "base", "dc=example,dc=com");
    setField(service, "objectClassAttrName", "inetOrgPerson");
    setField(service, "loginIdAttrName", "uid");
    setField(service, "userDisplayNameAttrName", "displayName");
    setField(service, "emailAttrName", "mail");
    setField(service, "accountStatusAttrName", "employeeType");
    setField(service, "rdnKey", "uid");
    setField(service, "memberOf", new String[] {""});
    setField(service, "groupBase", "");
    setField(service, "groupSearch", "");
    setField(service, "groupMembershipAttrName", "member");

    assertTrue(service.searchUsers("a".repeat(257), 0, 10, true).isEmpty());
    verify(template, never()).search(any(LdapQuery.class), any(ContextMapper.class));
    assertTrue(service.searchUsers("a".repeat(256), 0, 10, true).isEmpty());
    verify(template).search(any(LdapQuery.class), any(ContextMapper.class));
  }

  @Test
  void nullKeywordAndNegativeLimitAreBounded() {
    assertEquals(Arrays.asList("user00", "user01", "user02", "user03", "user04"),
        ids(ldapUserService.searchUsers(null, 0, 5, false)));
    assertTrue(ldapUserService.searchUsers("user1", 0, -1, false).isEmpty());
  }

  @Test
  void memberOfFilterCombinesWithKeywordPrefix() throws Exception {
    setField("objectClassAttrName", "person");
    setField("memberOf", new String[] {"cn=team-a,ou=groups,dc=example,dc=com"});
    assertEquals(Arrays.asList("bulk000", "bulk001", "bulk002"),
        ids(ldapUserService.searchUsers("bulk", 0, 10, false)));
    assertEquals(Collections.singletonList("bulk001"),
        ids(ldapUserService.searchUsers("bulk001", 0, 10, false)));
    assertTrue(ldapUserService.searchUsers("bulk010", 0, 10, false).isEmpty());
    assertTrue(ldapUserService.searchUsers("*", 0, 10, false).isEmpty());
  }

  @Test
  void unmappedAccountStatusKeepsUsersEnabledAndBounded() throws Exception {
    setField("accountStatusAttrName", "");
    List<UserInfo> departed = ldapUserService.searchUsers("departed", 0, 10, false);
    assertEquals(10, departed.size());
    for (UserInfo user : departed) {
      assertEquals(1, user.getEnabled());
    }
    assertEquals(5, ldapUserService.searchUsers("", 0, 5, false).size());
  }

  @Test
  void memberUidGroupSearchHonoursPagingAndInactiveFilter() throws Exception {
    setField("groupBase", "ou=groups");
    setField("groupSearch", "(cn=apollo-posix)");
    setField("groupMembershipAttrName", "memberUid");

    assertEquals(Arrays.asList("user00", "user01"),
        ids(ldapUserService.searchUsers("", 0, 2, false)));
    assertEquals(Arrays.asList("departed00", "user00", "user01"),
        ids(ldapUserService.searchUsers("", 0, 10, true)));
    assertTrue(ldapUserService.searchUsers("departed", 0, 10, false).isEmpty());
    assertEquals(Collections.singletonList("departed00"),
        ids(ldapUserService.searchUsers("departed", 0, 10, true)));
  }

  private static Entry user(String uid, String displayName, String status) {
    return new Entry("uid=" + uid + ",ou=people,dc=example,dc=com",
        new Attribute("objectClass", "inetOrgPerson"), new Attribute("uid", uid),
        new Attribute("cn", displayName), new Attribute("sn", "Person"),
        new Attribute("displayName", displayName), new Attribute("mail", uid + "@example.com"),
        new Attribute("employeeType", status));
  }

  private void setField(String name, Object value) throws Exception {
    setField(ldapUserService, name, value);
  }

  private static void setField(LdapUserService service, String name, Object value)
      throws Exception {
    Field field = LdapUserService.class.getDeclaredField(name);
    field.setAccessible(true);
    field.set(service, value);
  }

  private static List<String> ids(List<UserInfo> users) {
    List<String> ids = new ArrayList<>();
    for (UserInfo user : users) {
      ids.add(user.getUserId());
    }
    return ids;
  }
}
