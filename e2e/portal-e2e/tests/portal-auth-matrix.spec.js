/*
 * Copyright 2026 Apollo Authors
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
const { test, expect } = require('@playwright/test');
const {
  generateUniqueId,
  createAppViaUiWithUserSelection,
  assignNamespaceRoleViaUiBySearch,
  revokeNamespaceRoleViaUi,
} = require('./helpers/portal-helpers');
const {
  MODE_LDAP,
  MODE_OIDC,
  resolveAuthMode,
  getAuthUsers,
  loginByMode,
  expectLoginFailureByMode,
  warmUpOidcSecondaryUser,
} = require('./helpers/auth-helpers');

const mode = resolveAuthMode();
const users = getAuthUsers();

function isPathEndingWith(rawUrl, suffix) {
  try {
    return new URL(rawUrl).pathname.endsWith(suffix);
  } catch (error) {
    return false;
  }
}

function assertSelectionText(selectionText) {
  expect(selectionText).toContain(users.secondaryUser);
  expect(selectionText).toContain(users.secondaryEmail);
  if (mode === MODE_LDAP && users.secondaryDisplayName) {
    expect(selectionText).toContain(users.secondaryDisplayName);
  }
}

async function expectAssignedUser(page, roleUsers, selectedUserId, previousCount) {
  const name = users.secondaryDisplayName;
  const label = name && name !== selectedUserId ? `${name} (${selectedUserId})` : selectedUserId;
  // Clearing the role via API can leave the owner's old row on screen. Verify a new row was appended.
  const members = page.locator(`[ng-repeat="user in rolesAssignedUsers.${roleUsers}"]`);
  await expect(members).toHaveCount(previousCount + 1);
  await expect(members.last()).toHaveAttribute('data-user-id', selectedUserId);
  await expect(members.last().getByRole('button', { name: label, exact: true })).toBeVisible();
}

test.describe.serial(`@auth-matrix portal login matrix (${mode})`, () => {
  let createdAppId = '';

  test.beforeAll(async ({ browser }) => {
    if (mode === MODE_OIDC) {
      await warmUpOidcSecondaryUser(browser);
    }
  });

  test('login succeeds for allowed user @auth-matrix', async ({ page }) => {
    await loginByMode(page, {
      username: users.successUser,
      password: users.successPassword,
    });
    await expect(page).toHaveURL(/127\.0\.0\.1:8070|localhost:8070/);
  });

  test('external authentication exposes read-only user information @auth-matrix', async ({ page }) => {
    test.skip(mode !== MODE_LDAP && mode !== MODE_OIDC, 'External authentication only');

    await loginByMode(page, {
      username: users.secondaryUser,
      password: users.secondaryPassword || users.successPassword,
    });

    const userList = page.locator('#user-list');
    const userTable = userList.locator('table');

    const trackedPageSettingsRequests = new Set();
    const pendingPageSettingsRequests = new Set();
    const pageSettingsResponses = [];
    const failedPageSettingsRequests = [];
    let userManageNavigated = false;

    const onFrameNavigated = (frame) => {
      if (
        frame === page.mainFrame() &&
        isPathEndingWith(frame.url(), '/user-manage.html')
      ) {
        userManageNavigated = true;
      }
    };
    const onRequest = (request) => {
      if (
        userManageNavigated &&
        request.frame() === page.mainFrame() &&
        request.method() === 'GET' &&
        isPathEndingWith(request.url(), '/openapi/v1/page-settings')
      ) {
        trackedPageSettingsRequests.add(request);
        pendingPageSettingsRequests.add(request);
      }
    };
    const onResponse = (response) => {
      if (trackedPageSettingsRequests.has(response.request())) {
        pageSettingsResponses.push(response);
      }
    };
    const onRequestFinished = (request) => {
      pendingPageSettingsRequests.delete(request);
    };
    const onRequestFailed = (request) => {
      if (trackedPageSettingsRequests.has(request)) {
        pendingPageSettingsRequests.delete(request);
        failedPageSettingsRequests.push(request);
      }
    };

    page.on('framenavigated', onFrameNavigated);
    page.on('request', onRequest);
    page.on('response', onResponse);
    page.on('requestfinished', onRequestFinished);
    page.on('requestfailed', onRequestFailed);

    try {
      await page.goto('/user-manage.html');
      await expect(userTable.locator('tr').nth(1)).toBeVisible();
      await expect
        .poll(
          () =>
            failedPageSettingsRequests.length > 0 ||
            (pageSettingsResponses.length > 0 && pendingPageSettingsRequests.size === 0)
        )
        .toBe(true);
    } finally {
      page.off('framenavigated', onFrameNavigated);
      page.off('request', onRequest);
      page.off('response', onResponse);
      page.off('requestfinished', onRequestFinished);
      page.off('requestfailed', onRequestFailed);
    }

    expect(failedPageSettingsRequests).toHaveLength(0);
    expect(pageSettingsResponses.length).toBeGreaterThan(0);
    for (const pageSettingsResponse of pageSettingsResponses) {
      expect(pageSettingsResponse.ok()).toBe(true);
      const pageSettings = await pageSettingsResponse.json();
      expect(pageSettings.localUserManagementSupported).toBe(false);
    }
    await page.waitForFunction(() => {
      const injector = window.angular && window.angular.element(document.documentElement).injector();
      if (!injector) {
        return true;
      }
      const $http = injector.get('$http');
      return !$http.pendingRequests.some(
        (req) => req && typeof req.url === 'string' && req.url.includes('/openapi/v1/page-settings')
      );
    });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );

    await expect(userList.locator('button[ng-click="changeStatus(\'2\')"]')).toHaveCount(0);
    await expect(userTable.locator('[ng-click="changeUserEnabled(user)"]')).toHaveCount(0);
    await expect(userTable.locator('[ng-click*="changeStatus"]')).toHaveCount(0);
  });

  test('login fails for non-existent user @auth-matrix', async ({ page }) => {
    await expectLoginFailureByMode(page, {
      username: users.invalidUser,
      password: users.invalidPassword,
    });
  });

  test('login fails for wrong password @auth-matrix', async ({ page }) => {
    await expectLoginFailureByMode(page, {
      username: users.successUser,
      password: users.wrongPassword,
    });
  });

  test('ldap blocked user is rejected by group filter @auth-matrix', async ({ page }) => {
    test.skip(mode !== MODE_LDAP, 'LDAP-only scenario');

    await expectLoginFailureByMode(page, {
      username: users.blockedUser,
      password: users.blockedPassword,
    });
  });

  test('create app can search and select secondary user with display fields @auth-matrix', async ({
    page,
  }) => {
    createdAppId = generateUniqueId('auth');

    await loginByMode(page, {
      username: users.successUser,
      password: users.successPassword,
    });

    const { ownerSelectionText, adminSelectionText } = await createAppViaUiWithUserSelection(
      page,
      createdAppId,
      {
        ownerKeyword: users.secondaryUser,
        adminKeyword: users.secondaryUser,
      }
    );

    assertSelectionText(ownerSelectionText);
    assertSelectionText(adminSelectionText);
  });

  test('namespace role assignment supports searching secondary user @auth-matrix', async ({ page }) => {
    expect(createdAppId).toBeTruthy();

    await loginByMode(page, {
      username: users.secondaryUser,
      password: users.secondaryPassword || users.successPassword,
    });

    const modifyRoleResult = await assignNamespaceRoleViaUiBySearch(
      page,
      createdAppId,
      'application',
      {
        roleType: 'ModifyNamespace',
        userKeyword: users.secondaryUser,
      }
    );
    assertSelectionText(modifyRoleResult.selectedUserText);
    await expectAssignedUser(
      page,
      'modifyRoleUsers',
      modifyRoleResult.selectedUserId,
      modifyRoleResult.memberCountBeforeGrant
    );

    await revokeNamespaceRoleViaUi(page, createdAppId, 'application', {
      roleType: 'ModifyNamespace',
      userId: modifyRoleResult.selectedUserId,
      ...(modifyRoleResult.targetEnv ? { env: modifyRoleResult.targetEnv } : {}),
    });

    const releaseRoleResult = await assignNamespaceRoleViaUiBySearch(
      page,
      createdAppId,
      'application',
      {
        roleType: 'ReleaseNamespace',
        userKeyword: users.secondaryUser,
      }
    );
    assertSelectionText(releaseRoleResult.selectedUserText);
    await expectAssignedUser(
      page,
      'releaseRoleUsers',
      releaseRoleResult.selectedUserId,
      releaseRoleResult.memberCountBeforeGrant
    );

    await revokeNamespaceRoleViaUi(page, createdAppId, 'application', {
      roleType: 'ReleaseNamespace',
      userId: releaseRoleResult.selectedUserId,
      ...(releaseRoleResult.targetEnv ? { env: releaseRoleResult.targetEnv } : {}),
    });
  });
});
