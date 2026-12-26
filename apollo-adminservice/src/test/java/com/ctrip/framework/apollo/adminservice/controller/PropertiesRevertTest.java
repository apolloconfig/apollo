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
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doReturn;

import com.ctrip.framework.apollo.biz.config.BizConfig;
import com.ctrip.framework.apollo.biz.entity.ReleaseHistory;
import com.ctrip.framework.apollo.biz.message.MessageSender;
import com.ctrip.framework.apollo.biz.service.ReleaseHistoryService;
import com.ctrip.framework.apollo.common.constants.ReleaseOperation;
import com.ctrip.framework.apollo.common.dto.ItemChangeSets;
import com.ctrip.framework.apollo.common.dto.ItemDTO;
import com.ctrip.framework.apollo.common.dto.ReleaseDTO;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import java.sql.Timestamp;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.Before;
import org.junit.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.DefaultTransactionDefinition;

/** Exercises publication, rollback and the subsequent explicit editor revert. */
@Sql("/controller/test-itemset.sql")
@Sql(statements = "UPDATE \"AppNamespace\" SET Format = 'properties' WHERE AppId = 'someAppId'")
@Sql(scripts = "/controller/cleanup.sql",
    statements = {"DELETE FROM \"ReleaseHistory\" WHERE AppId = 'someAppId'",
        "DELETE FROM \"Release\" WHERE AppId = 'someAppId'"},
    executionPhase = Sql.ExecutionPhase.AFTER_TEST_METHOD)
public class PropertiesRevertTest extends AbstractControllerTest {
  private static final String APP = "someAppId";
  private static final String CLUSTER = "default";
  private static final String NAME = "application";

  @Autowired
  private JdbcTemplate jdbc;
  @Autowired
  private ItemSetController itemSets;
  @Autowired
  private ItemController items;
  @Autowired
  private NamespaceController namespaces;
  @Autowired
  private ReleaseController releases;
  @Autowired
  private ReleaseHistoryController history;
  @Autowired
  private ReleaseHistoryService historyService;
  @Autowired
  private PlatformTransactionManager transactions;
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
      // Observe the actual H2 lock wait on this transaction's connection. A delayed worker
      // cannot satisfy this condition just by starting or by exceeding a fixed timeout.
      await().pollInSameThread().pollInterval(10, TimeUnit.MILLISECONDS).atMost(5, TimeUnit.SECONDS)
          .until(() -> second.isDone() || jdbc.queryForObject(
              "SELECT COUNT(*) FROM INFORMATION_SCHEMA.SESSIONS WHERE BLOCKER_ID = SESSION_ID() "
                  + "AND UPPER(EXECUTING_STATEMENT) LIKE '%NAMESPACE%FOR UPDATE%'",
              Integer.class) > 0);
      assertThat(second).as("writer must wait for the namespace lock until commit").isNotDone();
    } finally {
      transactions.commit(first);
    }
    second.get(5, TimeUnit.SECONDS);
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
