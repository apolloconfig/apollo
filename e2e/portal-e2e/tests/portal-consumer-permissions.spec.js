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
const { generateUniqueId, login, USERNAME } = require('./helpers/portal-helpers');

// The consumer creation response and the grant dialog contain a token.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('view and revoke a consumer namespace grant @regression', async ({ page }) => {
  const appId = generateUniqueId('e2e-app-');
  const consumerAppId = generateUniqueId('e2e-consumer-');
  const owner = {
    orgId: 'TEST1',
    orgName: 'Sample Department 1',
    ownerName: USERNAME,
    ownerEmail: 'apollo@localhost',
  };
  await login(page);
  const app = await page.request.post('/openapi/v1/apps', {
    data: { admins: [USERNAME], app: { appId, name: appId, ...owner } },
  });
  expect(app.ok(), 'create test app').toBeTruthy();
  let consumer;
  try {
    consumer = await page.request.post('/openapi/v1/consumers', {
      data: { appId: consumerAppId, name: consumerAppId, ...owner, rateLimitEnabled: true, rateLimit: 1 },
    });
    expect(consumer.ok(), 'create test consumer').toBeTruthy();

    await page.goto('/open/manage.html');
    const rows = page.locator('tr[ng-repeat="consumer in consumerList"]');
    const row = rows.filter({
      has: page.getByRole('cell', { name: consumerAppId, exact: true }),
    });
    const showConsumer = async () => {
      const more = page.locator('[ng-click="getConsumerList()"]');
      await expect(rows.first()).toBeVisible();
      while (!(await row.count()) && await more.isVisible()) {
        const nextRow = rows.nth(await rows.count());
        await more.click();
        await expect(nextRow).toBeVisible();
      }
      await expect(row).toBeVisible();
    };

    await showConsumer();
    await row.locator('[ng-click="preGrantPermission(consumer)"]').click();
    const grant = page.locator('#grantPermissionModal');
    await grant.locator('input[value="NamespaceRole"]').check();
    await grant.locator('[ng-model="consumerRole.appId"]').fill(appId);
    await grant.locator('[ng-model="consumerRole.namespaceName"]').fill('application');
    await grant.getByRole('checkbox', { name: 'LOCAL', exact: true }).check();
    await grant.locator('button[type="submit"]').click();
    await expect(page.locator('.toast-success')).toContainText(/赋权成功|Authorize Successfully/);
    await expect(grant).toBeHidden();

    const dialog = page.locator('#viewConsumerPermissionsModal');
    const openPermissions = async () => {
      await showConsumer();
      await row.locator('[ng-click="preViewPermissions(consumer)"]').click();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.modal-title')).toContainText(consumerAppId);
    };
    const cells = dialog.locator('tbody td:not(:last-child)');
    const expectedGrant = ['Namespace', appId, 'application', 'LOCAL'];
    const revoke = dialog.locator('[ng-click="preRevokeRole(role)"]');
    const confirmation = dialog.getByRole('alert');
    const empty = dialog.getByText(/暂无 App 或 Namespace 角色授权|No App or Namespace role grants/);

    await openPermissions();
    await expect(cells).toHaveText(expectedGrant);
    await revoke.click();
    await expect(confirmation).toContainText(appId);
    await expect(confirmation).toContainText('application');
    await expect(confirmation).toContainText('LOCAL');
    await confirmation.locator('[ng-click="cancelRevokeRole()"]').click();
    await expect(confirmation).toBeHidden();

    await page.reload();
    await openPermissions();
    await expect(cells).toHaveText(expectedGrant);
    await revoke.click();
    await confirmation.locator('[ng-click="revokeRole()"]').click();
    await expect(page.locator('.toast-success')).toContainText(/撤销权限成功|Permission revoked successfully/);
    await expect(empty).toBeVisible();

    await page.reload();
    await openPermissions();
    await expect(empty).toBeVisible();
  } finally {
    if (consumer?.ok()) {
      const cleanup = await page.request.delete('/openapi/v1/consumers/by-appId', {
        params: { appId: consumerAppId },
      });
      expect.soft(cleanup.ok(), 'remove test consumer').toBeTruthy();
    }
    const deleteApp = await page.request.delete(`/openapi/v1/apps/${appId}`);
    expect.soft(deleteApp.ok(), 'remove test app').toBeTruthy();
  }
});
