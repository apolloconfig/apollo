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
  fetchConfigService,
  pollConfigService,
  pollUntil,
  signInPortal,
  sleep,
  step,
  testid,
} from '../helpers.mjs';

/**
 * Suite 02: Core Workbench & Apps Directory — search, favorites persistence, create app/cluster/namespace
 * (with 32-char validation), Config Table CRUD (long value, JSON inspector, special-char key, empty value,
 * XSS safety), inline diff + revoke drafts, Monaco YAML editor + syntax check, Publish via Monaco Diff modal
 * -> ConfigService verification, Release History Diff + Rollback -> ConfigService verification,
 * and real simulated client poll -> live Instances tab (`10.20.30.40`).
 *
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {import('../helpers.mjs').DEFAULT_CONFIG & { runId: string }} cfg
 */
export async function runWorkbenchCoreSuite(browser, cfg) {
  const testAppId = `e2e-wb-${cfg.runId}`;

  await step('Sign in as apollo/admin', async () => {
    await signInPortal(browser, cfg);
    await browser.waitForTestId('app-card-SampleApp');
    browser.screenshot('02-apps-directory.png', 'Applications directory');
  });

  await step('Apps search & Favorites persistence across reload', async () => {
    browser.fillTestId('apps-search-input', 'SampleApp');
    await browser.waitForTestId('app-card-SampleApp');
    browser.fillTestId('apps-search-input', '');
    browser.waitLoad('networkidle');
    await sleep(300);

    const favSel = testid('favorite-btn-SampleApp');
    const isStarred = () =>
      browser.eval(`(() => {
        const icon = document.querySelector(${JSON.stringify(favSel)} + ' .anticon-star');
        return Boolean(icon && icon.style && icon.style.color);
      })()`);

    const wasFav = isStarred();
    browser.click(favSel);
    await pollUntil(async () => isStarred() === !wasFav, {
      timeoutMs: 10_000,
      label: 'favorite icon flipped after click',
    });

    await browser.reload();
    await browser.waitForTestId('app-card-SampleApp');
    await pollUntil(async () => isStarred() === !wasFav, {
      timeoutMs: 10_000,
      label: 'favorite state persisted after reload',
    });
    assertEqual(isStarred(), !wasFav, 'Favorite state persisted across reload');
    // Restore original favorite state
    browser.click(favSel);
    await pollUntil(async () => isStarred() === wasFav, {
      timeoutMs: 10_000,
      label: 'favorite state restored',
    });
  });

  await step(`Create isolated test app (${testAppId}) and verify Workbench URL sync`, async () => {
    await createAppViaUi(browser, cfg.portalBaseUrl, {
      appId: testAppId,
      name: 'E2E Core Workbench Service',
    });
    await browser.waitForTestId('cluster-item-default');
    await browser.waitForTestId('add-first-item-btn');
  });

  await step('Flat cluster list & Create Cluster + URL sync', async () => {
    browser.clickTestId('create-cluster-btn');
    await browser.waitForVisible('.ant-modal-wrap input[id="name"]');
    browser.fill('.ant-modal-wrap input[id="name"]', 'canary-shanghai');
    await browser.clickModalPrimary();
    await browser.waitModalClosed();
    await browser.waitForTestId('cluster-item-canary-shanghai');

    browser.clickTestId('cluster-item-default');
    await pollUntil(async () => browser.getUrl().includes('cluster=default'), {
      timeoutMs: 10_000,
      label: 'URL syncs cluster=default',
    });
  });

  await step('Create YAML Namespace with 32-char validation check', async () => {
    browser.clickTestId('create-namespace-btn');
    await browser.waitForVisible('.ant-modal-wrap input[id="name"]');

    // Select yaml format
    await browser.selectAntOption('.ant-modal-wrap .ant-select', /^yaml$/);

    // Enter a 30-char name -> 30 + ".yaml" (5) = 35 > 32 -> must show validation error
    browser.fill('.ant-modal-wrap input[id="name"]', 'this_name_is_far_too_long_1234');
    await browser.waitForBodyText('35/32');
    await browser.clickModalPrimary();
    await sleep(300);
    // Modal must stay open due to 32-char validation guard
    assert(
      browser.isVisible('.ant-modal-wrap input[id="name"]'),
      'Expected Create Namespace modal to block >32-char resolved name',
    );

    // Replace with valid YAML name `routing` -> preview `routing.yaml`
    browser.fill('.ant-modal-wrap input[id="name"]', 'routing');
    await browser.waitForBodyText('routing.yaml');
    await browser.clickModalPrimary();
    await browser.waitModalClosed();
    await browser.waitForTestId('namespace-item-routing.yaml');
  });

  await step('Monaco YAML editor: valid & invalid syntax check + save', async () => {
    await pollUntil(
      async () => {
        const selected = browser.eval(
          `document.querySelector('[data-testid="namespace-item-routing.yaml"]')?.getAttribute('aria-current') === 'true'`,
        );
        if (selected) return true;
        browser.clickTestId('namespace-item-routing.yaml');
        return false;
      },
      { timeoutMs: 12_000, intervalMs: 300, label: 'routing.yaml namespace selected' },
    );
    // Non-properties namespace activates Monaco Source Editor automatically; verify tab-text is active
    await pollUntil(
      async () => {
        const hasVisibleMonaco = browser.eval(`(() => {
          const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
          return editors.some((el) => el.getBoundingClientRect().height > 0);
        })()`);
        if (hasVisibleMonaco) return true;
        if (browser.isVisible(testid('tab-text'))) {
          browser.clickTestId('tab-text');
        }
        return false;
      },
      { timeoutMs: 20_000, intervalMs: 300, label: 'visible monaco-source-editor on routing.yaml' },
    );
    await browser.waitForTestId('monaco-source-editor');
    await browser.setMonacoText(
      testid('monaco-source-editor'),
      'server:\n  port: 8081\nfeature:\n  canary: true\n',
    );
    browser.clickTestId('syntax-check-btn');
    await pollUntil(
      async () => browser.eval('Boolean(document.querySelector(".ant-alert-success"))'),
      { timeoutMs: 10_000, label: 'valid YAML syntax check alert' },
    );

    await pollUntil(async () => browser.isEnabled(testid('save-text-btn')), {
      timeoutMs: 8_000,
      label: 'save-text-btn enabled',
    });
    browser.clickTestId('save-text-btn');
    await pollUntil(async () => !browser.isEnabled(testid('save-text-btn')), {
      timeoutMs: 12_000,
      label: 'YAML text saved (dirty state cleared)',
    });
    browser.screenshot('02-workbench-monaco-yaml.png', 'Workbench Monaco YAML editor saved');

    // Invalid YAML syntax check (tabs + malformed mapping cannot be auto-closed by Monaco)
    await browser.setMonacoText(testid('monaco-source-editor'), 'bad:\n\t- : : invalid\n');
    browser.clickTestId('syntax-check-btn');
    await pollUntil(
      async () => browser.eval('Boolean(document.querySelector(".ant-alert-error"))'),
      { timeoutMs: 10_000, label: 'invalid YAML syntax check error alert' },
    );
  });

  await step(
    'Config Table CRUD: long value, JSON inspector, special-char key, empty value, XSS safety',
    async () => {
      browser.clickTestId('namespace-item-application');
      await browser.waitForTestId('unsaved-discard-btn', 8_000);
      browser.clickTestId('unsaved-discard-btn');
      await browser.waitModalClosed();
      await browser.waitForTestId('tab-table');
      browser.clickTestId('tab-table');
      await browser.waitForTestId('add-item-btn');

      // Install XSS dialog sentinel to guarantee 0 alert() executions
      browser.eval(
        `window.__e2eXssAlertCount = 0; window.alert = () => { window.__e2eXssAlertCount++; };`,
      );

      const stressItems = [
        {
          key: 'payment.datasource.primary.jdbc.url',
          value:
            'jdbc:mysql://prod-payment-db-01.internal.acme.com:3306/payment_core?useUnicode=true&characterEncoding=utf8&useSSL=true&connectTimeout=3000&socketTimeout=15000',
          comment: 'Long JDBC URL to verify table clamping and full value inspector',
        },
        {
          key: 'payment.routing.rules.json',
          value:
            '{"defaultChannel":"stripe-us","fallback":["adyen-eu","alipay-cn"],"retryPolicy":{"maxAttempts":3}}',
          comment: 'JSON config for inspector check',
        },
        {
          key: 'feature/flags/v2',
          value: 'enabled',
          comment: 'Special slash key via base64url encodedItems',
        },
        {
          key: 'feature.experimental.emptyOverride',
          value: '',
          comment: 'Empty string value renders (empty) badge',
        },
        {
          key: 'security.xss.probe',
          value: '<img src=x onerror=alert(1)>',
          comment: 'XSS payload must render verbatim as escaped text',
        },
      ];

      for (const item of stressItems) {
        browser.clickTestId('add-item-btn');
        await browser.waitForTestId('item-key-input');
        browser.fillTestId('item-key-input', item.key);
        browser.fillTestId('item-value-input', item.value);
        browser.fillTestId('item-comment-input', item.comment);
        await browser.clickModalPrimary();
        await browser.waitModalClosed();
        await browser.waitForTestId(`edit-item-${item.key}`);
      }

      // Verify empty badge, escaped XSS text, 0 injected img[src="x"], 0 XSS dialogs
      await browser.waitForBodyText('(empty)');
      await browser.waitForBodyText('<img src=x onerror=alert(1)>');
      const xssAudit = browser.eval(`({
        injectedImgs: document.querySelectorAll('img[src="x"]').length,
        alertCount: window.__e2eXssAlertCount || 0,
      })`);
      assertEqual(xssAudit.injectedImgs, 0, 'Zero injected XSS DOM nodes');
      assertEqual(xssAudit.alertCount, 0, 'Zero XSS alert dialogs');

      // Check zero horizontal table overflow
      const overflow = browser.eval(`(() => {
        const c = document.querySelector('.apollo-config-table .ant-table-content');
        return c ? { scrollWidth: c.scrollWidth, clientWidth: c.clientWidth } : { scrollWidth: 0, clientWidth: 0 };
      })()`);
      assert(
        overflow.scrollWidth <= overflow.clientWidth + 2,
        `Table overflowed horizontally (${overflow.scrollWidth} > ${overflow.clientWidth})`,
      );

      // Open long-value inspector modal and close it
      await browser.clickButtonByText('View full');
      await browser.waitForVisible('.ant-modal-wrap .ant-modal-body');
      await browser.clickButtonByText('Close', '.ant-modal-wrap');
      await browser.waitModalClosed();
    },
  );

  await step('Publish Release 1 via Monaco Diff modal & verify ConfigService', async () => {
    browser.clickTestId('publish-cta-btn');
    await browser.waitForTestId('publish-title-input');
    browser.fillTestId('publish-title-input', 'v1.0.0-e2e-initial');
    browser.fillTestId('publish-comment-input', 'Initial E2E release');
    await browser.waitForVisible('.monaco-diff-editor');
    browser.screenshot('02-workbench-publish-diff.png', 'Publish Monaco side-by-side Diff modal');
    await browser.clickModalPrimary();
    await browser.waitModalClosed();

    await pollUntil(async () => !browser.isEnabled(testid('publish-cta-btn')), {
      timeoutMs: 15_000,
      label: 'publish CTA disabled after Release 1',
    });
    browser.screenshot('02-workbench-table.png', 'Published Config Table workbench');

    const live = await pollConfigService(
      cfg.configServiceUrl,
      { appId: testAppId, cluster: 'default', namespace: 'application' },
      (d) =>
        d.configurations?.['feature/flags/v2'] === 'enabled' &&
        d.configurations?.['security.xss.probe'] === '<img src=x onerror=alert(1)>',
      'Release 1 live on ConfigService',
    );
    assertEqual(live.configurations['feature.experimental.emptyOverride'], '', 'Empty value live');
  });

  await step('Inline diff & Revoke drafts reverts uncommitted edits', async () => {
    browser.clickTestId('edit-item-feature/flags/v2');
    await browser.waitForTestId('item-value-input');
    browser.fillTestId('item-value-input', 'draft-to-revoke');
    await browser.clickModalPrimary();
    await browser.waitModalClosed();

    await browser.waitForBodyText('draft-to-revoke');
    await browser.waitForTestId('revoke-drafts-btn');
    browser.clickTestId('revoke-drafts-btn');
    await browser.confirmPopconfirm();

    await pollUntil(async () => !browser.isVisible(testid('revoke-drafts-btn')), {
      timeoutMs: 12_000,
      label: 'drafts revoked and revoke button hidden',
    });
  });

  await step('Publish Release 2 & verify Release History Diff + Rollback', async () => {
    browser.clickTestId('edit-item-feature/flags/v2');
    await browser.waitForTestId('item-value-input');
    browser.fillTestId('item-value-input', 'v2-rolled-forward');
    await browser.clickModalPrimary();
    await browser.waitModalClosed();

    browser.clickTestId('publish-cta-btn');
    await browser.waitForTestId('publish-title-input');
    browser.fillTestId('publish-title-input', 'v2.0.0-e2e-update');
    await browser.clickModalPrimary();
    await browser.waitModalClosed();

    await pollConfigService(
      cfg.configServiceUrl,
      { appId: testAppId, cluster: 'default', namespace: 'application' },
      (d) => d.configurations?.['feature/flags/v2'] === 'v2-rolled-forward',
      'Release 2 live on ConfigService',
    );

    // Open Release History tab, inspect diff modal, then Rollback to Release 1
    browser.clickTestId('tab-history');
    await browser.waitForTestId('history-search-input');
    await browser.waitForBodyText('v2.0.0-e2e-update');
    await browser.waitForBodyText('v1.0.0-e2e-initial');
    browser.screenshot('02-workbench-history.png', 'Release History timeline');

    // Verify new Change History (Commits) tab renders recorded item commits cleanly
    await browser.waitForTestId('tab-commits');
    browser.clickTestId('tab-commits');
    await browser.waitForTestId('commit-history-tab', 12_000);
    await browser.waitForBodyText('feature/flags/v2');
    browser.screenshot('02-workbench-commits.png', 'Workbench Change History (Commits) tab');

    browser.clickTestId('tab-history');
    await browser.waitForTestId('history-search-input');

    await browser.waitForVisible('[data-testid^="inspect-diff-"]');
    browser.click('[data-testid^="inspect-diff-"]');
    await browser.waitForVisible('.ant-modal-wrap .monaco-diff-editor');
    browser.eval(`(() => {
      const closeBtns = Array.from(document.querySelectorAll('.ant-modal-wrap .ant-modal-close'))
        .filter((b) => b.getBoundingClientRect().height > 0);
      const topClose = closeBtns[closeBtns.length - 1];
      if (topClose) topClose.click();
    })()`);
    await browser.waitModalClosed();

    await browser.waitForTestId('quick-rollback-btn');
    browser.clickTestId('quick-rollback-btn');
    await browser.waitForVisible('.ant-modal-wrap .monaco-diff-editor');
    await browser.clickModalPrimary();
    await browser.waitModalClosed();

    await pollConfigService(
      cfg.configServiceUrl,
      { appId: testAppId, cluster: 'default', namespace: 'application' },
      (d) => d.configurations?.['feature/flags/v2'] === 'enabled',
      'Rollback restored Release 1 on ConfigService',
    );
  });

  await step(
    'Real simulated client poll (10.20.30.40) displays in live Instances tab',
    async () => {
      const clientIp = '10.20.30.40';
      // Poll ConfigService directly as a simulated Apollo SDK client
      const pollResp = await fetchConfigService(cfg.configServiceUrl, {
        appId: testAppId,
        cluster: 'default',
        namespace: 'application',
        ip: clientIp,
      });
      assert(pollResp.ok, `Expected ConfigService 200 OK for client poll, got ${pollResp.status}`);

      browser.clickTestId('tab-instances');
      await pollUntil(
        async () => {
          const text = browser.eval('document.body.innerText');
          if (text.includes(clientIp)) return true;
          // Trigger manual refresh button in InstancesTab while ConfigService flushes instance cache
          browser.eval(`(() => {
          const btn = document.querySelector('[data-testid="instances-refresh-btn"]');
          if (btn && !btn.disabled) btn.click();
        })()`);
          return false;
        },
        {
          timeoutMs: 25_000,
          intervalMs: 1_500,
          label: `live instance ${clientIp} in Instances tab`,
        },
      );
      browser.screenshot('02-workbench-instances.png', 'Live Instances tab showing 10.20.30.40');
    },
  );
}
