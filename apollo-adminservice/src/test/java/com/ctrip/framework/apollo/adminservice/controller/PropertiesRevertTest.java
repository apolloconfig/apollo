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
package com.ctrip.framework.apollo.adminservice.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.awaitility.Awaitility.await;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import com.ctrip.framework.apollo.biz.config.BizConfig;
import com.ctrip.framework.apollo.biz.entity.GrayReleaseRule;
import com.ctrip.framework.apollo.biz.entity.Item;
import com.ctrip.framework.apollo.biz.entity.Namespace;
import com.ctrip.framework.apollo.biz.entity.Release;
import com.ctrip.framework.apollo.biz.entity.ReleaseHistory;
import com.ctrip.framework.apollo.biz.message.MessageSender;
import com.ctrip.framework.apollo.biz.repository.GrayReleaseRuleRepository;
import com.ctrip.framework.apollo.biz.repository.NamespaceRepository;
import com.ctrip.framework.apollo.biz.repository.ReleaseHistoryRepository;
import com.ctrip.framework.apollo.biz.repository.ReleaseRepository;
import com.ctrip.framework.apollo.biz.service.ItemService;
import com.ctrip.framework.apollo.biz.service.NamespaceBranchService;
import com.ctrip.framework.apollo.biz.service.ReleaseHistoryService;
import com.ctrip.framework.apollo.biz.service.ReleaseService;
import com.ctrip.framework.apollo.common.constants.NamespaceBranchStatus;
import com.ctrip.framework.apollo.common.constants.ReleaseOperation;
import com.ctrip.framework.apollo.common.dto.GrayReleaseRuleDTO;
import com.ctrip.framework.apollo.common.dto.GrayReleaseRuleItemDTO;
import com.ctrip.framework.apollo.common.dto.ItemChangeSets;
import com.ctrip.framework.apollo.common.dto.ItemDTO;
import com.ctrip.framework.apollo.common.dto.NamespaceDTO;
import com.ctrip.framework.apollo.common.dto.ReleaseDTO;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import jakarta.persistence.LockModeType;
import java.sql.Connection;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.Before;
import org.junit.Test;
import org.mockito.InOrder;
import org.mockito.stubbing.Answer;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.DefaultTransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Exercises publication, rollback and the subsequent explicit editor revert. */
@TestPropertySource(
    properties = "spring.datasource.hikari.transaction-isolation=TRANSACTION_REPEATABLE_READ")
@Sql("/controller/test-itemset.sql")
@Sql(statements = "UPDATE \"AppNamespace\" SET Format = 'properties' WHERE AppId = 'someAppId'")
@Sql(scripts = "/controller/cleanup.sql",
    statements = {"DELETE FROM \"ReleaseHistory\" WHERE AppId = 'someAppId'",
        "DELETE FROM \"Release\" WHERE AppId = 'someAppId'",
        "DELETE FROM \"GrayReleaseRule\" WHERE AppId = 'someAppId'"},
    executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
public class PropertiesRevertTest extends AbstractControllerTest {
  private static final String APP = "someAppId";
  private static final String CLUSTER = "default";
  private static final String NAME = "application";

  @Autowired
  private JdbcTemplate jdbc;
  @Autowired
  private NamespaceBranchService branchService;
  @Autowired
  private ItemService itemService;
  @Autowired
  private ReleaseService releaseService;
  @Autowired
  private ItemSetController itemSets;
  @Autowired
  private ItemController items;
  @Autowired
  private NamespaceController namespaces;
  @Autowired
  private NamespaceBranchController branches;
  @Autowired
  private ReleaseController releases;
  @Autowired
  private ReleaseHistoryController history;
  @Autowired
  private ReleaseHistoryService historyService;
  @Autowired
  private PlatformTransactionManager transactions;
  @MockitoSpyBean
  private NamespaceRepository namespaceRepository;
  @MockitoSpyBean
  private ReleaseRepository releaseRepository;
  @MockitoSpyBean
  private ReleaseHistoryRepository historyRepository;
  @MockitoSpyBean
  private GrayReleaseRuleRepository ruleRepository;
  @MockitoSpyBean
  private BizConfig bizConfig;
  @MockitoBean
  private MessageSender messageSender;

  private long namespaceId;

  @Before
  public void setUp() {
    namespaceId = namespaces.get(APP, CLUSTER, NAME).getId();
  }

  @Test
  public void restoreDeletedCommentAndBlankLineOnlyOnRevert() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("", "", "# A", 1));
    original.addCreateItem(row("", "", "", 2));
    original.addCreateItem(row("a", "1", "description", 3));
    save(original);
    ReleaseDTO first = publish("first");
    assertThat(first.getConfigurations()).isEqualTo("{\"a\":\"1\"}");
    assertThat(
        history
            .findReleaseHistoryByReleaseIdAndOperation(first.getId(),
                ReleaseOperation.NORMAL_RELEASE, PageRequest.of(0, 1))
            .getContent().get(0).getOperationContext())
        .containsOnlyKeys("isEmergencyPublish");

    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(before.get(0));
    edit.addDeleteItem(before.get(1));
    ItemDTO a = before.get(2);
    a.setValue("2");
    a.setLineNum(1);
    edit.addUpdateItem(a);
    save(edit);
    publish("middle");
    ReleaseDTO next = publish("next");
    releases.rollback(next.getId(), first.getId(), "publisher");
    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("2");

    ItemChangeSets revert = revertTo(first);
    a.setValue("1");
    revert.addUpdateItem(a);
    save(revert);
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("# A", "", "description");
    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("", "", "1");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
    save(revertTo(first));
    assertThat(rows()).extracting(ItemDTO::getLineNum).containsExactly(1, 2, 3);
  }

  @Test
  public void restoredKeyMustNotShareTheNextCommentsLine() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("", "", "# A", 1));
    original.addCreateItem(row("a", "1", "", 2));
    original.addCreateItem(row("", "", "! B", 3));
    original.addCreateItem(row("b", "1", "", 4));
    save(original);
    ReleaseDTO first = publish("first");
    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(before.get(1));
    before.get(2).setLineNum(2);
    before.get(3).setLineNum(3);
    edit.addUpdateItem(before.get(2));
    edit.addUpdateItem(before.get(3));
    save(edit);
    releases.rollback(publish("next").getId(), -1, "publisher");

    ItemChangeSets revert = revertTo(first);
    revert.addCreateItem(row("a", "1", "", 2));
    save(revert);
    List<ItemDTO> restored = rows();
    assertThat(restored).extracting(ItemDTO::getLineNum).containsExactly(1, 2, 3, 4);
    assertThat(restored).extracting(ItemDTO::getKey).containsExactly("", "a", "", "b");
    assertThat(restored).extracting(ItemDTO::getComment).containsExactly("# A", "", "! B", "");
  }

  @Test
  public void emptyTargetMustNotResurrectAnOlderComment() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("", "", "# obsolete", 1));
    original.addCreateItem(row("a", "1", "", 2));
    save(original);
    publish("old");
    ItemChangeSets delete = new ItemChangeSets();
    delete.addDeleteItem(rows().get(0));
    save(delete);
    ReleaseDTO target = publish("target");
    ItemChangeSets add = new ItemChangeSets();
    add.addCreateItem(row("", "", "# new", 1));
    save(add);
    ReleaseDTO latest = publish("latest");
    assertThrows(BadRequestException.class, () -> save(revertTo(target)));
    releases.rollback(latest.getId(), target.getId(), "publisher");
    save(revertTo(target));
    assertThat(rows()).extracting(ItemDTO::getKey).containsExactly("a");
  }

  @Test
  public void legacyReleaseKeepsCurrentCommentsAndAvoidsLineCollisions() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("", "", "# old", 2));
    original.addCreateItem(row("b", "2", "", 3));
    save(original);
    publish("earlier");
    ReleaseDTO target = publish("legacy");
    jdbc.update("UPDATE \"ReleaseHistory\" SET OperationContext = '{}' WHERE ReleaseId = ?",
        target.getId());
    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(before.get(0));
    ItemDTO comment = before.get(1);
    comment.setLineNum(1);
    comment.setComment("# current");
    edit.addUpdateItem(comment);
    save(edit);
    releases.rollback(publish("next").getId(), target.getId(), "publisher");
    ItemChangeSets revert = revertTo(target);
    revert.addCreateItem(row("a", "1", "", 1));
    save(revert);
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# current", "");
    assertThat(rows()).extracting(ItemDTO::getLineNum).containsExactly(1, 2, 3);
  }

  @Test
  public void commentOnlyEditRestoresRepeatedAndTrailingRows() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("", "", "# same", 1));
    original.addCreateItem(row("a", "1", "", 2));
    original.addCreateItem(row("", "", "# same", 3));
    original.addCreateItem(row("", "", "", 4));
    save(original);
    ReleaseDTO target = publish("first");
    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    before.get(0).setComment("! changed");
    edit.addUpdateItem(before.get(0));
    edit.addDeleteItem(before.get(2));
    edit.addDeleteItem(before.get(3));
    save(edit);
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, true);

    // Exercise JSON binding even though the Portal has no key/value changes to submit.
    ItemChangeSets revert = revertTo(target);
    revert.setDataChangeLastModifiedBy("editor");
    restTemplate.postForEntity(
        url("/apps/{appId}/clusters/{clusterName}/namespaces/{name}/itemset"), revert, Void.class,
        APP, CLUSTER, NAME);
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("# same", "", "# same", "");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void restoredCommentDoesNotHideDeletedKey() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("", "", "# c", 2));
    original.addCreateItem(row("b", "2", "", 3));
    save(original);
    publish("initial");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);

    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(before.get(2));
    ItemDTO comment = before.get(1);
    comment.setComment("# changed");
    edit.addUpdateItem(comment);
    save(edit);
    comment.setComment("# c");
    ItemChangeSets restoreComment = new ItemChangeSets();
    restoreComment.addUpdateItem(comment);
    save(restoreComment);

    assertThat(rows()).extracting(ItemDTO::getKey).containsExactly("a", "");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, true);
  }

  @Test
  public void emptyLayoutRestoresPublishedKeyOrder() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("b", "2", "", 2));
    original.addCreateItem(row("c", "3", "", 3));
    save(original);
    ReleaseDTO release = publish("initial");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
    List<ItemDTO> before = rows();
    before.get(0).setLineNum(2);
    before.get(1).setLineNum(3);
    before.get(2).setLineNum(1);
    ItemChangeSets reorder = new ItemChangeSets();
    reorder.setUpdateItems(before);
    save(reorder);
    assertThat(rows()).extracting(ItemDTO::getKey).containsExactly("c", "a", "b");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, true);

    save(revertTo(release));
    assertThat(rows()).extracting(ItemDTO::getKey).containsExactly("a", "b", "c");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void commentOffsetsFollowPublishedKeysWhenDuplicateRowsAreRemoved() {
    ReleaseDTO release = publishDuplicateKey();
    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(before.get(0));
    edit.addDeleteItem(before.get(2));
    save(edit);

    save(revertTo(release));
    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("2", "");
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# tail");
    assertThat(rows()).extracting(ItemDTO::getLineNum).containsExactly(1, 2);
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void revertPreservesDuplicateEditorRowsWithoutLineCollisions() {
    ReleaseDTO release = publishDuplicateKey();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(rows().get(2));
    save(edit);

    save(revertTo(release));
    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("1", "2", "");
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "", "# tail");
    assertThat(rows()).extracting(ItemDTO::getLineNum).containsExactly(1, 2, 3);
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void rollbackRestoresCommentBetweenDuplicateKeys() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("", "", "# 说明", 2));
    original.addCreateItem(row("a", "2", "", 3));
    save(original);
    ReleaseDTO target = publish("between");
    assertThat(target.getConfigurations()).isEqualTo("{\"a\":\"2\"}");

    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(rows().get(1));
    save(edit);
    releases.rollback(publish("without comment").getId(), target.getId(), "publisher");

    save(revertTo(target));
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# 说明", "");
    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("1", "", "2");
    assertThat(rows()).extracting(ItemDTO::getLineNum).containsExactly(1, 2, 3);
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void movingCommentAcrossOnlyADuplicateKeyIsUnpublished() {
    ReleaseDTO target = publishDuplicateKey();
    List<ItemDTO> before = rows();
    before.get(1).setLineNum(3);
    before.get(2).setLineNum(2);
    ItemChangeSets move = new ItemChangeSets();
    move.addUpdateItem(before.get(1));
    move.addUpdateItem(before.get(2));
    save(move);

    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# tail", "");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, true);
    save(revertTo(target));
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "", "# tail");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void retentionKeepsInterleavedKeysBlankLinesAndRepeatedComments() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("", "", "# start", 1));
    original.addCreateItem(row("a", "1", "", 2));
    original.addCreateItem(row("", "", "# same", 3));
    original.addCreateItem(row("b", "x", "", 4));
    original.addCreateItem(row("", "", "", 5));
    original.addCreateItem(row("a", "2", "", 6));
    original.addCreateItem(row("", "", "# same", 7));
    original.addCreateItem(row("b", "y", "", 8));
    original.addCreateItem(row("a", "3", "", 9));
    original.addCreateItem(row("", "", "! end", 10));
    save(original);
    ReleaseDTO target = publish("interleaved");
    assertThat(target.getConfigurations()).isEqualTo("{\"a\":\"3\",\"b\":\"y\"}");
    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    before.stream().filter(item -> item.getKey().isEmpty()).forEach(edit::addDeleteItem);
    save(edit);
    ReleaseDTO next = publish("keys only");
    retainOneHistory();
    assertThat(history.findReleaseHistoriesByNamespace(APP, CLUSTER, NAME, PageRequest.of(0, 1))
        .getContent().get(0).getOperationContext()).containsOnlyKeys("isEmergencyPublish");
    releases.rollback(next.getId(), target.getId(), "publisher");
    retainOneHistory();
    assertThat(history.findReleaseHistoriesByNamespace(APP, CLUSTER, NAME, PageRequest.of(0, 1))
        .getContent().get(0).getOperationContext()).isEmpty();

    save(revertTo(target));
    List<ItemDTO> restored = rows();
    assertThat(restored)
        .usingRecursiveFieldByFieldElementComparatorOnFields("key", "value", "comment", "lineNum")
        .containsExactlyElementsOf(before);
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
    save(revertTo(target));
    assertThat(rows()).extracting(ItemDTO::getId)
        .containsExactlyElementsOf(restored.stream().map(ItemDTO::getId).toList());
  }

  @Test
  public void extraDraftDuplicateDoesNotDisplaceAPublishedMiddleComment() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("", "", "# middle", 2));
    original.addCreateItem(row("a", "2", "", 3));
    original.addCreateItem(row("", "", "# tail", 4));
    save(original);
    ReleaseDTO target = publish("two occurrences");
    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(before.get(1));
    edit.addDeleteItem(before.get(3));
    edit.addCreateItem(row("a", "2", "", 5));
    save(edit);

    save(revertTo(target));
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# middle", "", "",
        "# tail");
    assertThat(rows()).extracting(ItemDTO::getLineNum).containsExactly(1, 2, 3, 4, 5);
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void reducedDuplicatesKeepBothCommentsAndRecreatedKeyInOrder() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("", "", "# middle", 2));
    original.addCreateItem(row("a", "2", "", 3));
    original.addCreateItem(row("", "", "# tail", 4));
    original.addCreateItem(row("b", "3", "", 5));
    save(original);
    ReleaseDTO target = publish("two occurrences");
    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    before.subList(1, 5).forEach(edit::addDeleteItem);
    save(edit);
    releases.rollback(publish("one remaining").getId(), target.getId(), "publisher");

    ItemChangeSets revert = revertTo(target);
    ItemDTO a = rows().get(0);
    a.setValue("2");
    revert.addUpdateItem(a);
    revert.addCreateItem(row("b", "3", "", 5));
    save(revert);

    List<ItemDTO> restored = rows();
    assertThat(restored).extracting(ItemDTO::getValue).containsExactly("2", "", "", "3");
    assertThat(restored).extracting(ItemDTO::getComment).containsExactly("", "# middle", "# tail",
        "");
    assertThat(restored).extracting(ItemDTO::getLineNum).containsExactly(1, 2, 3, 4);
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void movingOnlyARepeatedKeyIsUnpublishedEvenWithoutComments() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("b", "2", "", 2));
    original.addCreateItem(row("a", "3", "", 3));
    save(original);
    ReleaseDTO target = publish("interleaved keys");
    List<ItemDTO> before = rows();
    before.get(1).setLineNum(3);
    before.get(2).setLineNum(2);
    ItemChangeSets edit = new ItemChangeSets();
    edit.setUpdateItems(before);
    save(edit);

    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, true);
    save(revertTo(target));
    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("1", "2", "3");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void oldCommentOnlySnapshotStillUsesPublishedKeyOffsets() {
    ReleaseDTO target = publishDuplicateKey();
    jdbc.update("UPDATE \"ReleaseHistory\" SET OperationContext = ? WHERE ReleaseId = ?",
        "{\"commentLines\":{\"2\":\"# tail\"}}", target.getId());
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(rows().get(2));
    save(edit);

    save(revertTo(target));
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "", "# tail");
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void legacyPortalDeletionCoversEveryDraftOnlyOccurrence() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    save(original);
    ReleaseDTO release = publish("one key");
    ItemChangeSets edit = new ItemChangeSets();
    edit.addCreateItem(row("b", "2", "", 2));
    edit.addCreateItem(row("b", "3", "", 3));
    save(edit);
    List<ItemDTO> draft = rows();
    ItemChangeSets revert = revertTo(release);
    // An older Portal sends only the last ID for each key.
    revert.addDeleteItem(draft.get(2));

    assertThatCode(() -> save(revert)).doesNotThrowAnyException();
    assertThat(rows()).extracting(ItemDTO::getId).containsExactly(draft.get(0).getId());
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void fullDeleteListDoesNotDeletePublishedDuplicatesOrComments() {
    ReleaseDTO release = publishDuplicateKey();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addCreateItem(row("b", "2", "", 4));
    edit.addCreateItem(row("b", "3", "", 5));
    save(edit);
    List<ItemDTO> draft = rows();
    ItemChangeSets revert = revertTo(release);
    revert.addDeleteItem(draft.get(3));
    revert.addDeleteItem(draft.get(4));
    save(revert);

    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("1", "2", "");
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "", "# tail");
  }

  @Test
  public void legacyReleaseWithoutLayoutStillRevertsDraftOnlyDuplicates() {
    ReleaseDTO release = publishAndRemoveTrailingComment();
    jdbc.update("UPDATE \"ReleaseHistory\" SET OperationContext = '{}' WHERE ReleaseId = ?",
        release.getId());
    ItemChangeSets edit = new ItemChangeSets();
    edit.addCreateItem(row("b", "2", "", 2));
    edit.addCreateItem(row("b", "3", "", 3));
    edit.addCreateItem(row("", "", "# current", 4));
    save(edit);
    ItemChangeSets revert = revertTo(release);
    revert.addDeleteItem(rows().get(2));
    save(revert);

    assertThat(rows()).extracting(ItemDTO::getKey).containsExactly("a", "");
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# current");
  }

  @Test
  public void staleRevertCannotRemoveUnrelatedNewKeys() {
    ReleaseDTO release = publishDuplicateKey();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addCreateItem(row("b", "2", "", 4));
    edit.addCreateItem(row("b", "3", "", 5));
    save(edit);
    ItemChangeSets revert = revertTo(release);
    revert.addDeleteItem(rows().get(4));
    ItemChangeSets later = new ItemChangeSets();
    later.addCreateItem(row("c", "late", "", 6));
    save(later);

    assertThrows(BadRequestException.class, () -> save(revert));
    assertThat(rows()).extracting(ItemDTO::getKey).containsExactly("a", "a", "", "b", "b", "c");
  }

  @Test
  public void historyFiltersBothLayoutsAndPreservesMergeMetadataAfterCleanup() {
    ReleaseDTO first = publishDuplicateKey();
    PageRequest page = PageRequest.of(0, 1);
    assertThat(history.findReleaseHistoryByReleaseIdAndOperation(first.getId(),
        ReleaseOperation.NORMAL_RELEASE, page).getContent().get(0).getOperationContext())
        .containsOnlyKeys("isEmergencyPublish").containsEntry("isEmergencyPublish", false);
    ItemChangeSets change = new ItemChangeSets();
    change.setDataChangeLastModifiedBy("publisher");
    ReleaseDTO merged =
        releases.updateAndPublish(APP, CLUSTER, NAME, "merge", "preview", false, "", false, change);
    retainOneHistory();

    // Confirm this exercises all four private fields, including the transferred snapshot.
    String stored = historyService.findReleaseHistoriesByNamespace(APP, CLUSTER, NAME, page)
        .getContent().get(0).getOperationContext();
    assertThat(stored).contains("commentLines", "repeatedKeyLines", "previousCommentLines",
        "previousRepeatedKeyLines", "# tail");
    int operation = ReleaseOperation.GRAY_RELEASE_MERGE_TO_MASTER;
    var byRelease =
        history.findReleaseHistoryByReleaseIdAndOperation(merged.getId(), operation, page)
            .getContent().get(0);
    var byPrevious =
        history.findReleaseHistoryByPreviousReleaseIdAndOperation(first.getId(), operation, page)
            .getContent().get(0);
    var byNamespace =
        history.findReleaseHistoriesByNamespace(APP, CLUSTER, NAME, page).getContent().get(0);
    assertThat(List.of(byRelease, byPrevious, byNamespace))
        .allSatisfy(event -> assertThat(event.getOperationContext())
            .containsOnlyKeys("sourceBranch", "baseReleaseId", "isEmergencyPublish")
            .containsEntry("sourceBranch", "preview").containsEntry("isEmergencyPublish", false));
  }

  private ReleaseDTO publishDuplicateKey() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("a", "2", "", 2));
    original.addCreateItem(row("", "", "# tail", 3));
    save(original);
    ReleaseDTO release = publish("duplicate");
    assertThat(release.getConfigurations()).isEqualTo("{\"a\":\"2\"}");
    return release;
  }

  @Test
  public void retainedReleaseKeepsLayoutAcrossPublicationAndRollbackCleanup() {
    ReleaseDTO first = publishAndRemoveTrailingComment();
    ReleaseDTO second = publish("second");
    retainOneHistory();
    assertThat(releases.get(first.getId()).getConfigurations()).isEqualTo("{\"a\":\"1\"}");
    assertThat(
        history
            .findReleaseHistoryByReleaseIdAndOperation(second.getId(),
                ReleaseOperation.NORMAL_RELEASE, PageRequest.of(0, 1))
            .getContent().get(0).getOperationContext())
        .containsOnlyKeys("isEmergencyPublish");

    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
    releases.rollback(second.getId(), first.getId(), "publisher");
    // Only the previous-release reference on the second publication has the first snapshot.
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, true);
    save(revertTo(first));
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# tail");

    removeTrailingComment();
    retainOneHistory();
    save(revertTo(first));
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# tail");
    assertThat(history.findReleaseHistoryByReleaseIdAndOperation(first.getId(),
        ReleaseOperation.ROLLBACK, PageRequest.of(0, 1)).getContent().get(0).getOperationContext())
        .isEmpty();
  }

  private void retainOneHistory() {
    ReleaseHistory latest =
        historyService.findReleaseHistoriesByNamespace(APP, CLUSTER, NAME, PageRequest.of(0, 1))
            .getContent().get(0);
    // Give the event a fixed time distinct from the cleanup update, without sleeping.
    Timestamp eventTime = Timestamp.valueOf("2024-01-02 03:04:05");
    jdbc.update("UPDATE \"ReleaseHistory\" SET \"DataChange_CreatedTime\" = ?, "
        + "\"DataChange_LastTime\" = ? WHERE \"Id\" = ?", eventTime, eventTime, latest.getId());
    // Run the real cleanup synchronously, without scheduling background work during publication.
    doReturn(1).when(bizConfig).releaseHistoryRetentionSize();
    try {
      ReflectionTestUtils.invokeMethod(historyService, "cleanReleaseHistory", latest);
    } finally {
      doCallRealMethod().when(bizConfig).releaseHistoryRetentionSize();
    }
    var retained =
        history.findReleaseHistoriesByNamespace(APP, CLUSTER, NAME, PageRequest.of(0, 10));
    assertThat(retained.getTotal()).isEqualTo(1);
    var event = retained.getContent().get(0);
    assertThat(event.getDataChangeCreatedTime()).isEqualTo(eventTime);
    assertThat(event.getDataChangeLastModifiedTime()).isAfter(eventTime);
  }

  @Test
  public void concurrentRevertsBySameEditorRestoreOnlyOneComment() throws Exception {
    ReleaseDTO release = publishAndRemoveTrailingComment();
    assertWaitsForRevert(release, () -> save(revertTo(release)));
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# tail");
  }

  @Test
  public void publishWaitsForRevertAndSeesRestoredComment() throws Exception {
    ReleaseDTO release = publishAndRemoveTrailingComment();
    assertWaitsForRevert(release, () -> publish("second"));
    assertThat(releases.getLatest(APP, CLUSTER, NAME).getId()).isNotEqualTo(release.getId());
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void branchMergeWaitsForRevert() throws Exception {
    ReleaseDTO release = publishAndRemoveTrailingComment();
    ItemChangeSets merge = new ItemChangeSets();
    merge.setDataChangeLastModifiedBy("publisher");
    assertWaitsForRevert(release, () -> releases.updateAndPublish(APP, CLUSTER, NAME, "merge",
        "branch", false, "", false, merge));
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void rollbackWaitsForRevert() throws Exception {
    ReleaseDTO first = publishAndRemoveTrailingComment();
    ReleaseDTO second = publish("second");
    assertWaitsForRevert(second, () -> releases.rollback(second.getId(), -1, "publisher"));
    assertThat(releases.getLatest(APP, CLUSTER, NAME).getId()).isEqualTo(first.getId());
  }

  @Test
  public void targetedRollbackWaitsForRevert() throws Exception {
    ReleaseDTO first = publishAndRemoveTrailingComment();
    ReleaseDTO second = publish("second");
    assertWaitsForRevert(second,
        () -> releases.rollback(second.getId(), first.getId(), "publisher"));
    assertThat(releases.getLatest(APP, CLUSTER, NAME).getId()).isEqualTo(first.getId());
  }

  @Test
  public void revertRechecksTargetAfterWaitingForPublication() throws Exception {
    ReleaseDTO first = publishAndRemoveTrailingComment();
    assertWaitsForCommit(() -> publish("second"), () -> assertStaleRevertRejected(first));
    assertThat(rows()).extracting(ItemDTO::getKey).containsExactly("a");
  }

  @Test
  public void revertRechecksTargetAfterWaitingForRollback() throws Exception {
    ReleaseDTO first = publishAndRemoveTrailingComment();
    ReleaseDTO second = publish("second");
    assertWaitsForCommit(() -> releases.rollback(second.getId(), first.getId(), "publisher"),
        () -> assertStaleRevertRejected(second));
    assertThat(releases.getLatest(APP, CLUSTER, NAME).getId()).isEqualTo(first.getId());
  }

  @Test
  public void deleteLocksNamespaceBeforeDeletingItems() throws Exception {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    save(original);
    ReleaseDTO release = publish("first");
    changeMasterValue("2");
    ItemChangeSets revert = revertTo(release);
    ItemDTO item = rows().get(0);
    item.setValue("1");
    revert.addUpdateItem(item);

    assertWaitsForCommit(() -> {
      save(revert);
      assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("1");
    }, () -> namespaces.delete(APP, CLUSTER, NAME, "owner"));
    assertThat(namespaces.find(APP, CLUSTER)).extracting(NamespaceDTO::getNamespaceName)
        .doesNotContain(NAME);
  }

  @Test
  public void grayDeletionPublishWaitsForRevertAndReadsRestoredRows() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(() -> revertBranch(edit),
        () -> inRepeatableRead(() -> deleteGrayKey(edit)));
    ReleaseDTO latest = releases.getLatest(APP, edit.gray().getClusterName(), NAME);
    assertThat(latest.getId()).isNotEqualTo(edit.gray().getId());
    assertThat(latest.getConfigurations()).isEqualTo("{\"flag\":\"on\"}");
  }

  @Test
  public void revertRechecksTargetAfterGrayDeletionPublish() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(() -> deleteGrayKey(edit), () -> assertStaleBranchRevertRejected(edit));
    assertThat(releases.getLatest(APP, edit.gray().getClusterName(), NAME).getConfigurations())
        .isEqualTo("{\"flag\":\"draft\"}");
  }

  private void deleteGrayKey(BranchEdit edit) {
    releases.publish(APP, edit.gray().getClusterName(), NAME, "publisher", "gray deletion", "",
        false, Set.of("a"));
  }

  @Test
  public void legacyRevertRestoresKeyOrderInCurrentCommentSlots() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("", "", "# keep", 2));
    original.addCreateItem(row("", "", "", 3));
    original.addCreateItem(row("b", "2", "", 4));
    save(original);
    ReleaseDTO target = publish("legacy");
    jdbc.update("UPDATE \"ReleaseHistory\" SET OperationContext = '{}' WHERE ReleaseId = ?",
        target.getId());
    List<ItemDTO> before = rows();
    before.get(0).setLineNum(4);
    before.get(3).setLineNum(1);
    ItemChangeSets reorder = new ItemChangeSets();
    reorder.addUpdateItem(before.get(0));
    reorder.addUpdateItem(before.get(3));
    save(reorder);
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, true);

    save(revertTo(target));
    assertThat(rows()).extracting(ItemDTO::getId).containsExactly(before.get(0).getId(),
        before.get(1).getId(), before.get(2).getId(), before.get(3).getId());
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# keep", "", "");
    assertThat(rows()).extracting(ItemDTO::getLineNum).containsExactly(1, 2, 3, 4);
    assertThat(namespaces.namespacePublishInfo(APP)).containsEntry(CLUSTER, false);
  }

  @Test
  public void movingAnUnchangedValueDoesNotReapplyLowerLimit() {
    ReleaseDTO target = removeHeaderAfterRelease("long-value");
    doReturn(3).when(bizConfig).itemValueLengthLimit();
    assertThatCode(() -> save(revertTo(target))).doesNotThrowAnyException();
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("# header", "");
    assertThat(rows()).extracting(ItemDTO::getLineNum).containsExactly(1, 2);
    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("", "long-value");
  }

  @Test
  public void movingAChangedValueStillEnforcesLowerLimit() {
    ReleaseDTO target = removeHeaderAfterRelease("ok");
    doReturn(3).when(bizConfig).itemValueLengthLimit();
    ItemChangeSets revert = revertTo(target);
    ItemDTO changed = rows().get(0);
    changed.setValue("long-value");
    revert.addUpdateItem(changed);
    BadRequestException error = assertThrows(BadRequestException.class, () -> save(revert));
    assertThat(error).hasMessageContaining("value too long");
    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("ok");
  }

  private ReleaseDTO removeHeaderAfterRelease(String draftValue) {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("", "", "# header", 1));
    original.addCreateItem(row("a", "long-value", "", 2));
    save(original);
    ReleaseDTO target = publish("before lowering the limit");
    List<ItemDTO> before = rows();
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(before.get(0));
    ItemDTO a = before.get(1);
    a.setLineNum(1);
    a.setValue(draftValue);
    edit.addUpdateItem(a);
    save(edit);
    return target;
  }

  @Test
  public void masterPublishWaitsForBranchRevert() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(() -> revertBranch(edit), () -> publish("third"));
    assertBranchRelease(edit, "3", "on");
  }

  @Test
  public void masterRollbackWaitsForBranchRevert() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(() -> revertBranch(edit),
        () -> releases.rollback(edit.second().getId(), -1, "publisher"));
    assertBranchRelease(edit, "1", "on");
  }

  @Test
  public void targetedMasterRollbackWaitsForBranchRevert() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(() -> revertBranch(edit),
        () -> releases.rollback(edit.second().getId(), edit.first().getId(), "publisher"));
    assertBranchRelease(edit, "1", "on");
  }

  @Test
  public void branchRevertRechecksTargetAfterMasterPublish() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(() -> publish("third"), () -> assertStaleBranchRevertRejected(edit));
    assertBranchRelease(edit, "3", "on");
  }

  @Test
  public void branchRevertRechecksTargetAfterMasterRollback() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(() -> releases.rollback(edit.second().getId(), -1, "publisher"),
        () -> assertStaleBranchRevertRejected(edit));
    assertBranchRelease(edit, "1", "on");
  }

  @Test
  public void branchRevertRechecksTargetAfterTargetedMasterRollback() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(
        () -> releases.rollback(edit.second().getId(), edit.first().getId(), "publisher"),
        () -> assertStaleBranchRevertRejected(edit));
    assertBranchRelease(edit, "1", "on");
  }

  @Test
  public void unchangedBranchReleaseStillAllowsRevertAfterMasterPublish() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    changeMasterValue("2");
    assertWaitsForCommit(() -> publish("unchanged"),
        () -> inRepeatableRead(() -> revertBranch(edit)));
    assertThat(releases.getLatest(APP, edit.gray().getClusterName(), NAME).getId())
        .isEqualTo(edit.gray().getId());
  }

  private ReleaseDTO publishYml() {
    jdbc.update("UPDATE \"AppNamespace\" SET Format = 'yml' WHERE AppId = ? AND Name = ?", APP,
        NAME);
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("content", "port: 80", "", 1));
    save(original);
    return publish("port 80");
  }

  @Test
  public void ymlRevertStillAppliesAfterConcurrentPublish() throws Exception {
    ReleaseDTO first = publishYml();
    changeMasterValue("port: 81");
    ItemChangeSets revert = revertTo(first);
    ItemDTO content = rows().get(0);
    content.setValue("port: 80");
    revert.addUpdateItem(content);

    assertThatCode(() -> assertWaitsForCommit(() -> publish("port 81"),
        () -> inRepeatableRead(() -> save(revert)))).doesNotThrowAnyException();

    ReleaseDTO latest = releases.getLatest(APP, CLUSTER, NAME);
    assertThat(latest.getId()).isNotEqualTo(first.getId());
    assertThat(latest.getConfigurations()).isEqualTo("{\"content\":\"port: 81\"}");
    assertThat(rows()).extracting(ItemDTO::getValue).containsExactly("port: 80");
  }

  @Test
  public void routingRunsBeforeTheWriteTransaction() {
    List<Boolean> active = new ArrayList<>();
    var delegate = mockingDetails(namespaceRepository).getMockCreationSettings().getDefaultAnswer();
    Answer<Object> recordTransaction = call -> {
      active.add(TransactionSynchronizationManager.isActualTransactionActive());
      return delegate.answer(call);
    };
    doAnswer(recordTransaction).when(namespaceRepository).findPropertiesChildClusterNames(APP,
        CLUSTER, NAME);
    doAnswer(recordTransaction).when(namespaceRepository).findReleaseNamespace(anyLong());
    ReleaseDTO first = publish("controller");
    Namespace namespace = new Namespace(APP, CLUSTER, NAME);
    Release second = releaseService.publish(namespace, "direct", "", "publisher", false);
    releaseService.rollback(second.getId(), "publisher");
    ReleaseDTO third = publish("third");
    releaseService.rollbackTo(third.getId(), first.getId(), "publisher");
    assertThat(active).hasSize(7).containsOnly(false);
  }

  @Test
  public void routingNeverSuspendsAnExistingTransactionEvenWithoutLocks() {
    ReleaseDTO first = publish("first");
    ReleaseDTO second = publish("second");
    AtomicBoolean suspended = new AtomicBoolean();
    inRepeatableRead(() -> {
      TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
        @Override
        public void suspend() {
          suspended.set(true);
        }
      });
      releaseService.rollbackTo(second.getId(), first.getId(), "publisher");
      publish("third");
    });
    assertThat(suspended.get()).isFalse();
  }

  @Test
  public void publishAndNotificationRollBackTogether() {
    ReleaseDTO first = publish("first");
    doAnswer(call -> {
      assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
      throw new IllegalStateException("test notification failure");
    }).when(messageSender).sendMessage(anyString(), anyString());
    assertThrows(IllegalStateException.class, () -> publish("second"));
    assertThat(releases.getLatest(APP, CLUSTER, NAME).getId()).isEqualTo(first.getId());
  }

  @Test
  public void directFirstGrayPublishDoesNotLockAnEmptyReleaseRange() {
    publish("master");
    NamespaceDTO branch = branches.createBranch(APP, CLUSTER, NAME, "editor");
    clearInvocations(releaseRepository);
    releases.publish(APP, branch.getClusterName(), NAME, "gray", "", "publisher", false);
    assertThat(usesCurrentRead(releaseRepository)).isFalse();
  }

  @Test
  public void prelockedBranchUsesOrdinaryReadsOnPublishAndRollback() {
    BranchEdit edit = prepareBranchEdit();
    clearInvocations(releaseRepository, historyRepository);
    ReleaseDTO third = publish("third");
    assertBranchRelease(edit, "3", "on");
    releases.rollback(third.getId(), -1, "publisher");
    assertBranchRelease(edit, "2", "on");
    releases.rollback(edit.second().getId(), edit.first().getId(), "publisher");
    assertBranchRelease(edit, "1", "on");
    assertThat(usesCurrentRead(releaseRepository)).isFalse();
    assertThat(usesCurrentRead(historyRepository)).isFalse();
  }

  @Test
  public void deleteBranchLocksTheNamespaceBeforeReplacingRules() {
    BranchEdit edit = prepareBranchEdit();
    String cluster = edit.gray().getClusterName();
    clearInvocations(namespaceRepository, ruleRepository);
    branches.deleteBranch(APP, CLUSTER, NAME, cluster, "editor");
    InOrder calls = inOrder(namespaceRepository, ruleRepository);
    calls.verify(namespaceRepository).findLockedByAppIdAndClusterNameAndNamespaceName(APP, cluster,
        NAME);
    calls.verify(ruleRepository).save(any(GrayReleaseRule.class));
  }

  @Test
  public void deleteBranchToleratesMissingNamespaceRow() {
    NamespaceDTO branch = branches.createBranch(APP, CLUSTER, NAME, "editor");
    String cluster = branch.getClusterName();
    assertThat(jdbc.update("DELETE FROM \"Namespace\" WHERE Id = ?", branch.getId())).isOne();
    branchService.deleteBranch(APP, CLUSTER, NAME, cluster, NamespaceBranchStatus.DELETED,
        "editor");
    assertThat(branchService.findBranchGrayRules(APP, CLUSTER, NAME, cluster).getBranchStatus())
        .isEqualTo(NamespaceBranchStatus.DELETED);
  }

  @Test
  public void ymlAppendDoesNotAcquirePropertiesLock() {
    jdbc.update("UPDATE \"AppNamespace\" SET Format = 'yml' WHERE AppId = ? AND Name = ?", APP,
        NAME);
    Item item = new Item();
    item.setNamespaceId(namespaceId);
    item.setKey("content");
    item.setValue("port: 80");
    item.setLineNum(0);
    item.setDataChangeCreatedBy("editor");
    item.setDataChangeLastModifiedBy("editor");
    assertThat(itemService.save(item).getLineNum()).isOne();
    verify(namespaceRepository, never()).findLockedByAppIdAndClusterNameAndNamespaceName(APP,
        CLUSTER, NAME);
  }

  @Test
  public void appendKeyWaitsForRestoredComment() throws Exception {
    assertAppendWaitsForComment(false);
  }

  @Test
  public void appendCommentWaitsForRestoredComment() throws Exception {
    assertAppendWaitsForComment(true);
  }

  private void assertAppendWaitsForComment(boolean comment) throws Exception {
    ReleaseDTO release = publishAndRemoveTrailingComment();
    Item appended = new Item();
    appended.setNamespaceId(namespaceId);
    appended.setKey("b");
    appended.setValue("2");
    appended.setComment("# new");
    appended.setLineNum(0);
    appended.setDataChangeCreatedBy("editor");
    appended.setDataChangeLastModifiedBy("editor");

    assertWaitsForRevert(release, () -> inRepeatableRead(() -> {
      if (comment) {
        itemService.saveComment(appended);
      } else {
        itemService.save(appended);
      }
    }));
    assertThat(rows()).extracting(ItemDTO::getLineNum).containsExactly(1, 2, 3);
    assertThat(rows()).extracting(ItemDTO::getComment).containsExactly("", "# tail", "# new");
  }

  @Test
  public void cleanupLoadsOnlyOldestSurvivingLayoutDestinations() {
    ReleaseDTO first = publishAndRemoveTrailingComment();
    ReleaseDTO second = publish("second");
    ReleaseHistory removed = historyService.createReleaseHistory(APP, CLUSTER, NAME, CLUSTER,
        first.getId(), second.getId(), ReleaseOperation.ROLLBACK, null, "publisher");
    jdbc.update("UPDATE \"ReleaseHistory\" SET IsDeleted = true WHERE Id = ?", removed.getId());
    ReleaseHistory oldest = historyService.createReleaseHistory(APP, CLUSTER, NAME, CLUSTER,
        second.getId(), first.getId(), ReleaseOperation.ROLLBACK, null, "publisher");
    ReleaseHistory latest = oldest;
    for (int i = 0; i < 20; i++) {
      latest = historyService.createReleaseHistory(APP, CLUSTER, NAME, CLUSTER, first.getId(),
          second.getId(), ReleaseOperation.ROLLBACK, null, "publisher");
    }
    clearInvocations(historyRepository);
    doReturn(21).when(bizConfig).releaseHistoryRetentionSize();
    try {
      ReflectionTestUtils.invokeMethod(historyService, "cleanReleaseHistory", latest);
    } finally {
      doCallRealMethod().when(bizConfig).releaseHistoryRetentionSize();
    }
    assertThat(historyRepository.findById(oldest.getId()).orElseThrow().getOperationContext())
        .contains("previousCommentLines", "# tail", "commentLines");
    assertThat(historyRepository.findById(latest.getId()).orElseThrow().getOperationContext())
        .isEqualTo("{}");
    verify(historyRepository, never()).findReferencingReleases(any(), eq(Pageable.unpaged()));
    verify(historyRepository).findAllById(Set.of(oldest.getId()));
  }

  @Test
  public void masterPublishLocksChildBeforeLookingUpBranches() {
    BranchEdit edit = prepareBranchEdit();
    clearInvocations(namespaceRepository);
    publish("third");
    assertParentThenChildLocks(edit);
  }

  @Test
  public void masterRollbackLocksChildBeforeLookingUpBranches() {
    BranchEdit edit = prepareBranchEdit();
    clearInvocations(namespaceRepository);
    releases.rollback(edit.second().getId(), -1, "publisher");
    assertParentThenChildLocks(edit);
  }

  @Test
  public void targetedRollbackLocksChildBeforeLookingUpBranches() {
    BranchEdit edit = prepareBranchEdit();
    clearInvocations(namespaceRepository);
    releases.rollback(edit.second().getId(), edit.first().getId(), "publisher");
    assertParentThenChildLocks(edit);
  }

  private void assertParentThenChildLocks(BranchEdit edit) {
    // H2 does not expose InnoDB's early snapshot on the non-locking side of a join.
    InOrder calls = inOrder(namespaceRepository);
    calls.verify(namespaceRepository).findLockedByAppIdAndClusterNameAndNamespaceName(APP, CLUSTER,
        NAME);
    calls.verify(namespaceRepository).findLockedByAppIdAndClusterNameAndNamespaceName(APP,
        edit.gray().getClusterName(), NAME);
    calls.verify(namespaceRepository).findByAppIdAndNamespaceNameOrderByIdAsc(APP, NAME);
  }

  @Test
  public void publishDoesNotSuspendTheLockHoldingTransaction() {
    BranchEdit edit = prepareBranchEdit();
    inRepeatableRead(() -> {
      save(revertTo(edit.second()));
      TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
        @Override
        public void suspend() {
          throw new AssertionError("publish must not suspend the lock holder");
        }
      });
      changeMasterValue("3");
      publish("third");
    });
    assertBranchRelease(edit, "3", "on");
  }

  @Test
  public void masterPublishLocksBranchNotYetVisibleOutsideTheTransaction() {
    publishAndRemoveTrailingComment();
    changeMasterValue("2");
    inRepeatableRead(() -> {
      NamespaceDTO branch = branches.createBranch(APP, CLUSTER, NAME, "editor");
      clearInvocations(namespaceRepository);
      publish("second");
      InOrder calls = inOrder(namespaceRepository);
      calls.verify(namespaceRepository).findLockedByAppIdAndClusterNameAndNamespaceName(APP,
          CLUSTER, NAME);
      calls.verify(namespaceRepository).findLockedPropertiesChild(APP, CLUSTER, NAME);
      verify(namespaceRepository, never()).findPropertiesChildClusterNames(APP, CLUSTER, NAME);
      assertThat(releases.getLatest(APP, branch.getClusterName(), NAME).getConfigurations())
          .isEqualTo("{\"a\":\"2\"}");
    });
  }

  // Exercise the normal controller entry, without wrapping the routing lookup in an outer
  // transaction. Check the isolation on the writer connection when it starts taking locks.
  private void throughControllerInRepeatableRead(Runnable writer) {
    var delegate = mockingDetails(namespaceRepository).getMockCreationSettings().getDefaultAnswer();
    AtomicBoolean checked = new AtomicBoolean();
    doAnswer(call -> {
      assertWriterIsolation();
      checked.set(true);
      return delegate.answer(call);
    }).when(namespaceRepository).findLockedByAppIdAndClusterNameAndNamespaceName(APP, CLUSTER,
        NAME);
    writer.run();
    assertThat(checked.get()).isTrue();
  }

  private void assertWriterIsolation() {
    assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
    Integer isolation =
        jdbc.execute((ConnectionCallback<Integer>) Connection::getTransactionIsolation);
    assertThat(isolation).isEqualTo(Connection.TRANSACTION_REPEATABLE_READ);
  }

  @Test
  public void masterPublishMergesBranchReleaseCommittedWhileWaiting() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(() -> releases.publish(APP, edit.gray().getClusterName(), NAME,
        "gray update", "", "publisher", false),
        () -> throughControllerInRepeatableRead(() -> publish("third")));
    assertBranchRelease(edit, "3", "draft");
  }

  @Test
  public void masterRollbackMergesBranchReleaseCommittedWhileWaiting() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(
        () -> releases.publish(APP, edit.gray().getClusterName(), NAME, "gray update", "",
            "publisher", false),
        () -> throughControllerInRepeatableRead(
            () -> releases.rollback(edit.second().getId(), -1, "publisher")));
    assertBranchRelease(edit, "1", "draft");
  }

  @Test
  public void rollbackAndReleaseMessageStillShareOneTransaction() {
    BranchEdit edit = prepareBranchEdit();
    doAnswer(invocation -> {
      assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
      throw new IllegalStateException("test notification failure");
    }).when(messageSender).sendMessage(anyString(), anyString());

    assertThrows(IllegalStateException.class,
        () -> releases.rollback(edit.second().getId(), -1, "publisher"));
    assertThat(releases.getLatest(APP, CLUSTER, NAME).getId()).isEqualTo(edit.second().getId());
    assertThat(releases.getLatest(APP, edit.gray().getClusterName(), NAME).getId())
        .isEqualTo(edit.gray().getId());
  }

  @Test
  public void rollbackDoesNotSuspendTheLockHoldingTransaction() {
    BranchEdit edit = prepareBranchEdit();
    inRepeatableRead(() -> {
      // The outer transaction already has a connection and a namespace lock.
      save(revertTo(edit.second()));
      AtomicBoolean suspended = new AtomicBoolean();
      TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
        @Override
        public void suspend() {
          suspended.set(true);
        }
      });
      clearInvocations(releaseRepository, historyRepository);
      releases.rollback(edit.second().getId(), -1, "publisher");
      assertThat(suspended.get()).as("rollback must not suspend the lock holder").isFalse();
      assertThat(usesCurrentRead(releaseRepository)).isTrue();
      assertThat(usesCurrentRead(historyRepository)).isTrue();
    });
    assertBranchRelease(edit, "1", "on");
  }

  @Test
  public void targetedRollbackMergesBranchReleaseCommittedWhileWaiting() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    assertWaitsForCommit(
        () -> releases.publish(APP, edit.gray().getClusterName(), NAME, "gray update", "",
            "publisher", false),
        () -> throughControllerInRepeatableRead(
            () -> releases.rollback(edit.second().getId(), edit.first().getId(), "publisher")));
    assertBranchRelease(edit, "1", "draft");
  }

  @Test
  public void rollbackStillUsesReleaseWhenHistoryWasPruned() {
    BranchEdit edit = prepareBranchEdit();
    jdbc.update("DELETE FROM \"ReleaseHistory\" WHERE ReleaseId = ?", edit.second().getId());
    inRepeatableRead(() -> releases.rollback(edit.second().getId(), -1, "publisher"));
    assertBranchRelease(edit, "1", "on");
  }

  @Test
  public void rollbackKeepsAnExplicitBranchOverrideEqualToTheOldMaster() throws Exception {
    BranchEdit edit = prepareBranchEdit();
    String cluster = edit.gray().getClusterName();
    ItemDTO override = new ItemDTO("a", "2", "", 2);
    override.setNamespaceId(namespaces.get(APP, cluster, NAME).getId());
    ItemChangeSets change = new ItemChangeSets();
    change.setDataChangeLastModifiedBy("editor");
    change.addCreateItem(override);
    itemSets.create(APP, cluster, NAME, change);
    assertWaitsForCommit(
        () -> releases.publish(APP, cluster, NAME, "override", "", "publisher", false),
        () -> throughControllerInRepeatableRead(
            () -> releases.rollback(edit.second().getId(), -1, "publisher")));
    assertBranchRelease(edit, "2", "draft");
  }

  @Test
  public void ymlBranchStillInheritsMasterWithoutLockingMergeReads() {
    publishYml();
    String cluster = branches.createBranch(APP, CLUSTER, NAME, "editor").getClusterName();
    releases.publish(APP, cluster, NAME, "inherit", "", "publisher", false);
    changeMasterValue("port: 81");
    clearInvocations(releaseRepository, historyRepository, ruleRepository);
    publish("port 81");

    assertThat(releases.getLatest(APP, cluster, NAME).getConfigurations())
        .isEqualTo("{\"content\":\"port: 81\"}");
    assertThat(usesCurrentRead(releaseRepository)).isFalse();
    assertThat(usesCurrentRead(historyRepository)).isFalse();
    assertThat(usesCurrentRead(ruleRepository)).isFalse();
    assertThat(usesLock(ruleRepository, LockModeType.PESSIMISTIC_WRITE)).isFalse();
  }

  @Test
  public void publishMergesFirstGrayReleaseCreatedAfterBranchLookup() throws Exception {
    assertLateBranchMerge(false);
  }

  @Test
  public void rollbackMergesFirstGrayReleaseCreatedAfterBranchLookup() throws Exception {
    assertLateBranchMerge(true);
  }

  private void assertLateBranchMerge(boolean rollback) throws Exception {
    ItemChangeSets initial = new ItemChangeSets();
    initial.addCreateItem(row("a", "1", "", 1));
    initial.addCreateItem(row("pin", "1", "", 2));
    save(initial);
    publish("first");
    updateMasterRows("2");
    ReleaseDTO second = publish("second");
    updateMasterRows("3");

    // Pause after the real (empty) routing lookup, before the parent locking read.
    CountDownLatch routed = new CountDownLatch(1);
    CountDownLatch grayReady = new CountDownLatch(1);
    var delegate = mockingDetails(namespaceRepository).getMockCreationSettings().getDefaultAnswer();
    doAnswer(call -> {
      assertWriterIsolation();
      routed.countDown();
      assertThat(grayReady.await(10, TimeUnit.SECONDS)).isTrue();
      return delegate.answer(call);
    }).when(namespaceRepository).findLockedByAppIdAndClusterNameAndNamespaceName(APP, CLUSTER,
        NAME);

    CompletableFuture<Void> master = CompletableFuture.runAsync(() -> {
      if (rollback) {
        releases.rollback(second.getId(), -1, "publisher");
      } else {
        publish("third");
      }
    });

    String cluster;
    ReleaseDTO firstGray;
    try {
      assertThat(routed.await(5, TimeUnit.SECONDS)).isTrue();
      NamespaceDTO branch = branches.createBranch(APP, CLUSTER, NAME, "editor");
      cluster = branch.getClusterName();
      ItemChangeSets changes = new ItemChangeSets();
      changes.setDataChangeLastModifiedBy("editor");
      ItemDTO flag = new ItemDTO("flag", "draft", "", 1);
      flag.setNamespaceId(branch.getId());
      changes.addCreateItem(flag);
      // The override equals the old master, so it can only be identified from the history.
      ItemDTO pin = new ItemDTO("pin", "2", "", 2);
      pin.setNamespaceId(branch.getId());
      changes.addCreateItem(pin);
      itemSets.create(APP, cluster, NAME, changes);

      firstGray = new TransactionTemplate(transactions).execute(status -> {
        GrayReleaseRuleDTO rule = new GrayReleaseRuleDTO(APP, CLUSTER, NAME, cluster);
        rule.addRuleItem(new GrayReleaseRuleItemDTO("canary", Set.of("*"), Set.of()));
        rule.setDataChangeCreatedBy("editor");
        rule.setDataChangeLastModifiedBy("editor");
        branches.updateBranchGrayRules(APP, CLUSTER, NAME, cluster, rule);
        ReleaseDTO gray = releases.publish(APP, cluster, NAME, "gray", "", "publisher", false);
        clearInvocations(releaseRepository, historyRepository, ruleRepository);
        grayReady.countDown();
        assertWaitingForNamespaceLock(master);
        return gray;
      });
    } finally {
      grayReady.countDown();
    }
    master.get(5, TimeUnit.SECONDS);

    InOrder calls = inOrder(namespaceRepository);
    calls.verify(namespaceRepository).findPropertiesChildClusterNames(APP, CLUSTER, NAME);
    calls.verify(namespaceRepository).findLockedByAppIdAndClusterNameAndNamespaceName(APP, CLUSTER,
        NAME);
    calls.verify(namespaceRepository).findByAppIdAndNamespaceNameOrderByIdAsc(APP, NAME);
    calls.verify(namespaceRepository).findLockedByAppIdAndClusterNameAndNamespaceName(APP, cluster,
        NAME);

    // H2 can see the commit even with an ordinary read. Check the lock mode of the actual calls.
    assertThat(usesCurrentRead(releaseRepository)).as("active branch release").isTrue();
    assertThat(usesCurrentRead(historyRepository)).as("branch overrides").isTrue();
    assertThat(usesLock(ruleRepository, LockModeType.PESSIMISTIC_WRITE)).as("gray rule").isTrue();

    ReleaseDTO merged = releases.getLatest(APP, cluster, NAME);
    assertThat(merged.getId()).isNotEqualTo(firstGray.getId());
    assertThat(merged.getConfigurations())
        .isEqualTo("{\"a\":\"" + (rollback ? "1" : "3") + "\",\"pin\":\"2\",\"flag\":\"draft\"}");
    int operation = rollback ? ReleaseOperation.MATER_ROLLBACK_MERGE_TO_GRAY
        : ReleaseOperation.MASTER_NORMAL_RELEASE_MERGE_TO_GRAY;
    assertThat(historyService
        .findByReleaseIdAndOperation(merged.getId(), operation, PageRequest.of(0, 1)).getContent())
        .extracting(ReleaseHistory::getPreviousReleaseId).containsExactly(firstGray.getId());
    GrayReleaseRuleDTO rule = branches.findBranchGrayRules(APP, CLUSTER, NAME, cluster);
    assertThat(rule).isNotNull();
    assertThat(rule.getReleaseId()).isEqualTo(merged.getId());
    assertThat(rule.getRuleItems()).extracting(GrayReleaseRuleItemDTO::getClientAppId)
        .containsExactly("canary");
  }

  private boolean usesCurrentRead(Object repository) {
    return usesLock(repository, LockModeType.PESSIMISTIC_READ);
  }

  private boolean usesLock(Object repository, LockModeType mode) {
    return mockingDetails(repository).getInvocations().stream()
        .map(call -> call.getMethod().getAnnotation(Lock.class))
        .anyMatch(lock -> lock != null && lock.value() == mode);
  }

  private void updateMasterRows(String value) {
    ItemChangeSets changes = new ItemChangeSets();
    for (ItemDTO item : rows()) {
      item.setValue(value);
      changes.addUpdateItem(item);
    }
    save(changes);
  }

  private record BranchEdit(ReleaseDTO first, ReleaseDTO second, ReleaseDTO gray,
      ItemChangeSets revert) {}

  private BranchEdit prepareBranchEdit() {
    ItemChangeSets initial = new ItemChangeSets();
    initial.addCreateItem(row("a", "1", "", 1));
    save(initial);
    ReleaseDTO first = publish("first");
    changeMasterValue("2");
    ReleaseDTO second = publish("second");
    changeMasterValue("3");

    NamespaceDTO branch = branches.createBranch(APP, CLUSTER, NAME, "editor");
    String cluster = branch.getClusterName();
    ItemDTO flag = new ItemDTO("flag", "on", "", 1);
    flag.setNamespaceId(branch.getId());
    ItemChangeSets original = new ItemChangeSets();
    original.setDataChangeLastModifiedBy("editor");
    original.addCreateItem(flag);
    itemSets.create(APP, cluster, NAME, original);
    ReleaseDTO gray = releases.publish(APP, cluster, NAME, "gray", "", "publisher", false);
    assertThat(gray.getConfigurations()).isEqualTo("{\"a\":\"2\",\"flag\":\"on\"}");

    ItemChangeSets draft = new ItemChangeSets();
    draft.setDataChangeLastModifiedBy("editor");
    ItemDTO current = items.findItems(APP, cluster, NAME).get(0);
    current.setValue("draft");
    draft.addUpdateItem(current);
    itemSets.create(APP, cluster, NAME, draft);
    ItemChangeSets revert = revertTo(gray);
    revert.setDataChangeLastModifiedBy("editor");
    current.setValue("on");
    revert.addUpdateItem(current);
    return new BranchEdit(first, second, gray, revert);
  }

  private void changeMasterValue(String value) {
    ItemChangeSets edit = new ItemChangeSets();
    ItemDTO a = rows().get(0);
    a.setValue(value);
    edit.addUpdateItem(a);
    save(edit);
  }

  private void revertBranch(BranchEdit edit) {
    itemSets.create(APP, edit.gray().getClusterName(), NAME, edit.revert());
    assertThat(items.findItems(APP, edit.gray().getClusterName(), NAME))
        .extracting(ItemDTO::getValue).containsExactly("on");
  }

  private void assertStaleBranchRevertRejected(BranchEdit edit) {
    BadRequestException error =
        assertThrows(BadRequestException.class, () -> inRepeatableRead(() -> revertBranch(edit)));
    assertThat(error).hasMessageContaining("active release has changed");
    assertThat(items.findItems(APP, edit.gray().getClusterName(), NAME))
        .extracting(ItemDTO::getValue).containsExactly("draft");
  }

  private void assertBranchRelease(BranchEdit edit, String master, String flag) {
    ReleaseDTO latest = releases.getLatest(APP, edit.gray().getClusterName(), NAME);
    assertThat(latest.getId()).isNotEqualTo(edit.gray().getId());
    assertThat(latest.getConfigurations())
        .isEqualTo("{\"a\":\"" + master + "\",\"flag\":\"" + flag + "\"}");
  }

  private void inRepeatableRead(Runnable writer) {
    TransactionTemplate transaction = new TransactionTemplate(transactions);
    transaction.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
    transaction.executeWithoutResult(status -> {
      assertWriterIsolation();
      writer.run();
    });
  }

  private void assertStaleRevertRejected(ReleaseDTO target) {
    BadRequestException error =
        assertThrows(BadRequestException.class, () -> save(revertTo(target)));
    assertThat(error).hasMessageContaining("active release has changed");
  }

  private void assertWaitsForRevert(ReleaseDTO release, Runnable writer) throws Exception {
    assertWaitsForCommit(() -> save(revertTo(release)), writer);
  }

  private void assertWaitsForCommit(Runnable firstWriter, Runnable secondWriter) throws Exception {
    TransactionStatus first = transactions.getTransaction(new DefaultTransactionDefinition());
    CompletableFuture<Void> second;
    try {
      firstWriter.run();
      second = CompletableFuture.runAsync(secondWriter);
      assertWaitingForNamespaceLock(second);
    } finally {
      transactions.commit(first);
    }
    second.get(5, TimeUnit.SECONDS);
  }

  private void assertWaitingForNamespaceLock(CompletableFuture<Void> second) {
    // Observe the actual H2 lock wait on this transaction's connection. A delayed worker
    // cannot satisfy this condition just by starting or by exceeding a fixed timeout.
    await().pollInSameThread().pollInterval(10, TimeUnit.MILLISECONDS).atMost(5, TimeUnit.SECONDS)
        .until(() -> second.isDone() || jdbc.queryForObject(
            "SELECT COUNT(*) FROM INFORMATION_SCHEMA.SESSIONS WHERE BLOCKER_ID = SESSION_ID() "
                + "AND UPPER(EXECUTING_STATEMENT) LIKE '%NAMESPACE%FOR UPDATE%'",
            Integer.class) > 0);
    assertThat(second).as("writer must wait for the namespace lock until commit").isNotDone();
  }

  private ReleaseDTO publishAndRemoveTrailingComment() {
    ItemChangeSets original = new ItemChangeSets();
    original.addCreateItem(row("a", "1", "", 1));
    original.addCreateItem(row("", "", "# tail", 2));
    save(original);
    ReleaseDTO target = publish("first");
    removeTrailingComment();
    return target;
  }

  private void removeTrailingComment() {
    ItemChangeSets edit = new ItemChangeSets();
    edit.addDeleteItem(rows().get(1));
    save(edit);
    assertThat(rows()).hasSize(1);
  }

  private ItemChangeSets revertTo(ReleaseDTO target) {
    ItemChangeSets changes = new ItemChangeSets();
    changes.setRevertToReleaseId(target.getId());
    return changes;
  }

  private ItemDTO row(String key, String value, String comment, int line) {
    ItemDTO item = new ItemDTO(key, value, comment, line);
    item.setNamespaceId(namespaceId);
    return item;
  }

  private void save(ItemChangeSets changes) {
    changes.setDataChangeLastModifiedBy("editor");
    itemSets.create(APP, CLUSTER, NAME, changes);
  }

  private List<ItemDTO> rows() {
    return items.findItems(APP, CLUSTER, NAME);
  }

  private ReleaseDTO publish(String title) {
    return releases.publish(APP, CLUSTER, NAME, title, "", "publisher", false);
  }
}
