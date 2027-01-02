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
package com.ctrip.framework.apollo.portal.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.assertj.core.api.Assertions.tuple;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.common.dto.AppNamespaceDTO;
import com.ctrip.framework.apollo.common.entity.AppNamespace;
import com.ctrip.framework.apollo.common.exception.BadRequestException;
import com.ctrip.framework.apollo.common.exception.ServiceException;
import com.ctrip.framework.apollo.portal.api.AdminServiceAPI;
import com.ctrip.framework.apollo.portal.component.PortalSettings;
import com.ctrip.framework.apollo.portal.entity.bo.AppNamespaceDeletionCheckBO;
import com.ctrip.framework.apollo.portal.entity.bo.AppNamespaceEnvDeletionStatusBO;
import com.ctrip.framework.apollo.portal.entity.bo.AppNamespaceEnvDeletionStatusBO.Status;
import com.ctrip.framework.apollo.portal.environment.Env;
import com.ctrip.framework.apollo.portal.listener.AppNamespaceDeletionEvent;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.stubbing.Answer;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.ResourceAccessException;

/**
 * Tests that deleting, cleaning up and checking an AppNamespace name the environments where the
 * work is not complete, that a deletion or a cleanup stops when the AppNamespace is in the Portal
 * again, and that no environment deletes one recreated after it was found there.
 */
@ExtendWith(MockitoExtension.class)
class AppNamespaceDeletionServiceTest {

  private static final String APP_ID = "sample-app";
  private static final String NAMESPACE = "db-config";
  private static final String OPERATOR = "apollo";
  // the id of the AppNamespace that an environment finds, unless a test sets another one
  private static final long LISTED_ID = 7L;
  private static final long RECREATED_ID = 8L;
  // the id of another AppNamespace whose name differs only in case
  private static final long OTHER_ID = 6L;
  private static final String UNRESPONSIVE = "Admin servers are unresponsive.";
  private static final String DELETION_INCOMPLETE = "Deleting AppNamespace sample-app:db-config "
      + "is incomplete, and some changes have already taken effect. It was removed from the Portal.";
  private static final String CHECK_AND_CLEAN_UP = " After these environments recover, check the "
      + "AppNamespace on the delete management page and clean up what remains.";
  private static final String RECREATED_DURING_DELETION = "Deleting AppNamespace "
      + "sample-app:db-config stopped because the AppNamespace was recreated in the Portal during "
      + "the deletion, and some changes have already taken effect. It was removed from the Portal.";
  private static final String CLEANUP_INCOMPLETE = "Cleaning up AppNamespace sample-app:db-config "
      + "is incomplete, and some changes may already have taken effect.";
  private static final String CHECK_AGAIN = " Check it again after these environments recover.";
  private static final String EXISTS_IN_PORTAL = "AppNamespace sample-app:db-config exists in the "
      + "Portal, so it is not cleaned up as a leftover. It may have been recreated. "
      + "Delete it normally, or check it again.";

  @Mock
  private AppNamespaceService appNamespaceService;
  @Mock
  private PortalSettings portalSettings;
  @Mock
  private AdminServiceAPI.NamespaceAPI namespaceAPI;
  @Mock
  private ApplicationEventPublisher publisher;

  private AppNamespaceDeletionService service;

  @BeforeEach
  void setUp() {
    service = new AppNamespaceDeletionService(appNamespaceService, portalSettings, namespaceAPI,
        publisher);
  }

  @Test
  void shouldDeleteInPortalAndEveryEnvironment() {
    AppNamespace appNamespace = givenPortalDeletion();
    givenEnvs(Env.DEV, Env.PRO);
    givenActive(Env.DEV, Env.PRO);
    givenStored(Env.DEV);
    givenStored(Env.PRO);

    service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR);

    verify(appNamespaceService).deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR);
    verify(namespaceAPI).deleteAppNamespace(Env.DEV, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);
    verify(namespaceAPI).deleteAppNamespace(Env.PRO, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);
    assertThat(publishedAppNamespace()).isSameAs(appNamespace);
  }

  @Test
  void shouldNameEnvironmentWhoseAdminServiceFails() {
    AppNamespace appNamespace = givenPortalDeletion();
    givenEnvs(Env.DEV);
    givenActive(Env.DEV);
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.DEV, NAMESPACE))
        .thenThrow(new ServiceException(UNRESPONSIVE));

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage())
        .isEqualTo(DELETION_INCOMPLETE + " Failed in [DEV]." + CHECK_AND_CLEAN_UP);
    verify(namespaceAPI, never()).deleteAppNamespace(any(), anyString(), anyString(), anyLong(),
        anyString());
    assertThat(publishedAppNamespace()).isSameAs(appNamespace);
  }

  @Test
  void shouldSkipAndNameEnvironmentMarkedDown() {
    givenPortalDeletion();
    givenEnvs(Env.DEV, Env.FAT);
    givenActive(Env.DEV);
    when(portalSettings.isEnvActive(Env.FAT)).thenReturn(false);
    givenStored(Env.DEV);

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(DELETION_INCOMPLETE + " Deleted in [DEV]."
        + " Skipped because the health check marks them down: [FAT]." + CHECK_AND_CLEAN_UP);
    verify(namespaceAPI).deleteAppNamespace(Env.DEV, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);
    verify(namespaceAPI, never()).loadAppNamespace(APP_ID, Env.FAT, NAMESPACE);
    verify(namespaceAPI, never()).deleteAppNamespace(eq(Env.FAT), anyString(), anyString(),
        anyLong(), anyString());
  }

  @Test
  void shouldNameDeletedFailedAndSkippedEnvironmentsAfterPartialDeletion() {
    givenPortalDeletion();
    givenEnvs(Env.DEV, Env.FAT, Env.PRO);
    givenActive(Env.DEV, Env.PRO);
    when(portalSettings.isEnvActive(Env.FAT)).thenReturn(false);
    givenStored(Env.DEV);
    givenStored(Env.PRO);
    doThrow(new ServiceException(UNRESPONSIVE)).when(namespaceAPI).deleteAppNamespace(Env.DEV,
        APP_ID, NAMESPACE, LISTED_ID, OPERATOR);

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(
        "Deleting AppNamespace sample-app:db-config is incomplete, and some changes have already "
            + "taken effect. It was removed from the Portal. Deleted in [PRO]. Failed in [DEV]. "
            + "Skipped because the health check marks them down: [FAT]. After these environments "
            + "recover, check the AppNamespace on the delete management page and clean up what "
            + "remains.");
    verify(namespaceAPI).deleteAppNamespace(Env.PRO, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);
  }

  @Test
  void shouldRejectDeletionOfAppNamespaceMissingInPortalWithoutCallingEnvironments() {
    when(appNamespaceService.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR))
        .thenThrow(BadRequestException.appNamespaceNotExists(APP_ID, NAMESPACE));

    BadRequestException error = assertThrows(BadRequestException.class,
        () -> service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage())
        .isEqualTo("appNamespace not exist for appId:sample-app namespaceName:db-config");
    verifyNoInteractions(portalSettings, namespaceAPI, publisher);
  }

  @Test
  void shouldCleanUpEnvironmentThatWasDownDuringDeletionAfterAFreshCheck() {
    givenPortalDeletion();
    givenEnvs(Env.DEV, Env.PRO);
    givenActive(Env.DEV, Env.PRO);
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.DEV, NAMESPACE))
        .thenThrow(new ServiceException(UNRESPONSIVE)).thenReturn(found(NAMESPACE, LISTED_ID));
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.PRO, NAMESPACE))
        .thenReturn(found(NAMESPACE, LISTED_ID)).thenReturn(null);

    ServiceException deletionError = assertThrows(ServiceException.class,
        () -> service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR));
    assertThat(deletionError.getMessage()).isEqualTo(
        DELETION_INCOMPLETE + " Deleted in [PRO]. Failed in [DEV]." + CHECK_AND_CLEAN_UP);

    // the Portal row is gone, so the lookup of the mocked AppNamespaceService answers null
    AppNamespaceDeletionCheckBO check = service.checkAppNamespaceDeletion(APP_ID, NAMESPACE);
    assertThat(check.isExistsInPortal()).isFalse();
    assertThat(check.getEnvironments())
        .extracting(AppNamespaceEnvDeletionStatusBO::getEnv,
            AppNamespaceEnvDeletionStatusBO::getStatus)
        .containsExactly(tuple(Env.DEV, Status.REMAINING), tuple(Env.PRO, Status.ABSENT));

    service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR);

    verify(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
    verify(namespaceAPI, times(1)).deleteAppNamespace(Env.PRO, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
    verify(appNamespaceService, times(1)).deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR);
    verify(publisher, times(1)).publishEvent(any(AppNamespaceDeletionEvent.class));
  }

  @Test
  void cleanUpShouldRejectAppNamespaceMissingInPortalAndEveryEnvironment() {
    givenEnvs(Env.DEV, Env.PRO);
    givenActive(Env.DEV, Env.PRO);
    givenAbsent(Env.DEV);
    givenAbsent(Env.PRO);

    BadRequestException error = assertThrows(BadRequestException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage())
        .isEqualTo("appNamespace not exist for appId:sample-app namespaceName:db-config");
    verify(namespaceAPI, never()).deleteAppNamespaceIfIdMatches(any(), anyString(), anyString(),
        anyLong(), anyString());
    verifyNoInteractions(publisher);
  }

  @Test
  void cleanUpShouldAnswerIncompleteInsteadOfMissingWhenAnEnvironmentIsSkipped() {
    givenEnvs(Env.DEV, Env.FAT);
    givenActive(Env.DEV);
    when(portalSettings.isEnvActive(Env.FAT)).thenReturn(false);
    givenAbsent(Env.DEV);

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(CLEANUP_INCOMPLETE
        + " Skipped because the health check marks them down: [FAT]." + CHECK_AGAIN);
    verify(namespaceAPI, never()).loadAppNamespace(APP_ID, Env.FAT, NAMESPACE);
    verify(namespaceAPI, never()).deleteAppNamespaceIfIdMatches(any(), anyString(), anyString(),
        anyLong(), anyString());
  }

  @Test
  void cleanUpShouldAnswerIncompleteInsteadOfMissingWhenAnEnvironmentIsUnreachable() {
    givenEnvs(Env.DEV, Env.PRO);
    givenActive(Env.DEV, Env.PRO);
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.DEV, NAMESPACE))
        .thenThrow(new ServiceException(UNRESPONSIVE));
    givenAbsent(Env.PRO);

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage())
        .isEqualTo(CLEANUP_INCOMPLETE + " Failed in [DEV]." + CHECK_AGAIN);
    verify(namespaceAPI, never()).deleteAppNamespaceIfIdMatches(any(), anyString(), anyString(),
        anyLong(), anyString());
  }

  @Test
  void cleanUpShouldNameDeletedFailedAndSkippedEnvironments() {
    givenEnvs(Env.DEV, Env.FAT, Env.UAT);
    givenActive(Env.DEV, Env.FAT);
    when(portalSettings.isEnvActive(Env.UAT)).thenReturn(false);
    givenStored(Env.DEV);
    givenStored(Env.FAT);
    doNothing().when(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE,
        LISTED_ID, OPERATOR);
    doThrow(new ServiceException(UNRESPONSIVE)).when(namespaceAPI)
        .deleteAppNamespaceIfIdMatches(Env.FAT, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(
        "Cleaning up AppNamespace sample-app:db-config is incomplete, and some changes may already "
            + "have taken effect. Deleted in [DEV]. Failed in [FAT]. Skipped because the health "
            + "check marks them down: [UAT]. Check it again after these environments recover.");
    verify(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
    verifyNoInteractions(publisher);
  }

  @Test
  void cleanUpShouldRejectAppNamespaceInPortalWithoutCallingEnvironments() {
    givenPortalRow();

    BadRequestException error = assertThrows(BadRequestException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(EXISTS_IN_PORTAL);
    verifyNoInteractions(portalSettings, namespaceAPI, publisher);
    verify(appNamespaceService, never()).deleteAppNamespace(anyString(), anyString(), anyString());
  }

  @Test
  void cleanUpShouldStopWhenAppNamespaceIsRecreatedInPortalDuringTheCleanup() {
    givenEnvs(Env.DEV, Env.FAT, Env.PRO);
    givenActive(Env.DEV, Env.FAT);
    givenStored(Env.DEV);
    givenStored(Env.FAT);
    // absent at the start and before the DEV deletion, recreated before the FAT deletion
    when(appNamespaceService.findByAppIdAndNameIgnoreCase(APP_ID, NAMESPACE)).thenReturn(null, null,
        portalRow());

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(
        "Cleaning up AppNamespace sample-app:db-config stopped because the AppNamespace was "
            + "recreated in the Portal during the cleanup, and some changes may already have "
            + "taken effect. Deleted in [DEV]. The remaining environments were not changed: "
            + "[FAT, PRO].");
    verify(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
    verify(namespaceAPI, never()).deleteAppNamespaceIfIdMatches(eq(Env.FAT), anyString(),
        anyString(), anyLong(), anyString());
    verify(portalSettings, never()).isEnvActive(Env.PRO);
    verify(namespaceAPI, never()).loadAppNamespace(APP_ID, Env.PRO, NAMESPACE);
    verifyNoInteractions(publisher);
  }

  @Test
  void cleanUpShouldRejectAppNamespaceRecreatedInPortalBeforeAnythingWasDeleted() {
    givenEnvs(Env.DEV, Env.PRO);
    givenActive(Env.DEV);
    givenStored(Env.DEV);
    when(appNamespaceService.findByAppIdAndNameIgnoreCase(APP_ID, NAMESPACE)).thenReturn(null,
        portalRow());

    BadRequestException error = assertThrows(BadRequestException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(EXISTS_IN_PORTAL);
    verify(namespaceAPI, never()).deleteAppNamespaceIfIdMatches(any(), anyString(), anyString(),
        anyLong(), anyString());
    verify(namespaceAPI, never()).loadAppNamespace(APP_ID, Env.PRO, NAMESPACE);
  }

  @Test
  void cleanUpShouldCountEnvironmentCleanedUpConcurrentlyAsDone() {
    givenEnvs(Env.DEV, Env.PRO);
    givenActive(Env.DEV, Env.PRO);
    givenStored(Env.DEV);
    // PRO still has it when the page checks, and another cleanup removes it before this one
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.PRO, NAMESPACE))
        .thenReturn(found(NAMESPACE, LISTED_ID)).thenReturn(null);

    assertThat(service.checkAppNamespaceDeletion(APP_ID, NAMESPACE).getEnvironments())
        .extracting(AppNamespaceEnvDeletionStatusBO::getStatus)
        .containsExactly(Status.REMAINING, Status.REMAINING);

    service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR);

    verify(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
    verify(namespaceAPI, never()).deleteAppNamespaceIfIdMatches(eq(Env.PRO), anyString(),
        anyString(), anyLong(), anyString());
    verifyNoInteractions(publisher);
  }

  @Test
  void checkShouldReportEachStatusWithoutChangingAnything() {
    givenEnvs(Env.DEV, Env.FAT, Env.UAT, Env.PRO);
    givenActive(Env.DEV, Env.FAT, Env.UAT);
    when(portalSettings.isEnvActive(Env.PRO)).thenReturn(false);
    givenStored(Env.DEV);
    givenAbsent(Env.FAT);
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.UAT, NAMESPACE))
        .thenThrow(new ServiceException(UNRESPONSIVE));

    AppNamespaceDeletionCheckBO check = service.checkAppNamespaceDeletion(APP_ID, NAMESPACE);

    assertThat(check.getAppId()).isEqualTo(APP_ID);
    assertThat(check.getNamespaceName()).isEqualTo(NAMESPACE);
    assertThat(check.isExistsInPortal()).isFalse();
    assertThat(check.getEnvironments())
        .extracting(AppNamespaceEnvDeletionStatusBO::getEnv,
            AppNamespaceEnvDeletionStatusBO::getStatus, AppNamespaceEnvDeletionStatusBO::getMessage)
        .containsExactly(tuple(Env.DEV, Status.REMAINING, null),
            tuple(Env.FAT, Status.ABSENT, null), tuple(Env.UAT, Status.UNREACHABLE, UNRESPONSIVE),
            tuple(Env.PRO, Status.SKIPPED, null));
    verify(namespaceAPI, never()).loadAppNamespace(APP_ID, Env.PRO, NAMESPACE);
    verify(namespaceAPI, never()).deleteAppNamespace(any(), anyString(), anyString(), anyLong(),
        anyString());
    verify(appNamespaceService, never()).deleteAppNamespace(anyString(), anyString(), anyString());
    verifyNoInteractions(publisher);
  }

  @Test
  void checkShouldListEnvironmentsWhenAppNamespaceExistsInPortal() {
    givenPortalRow();
    givenEnvs(Env.DEV);
    givenActive(Env.DEV);
    givenStored(Env.DEV);

    AppNamespaceDeletionCheckBO check = service.checkAppNamespaceDeletion(APP_ID, NAMESPACE);

    assertThat(check.isExistsInPortal()).isTrue();
    assertThat(check.getEnvironments())
        .extracting(AppNamespaceEnvDeletionStatusBO::getEnv,
            AppNamespaceEnvDeletionStatusBO::getStatus)
        .containsExactly(tuple(Env.DEV, Status.REMAINING));
    verify(namespaceAPI, never()).deleteAppNamespace(any(), anyString(), anyString(), anyLong(),
        anyString());
    verify(appNamespaceService, never()).deleteAppNamespace(anyString(), anyString(), anyString());
    verifyNoInteractions(publisher);
  }

  @Test
  void cleanUpShouldLetTheEnvironmentMatchANameThatDiffersInCase() {
    givenEnvs(Env.DEV);
    givenActive(Env.DEV);
    // a database that ignores case, as MySQL does, finds DB-Config
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.DEV, NAMESPACE))
        .thenReturn(found("DB-Config", LISTED_ID));

    service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR);

    // and deletes it, matching the requested name again
    verify(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
  }

  @Test
  void deletionShouldKeepAnAppNamespaceWhoseNameDiffersOnlyInCase() {
    givenPortalDeletion();
    givenEnvs(Env.DEV);
    givenActive(Env.DEV);
    // a database that compares case, as the default H2 schema does, stores both names and finds
    // the one with exactly the requested name
    givenStored(Env.DEV);

    service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR);

    verify(namespaceAPI).deleteAppNamespace(Env.DEV, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);
    verify(namespaceAPI, never()).deleteAppNamespace(any(), anyString(), anyString(), eq(OTHER_ID),
        anyString());
  }

  @Test
  void cleanUpShouldNotDeleteAppNamespacesWhoseNamesOnlyDifferInCase() {
    givenEnvs(Env.DEV);
    givenActive(Env.DEV);
    // a database that compares case stores DB-Config and Db-Config, and finds neither
    givenAbsent(Env.DEV);

    BadRequestException error = assertThrows(BadRequestException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage())
        .isEqualTo("appNamespace not exist for appId:sample-app namespaceName:db-config");
    verify(namespaceAPI, never()).deleteAppNamespaceIfIdMatches(any(), anyString(), anyString(),
        anyLong(), anyString());
  }

  @Test
  void cleanUpShouldCountEnvironmentEmptiedBetweenListingAndDeleteAsDone() {
    givenEnvs(Env.DEV);
    givenActive(Env.DEV);
    // another cleanup removes it after this one found it, so the delete call fails
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.DEV, NAMESPACE))
        .thenReturn(found(NAMESPACE, LISTED_ID)).thenReturn(null);
    doThrow(new BadRequestException("appNamespace not exist")).when(namespaceAPI)
        .deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);

    BadRequestException error = assertThrows(BadRequestException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage())
        .isEqualTo("appNamespace not exist for appId:sample-app namespaceName:db-config");
  }

  @Test
  void cleanUpShouldNotDeleteAppNamespaceRecreatedAfterTheFinalLookup() {
    givenEnvs(Env.DEV);
    givenActive(Env.DEV);
    AtomicLong idInDev = givenDevRecreatesItWhenTheDeletionArrives();
    // absent at the start and before the DEV deletion, recreated while the deletion is on its way
    when(appNamespaceService.findByAppIdAndNameIgnoreCase(APP_ID, NAMESPACE)).thenReturn(null, null,
        portalRow());

    BadRequestException error = assertThrows(BadRequestException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(EXISTS_IN_PORTAL);
    assertThat(idInDev.get()).isEqualTo(RECREATED_ID);
    verify(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
    verifyNoInteractions(publisher);
  }

  @Test
  void deletionShouldKeepAppNamespaceRecreatedInAnEnvironmentAfterTheFinalLookup() {
    AppNamespace appNamespace = givenPortalDeletion();
    givenEnvs(Env.DEV);
    givenActive(Env.DEV);
    AtomicLong idInDev = givenDevRecreatesItWhenTheDeletionArrives();
    // absent before the DEV deletion, recreated while the deletion is on its way
    when(appNamespaceService.findByAppIdAndNameIgnoreCase(APP_ID, NAMESPACE)).thenReturn(null,
        portalRow());

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(
        RECREATED_DURING_DELETION + " The remaining environments were not changed: [DEV].");
    assertThat(idInDev.get()).isEqualTo(RECREATED_ID);
    verify(namespaceAPI).deleteAppNamespace(Env.DEV, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);
    assertThat(publishedAppNamespace()).isSameAs(appNamespace);
  }

  @Test
  void cleanUpShouldNameEnvironmentThatMayHaveDeletedItWhenAppNamespaceIsRecreated() {
    givenEnvs(Env.DEV, Env.PRO);
    givenActive(Env.DEV);
    givenStored(Env.DEV);
    // DEV may have deleted it before the answer got lost, and someone created it again meanwhile
    doThrow(new ResourceAccessException("Read timed out")).when(namespaceAPI)
        .deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);
    when(appNamespaceService.findByAppIdAndNameIgnoreCase(APP_ID, NAMESPACE)).thenReturn(null, null,
        portalRow());

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage()).isEqualTo(
        "Cleaning up AppNamespace sample-app:db-config stopped because the AppNamespace was "
            + "recreated in the Portal during the cleanup, and some changes may already have "
            + "taken effect. May have been deleted in [DEV]. The remaining environments were "
            + "not changed: [PRO].");
    verify(namespaceAPI, never()).loadAppNamespace(APP_ID, Env.PRO, NAMESPACE);
    verifyNoInteractions(publisher);
  }

  @Test
  void deletionShouldNameEnvironmentThatMayHaveDeletedItWhenAppNamespaceIsRecreated() {
    AppNamespace appNamespace = givenPortalDeletion();
    givenEnvs(Env.DEV);
    givenActive(Env.DEV);
    givenStored(Env.DEV);
    doThrow(new ResourceAccessException("Read timed out")).when(namespaceAPI)
        .deleteAppNamespace(Env.DEV, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);
    // absent before the DEV deletion, recreated while its answer is on its way back
    when(appNamespaceService.findByAppIdAndNameIgnoreCase(APP_ID, NAMESPACE)).thenReturn(null,
        portalRow());

    ServiceException error = assertThrows(ServiceException.class,
        () -> service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    assertThat(error.getMessage())
        .isEqualTo(RECREATED_DURING_DELETION + " May have been deleted in [DEV].");
    assertThat(publishedAppNamespace()).isSameAs(appNamespace);
  }

  @Test
  void deletionShouldStopWhenAppNamespaceIsRecreatedBeforeItReachesAnEnvironment() {
    AppNamespace appNamespace = givenPortalDeletion();
    givenEnvs(Env.DEV, Env.PRO);
    givenActive(Env.DEV, Env.PRO);
    givenStored(Env.DEV);
    AtomicLong idInPro = new AtomicLong(LISTED_ID);
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.PRO, NAMESPACE))
        .thenAnswer(invocation -> found(NAMESPACE, idInPro.get()));
    AtomicReference<AppNamespace> inPortal = new AtomicReference<>();
    when(appNamespaceService.findByAppIdAndNameIgnoreCase(APP_ID, NAMESPACE))
        .thenAnswer(invocation -> inPortal.get());
    // while this slow deletion is busy in DEV, another user cleans up PRO and recreates the
    // AppNamespace, in the Portal and in PRO with another id
    doAnswer(invocation -> {
      idInPro.set(RECREATED_ID);
      inPortal.set(portalRow());
      return null;
    }).when(namespaceAPI).deleteAppNamespace(Env.DEV, APP_ID, NAMESPACE, LISTED_ID, OPERATOR);

    Throwable error = catchThrowable(() -> service.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR));

    // PRO finds the recreated AppNamespace, and the deletion stops before deleting it
    verify(namespaceAPI, never()).deleteAppNamespace(eq(Env.PRO), anyString(), anyString(),
        anyLong(), anyString());
    assertThat(error).isInstanceOf(ServiceException.class).hasMessage(RECREATED_DURING_DELETION
        + " Deleted in [DEV]. The remaining environments were not changed: [PRO].");
    assertThat(publishedAppNamespace()).isSameAs(appNamespace);
  }

  @Test
  void cleanUpShouldAlsoCleanEnvironmentsThatRecoverAfterTheCheck() {
    givenEnvs(Env.DEV, Env.FAT, Env.PRO);
    givenActive(Env.DEV, Env.FAT);
    // FAT is unreachable and PRO is marked down when the page checks, and both recover before the
    // cleanup, which checks every environment again
    when(portalSettings.isEnvActive(Env.PRO)).thenReturn(false, true);
    givenStored(Env.DEV);
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.FAT, NAMESPACE))
        .thenThrow(new ServiceException(UNRESPONSIVE)).thenReturn(found(NAMESPACE, LISTED_ID));
    givenStored(Env.PRO);

    assertThat(service.checkAppNamespaceDeletion(APP_ID, NAMESPACE).getEnvironments())
        .extracting(AppNamespaceEnvDeletionStatusBO::getEnv,
            AppNamespaceEnvDeletionStatusBO::getStatus)
        .containsExactly(tuple(Env.DEV, Status.REMAINING), tuple(Env.FAT, Status.UNREACHABLE),
            tuple(Env.PRO, Status.SKIPPED));

    service.cleanUpAppNamespace(APP_ID, NAMESPACE, OPERATOR);

    verify(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.DEV, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
    verify(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.FAT, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
    verify(namespaceAPI).deleteAppNamespaceIfIdMatches(Env.PRO, APP_ID, NAMESPACE, LISTED_ID,
        OPERATOR);
    verifyNoInteractions(publisher);
  }

  @Test
  void cleanupStopsWhenPortalHasACaseVariant() {
    String variant = "DB-CONFIG";
    when(appNamespaceService.findByAppIdAndNameIgnoreCase(APP_ID, variant)).thenReturn(portalRow());

    BadRequestException error = assertThrows(BadRequestException.class,
        () -> service.cleanUpAppNamespace(APP_ID, variant, OPERATOR));

    assertThat(error).hasMessageContaining("exists in the Portal");
    verifyNoInteractions(namespaceAPI, publisher);
  }

  private AppNamespace givenPortalDeletion() {
    AppNamespace appNamespace = portalRow();
    when(appNamespaceService.deleteAppNamespace(APP_ID, NAMESPACE, OPERATOR))
        .thenReturn(appNamespace);
    return appNamespace;
  }

  private void givenPortalRow() {
    when(appNamespaceService.findByAppIdAndNameIgnoreCase(APP_ID, NAMESPACE)).thenReturn(portalRow());
  }

  private AppNamespace portalRow() {
    AppNamespace appNamespace = new AppNamespace();
    appNamespace.setAppId(APP_ID);
    appNamespace.setName(NAMESPACE);
    return appNamespace;
  }

  private void givenEnvs(Env... envs) {
    when(portalSettings.getAllEnvs()).thenReturn(Arrays.asList(envs));
  }

  private void givenActive(Env... envs) {
    for (Env env : envs) {
      when(portalSettings.isEnvActive(env)).thenReturn(true);
    }
  }

  private void givenStored(Env env) {
    when(namespaceAPI.loadAppNamespace(APP_ID, env, NAMESPACE))
        .thenReturn(found(NAMESPACE, LISTED_ID));
  }

  private void givenAbsent(Env env) {
    when(namespaceAPI.loadAppNamespace(APP_ID, env, NAMESPACE)).thenReturn(null);
  }

  /**
   * Makes DEV find the AppNamespace it has, and recreate it with RECREATED_ID when a deletion
   * arrives, which is after the caller's final lookup, as if another cleanup removed it and someone
   * created it again. DEV then deletes only the AppNamespace with the requested id, as the admin
   * service does. The returned value is the id that DEV has, 0 when it has none.
   */
  private AtomicLong givenDevRecreatesItWhenTheDeletionArrives() {
    AtomicLong idInDev = new AtomicLong(LISTED_ID);
    when(namespaceAPI.loadAppNamespace(APP_ID, Env.DEV, NAMESPACE))
        .thenAnswer(invocation -> found(NAMESPACE, idInDev.get()));
    Answer<Void> recreateAndDelete = invocation -> {
      idInDev.set(RECREATED_ID);
      long requestedId = invocation.getArgument(3);
      if (requestedId != idInDev.get()) {
        // the Portal's rest template reports the 400 of the admin service as a client error
        throw HttpClientErrorException.create(HttpStatus.BAD_REQUEST,
            "appNamespace has another id, it may have been recreated", HttpHeaders.EMPTY,
            new byte[0], StandardCharsets.UTF_8);
      }
      idInDev.set(0);
      return null;
    };
    // a deletion and a cleanup reach the admin service through different calls
    lenient().doAnswer(recreateAndDelete).when(namespaceAPI).deleteAppNamespace(eq(Env.DEV),
        eq(APP_ID), eq(NAMESPACE), anyLong(), eq(OPERATOR));
    lenient().doAnswer(recreateAndDelete).when(namespaceAPI).deleteAppNamespaceIfIdMatches(
        eq(Env.DEV), eq(APP_ID), eq(NAMESPACE), anyLong(), eq(OPERATOR));
    return idInDev;
  }

  private AppNamespaceDTO found(String namespaceName, long id) {
    AppNamespaceDTO appNamespace = new AppNamespaceDTO();
    appNamespace.setId(id);
    appNamespace.setAppId(APP_ID);
    appNamespace.setName(namespaceName);
    return appNamespace;
  }

  private AppNamespace publishedAppNamespace() {
    ArgumentCaptor<AppNamespaceDeletionEvent> event =
        ArgumentCaptor.forClass(AppNamespaceDeletionEvent.class);
    verify(publisher).publishEvent(event.capture());
    return event.getValue().getAppNamespace();
  }
}
