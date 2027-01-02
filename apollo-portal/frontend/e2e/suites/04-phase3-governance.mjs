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
 */
import {
  assert,
  assertEqual,
  createAppViaUi,
  pollUntil,
  signInPortal,
  sleep,
  step,
  testid,
} from '../helpers.mjs';

/**
 * Clicks a specific segment index (0-based) inside an AntD `<Segmented>` element.
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {string} testId
 * @param {number} index
 */
function clickSegmentedIndex(browser, testId, index) {
  const clicked = browser.eval(`(() => {
    const seg = document.querySelector(${JSON.stringify(testid(testId))});
    if (!seg) return false;
    const items = seg.querySelectorAll('.ant-segmented-item');
    if (!items[${index}]) return false;
    items[${index}].click();
    return true;
  })()`);
  assert(clicked, `Expected segment #${index} inside ${testId}`);
}

/**
 * Suite 04: Phase 3 Governance & System Administration —
 * App Settings & Permissions (update app, App Masters add/remove with last-master guard,
 * Namespace Modify/Release permissions), AccessKeys (create, reveal/copy, Enforced/Observed/Disabled, delete),
 * OpenAPI Consumers (create + token reveal, assign permission, inspect, delete),
 * User Tokens (create personal token, one-time reveal modal, rotate, revoke, admin tab),
 * Audit Logs (enabled/disabled check, list, filter, Trace Detail span tree drawer),
 * System Admin (Users search/create, System Roles, PortalDB/ConfigDB Server Config CRUD,
 * System Info & Health, Delete test cluster/app with typed confirmation).
 *
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {import('../helpers.mjs').DEFAULT_CONFIG & { runId: string }} cfg
 */
export async function runPhase3GovernanceSuite(browser, cfg) {
  const ownerUser = cfg.username;
  const testAppId = `e2e-p3-${cfg.runId}`;
  const testCluster = 'del-cluster';
  const testUser = `e2eusr${cfg.runId}`;
  const testConsumerApp = `e2e-cons-${cfg.runId}`;
  const testTokenName = `e2e-tok-${cfg.runId}`;
  const portalCfgKey = `e2e.portal.cfg.${cfg.runId}`;
  const configCfgKey = `e2e.config.cfg.${cfg.runId}`;
  let localUserCreated = false;

  await step('Sign in & prepare isolated Phase 3 test app + secondary cluster', async () => {
    await signInPortal(browser, cfg);
    await createAppViaUi(browser, cfg.portalBaseUrl, {
      appId: testAppId,
      name: 'E2E Phase3 Governance Service',
    });

    browser.clickTestId('create-cluster-btn');
    await browser.waitForVisible('.ant-modal-wrap input[id="name"]');
    browser.fill('.ant-modal-wrap input[id="name"]', testCluster);
    await browser.clickModalPrimary();
    await browser.waitModalClosed();
    await browser.waitForTestId(`cluster-item-${testCluster}`);
  });

  await step('System Admin — Users tab: search & create local test user', async () => {
    browser.open(`${cfg.portalBaseUrl}#/admin/system?tab=users`);
    await browser.waitForTestId('system-admin-users-panel', 20_000);
    await browser.waitForTestId('users-search-input');

    browser.fillTestId('users-search-input', ownerUser);
    await browser.waitForBodyText(ownerUser);
    browser.fillTestId('users-search-input', '');
    browser.screenshot('04-system-admin-users.png', 'System Admin Users tab');

    if (browser.isVisible(testid('users-create-btn'))) {
      browser.clickTestId('users-create-btn');
      await browser.waitForTestId('user-form-username');
      browser.fillTestId('user-form-username', testUser);
      browser.fillTestId('user-form-display-name', 'E2E Governance User');
      browser.fillTestId('user-form-email', `${testUser}@apollo.dev`);
      browser.fillTestId('user-form-password', 'ApolloE2e!2026');
      browser.fillTestId('user-form-confirm-password', 'ApolloE2e!2026');
      await browser.clickModalPrimary();

      // Wait for either modal close (DB auth mode) or unsupported alert (LDAP/OIDC)
      await pollUntil(
        async () =>
          !browser.isVisible(testid('user-form-username')) ||
          browser.isVisible(testid('users-unsupported-alert')),
        { timeoutMs: 15_000, label: 'local user create outcome' },
      );
      if (!browser.isVisible(testid('users-unsupported-alert'))) {
        localUserCreated = true;
        browser.fillTestId('users-search-input', testUser);
        await browser.waitForBodyText(testUser);
        browser.fillTestId('users-search-input', '');
      }
    }
  });

  const envFallbackRoleUser = (process.env.E2E_ROLE_TARGET_USER || '').trim();
  const targetRoleUser = localUserCreated ? testUser : envFallbackRoleUser;
  assert(
    Boolean(targetRoleUser) && targetRoleUser !== ownerUser,
    `Local user creation is unavailable; set non-owner E2E_ROLE_TARGET_USER (different from "${ownerUser}") to run role-assignment tests.`,
  );

  await step(
    'App Settings & Permissions: update app, App Masters add/remove + last-master guard, Namespace roles',
    async () => {
      browser.open(`${cfg.portalBaseUrl}#/apps/${testAppId}/manage`);
      await browser.waitForTestId('app-settings-card', 20_000);
      await browser.waitForTestId('app-missing-envs-card');

      // Update app display name and verify persistence across reload
      const updatedName = `E2E Updated ${cfg.runId}`;
      browser.fillTestId('app-settings-name-input', updatedName);
      browser.clickTestId('app-settings-save-btn');
      await sleep(700);
      await browser.reload();
      await browser.waitForTestId('app-settings-name-input', 20_000);
      await pollUntil(
        async () => browser.getValue(testid('app-settings-name-input')) === updatedName,
        {
          timeoutMs: 12_000,
          label: 'updated app name persisted',
        },
      );
      browser.screenshot('04-app-manage-settings.png', 'App Settings & Missing Environments tab');

      // App Masters tab: verify last-master protection guard (alert + warning modal on click), then add & remove second master
      browser.clickTestId('app-manage-tab-masters');
      await browser.waitForTestId('app-masters-table', 15_000);
      await browser.waitForTestId('last-master-protection-alert');
      browser.clickTestId(`remove-master-${ownerUser}`);
      await browser.waitForVisible('.ant-modal-confirm', 8_000);
      await browser.clickButtonByText('OK', '.ant-modal-confirm').catch(async () => {
        browser.press('Escape');
      });
      await browser.waitModalClosed();
      await browser.waitForTestId(`remove-master-${ownerUser}`);
      browser.screenshot('04-app-manage-masters.png', 'App Masters tab with last-master guard');

      await browser.selectAntOption(testid('assign-master-user-select'), targetRoleUser, {
        searchText: targetRoleUser,
      });
      await pollUntil(async () => browser.isEnabled(testid('assign-master-btn')), {
        timeoutMs: 10_000,
        label: 'assign-master-btn enabled',
      });
      browser.clickTestId('assign-master-btn');
      await browser.waitForTestId(`remove-master-${targetRoleUser}`, 15_000);

      // Now remove the added master and confirm last-master guard returns
      browser.clickTestId(`remove-master-${targetRoleUser}`);
      await browser.confirmPopconfirm();
      await browser.waitForHidden(testid(`remove-master-${targetRoleUser}`), 15_000);
      await browser.waitForTestId('last-master-protection-alert');

      // Namespace Permissions tab: assign & remove ModifyNamespace + ReleaseNamespace
      browser.clickTestId('app-manage-tab-permissions');
      await browser.waitForTestId('permissions-scope-card', 15_000);
      await sleep(500);
      if (browser.isVisible(testid('permissions-init-from-alert-btn'))) {
        browser.clickTestId('permissions-init-from-alert-btn');
        await browser.waitForTestId('modify-role-card', 15_000);
      }
      await browser.waitForTestId('assign-modify-user-select', 15_000);

      await browser.selectAntOption(testid('assign-modify-user-select'), targetRoleUser, {
        searchText: targetRoleUser,
      });
      await pollUntil(async () => browser.isEnabled(testid('assign-modify-role-btn')), {
        timeoutMs: 10_000,
        label: 'assign-modify-role-btn enabled',
      });
      browser.clickTestId('assign-modify-role-btn');
      await browser.waitForTestId(`remove-modify-user-${targetRoleUser}`, 15_000);

      await browser.selectAntOption(testid('assign-release-user-select'), targetRoleUser, {
        searchText: targetRoleUser,
      });
      await pollUntil(async () => browser.isEnabled(testid('assign-release-role-btn')), {
        timeoutMs: 10_000,
        label: 'assign-release-role-btn enabled',
      });
      browser.clickTestId('assign-release-role-btn');
      await browser.waitForTestId(`remove-release-user-${targetRoleUser}`, 15_000);
      browser.screenshot('04-app-manage-permissions.png', 'Namespace Modify & Release Permissions');

      // Clean up assigned namespace roles
      browser.clickTestId(`remove-modify-user-${targetRoleUser}`);
      await browser.confirmPopconfirm();
      await browser.waitForHidden(testid(`remove-modify-user-${targetRoleUser}`), 15_000);

      browser.clickTestId(`remove-release-user-${targetRoleUser}`);
      await browser.confirmPopconfirm();
      await browser.waitForHidden(testid(`remove-release-user-${targetRoleUser}`), 15_000);
    },
  );

  await step(
    'AccessKeys: create, reveal/copy secret, toggle Observed/Enforced/Disabled, delete',
    async () => {
      browser.open(`${cfg.portalBaseUrl}#/apps/${testAppId}/access-keys`);
      await browser.waitForTestId('accesskeys-page', 20_000);
      await pollUntil(async () => browser.isEnabled(testid('accesskeys-create-btn')), {
        timeoutMs: 12_000,
        label: 'accesskeys-create-btn enabled',
      });

      browser.clickTestId('accesskeys-create-btn');
      await browser.waitForVisible('.ant-modal-wrap .ant-modal-body');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      // Locate newly created AccessKey row id
      const keyId = await pollUntil(
        async () =>
          browser.eval(`(() => {
            const el = document.querySelector('[data-testid^="accesskey-status-tag-"]');
            if (!el) return null;
            return el.getAttribute('data-testid').replace('accesskey-status-tag-', '');
          })()`),
        { timeoutMs: 15_000, label: 'new AccessKey row' },
      );

      // Reveal & copy secret
      browser.clickTestId(`accesskey-toggle-secret-${keyId}`);
      browser.clickTestId(`accesskey-copy-secret-${keyId}`);

      // Toggle Observed -> Enforced -> Disabled -> Delete
      browser.clickTestId(`accesskey-observe-btn-${keyId}`);
      await pollUntil(
        async () => /observ|观察/i.test(browser.getText(testid(`accesskey-status-tag-${keyId}`))),
        { timeoutMs: 12_000, label: 'AccessKey status Observed' },
      );

      browser.clickTestId(`accesskey-enforce-btn-${keyId}`);
      await pollUntil(
        async () =>
          /enforc|enabled|启用|生效/i.test(
            browser.getText(testid(`accesskey-status-tag-${keyId}`)),
          ),
        { timeoutMs: 12_000, label: 'AccessKey status Enforced/Enabled' },
      );
      browser.screenshot('04-accesskeys.png', 'App AccessKeys management page');

      browser.clickTestId(`accesskey-disable-btn-${keyId}`);
      await pollUntil(
        async () =>
          /disabl|禁用|停用/i.test(browser.getText(testid(`accesskey-status-tag-${keyId}`))),
        { timeoutMs: 12_000, label: 'AccessKey status Disabled' },
      );

      browser.clickTestId(`accesskey-delete-btn-${keyId}`);
      await browser.confirmPopconfirm();
      await browser.waitForHidden(testid(`accesskey-status-tag-${keyId}`), 15_000);
    },
  );

  await step(
    'OpenAPI Consumers: create consumer + token, assign AppRole, inspect & delete',
    async () => {
      browser.open(`${cfg.portalBaseUrl}#/admin/open`);
      await browser.waitForTestId('consumers-page', 20_000);
      browser.clickTestId('consumers-create-btn');
      await browser.waitForTestId('consumer-appid-input');

      browser.fillTestId('consumer-appid-input', testConsumerApp);
      browser.fillTestId('consumer-name-input', 'E2E OpenAPI Consumer');
      await browser.selectAntOption(testid('consumer-org-select'), /.+/);
      browser.fill(
        '[data-testid="consumer-owner-input"] input, input[data-testid="consumer-owner-input"]',
        ownerUser,
      );
      await browser.clickModalPrimary();

      // One-time generated token modal
      await browser.waitForTestId('consumer-created-token-value', 15_000);
      const tokenText = browser.getText(testid('consumer-created-token-value')).trim();
      assert(tokenText.length >= 16, `Expected generated consumer token, got "${tokenText}"`);
      browser.clickTestId('consumer-created-copy-btn');
      browser.screenshot(
        '04-openapi-consumer-token.png',
        'OpenAPI Consumer created token reveal modal',
      );

      // Jump straight to Assign Role modal
      browser.clickTestId('consumer-created-assign-btn');
      await browser.waitForTestId('assign-role-appid-input', 12_000);
      browser.click('label:has([data-testid="assign-role-type-app"])');
      browser.fill(
        '[data-testid="assign-role-appid-input"] input, input[data-testid="assign-role-appid-input"]',
        testAppId,
      );
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      // Verify consumer in table & view assigned roles
      browser.fillTestId('consumers-search-input', testConsumerApp);
      await browser.waitForTestId(`consumer-roles-btn-${testConsumerApp}`, 15_000);
      browser.screenshot('04-openapi-consumers.png', 'OpenAPI Consumers management table');

      browser.clickTestId(`consumer-roles-btn-${testConsumerApp}`);
      await browser.waitForVisible('.ant-modal-wrap .ant-modal-body');
      await browser.waitForBodyText(testAppId);
      browser.eval(`(() => {
        const closeBtns = Array.from(document.querySelectorAll('.ant-modal-wrap .ant-modal-close'))
          .filter((b) => b.getBoundingClientRect().height > 0);
        const topClose = closeBtns[closeBtns.length - 1];
        if (topClose) topClose.click();
      })()`);
      await browser.waitModalClosed();

      // Delete test consumer cleanly
      browser.clickTestId(`consumer-delete-btn-${testConsumerApp}`);
      await browser.confirmPopconfirm();
      await browser.waitForHidden(testid(`consumer-delete-btn-${testConsumerApp}`), 15_000);
    },
  );

  await step(
    'User Tokens: create personal token, one-time reveal modal, rotate, revoke & admin tab',
    async () => {
      browser.open(`${cfg.portalBaseUrl}#/tokens`);
      await browser.waitForTestId('user-tokens-page', 20_000);
      browser.clickTestId('create-user-token-btn');
      await browser.waitForTestId('token-name-input');
      browser.fillTestId('token-name-input', testTokenName);
      await browser.clickModalPrimary();

      // One-time Token Reveal Modal
      await browser.waitForTestId('token-reveal-value', 15_000);
      const createdSecret = browser.getText(testid('token-reveal-value')).trim();
      assert(
        createdSecret.length >= 16,
        `Expected plaintext personal token, got "${createdSecret}"`,
      );
      browser.clickTestId('token-reveal-copy-btn');
      browser.screenshot('04-user-token-reveal.png', 'Personal API Token one-time reveal modal');
      browser.clickTestId('token-reveal-close-btn');
      await browser.waitModalClosed();

      // Find created token ID and Rotate it
      browser.fillTestId('my-tokens-search-input', testTokenName);
      const tokenId = await pollUntil(
        async () =>
          browser.eval(`(() => {
          const btn = document.querySelector('[data-testid^="token-rotate-btn-"]:not([disabled])');
          if (!btn) return null;
          return btn.getAttribute('data-testid').replace('token-rotate-btn-', '');
        })()`),
        { timeoutMs: 15_000, label: 'active personal token rotate button' },
      );

      browser.clickTestId(`token-rotate-btn-${tokenId}`);
      await browser.confirmPopconfirm();
      await browser.waitForTestId('token-reveal-value', 15_000);
      const rotatedSecret = browser.getText(testid('token-reveal-value')).trim();
      assert(
        rotatedSecret.length >= 16 && rotatedSecret !== createdSecret,
        'Rotated token must be a brand-new plaintext secret',
      );
      browser.clickTestId('token-reveal-close-btn');
      await browser.waitModalClosed();

      // Revoke the newly rotated active token
      const newTokenId = await pollUntil(
        async () =>
          browser.eval(`(() => {
          const btn = document.querySelector('[data-testid^="token-revoke-btn-"]:not([disabled])');
          if (!btn) return null;
          return btn.getAttribute('data-testid').replace('token-revoke-btn-', '');
        })()`),
        { timeoutMs: 15_000, label: 'rotated active token revoke button' },
      );
      browser.clickTestId(`token-revoke-btn-${newTokenId}`);
      await browser.confirmPopconfirm();
      await pollUntil(
        async () => /revok|撤销/i.test(browser.getText(testid(`token-status-${newTokenId}`))),
        { timeoutMs: 15_000, label: 'rotated token status becomes revoked' },
      );
      browser.screenshot('04-user-tokens.png', 'Personal API Tokens list after rotate & revoke');

      // Inspect Admin All Tokens tab (super-admin)
      if (browser.isVisible(testid('user-tokens-tab-admin'))) {
        browser.clickTestId('user-tokens-tab-admin');
        await browser.waitForTestId('admin-tokens-table', 15_000);
      }
    },
  );

  await step('Audit Logs: list, filter & open Trace Detail span tree drawer', async () => {
    browser.open(`${cfg.portalBaseUrl}#/admin/audit`);
    await pollUntil(
      async () =>
        browser.isVisible(testid('audit-logs-page')) ||
        browser.isVisible(testid('audit-disabled-notice')),
      { timeoutMs: 20_000, label: 'Audit Logs page or disabled notice' },
    );

    if (browser.isVisible(testid('audit-disabled-notice'))) {
      browser.screenshot('04-audit-logs-disabled.png', 'Audit Logs disabled notice');
      return;
    }

    await browser.waitForTestId('audit-logs-table', 15_000);
    browser.screenshot('04-audit-logs.png', 'Audit Logs paginated table');

    // Test search filter mode (index 1 = search) and reset
    clickSegmentedIndex(browser, 'audit-mode-switch', 1);
    await browser.waitForTestId('audit-search-input');
    browser.fillTestId('audit-search-input', ownerUser);
    browser.clickTestId('audit-search-submit-btn');
    await sleep(600);
    browser.clickTestId('audit-reset-btn');
    await sleep(500);

    // Open Trace Detail Drawer if any audit row is present
    const firstTraceBtn = browser.eval(`(() => {
      const btn = document.querySelector('[data-testid^="audit-view-trace-"]');
      return btn ? btn.getAttribute('data-testid') : null;
    })()`);
    if (firstTraceBtn) {
      browser.clickTestId(firstTraceBtn);
      await browser.waitForTestId('audit-span-tree-container', 15_000);
      await browser.waitForTestId('audit-span-details', 15_000);
      browser.screenshot('04-audit-trace-drawer.png', 'Audit Log Trace Detail span tree drawer');
      browser.press('Escape');
      await sleep(300);
    }
  });

  await step(
    'System Admin — Roles, PortalDB/ConfigDB Server Config CRUD, System Info & Health, Danger Zone Delete',
    async () => {
      // 1. System Roles tab
      browser.open(`${cfg.portalBaseUrl}#/admin/system?tab=roles`);
      await browser.waitForTestId('system-admin-roles-panel', 20_000);
      await browser.selectAntOption(testid('create-app-user-select'), targetRoleUser, {
        searchText: targetRoleUser,
      });
      await pollUntil(async () => browser.isEnabled(testid('grant-create-app-btn')), {
        timeoutMs: 8_000,
        label: 'grant-create-app-btn enabled',
      });
      browser.clickTestId('grant-create-app-btn');
      browser.fillTestId('create-app-member-filter', targetRoleUser);
      await browser.waitForTestId(`revoke-create-app-btn-${targetRoleUser}`, 15_000);
      browser.screenshot('04-system-admin-roles.png', 'System Admin Roles tab');

      browser.clickTestId(`revoke-create-app-btn-${targetRoleUser}`);
      await browser.confirmPopconfirm();
      await browser.waitForHidden(testid(`revoke-create-app-btn-${targetRoleUser}`), 15_000);
      browser.fillTestId('create-app-member-filter', '');

      // 2. Server Config tab: PortalDB CRUD + ConfigDB CRUD
      browser.clickTestId('system-admin-tab-server-config');
      await browser.waitForTestId('system-admin-server-config-panel', 15_000);

      // PortalDB Create -> Update -> Delete
      browser.clickTestId('server-config-add-btn');
      await browser.waitForTestId('server-config-key-input');
      browser.fillTestId('server-config-key-input', portalCfgKey);
      browser.fillTestId('server-config-value-input', 'portal-v1');
      browser.fillTestId('server-config-comment-input', 'E2E PortalDB entry');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      browser.fillTestId('server-config-search-input', portalCfgKey);
      await browser.waitForTestId(`server-config-edit-${portalCfgKey}`, 15_000);
      browser.clickTestId(`server-config-edit-${portalCfgKey}`);
      await browser.waitForTestId('server-config-value-input');
      browser.fillTestId('server-config-value-input', 'portal-v2');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();
      await browser.waitForBodyText('portal-v2');
      browser.screenshot(
        '04-system-admin-server-config.png',
        'System Admin PortalDB Server Config',
      );

      browser.clickTestId(`server-config-delete-${portalCfgKey}`);
      await browser.confirmPopconfirm();
      await browser.waitForHidden(testid(`server-config-delete-${portalCfgKey}`), 15_000);

      // ConfigDB Create -> Delete
      clickSegmentedIndex(browser, 'server-config-db-switch', 1);
      await browser.waitForTestId('config-db-env-select', 15_000);
      browser.clickTestId('server-config-add-btn');
      await browser.waitForTestId('server-config-key-input');
      browser.fillTestId('server-config-key-input', configCfgKey);
      browser.fillTestId('server-config-value-input', 'configdb-v1');
      browser.fillTestId('server-config-comment-input', 'E2E ConfigDB entry');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      browser.fillTestId('server-config-search-input', configCfgKey);
      await browser.waitForTestId(`server-config-delete-${configCfgKey}`, 15_000);
      browser.clickTestId(`server-config-delete-${configCfgKey}`);
      await browser.confirmPopconfirm();
      await browser.waitForHidden(testid(`server-config-delete-${configCfgKey}`), 15_000);

      // 3. System Info & Health tab
      browser.clickTestId('system-admin-tab-system-info');
      await browser.waitForTestId('system-admin-system-info-panel', 15_000);
      await browser.waitForTestId('system-info-check-all-btn', 15_000);
      browser.clickTestId('system-info-check-all-btn');
      await pollUntil(
        async () =>
          browser.eval(`(() => {
            const badges = Array.from(document.querySelectorAll('[data-testid^="health-badge-"]'));
            return badges.length > 0 && badges.some((b) => /UP|HEALTHY|正常/i.test(b.textContent || ''));
          })()`),
        { timeoutMs: 20_000, label: 'System Info health check UP badge' },
      );
      browser.screenshot('04-system-info-health.png', 'System Info & Health Check tab');

      // 4. Danger Zone Delete tab: Delete test cluster, then delete test app with typed confirmation
      browser.clickTestId('system-admin-tab-delete');
      await browser.waitForTestId('system-admin-delete-panel', 15_000);

      // Delete secondary cluster `del-cluster`
      browser.fillTestId('delete-cluster-app-input', testAppId);
      browser.fillTestId('delete-cluster-name-input', testCluster);
      browser.clickTestId('delete-cluster-lookup-btn');
      await browser.waitForTestId('delete-cluster-inspected', 15_000);
      assertEqual(
        browser.isEnabled(testid('delete-cluster-submit-btn')),
        false,
        'Delete cluster button must stay disabled until cluster name is typed',
      );
      browser.fillTestId('delete-cluster-confirm-input', testCluster);
      await pollUntil(async () => browser.isEnabled(testid('delete-cluster-submit-btn')), {
        timeoutMs: 8_000,
        label: 'delete-cluster-submit-btn enabled after typed confirmation',
      });
      browser.clickTestId('delete-cluster-submit-btn');
      await browser.waitForHidden(testid('delete-cluster-inspected'), 15_000);

      // Delete test app `testAppId`
      browser.fillTestId('delete-app-id-input', testAppId);
      browser.clickTestId('delete-app-lookup-btn');
      await browser.waitForTestId('delete-app-inspected', 15_000);
      assertEqual(
        browser.isEnabled(testid('delete-app-submit-btn')),
        false,
        'Delete app button must stay disabled until appId is typed',
      );
      browser.fillTestId('delete-app-confirm-input', testAppId);
      await pollUntil(async () => browser.isEnabled(testid('delete-app-submit-btn')), {
        timeoutMs: 8_000,
        label: 'delete-app-submit-btn enabled after typed confirmation',
      });
      browser.screenshot(
        '04-system-admin-delete.png',
        'System Admin Danger Zone typed confirmation',
      );
      browser.clickTestId('delete-app-submit-btn');
      await browser.waitForHidden(testid('delete-app-inspected'), 15_000);
    },
  );
}
