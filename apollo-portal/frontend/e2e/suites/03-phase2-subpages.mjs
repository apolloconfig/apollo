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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assert,
  assertEqual,
  createAppViaUi,
  pollConfigService,
  pollUntil,
  signInPortal,
  sleep,
  step,
  testid,
} from '../helpers.mjs';

/**
 * Suite 03: Phase 2 Sub-pages — Grayscale Release (branch, gray item, IP rule `10.99.88.77`,
 * gray publish + ConfigService split-routing check + full merge to master),
 * Public Namespace (create public ns, associate into second app, verify inherited item,
 * override item, revert override), Config Diff page, Config Sync page (preview & sync),
 * Global Search (search & jump to Workbench), and Export `.zip` download + Import `.zip` upload.
 *
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {import('../helpers.mjs').DEFAULT_CONFIG & { runId: string }} cfg
 */
export async function runPhase2SubpagesSuite(browser, cfg) {
  const appA = `e2e-p2a-${cfg.runId}`;
  const appB = `e2e-p2b-${cfg.runId}`;
  const grayKey = `gray.route.${cfg.runId}`;
  const syncKey = `sync.cluster.${cfg.runId}`;
  const untouchedKey = `master.untouched.${cfg.runId}`;
  const pubShortName = `pub${cfg.runId}`;
  let resolvedPublicNs = '';

  await step('Sign in & create provider/consumer apps for Phase 2 workflows', async () => {
    await signInPortal(browser, cfg);
    await createAppViaUi(browser, cfg.portalBaseUrl, {
      appId: appA,
      name: 'E2E Phase2 Provider App',
    });
    await createAppViaUi(browser, cfg.portalBaseUrl, {
      appId: appB,
      name: 'E2E Phase2 Consumer App',
    });
  });

  await step('Seed & publish master baseline on provider app', async () => {
    browser.open(`${cfg.portalBaseUrl}#/apps/${appA}`);
    await browser.waitForTestId('add-item-btn');

    for (const item of [
      { key: grayKey, value: 'master-baseline', comment: 'Master baseline for gray test' },
      { key: syncKey, value: 'from-default-cluster', comment: 'Key for Diff & Sync' },
      {
        key: untouchedKey,
        value: 'keep-on-master',
        comment: 'Untouched master key for gray parity',
      },
    ]) {
      browser.clickTestId('add-item-btn');
      await browser.waitForTestId('item-key-input');
      browser.fillTestId('item-key-input', item.key);
      browser.fillTestId('item-value-input', item.value);
      browser.fillTestId('item-comment-input', item.comment);
      await browser.clickModalPrimary();
      await browser.waitModalClosed();
      await browser.waitForTestId(`edit-item-${item.key}`);
    }

    browser.clickTestId('publish-cta-btn');
    await browser.waitForTestId('publish-title-input');
    browser.fillTestId('publish-title-input', 'master-baseline-v1');
    await browser.clickModalPrimary();
    await browser.waitModalClosed();

    await pollConfigService(
      cfg.configServiceUrl,
      { appId: appA, cluster: 'default', namespace: 'application', ip: '10.1.1.1' },
      (d) => d.configurations?.[grayKey] === 'master-baseline',
      'Master baseline published on ConfigService',
    );
  });

  await step(
    'Grayscale Release: Create Branch, edit gray item, IP rule 10.99.88.77, Gray Publish & split-routing check, Merge to Master',
    async () => {
      browser.clickTestId('tab-grayscale');
      await browser.waitForTestId('create-branch-btn');
      browser.clickTestId('create-branch-btn');
      await browser.waitForTestId('branch-name-tag', 20_000);

      // Add gray override item
      browser.clickTestId('branch-add-item-btn');
      await browser.waitForTestId('branch-item-key-input');
      browser.fillTestId('branch-item-key-input', grayKey);
      browser.fillTestId('branch-item-value-input', 'gray-canary-value');
      browser.fillTestId('branch-item-comment-input', 'Canary override for 10.99.88.77');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();
      await browser.waitForTestId(`branch-edit-item-${grayKey}`);

      // Configure Gray Rule for IP 10.99.88.77
      browser.clickTestId('gray-subtab-rules');
      await browser.waitForTestId('add-gray-rule-btn');
      browser.clickTestId('add-gray-rule-btn');
      await browser.waitForTestId('gray-rule-ips-input');
      browser.fillTestId('gray-rule-ips-input', '10.99.88.77');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();
      await browser.waitForBodyText('10.99.88.77');
      browser.screenshot(
        '03-grayscale-rules.png',
        'Grayscale Release tab with IP rule 10.99.88.77',
      );

      // Gray Publish
      await pollUntil(async () => browser.isEnabled(testid('gray-publish-btn')), {
        timeoutMs: 10_000,
        label: 'gray-publish-btn enabled',
      });
      browser.clickTestId('gray-publish-btn');
      await browser.waitForTestId('gray-publish-title-input');
      browser.fillTestId('gray-publish-title-input', 'gray-v1-canary');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      // Verify ConfigService serves gray value ONLY to 10.99.88.77 and master value to 10.1.1.1
      await pollConfigService(
        cfg.configServiceUrl,
        { appId: appA, cluster: 'default', namespace: 'application', ip: '10.99.88.77' },
        (d) => d.configurations?.[grayKey] === 'gray-canary-value',
        'ConfigService returns gray value for IP 10.99.88.77',
      );
      const masterResp = await pollConfigService(
        cfg.configServiceUrl,
        { appId: appA, cluster: 'default', namespace: 'application', ip: '10.1.1.1' },
        (d) => d.configurations?.[grayKey] === 'master-baseline',
        'ConfigService still returns master value for IP 10.1.1.1',
      );
      assertEqual(
        masterResp.configurations[grayKey],
        'master-baseline',
        'Non-matching IP must receive master value',
      );

      // Verify post-publish Grayscale table parity (lepdou #1):
      // ONLY the 1 overridden key appears in gray-branch-items-table with 0 false Deleted badges,
      // gray-publish-btn disables cleanly, and untouched master keys appear in gray-master-inherited-panel
      browser.clickTestId('gray-subtab-items');
      await browser.waitForTestId('gray-branch-items-table', 12_000);
      await pollUntil(async () => !browser.isEnabled(testid('gray-publish-btn')), {
        timeoutMs: 10_000,
        label: 'gray-publish-btn disabled after gray publish (no inflated draft count)',
      });
      const grayTableAudit = browser.eval(`(() => {
        const tbl = document.querySelector('[data-testid="gray-branch-items-table"]');
        if (!tbl) return null;
        const rows = Array.from(tbl.querySelectorAll('tbody tr.ant-table-row'));
        const text = tbl.innerText || '';
        const deletedTags = Array.from(tbl.querySelectorAll('.ant-tag')).filter((t) =>
          /deleted|已删除/i.test((t.textContent || '').trim()),
        );
        return {
          rowCount: rows.length,
          hasGrayKey: text.includes(${JSON.stringify(grayKey)}),
          hasSyncKey: text.includes(${JSON.stringify(syncKey)}),
          hasUntouchedKey: text.includes(${JSON.stringify(untouchedKey)}),
          deletedTagCount: deletedTags.length,
        };
      })()`);
      assertEqual(
        grayTableAudit?.rowCount,
        1,
        'Gray branch table must list only the 1 overridden key',
      );
      assertEqual(
        grayTableAudit?.hasGrayKey,
        true,
        'Gray branch table must contain overridden key',
      );
      assertEqual(
        grayTableAudit?.hasSyncKey,
        false,
        'Untouched master key syncKey must NOT appear in gray overrides',
      );
      assertEqual(
        grayTableAudit?.hasUntouchedKey,
        false,
        'Untouched master key must NOT appear in gray overrides',
      );
      assertEqual(
        grayTableAudit?.deletedTagCount,
        0,
        'Gray branch table must have 0 false Deleted badges',
      );

      await browser.waitForTestId('gray-master-inherited-panel', 10_000);
      await browser.waitForTestId(`gray-override-master-${untouchedKey}`, 10_000);
      browser.screenshot(
        '03-grayscale-post-publish.png',
        'Post-publish Grayscale table showing only overridden key and inherited master panel',
      );

      // Full Merge & Publish to Master (explicitly ensure deleteBranch checkbox is checked)
      browser.clickTestId('gray-merge-btn');
      await browser.waitForTestId('gray-merge-title-input');
      browser.fillTestId('gray-merge-title-input', 'gray-merged-to-master');
      const deleteChecked = browser.eval(`(() => {
        const cb = document.querySelector('[data-testid="gray-merge-delete-branch-checkbox"]');
        if (!cb) return false;
        const input = cb.tagName === 'INPUT' ? cb : cb.querySelector('input[type="checkbox"]');
        return Boolean(input && input.checked);
      })()`);
      if (!deleteChecked) {
        browser.clickTestId('gray-merge-delete-branch-checkbox');
        await sleep(150);
      }
      await browser.clickModalPrimary();
      await browser.waitModalClosed();
      await browser.waitForTestId('create-branch-btn', 20_000);

      // Verify master now serves the merged gray value to 10.1.1.1
      await pollConfigService(
        cfg.configServiceUrl,
        { appId: appA, cluster: 'default', namespace: 'application', ip: '10.1.1.1' },
        (d) => d.configurations?.[grayKey] === 'gray-canary-value',
        'Master release updated after Full Merge',
      );
    },
  );

  await step(
    'Public Namespace: Create public namespace, Associate into appB, verify inherit, Override & Revert',
    async () => {
      // Create public namespace on appA
      browser.clickTestId('create-namespace-btn');
      await browser.waitForVisible('.ant-modal-wrap input[id="name"]');
      // Click Public radio option
      browser.eval(`(() => {
        const radios = Array.from(document.querySelectorAll('.ant-modal-wrap input[type="radio"]'));
        const pubRadio = radios[1];
        if (pubRadio) pubRadio.click();
      })()`);
      await sleep(150);
      browser.fill('.ant-modal-wrap input[id="name"]', pubShortName);
      await sleep(150);

      // Capture resolved preview name (e.g. TEST1.pubxxxxx)
      resolvedPublicNs = browser.eval(`(() => {
        const spans = Array.from(document.querySelectorAll('.ant-modal-wrap .apollo-mono'));
        const found = spans.find((s) => (s.textContent || '').includes(${JSON.stringify(pubShortName)}));
        return found ? found.textContent.trim() : '';
      })()`);
      assert(
        resolvedPublicNs.includes(pubShortName),
        `Expected resolved public namespace preview containing ${pubShortName}, got "${resolvedPublicNs}"`,
      );

      await browser.clickModalPrimary();
      await browser.waitModalClosed();
      await browser.waitForTestId(`namespace-item-${resolvedPublicNs}`);
      browser.clickTestId(`namespace-item-${resolvedPublicNs}`);
      await browser.waitForTestId('tab-table');
      browser.clickTestId('tab-table');
      await browser.waitForTestId('add-item-btn');

      // Add & publish a shared key on the parent public namespace
      browser.clickTestId('add-item-btn');
      await browser.waitForTestId('item-key-input');
      browser.fillTestId('item-key-input', 'shared.greeting');
      browser.fillTestId('item-value-input', 'hello-from-parent');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      browser.clickTestId('publish-cta-btn');
      await browser.waitForTestId('publish-title-input');
      browser.fillTestId('publish-title-input', 'pub-v1');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      // Verify Home Page Public Namespaces tab (lepdou #2): load, search, and jump to owning namespace
      browser.open(`${cfg.portalBaseUrl}#/apps`);
      await browser.waitForTestId('apps-tab-public-namespaces', 15_000);
      browser.clickTestId('apps-tab-public-namespaces');
      await browser.waitForTestId('public-namespaces-table', 15_000);
      browser.fillTestId('apps-search-input', resolvedPublicNs);
      await browser.waitForTestId(`public-ns-open-${appA}-${resolvedPublicNs}`, 15_000);
      browser.screenshot(
        '03-home-public-namespaces.png',
        'Home page Public Namespaces tab filtered to newly created namespace',
      );
      browser.clickTestId(`public-ns-open-${appA}-${resolvedPublicNs}`);
      await pollUntil(
        async () => {
          const url = browser.getUrl();
          return (
            url.includes(`/apps/${appA}`) &&
            decodeURIComponent(url).includes(`namespace=${resolvedPublicNs}`)
          );
        },
        {
          timeoutMs: 15_000,
          label: 'navigate from Home Public Namespaces tab to owning namespace',
        },
      );
      await browser.waitForBodyText('shared.greeting');

      // Associate public namespace into appB
      browser.open(`${cfg.portalBaseUrl}#/apps/${appB}`);
      await browser.waitForTestId('associate-namespace-btn');
      browser.clickTestId('associate-namespace-btn');
      await browser.waitForTestId('associate-ns-select');
      await browser.selectAntOption(testid('associate-ns-select'), resolvedPublicNs, {
        searchText: resolvedPublicNs,
      });
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      await browser.waitForTestId(`namespace-item-${resolvedPublicNs}`);
      browser.clickTestId(`namespace-item-${resolvedPublicNs}`);
      await browser.waitForTestId('linked-namespace-banner');
      await browser.waitForBodyText('hello-from-parent');
      browser.screenshot('03-public-ns-linked.png', 'Linked Public Namespace with inherited item');

      // Override inherited item
      await browser.waitForTestId('override-item-shared.greeting');
      browser.clickTestId('override-item-shared.greeting');
      await browser.waitForTestId('item-value-input');
      browser.fillTestId('item-value-input', 'overridden-in-child');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();
      await browser.waitForBodyText('overridden-in-child');

      // Publish override then revert override by deleting child item
      browser.clickTestId('publish-cta-btn');
      await browser.waitForTestId('publish-title-input');
      browser.fillTestId('publish-title-input', 'child-override-v1');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      await browser.waitForTestId('delete-item-shared.greeting');
      browser.clickTestId('delete-item-shared.greeting');
      await browser.confirmPopconfirm();
      await pollUntil(async () => browser.isEnabled(testid('publish-cta-btn')), {
        timeoutMs: 10_000,
        label: 'publish enabled after deleting override',
      });
      browser.clickTestId('publish-cta-btn');
      await browser.waitForTestId('publish-title-input');
      browser.fillTestId('publish-title-input', 'child-revert-override-v2');
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

      await browser.waitForTestId('override-item-shared.greeting');
      await browser.waitForBodyText('hello-from-parent');
    },
  );

  await step('Config Diff page: compare clusters in Table & Monaco Diff modes', async () => {
    // Create a second cluster on appA so Diff & Sync have a clean target cluster
    browser.open(`${cfg.portalBaseUrl}#/apps/${appA}`);
    await browser.waitForTestId('create-cluster-btn');
    browser.clickTestId('create-cluster-btn');
    await browser.waitForVisible('.ant-modal-wrap input[id="name"]');
    browser.fill('.ant-modal-wrap input[id="name"]', 'secondary-cluster');
    await browser.clickModalPrimary();
    await browser.waitModalClosed();
    await browser.waitForTestId('cluster-item-secondary-cluster');

    browser.clickTestId('cluster-item-default');
    await browser.waitForTestId('open-diff-page-btn');
    browser.clickTestId('open-diff-page-btn');
    await browser.waitForTestId('diff-left-cluster');
    await browser.selectAntOption(testid('diff-right-cluster'), 'secondary-cluster');

    await browser.waitForBodyText(syncKey);
    browser.screenshot('03-config-diff-table.png', 'Config Diff page in Table mode');

    // Switch to Monaco Diff view
    browser.eval(`(() => {
      const seg = document.querySelector('[data-testid="diff-view-mode"]');
      if (!seg) return;
      const items = seg.querySelectorAll('.ant-segmented-item');
      if (items[1]) items[1].click();
    })()`);
    await browser.waitForTestId('diff-monaco-container');
    await browser.waitForVisible('.monaco-diff-editor');
    browser.screenshot('03-config-diff-monaco.png', 'Config Diff page in Monaco Side-by-Side mode');
  });

  await step('Config Sync page: preview diff & sync items between clusters', async () => {
    browser.open(`${cfg.portalBaseUrl}#/apps/${appA}/sync`);
    await browser.waitForTestId('sync-targets-select');
    await browser.selectAntOption(testid('sync-targets-select'), 'secondary-cluster', {
      closeAfter: true,
    });

    await pollUntil(async () => browser.isEnabled(testid('sync-preview-btn')), {
      timeoutMs: 10_000,
      label: 'sync-preview-btn enabled',
    });
    browser.clickTestId('sync-preview-btn');
    await browser.waitForTestId('sync-confirm-btn', 15_000);
    browser.screenshot('03-config-sync-preview.png', 'Config Sync preview step');

    browser.clickTestId('sync-confirm-btn');
    await browser.waitForTestId('sync-success-alert', 15_000);
    browser.screenshot('03-config-sync-success.png', 'Config Sync completed alert');
  });

  await step('Global Search page: search by key & jump directly to Workbench', async () => {
    browser.open(`${cfg.portalBaseUrl}#/search`);
    await browser.waitForTestId('global-search-key-input');
    browser.fillTestId('global-search-key-input', grayKey);
    browser.clickTestId('global-search-submit-btn');

    await browser.waitForTestId('global-search-count', 15_000);
    await browser.waitForTestId(`search-open-${appA}-${grayKey}`);
    browser.screenshot('03-global-search.png', 'Global Search results');

    browser.clickTestId(`search-open-${appA}-${grayKey}`);
    await pollUntil(async () => browser.getUrl().includes(`/apps/${appA}`), {
      timeoutMs: 15_000,
      label: 'Global Search jump to Workbench',
    });
    await browser.waitForTestId('cluster-list');
  });

  await step('Export .zip download & Import .zip upload', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apollo-e2e-export-'));
    const zipPath = path.join(tmpDir, `${appA}+LOCAL+default+export.zip`);

    try {
      browser.open(`${cfg.portalBaseUrl}#/tools/export-import`);
      await browser.waitForTestId('export-app-select');
      await browser.selectAntOption(testid('export-app-select'), appA, { searchText: appA });
      await pollUntil(async () => browser.isEnabled(testid('export-app-download-btn')), {
        timeoutMs: 12_000,
        label: 'export-app-download-btn enabled',
      });

      // Intercept the real Blob passed to URL.createObjectURL when ExportImportPage triggers <a download>
      browser.eval(`(() => {
        window.__e2eExportZip = null;
        const origCreate = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          const url = origCreate(blob);
          if (blob instanceof Blob) {
            const reader = new FileReader();
            reader.onload = () => {
              const dataUrl = String(reader.result || '');
              const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
              window.__e2eExportZip = { size: blob.size, type: blob.type, base64 };
            };
            reader.readAsDataURL(blob);
          }
          return url;
        };
      })()`);

      browser.clickTestId('export-app-download-btn');
      const capturedZip = await pollUntil(
        async () =>
          browser.eval(
            'window.__e2eExportZip && window.__e2eExportZip.base64 ? window.__e2eExportZip : null',
          ),
        { timeoutMs: 15_000, intervalMs: 250, label: 'exported .zip Blob captured' },
      );

      const zipBuf = Buffer.from(capturedZip.base64, 'base64');
      assert(zipBuf.length > 50, `Expected exported ZIP > 50 bytes, got ${zipBuf.length}`);
      fs.writeFileSync(zipPath, zipBuf);

      // Validate PK ZIP magic bytes
      assertEqual(zipBuf[0], 0x50, 'ZIP magic byte 0 === P (0x50)');
      assertEqual(zipBuf[1], 0x4b, 'ZIP magic byte 1 === K (0x4b)');

      // Upload the exported .zip back into the matching app/env/cluster with conflictAction = ignore
      browser.upload('.ant-upload input[type="file"]', zipPath);
      await pollUntil(async () => browser.isEnabled(testid('import-app-submit-btn')), {
        timeoutMs: 10_000,
        label: 'import-app-submit-btn enabled after file upload',
      });
      browser.screenshot('03-export-import.png', 'Export & Import page with .zip staged');

      browser.clickTestId('import-app-submit-btn');
      // Wait for upload mutation to finish and fileList to clear (success clears fileList)
      await pollUntil(async () => !browser.isEnabled(testid('import-app-submit-btn')), {
        timeoutMs: 20_000,
        label: 'ZIP import completed cleanly',
      });
      const hasImportError = browser.eval('Boolean(document.querySelector(".ant-alert-error"))');
      assertEqual(hasImportError, false, 'ZIP import must not display an error alert');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
}
