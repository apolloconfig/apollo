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
 */
import {
  assert,
  assertEqual,
  fetchConfigService,
  pollConfigService,
  pollUntil,
  signInPortal,
  sleep,
  step,
  testid,
} from '../helpers.mjs';

/**
 * Executes an authenticated Portal OpenAPI request inside the active browser session.
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {string} path
 * @param {{ method?: string, body?: unknown }} [opts]
 */
function portalApi(browser, path, opts = {}) {
  const method = opts.method || 'GET';
  const hasBody = opts.body !== undefined;
  const bodyJson = hasBody ? JSON.stringify(opts.body) : null;
  return browser.eval(`(async () => {
    const res = await fetch(${JSON.stringify(path)}, {
      method: ${JSON.stringify(method)},
      credentials: 'include',
      headers: ${hasBody ? "{'Content-Type': 'application/json'}" : '{}'},
      ${hasBody ? `body: ${JSON.stringify(bodyJson)},` : ''}
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    return { ok: res.ok, status: res.status, data: json, raw: text };
  })()`);
}

/**
 * Logs out of the current Portal session and signs in as the specified user.
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {string} portalBaseUrl
 * @param {string} username
 * @param {string} password
 */
async function switchUserSession(browser, portalBaseUrl, username, password) {
  const portalUrl = new URL(portalBaseUrl);
  const contextPath = portalUrl.pathname.replace(/\/v2(?:\/.*)?$/, '').replace(/\/+$/, '');
  browser.open(`${portalUrl.origin}${contextPath}/v2/logout`);
  await pollUntil(async () => browser.getUrl().includes('/v2/signin'), {
    timeoutMs: 15_000,
    label: 'logout redirect to /v2/signin',
  });
  await browser.waitForTestId('login-submit-btn', 15_000);
  await pollUntil(async () => browser.isEnabled(testid('login-submit-btn')), {
    timeoutMs: 10_000,
    label: 'CSRF token ready for user switch',
  });
  browser.fill('input[name="username"]', username);
  browser.fill('input[name="password"]', password);
  browser.clickTestId('login-submit-btn');
  await browser.waitForTestId('user-menu', 20_000);
  browser.clearLogs();
}

/**
 * Closes the topmost visible AntD Modal cleanly.
 * @param {import('../helpers.mjs').AgentBrowser} browser
 */
async function closeTopModal(browser) {
  browser.eval(`(() => {
    const closeBtns = Array.from(document.querySelectorAll('.ant-modal-wrap .ant-modal-close'))
      .filter((b) => b.getBoundingClientRect().height > 0);
    const topClose = closeBtns[closeBtns.length - 1];
    if (topClose) topClose.click();
  })()`);
  await browser.waitModalClosed();
}

/**
 * Opens the current namespace's Delete/Unlink modal via the Workbench More menu.
 * @param {import('../helpers.mjs').AgentBrowser} browser
 */
async function openNamespaceDeleteModal(browser) {
  await browser.waitForTestId('namespace-more-btn', 15_000);
  browser.clickTestId('namespace-more-btn');
  await pollUntil(
    async () =>
      browser.eval(`(() => {
        document.querySelectorAll('[data-e2e-ns-del="1"]').forEach((n) => n.removeAttribute('data-e2e-ns-del'));
        const items = Array.from(document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item'));
        const target = items.find((i) => /unlink|delete|取消关联|删除/i.test(i.textContent || ''));
        if (!target) return false;
        target.setAttribute('data-e2e-ns-del', '1');
        return true;
      })()`),
    { timeoutMs: 8_000, label: 'Delete/Unlink Namespace dropdown item' },
  );
  await sleep(180);
  browser.click('[data-e2e-ns-del="1"]');
  await browser.waitForTestId('delete-ns-modal', 15_000);
}

/**
 * Checks the usage-warning force checkbox inside DeleteNamespaceModal reliably.
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {string} label
 */
async function checkDeleteForceCheckbox(browser, label) {
  await pollUntil(
    async () => {
      const isChecked = browser.eval(
        `Boolean(document.querySelector(${JSON.stringify(testid('delete-ns-force-checkbox'))})?.checked)`,
      );
      if (isChecked) return true;
      browser.eval(`(() => {
        const cb = document.querySelector(${JSON.stringify(testid('delete-ns-force-checkbox'))});
        if (!cb) return;
        const target = cb.closest('label') || cb;
        target.click();
      })()`);
      return false;
    },
    { timeoutMs: 8_000, intervalMs: 250, label },
  );
}

/**
 * Suite 05: PR #5757 `klboke` review & re-review regression suite:
 * - P1 #1: Sync preview target old value + per-key exclude + removal of skipOverwrites + concurrency warning & post-sync invalidation
 * - P1 #2 + Re-review P1 #3: Grayscale inherited master table, override prefill & unpublished YAML gray branch strictly use published master release
 * - P1 #3 + Re-review P1 #1 & #2: Usage-aware delete modal (fresh usage on reopen, owned public ns single-cluster linked-consumer guard, Unlink vs Owned scopes)
 * - P2 #4: Effective permissions for read-only, modify-only, and release-only users + Request Access guidance (0 403s)
 * - P2 #5 + Re-review P2 #6: Non-default `east` linked namespace Permissions deep-link + Associate modal target-cluster filtering
 * - P2 #6: Release History server-side Load More across 53+ releases -> Release #1 Diff & Rollback
 * - P2 #7: InstancesTab Refresh updates latest release ID + Outdated / Stale Clients view
 *
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {import('../helpers.mjs').DEFAULT_CONFIG & { runId: string }} cfg
 */
export async function runReviewRegressionsSuite(browser, cfg) {
  const owner = cfg.username;
  const appId = `e2e-rev-${cfg.runId}`;
  const consumerAppId = `e2e-revc-${cfg.runId}`;
  const pubShort = `rpub${cfg.runId}`;
  let resolvedPubNs = '';
  const histNs = 'hist53';
  const instNs = 'instcheck';
  const syncPubNs = 'syncpub';
  let prevCreateAppCfg = null;
  let createAppCfgToggled = false;
  let currentSessionUser = owner;

  try {
    await step('Sign in & seed isolated regression apps/clusters via Portal OpenAPI', async () => {
      await signInPortal(browser, cfg);

      // Record prior role.create-application.enabled PortalDB config and temporarily enable it
      // early in the suite so PortalConfig's 60s refresh picks it up before the final read-only user step.
      const allCfg = portalApi(browser, '/openapi/v1/server/portal-db/config/find-all-config');
      if (allCfg?.ok && Array.isArray(allCfg.data)) {
        prevCreateAppCfg =
          allCfg.data.find((c) => c.key === 'role.create-application.enabled') ?? null;
        const setRes = portalApi(browser, '/openapi/v1/server/portal-db/config', {
          method: 'POST',
          body: {
            key: 'role.create-application.enabled',
            value: 'true',
            comment: 'Temporary E2E verification for create-application permission guard',
          },
        });
        if (setRes?.ok) {
          createAppCfgToggled = true;
        }
      }

      // Fetch first org dynamically so setup works across any PortalDB seed
      const orgsRes = portalApi(browser, '/openapi/v1/organizations');
      assert(
        orgsRes?.ok && Array.isArray(orgsRes.data) && orgsRes.data.length > 0,
        'Expected orgs',
      );
      const org = orgsRes.data[0];

      for (const target of [
        { id: appId, name: 'E2E Review Regressions App' },
        { id: consumerAppId, name: 'E2E Review Regressions Consumer' },
      ]) {
        const r = portalApi(browser, '/openapi/v1/apps', {
          method: 'POST',
          body: {
            assignAppRoleToSelf: true,
            admins: [],
            app: {
              appId: target.id,
              name: target.name,
              orgId: org.orgId,
              orgName: org.orgName,
              ownerName: owner,
              ownerEmail: `${owner}@apollo.dev`,
            },
          },
        });
        assert(r?.ok, `Create app ${target.id} failed: ${JSON.stringify(r)}`);
      }

      // Create `secondary` cluster on appId and `east` cluster on consumerAppId
      const c1 = portalApi(browser, `/openapi/v1/envs/LOCAL/apps/${appId}/clusters`, {
        method: 'POST',
        body: { name: 'secondary', appId, dataChangeCreatedBy: owner },
      });
      assert(c1?.ok, `Create cluster secondary failed: ${JSON.stringify(c1)}`);

      const c2 = portalApi(browser, `/openapi/v1/envs/LOCAL/apps/${consumerAppId}/clusters`, {
        method: 'POST',
        body: { name: 'east', appId: consumerAppId, dataChangeCreatedBy: owner },
      });
      assert(c2?.ok, `Create cluster east failed: ${JSON.stringify(c2)}`);
    });

    await step(
      'P1 #1: Sync preview shows target old value, excludes individual key, and omits skipOverwrites',
      async () => {
        // Seed default and secondary clusters with overlapping keys to trigger overwrites
        for (const item of [
          { key: 'sync.keep', value: 'source-new-keep' },
          { key: 'sync.exclude', value: 'source-new-exclude' },
        ]) {
          const res = portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/application/items`,
            { method: 'POST', body: { ...item, type: 0, comment: '', dataChangeCreatedBy: owner } },
          );
          assert(res?.ok, `Seed default ${item.key} failed`);
        }
        for (const item of [
          { key: 'sync.keep', value: 'target-old-keep' },
          { key: 'sync.exclude', value: 'target-old-exclude' },
        ]) {
          const res = portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/secondary/namespaces/application/items`,
            { method: 'POST', body: { ...item, type: 0, comment: '', dataChangeCreatedBy: owner } },
          );
          assert(res?.ok, `Seed secondary ${item.key} failed`);
        }

        browser.open(`${cfg.portalBaseUrl}#/apps/${appId}/sync`);
        await browser.waitForTestId('sync-targets-select', 15_000);
        await browser.selectAntOption(testid('sync-targets-select'), 'secondary', {
          closeAfter: true,
        });
        await pollUntil(async () => browser.isEnabled(testid('sync-preview-btn')), {
          timeoutMs: 10_000,
          label: 'sync-preview-btn enabled',
        });
        browser.clickTestId('sync-preview-btn');
        await browser.waitForTestId('sync-confirm-btn', 15_000);
        await browser.waitForTestId('sync-concurrency-warning', 10_000);

        // Assert non-atomic skipOverwrites checkbox is completely gone
        assertEqual(
          browser.getCount(testid('sync-skip-overwrites')),
          0,
          'Non-atomic sync-skip-overwrites checkbox must NOT exist',
        );

        // Assert Target Current Value & Source New Value render side by side
        await browser.waitForTestId('sync-old-value-sync.keep', 10_000);
        await browser.waitForTestId('sync-new-value-sync.keep', 10_000);
        assert(
          browser.getText(testid('sync-old-value-sync.keep')).includes('target-old-keep'),
          'Expected Target Current Value to show target-old-keep',
        );
        assert(
          browser.getText(testid('sync-new-value-sync.keep')).includes('source-new-keep'),
          'Expected Source New Value to show source-new-keep',
        );

        // Exclude sync.exclude individually from preview and confirm Restore appears
        await browser.waitForTestId('sync-exclude-LOCAL-secondary-sync.exclude', 10_000);
        browser.clickTestId('sync-exclude-LOCAL-secondary-sync.exclude');
        await browser.waitForTestId('sync-restore-LOCAL-secondary', 10_000);
        browser.screenshot(
          '05-p1-sync-preview-old-value-exclude.png',
          'P1 #1 Sync preview with target old value and per-key exclude',
        );

        browser.clickTestId('sync-confirm-btn');
        await browser.waitForTestId('sync-success-alert', 15_000);

        // Confirm completed preview snapshot is invalidated so stale preview cannot be re-submitted
        const canResubmitStalePreview =
          browser.isVisible(testid('sync-confirm-btn')) &&
          browser.isEnabled(testid('sync-confirm-btn'));
        assertEqual(
          canResubmitStalePreview,
          false,
          'Completed sync preview must invalidate sync-confirm-btn until re-preview',
        );

        // Verify secondary cluster got sync.keep updated while sync.exclude remained untouched
        const secItems = portalApi(
          browser,
          `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/secondary/namespaces/application/items?page=0&size=50`,
        );
        const map = new Map((secItems?.data?.content ?? []).map((i) => [i.key, i.value]));
        assertEqual(map.get('sync.keep'), 'source-new-keep', 'Included key must be synced');
        assertEqual(
          map.get('sync.exclude'),
          'target-old-exclude',
          'Excluded key must NOT be overwritten',
        );
      },
    );

    await step(
      'nobodyiam P1 #1: Immediate sync-to-release fresh preview (8 keys) & stale-draft publish guard',
      async () => {
        // Create fresh private namespace `syncpub` across both default & secondary clusters
        assert(
          portalApi(browser, `/openapi/v1/apps/${appId}/appnamespaces`, {
            method: 'POST',
            body: {
              appId,
              name: syncPubNs,
              format: 'properties',
              isPublic: false,
              appendNamespacePrefix: false,
              comment: 'Sync-to-release stale draft guard test',
              dataChangeCreatedBy: owner,
            },
          })?.ok,
          'Create syncpub namespace failed',
        );

        // Seed 1 pending key on `secondary` and visit it so React Query caches the 1-key state
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/secondary/namespaces/${syncPubNs}/items`,
            {
              method: 'POST',
              body: {
                key: 'pre.key',
                value: 'pre-v1',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Seed pre.key on secondary failed',
        );
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=secondary&namespace=${syncPubNs}`,
        );
        await browser.reload();
        await browser.waitForBodyText('pre.key', 15_000);

        // Seed 7 more keys on `default` cluster for syncing into `secondary`
        for (let i = 1; i <= 7; i += 1) {
          assert(
            portalApi(
              browser,
              `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${syncPubNs}/items`,
              {
                method: 'POST',
                body: {
                  key: `s.key${i}`,
                  value: `synced-val-${i}`,
                  type: 0,
                  comment: '',
                  dataChangeCreatedBy: owner,
                },
              },
            )?.ok,
            `Seed default s.key${i} failed`,
          );
        }

        // Sync all 7 keys from default -> secondary and click the target link immediately from sync-success-alert
        browser.open(`${cfg.portalBaseUrl}#/apps/${appId}/sync`);
        await browser.waitForTestId('sync-source-namespace', 15_000);
        await browser.selectAntOption(testid('sync-source-namespace'), syncPubNs);
        await browser.selectAntOption(testid('sync-targets-select'), 'secondary', {
          closeAfter: true,
        });
        await pollUntil(async () => browser.isEnabled(testid('sync-preview-btn')), {
          timeoutMs: 10_000,
          label: 'syncpub sync-preview-btn enabled',
        });
        browser.clickTestId('sync-preview-btn');
        await browser.waitForTestId('sync-confirm-btn', 15_000);
        browser.clickTestId('sync-confirm-btn');
        await browser.waitForTestId('sync-success-alert', 15_000);

        // Click the target button inside sync-success-alert immediately (no manual reload!)
        await pollUntil(
          async () =>
            browser.eval(`(() => {
            const btn = document.querySelector('[data-testid="sync-success-alert"] button');
            if (!btn) return false;
            btn.setAttribute('data-e2e-open-synced-target', '1');
            return true;
          })()`),
          { timeoutMs: 8_000, label: 'open target button inside sync-success-alert' },
        );
        browser.click('[data-e2e-open-synced-target="1"]');

        await browser.waitForTestId('publish-cta-btn', 15_000);
        await pollUntil(async () => browser.isEnabled(testid('publish-cta-btn')), {
          timeoutMs: 15_000,
          label: 'publish-cta-btn enabled on synced target',
        });
        browser.clickTestId('publish-cta-btn');
        await browser.waitForTestId('publish-confirm-btn', 15_000);
        await pollUntil(async () => browser.isEnabled(testid('publish-confirm-btn')), {
          timeoutMs: 15_000,
          label: 'publish-confirm-btn enabled after fresh preview fetch',
        });

        // Verify fresh Publish preview includes ALL 8 keys (1 pre-existing + 7 synced)
        await pollUntil(
          async () =>
            browser.eval(`(() => {
            const modal = document.querySelector('.ant-modal-wrap .ant-modal-body');
            if (!modal) return false;
            const txt = modal.innerText || '';
            return txt.includes('pre.key') && txt.includes('s.key1') && txt.includes('s.key7');
          })()`),
          { timeoutMs: 12_000, label: 'Publish modal diff includes pre.key + s.key1..s.key7' },
        );

        // Mutate draft concurrently via API while Publish modal is open!
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/secondary/namespaces/${syncPubNs}/items`,
            {
              method: 'POST',
              body: {
                key: 'concurrent.mutated',
                value: 'v9-live-race',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Concurrent draft mutation failed',
        );

        // Clicking Confirm Publish MUST abort stale publish, show publish-draft-changed-alert, and refresh diff!
        browser.clickTestId('publish-confirm-btn');
        await browser.waitForTestId('publish-draft-changed-alert', 15_000);
        await pollUntil(
          async () =>
            browser.eval(`(() => {
            const modal = document.querySelector('.ant-modal-wrap .ant-modal-body');
            return Boolean(modal && (modal.innerText || '').includes('concurrent.mutated'));
          })()`),
          { timeoutMs: 12_000, label: 'Refreshed publish diff includes concurrent.mutated' },
        );

        // Re-confirm after reviewing updated diff -> succeeds and publishes ALL 9 keys to ConfigService!
        await pollUntil(async () => browser.isEnabled(testid('publish-confirm-btn')), {
          timeoutMs: 10_000,
          label: 'publish-confirm-btn re-enabled after diff refresh',
        });
        browser.clickTestId('publish-confirm-btn');
        await browser.waitModalClosed();

        await pollConfigService(
          cfg.configServiceUrl,
          { appId, cluster: 'secondary', namespace: syncPubNs },
          (d) =>
            d.configurations?.['pre.key'] === 'pre-v1' &&
            d.configurations?.['s.key1'] === 'synced-val-1' &&
            d.configurations?.['s.key7'] === 'synced-val-7' &&
            d.configurations?.['concurrent.mutated'] === 'v9-live-race',
          'All 9 keys live on ConfigService after re-confirmed publish',
        );
      },
    );

    await step(
      'Systemic Class 1/2: Gray Publish & Gray Merge concurrent mutation guard + Lock 503 fail-closed',
      async () => {
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=secondary&namespace=${syncPubNs}`,
        );
        await browser.waitForTestId('tab-grayscale', 15_000);
        browser.clickTestId('tab-grayscale');
        await browser.waitForTestId('create-branch-btn', 15_000);
        browser.clickTestId('create-branch-btn');
        await browser.waitForTestId('branch-name-tag', 20_000);

        const branchRes = portalApi(
          browser,
          `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/secondary/namespaces/${syncPubNs}/branches`,
        );
        const branchName = branchRes?.data?.clusterName;
        assert(branchName, `Expected gray branchName, got ${JSON.stringify(branchRes)}`);

        // Seed 1 gray branch item so Gray Publish is enabled
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/${encodeURIComponent(branchName)}/namespaces/${syncPubNs}/items`,
            {
              method: 'POST',
              body: {
                key: 'gray.base',
                value: 'v1',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Seed gray.base failed',
        );
        await browser.reload();
        await browser.waitForTestId('tab-grayscale', 15_000);
        browser.clickTestId('tab-grayscale');
        await browser.waitForTestId('gray-publish-btn', 15_000);
        await pollUntil(async () => browser.isEnabled(testid('gray-publish-btn')), {
          timeoutMs: 12_000,
          label: 'gray-publish-btn enabled',
        });

        // 1. Lock 503 fail-closed on Gray Publish preview
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eFailGrayLock503 = true;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (window.__e2eFailGrayLock503 && method === 'GET' && url.includes('/lock')) {
              return new Response(JSON.stringify({ message: 'Simulated 503 on branch lock' }), {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);
        try {
          browser.clickTestId('gray-publish-btn');
          await browser.waitForTestId('gray-publish-preview-error', 15_000);
          assertEqual(
            browser.isEnabled(testid('gray-publish-confirm-btn')),
            false,
            'gray-publish-confirm-btn must stay disabled when branch lock read returns 503',
          );
          await closeTopModal(browser);
        } finally {
          browser.eval(`(() => {
            window.__e2eFailGrayLock503 = false;
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }

        // 2. Gray Publish concurrent branch mutation -> aborts stale publish & refreshes diff
        browser.clickTestId('gray-publish-btn');
        await browser.waitForTestId('gray-publish-confirm-btn', 15_000);
        await pollUntil(async () => browser.isEnabled(testid('gray-publish-confirm-btn')), {
          timeoutMs: 12_000,
          label: 'gray-publish-confirm-btn enabled after fresh preview',
        });
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/${encodeURIComponent(branchName)}/namespaces/${syncPubNs}/items`,
            {
              method: 'POST',
              body: {
                key: 'gray.pub.race',
                value: 'concurrent-pub-v2',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Concurrent gray publish branch mutation failed',
        );
        browser.clickTestId('gray-publish-confirm-btn');
        await browser.waitForTestId('gray-publish-draft-changed-alert', 15_000);
        await pollUntil(
          async () =>
            browser.eval(`(() => {
              const modal = document.querySelector('.ant-modal-wrap .ant-modal-body');
              return Boolean(modal && (modal.innerText || '').includes('gray.pub.race'));
            })()`),
          { timeoutMs: 12_000, label: 'Refreshed gray publish diff includes gray.pub.race' },
        );
        await pollUntil(async () => browser.isEnabled(testid('gray-publish-confirm-btn')), {
          timeoutMs: 10_000,
          label: 'gray-publish-confirm-btn re-enabled after refresh',
        });
        browser.clickTestId('gray-publish-confirm-btn');
        await browser.waitModalClosed();

        // 2b. Gray branch history 503 -> release-history-branch-error-alert + Retry recovers without exhausting stream
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eFailBranchHist503 = true;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (
              window.__e2eFailBranchHist503 &&
              method === 'GET' &&
              url.includes('/clusters/' + encodeURIComponent(${JSON.stringify(branchName)}) + '/') &&
              url.includes('/releases/histories')
            ) {
              return new Response(
                JSON.stringify({ message: 'Simulated 503 on gray branch release-histories' }),
                { status: 503, headers: { 'Content-Type': 'application/json' } },
              );
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);
        try {
          await browser.waitForTestId('gray-subtab-history', 10_000);
          browser.clickTestId('gray-subtab-history');
          await browser.waitForTestId('release-history-branch-error-alert', 15_000);
          await browser.waitForTestId('release-history-branch-retry-btn', 10_000);

          browser.eval('window.__e2eFailBranchHist503 = false');
          browser.clickTestId('release-history-branch-retry-btn');
          await browser.waitForHidden(testid('release-history-branch-error-alert'), 15_000);
        } finally {
          browser.eval(`(() => {
            window.__e2eFailBranchHist503 = false;
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }

        // 2c. Gray rules GET 503 (PRRT_kwDOAyqo687JJZcr) -> gray-rules-error-alert + Add Rule disabled -> Retry recovers!
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eFailGrayRules503 = true;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (
              window.__e2eFailGrayRules503 &&
              method === 'GET' &&
              url.includes('/branches/' + encodeURIComponent(${JSON.stringify(branchName)}) + '/rules')
            ) {
              return new Response(
                JSON.stringify({ message: 'Simulated 503 on gray rules read' }),
                { status: 503, headers: { 'Content-Type': 'application/json' } },
              );
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);
        try {
          await browser.waitForTestId('gray-subtab-rules', 10_000);
          browser.clickTestId('gray-subtab-rules');
          // Click the Grayscale Refresh button next to gray-publish-btn so grayRulesQuery refetches under 503
          browser.eval(`(() => {
            const pub = document.querySelector('[data-testid="gray-publish-btn"]');
            const bar = pub?.closest('.flex, .ant-space');
            const btns = Array.from((bar || document).querySelectorAll('button'));
            const refresh = btns.find((b) => /refresh|刷新/i.test(b.textContent || ''));
            if (refresh) refresh.click();
          })()`);
          await browser.waitForTestId('gray-rules-error-alert', 15_000);
          await browser.waitForTestId('gray-rules-retry-btn', 10_000);
          await browser.waitForTestId('add-gray-rule-btn', 10_000);
          assertEqual(
            browser.isEnabled(testid('add-gray-rule-btn')),
            false,
            'add-gray-rule-btn must stay disabled when gray rules read returns 503',
          );

          browser.eval('window.__e2eFailGrayRules503 = false');
          browser.clickTestId('gray-rules-retry-btn');
          await browser.waitForHidden(testid('gray-rules-error-alert'), 15_000);
          await pollUntil(async () => browser.isEnabled(testid('add-gray-rule-btn')), {
            timeoutMs: 10_000,
            label: 'add-gray-rule-btn re-enabled after gray rules retry',
          });
        } finally {
          browser.eval(`(() => {
            window.__e2eFailGrayRules503 = false;
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }

        // 2d. One-sided wildcard gray rule (PRRT_kwDOAyqo687JJlTo):
        //     clientIpList: ['*'], clientLabelList: ['canary'] -> open Edit & Save without stripping '*'
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/secondary/namespaces/${syncPubNs}/branches/${encodeURIComponent(branchName)}/rules`,
            {
              method: 'PUT',
              body: {
                appId,
                clusterName: 'secondary',
                namespaceName: syncPubNs,
                branchName,
                ruleItems: [
                  {
                    clientAppId: appId,
                    clientIpList: ['*'],
                    clientLabelList: ['canary'],
                  },
                ],
                dataChangeCreatedBy: owner,
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Seed one-sided wildcard gray rule failed',
        );
        browser.eval(`(() => {
          const pub = document.querySelector('[data-testid="gray-publish-btn"]');
          const bar = pub?.closest('.flex, .ant-space');
          const btns = Array.from((bar || document).querySelectorAll('button'));
          const refresh = btns.find((b) => /refresh|刷新/i.test(b.textContent || ''));
          if (refresh) refresh.click();
        })()`);
        await browser.waitForTestId(`edit-rule-${appId}`, 15_000);
        browser.clickTestId(`edit-rule-${appId}`);
        await browser.waitForTestId('gray-rule-save-btn', 10_000);
        browser.clickTestId('gray-rule-save-btn');
        await browser.waitModalClosed();
        await pollUntil(
          async () => {
            const rr = portalApi(
              browser,
              `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/secondary/namespaces/${syncPubNs}/branches/${encodeURIComponent(branchName)}/rules`,
            );
            const item = (rr?.data?.ruleItems ?? []).find((x) => x.clientAppId === appId);
            return Boolean(
              item &&
                Array.isArray(item.clientIpList) &&
                item.clientIpList.includes('*') &&
                Array.isArray(item.clientLabelList) &&
                item.clientLabelList.includes('canary'),
            );
          },
          {
            timeoutMs: 10_000,
            label:
              'one-sided wildcard rule preserved clientIpList=["*"] & clientLabelList=["canary"]',
          },
        );

        // 2e. Gray-deletion republish preservation (PRRT_kwDOAyqo687JJlTm):
        //     Create a gray-deleted release excluding s.key7, then publish an unrelated edit via UI ->
        //     assert s.key7 stays excluded on the republished branch release!
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/secondary/namespaces/${syncPubNs}/branches/${encodeURIComponent(branchName)}/gray-del-releases`,
            {
              method: 'POST',
              body: {
                releaseTitle: 'gray-del-seed',
                releaseComment: 'Exclude s.key7 in gray',
                isEmergencyPublish: false,
                grayDelKeys: ['s.key7'],
                releasedBy: owner,
              },
            },
          )?.ok,
          'Seed gray-del-releases excluding s.key7 failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/${encodeURIComponent(branchName)}/namespaces/${syncPubNs}/items`,
            {
              method: 'POST',
              body: {
                key: 'gray.unrelated',
                value: 'v-keep-del',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Seed gray.unrelated item failed',
        );
        browser.eval(`(() => {
          const pub = document.querySelector('[data-testid="gray-publish-btn"]');
          const bar = pub?.closest('.flex, .ant-space');
          const btns = Array.from((bar || document).querySelectorAll('button'));
          const refresh = btns.find((b) => /refresh|刷新/i.test(b.textContent || ''));
          if (refresh) refresh.click();
        })()`);
        await pollUntil(async () => browser.isEnabled(testid('gray-publish-btn')), {
          timeoutMs: 12_000,
          label: 'gray-publish-btn enabled for gray-del republish',
        });
        browser.clickTestId('gray-publish-btn');
        await browser.waitForTestId('gray-publish-confirm-btn', 15_000);
        await pollUntil(async () => browser.isEnabled(testid('gray-publish-confirm-btn')), {
          timeoutMs: 12_000,
          label: 'gray-publish-confirm-btn enabled for gray-del republish',
        });
        browser.clickTestId('gray-publish-confirm-btn');
        await browser.waitModalClosed();
        await pollUntil(
          async () => {
            const rel = portalApi(
              browser,
              `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/${encodeURIComponent(branchName)}/namespaces/${syncPubNs}/releases/active?page=0&size=1`,
            );
            const cfgMap = Array.isArray(rel?.data) ? rel.data[0]?.configurations : null;
            return Boolean(
              cfgMap &&
                cfgMap['gray.unrelated'] === 'v-keep-del' &&
                !Object.hasOwn(cfgMap, 's.key7'),
            );
          },
          {
            timeoutMs: 12_000,
            label: 'republished branch release preserves s.key7 gray deletion',
          },
        );

        // 3. Gray Merge-to-Master concurrent branch mutation -> aborts stale merge & refreshes diff
        await pollUntil(async () => browser.isEnabled(testid('gray-merge-btn')), {
          timeoutMs: 12_000,
          label: 'gray-merge-btn enabled after gray publish',
        });
        browser.clickTestId('gray-merge-btn');
        await browser.waitForTestId('gray-merge-confirm-btn', 15_000);
        await pollUntil(async () => browser.isEnabled(testid('gray-merge-confirm-btn')), {
          timeoutMs: 12_000,
          label: 'gray-merge-confirm-btn enabled after fresh merge preview',
        });
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/${encodeURIComponent(branchName)}/namespaces/${syncPubNs}/items`,
            {
              method: 'POST',
              body: {
                key: 'gray.merge.race',
                value: 'concurrent-merge-v3',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Concurrent gray merge branch mutation failed',
        );
        browser.clickTestId('gray-merge-confirm-btn');
        await browser.waitForTestId('gray-merge-draft-changed-alert', 15_000);
        await pollUntil(
          async () =>
            browser.eval(`(() => {
              const modal = document.querySelector('.ant-modal-wrap .ant-modal-body');
              return Boolean(modal && (modal.innerText || '').includes('gray.merge.race'));
            })()`),
          { timeoutMs: 12_000, label: 'Refreshed gray merge diff includes gray.merge.race' },
        );
        await pollUntil(async () => browser.isEnabled(testid('gray-merge-confirm-btn')), {
          timeoutMs: 10_000,
          label: 'gray-merge-confirm-btn re-enabled after merge refresh',
        });
        browser.clickTestId('gray-merge-confirm-btn');
        await browser.waitModalClosed();
      },
    );

    await step(
      'P1 #2: Grayscale inherited master table & override prefill strictly use published master snapshot',
      async () => {
        // Seed and publish master baseline with 3 known keys
        for (const item of [
          { key: 'pub.edited', value: 'published-v1' },
          { key: 'pub.removed', value: 'published-still-live' },
          { key: 'pub.stable', value: 'stable-v1' },
        ]) {
          const r = portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/application/items`,
            { method: 'POST', body: { ...item, type: 0, comment: '', dataChangeCreatedBy: owner } },
          );
          assert(r?.ok, `Create master key ${item.key} failed`);
        }

        const pubRes = portalApi(
          browser,
          `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/application/releases`,
          {
            method: 'POST',
            body: { releaseTitle: 'master-pub-v1', releaseComment: '', releasedBy: owner },
          },
        );
        assert(pubRes?.ok, `Master publish failed: ${JSON.stringify(pubRes)}`);

        // Now create UNPUBLISHED master drafts: edit pub.edited, add pub.newdraft, delete pub.removed
        const editKeyB64 = Buffer.from('pub.edited', 'utf8').toString('base64url');
        const delKeyB64 = Buffer.from('pub.removed', 'utf8').toString('base64url');
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/application/encodedItems/${editKeyB64}?createIfNotExists=false`,
            {
              method: 'PUT',
              body: {
                key: 'pub.edited',
                value: 'unpublished-draft-v2',
                type: 0,
                comment: '',
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Unpublished master edit failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/application/items`,
            {
              method: 'POST',
              body: {
                key: 'pub.newdraft',
                value: 'unpublished-only',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Unpublished master add failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/application/encodedItems/${delKeyB64}?operator=${encodeURIComponent(owner)}`,
            { method: 'DELETE' },
          )?.ok,
          'Unpublished master delete failed',
        );

        // Open Grayscale tab, create branch, and inspect inherited master snapshot
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=application`,
        );
        await browser.waitForTestId('tab-grayscale', 15_000);
        browser.clickTestId('tab-grayscale');
        await browser.waitForTestId('create-branch-btn', 15_000);
        browser.clickTestId('create-branch-btn');
        await browser.waitForTestId('branch-name-tag', 20_000);
        await browser.waitForTestId('gray-master-inherited-panel', 15_000);

        const inheritedAudit = browser.eval(`(() => {
        const panel = document.querySelector('[data-testid="gray-master-inherited-panel"]');
        const text = panel ? panel.innerText : '';
        return {
          hasPublishedEdited: text.includes('published-v1'),
          leakedUnpublishedEdit: text.includes('unpublished-draft-v2'),
          hasPublishedRemoved: text.includes('pub.removed') && text.includes('published-still-live'),
          leakedUnpublishedNew: text.includes('pub.newdraft') || text.includes('unpublished-only'),
        };
      })()`);
        assertEqual(
          inheritedAudit?.hasPublishedEdited,
          true,
          'Inherited master table must show published value (published-v1)',
        );
        assertEqual(
          inheritedAudit?.leakedUnpublishedEdit,
          false,
          'Inherited master table must NOT leak unpublished master edit',
        );
        assertEqual(
          inheritedAudit?.hasPublishedRemoved,
          true,
          'Inherited master table must still show unpublished-deleted published key',
        );
        assertEqual(
          inheritedAudit?.leakedUnpublishedNew,
          false,
          'Inherited master table must NOT leak unpublished master addition',
        );

        // Click 1-click Override on pub.edited -> prefill MUST be published-v1
        await browser.waitForTestId('gray-override-master-pub.edited', 10_000);
        browser.clickTestId('gray-override-master-pub.edited');
        await browser.waitForTestId('branch-item-value-input', 10_000);
        assertEqual(
          browser.getValue(testid('branch-item-value-input')),
          'published-v1',
          'Override in Gray modal must prefill published master value, not draft',
        );
        browser.screenshot(
          '05-p1-grayscale-published-snapshot.png',
          'P1 #2 Grayscale inherited master table and Override prefill using published snapshot',
        );

        // Close modal cleanly
        await closeTopModal(browser);

        // Re-review P1 #3: Unpublished YAML master draft must NEVER seed an empty YAML gray branch
        assert(
          portalApi(browser, `/openapi/v1/apps/${appId}/appnamespaces`, {
            method: 'POST',
            body: {
              appId,
              name: 'routing',
              format: 'yaml',
              isPublic: false,
              appendNamespacePrefix: false,
              comment: 'Unpublished YAML gray branch regression',
              dataChangeCreatedBy: owner,
            },
          })?.ok,
          'Create routing.yaml namespace failed',
        );
        const contentKeyB64 = Buffer.from('content', 'utf8').toString('base64url');
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/routing.yaml/encodedItems/${contentKeyB64}?createIfNotExists=true`,
            {
              method: 'PUT',
              body: {
                key: 'content',
                value: 'mode: unreviewed-draft\n',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Save unpublished YAML master draft failed',
        );

        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=routing.yaml`,
        );
        await browser.reload();
        await browser.waitForTestId('namespace-item-routing.yaml', 15_000);
        browser.clickTestId('namespace-item-routing.yaml');
        await browser.waitForTestId('tab-grayscale', 15_000);
        browser.clickTestId('tab-grayscale');
        await browser.waitForTestId('create-branch-btn', 15_000);
        browser.clickTestId('create-branch-btn');
        await browser.waitForTestId('branch-name-tag', 20_000);
        await pollUntil(
          async () =>
            browser.eval(`(() => {
            const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
            const active = editors.find((el) => el.getBoundingClientRect().height > 0);
            return Boolean(active && active.querySelector('.view-lines'));
          })()`),
          { timeoutMs: 15_000, label: 'visible gray YAML Monaco editor' },
        );
        await sleep(400);

        const grayYamlText = browser.eval(`(() => {
        const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
        const active = editors.find((el) => el.getBoundingClientRect().height > 0);
        const lines = active ? active.querySelector('.view-lines') : null;
        return (lines ? lines.innerText : '').replace(/\\u00a0/g, ' ').trim();
      })()`);
        assertEqual(
          grayYamlText,
          '',
          `Empty YAML gray branch must NOT be seeded with unpublished master draft, got ${JSON.stringify(grayYamlText)}`,
        );
        assert(
          !grayYamlText.includes('unreviewed-draft'),
          'Gray YAML editor must not contain unreviewed-draft',
        );
        browser.screenshot(
          '05-p1-grayscale-yaml-empty-snapshot.png',
          'Re-review P1 #3 Unpublished YAML master leaves new gray branch editor empty',
        );

        // pr-steward regression (PRRT_kwDOAyqo687JIbzU): First save in an empty YAML gray branch
        // triggers master release refetch -> Monaco MUST stay mounted (no <Skeleton> unmount)
        // and edits typed while save is in flight MUST be preserved!
        browser.eval(`(() => {
          document.querySelectorAll('[data-e2e-gray-monaco="1"]').forEach((n) => n.removeAttribute('data-e2e-gray-monaco'));
          document.querySelectorAll('[data-e2e-gray-save="1"]').forEach((n) => n.removeAttribute('data-e2e-gray-save'));
          const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
          const activeEditor = editors.find((el) => el.getBoundingClientRect().height > 0);
          if (activeEditor) {
            activeEditor.setAttribute('data-e2e-gray-monaco', '1');
            activeEditor.__e2eGraySameMount = true;
          }
          const saveBtns = Array.from(document.querySelectorAll('[data-testid="save-text-btn"]'));
          const activeSave = saveBtns.find((el) => el.getBoundingClientRect().height > 0);
          if (activeSave) activeSave.setAttribute('data-e2e-gray-save', '1');

          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eGrayYamlSaveStarted = false;
          window.__e2eGrayYamlSaveDone = false;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (method === 'PUT' && url.includes('/namespaces/routing.yaml/items')) {
              window.__e2eGrayYamlSaveStarted = true;
              await new Promise((resolve) => setTimeout(resolve, 1200));
              try {
                return await window.__e2eOrigFetch(input, init);
              } finally {
                window.__e2eGrayYamlSaveDone = true;
              }
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);

        try {
          await browser.setMonacoText('[data-e2e-gray-monaco="1"]', 'grayFirst: line1\n');
          await pollUntil(async () => browser.isEnabled('[data-e2e-gray-save="1"]'), {
            timeoutMs: 10_000,
            label: 'gray YAML save button enabled after first edit',
          });
          browser.click('[data-e2e-gray-save="1"]');

          await pollUntil(async () => Boolean(browser.eval('window.__e2eGrayYamlSaveStarted')), {
            timeoutMs: 8_000,
            intervalMs: 100,
            label: 'delayed gray YAML first save in flight',
          });
          await browser.setMonacoText(
            '[data-e2e-gray-monaco="1"]',
            'graySecond: typed-during-first-save\n',
          );

          await pollUntil(async () => Boolean(browser.eval('window.__e2eGrayYamlSaveDone')), {
            timeoutMs: 10_000,
            intervalMs: 150,
            label: 'delayed gray YAML first save finished',
          });
          await sleep(700);

          const grayMountState = browser.eval(`(() => {
            const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
            const active = editors.find((el) => el.getBoundingClientRect().height > 0);
            const lines = active ? active.querySelector('.view-lines') : null;
            return {
              sameMount: Boolean(active && active.__e2eGraySameMount === true),
              text: (lines ? lines.innerText : '').replace(/\\u00a0/g, ' '),
            };
          })()`);
          assertEqual(
            grayMountState?.sameMount,
            true,
            'Gray YAML Monaco editor must NOT unmount during first-save refetch',
          );
          assert(
            grayMountState?.text.includes('graySecond: typed-during-first-save'),
            `Expected gray YAML edits typed during first save preserved, got ${JSON.stringify(grayMountState?.text)}`,
          );
          assertEqual(
            browser.isEnabled('[data-e2e-gray-save="1"]'),
            true,
            'Gray YAML save button must stay enabled for newer edits typed during first save',
          );
        } finally {
          browser.eval(`(() => {
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }

        // Cleanly save the second gray YAML edit so dirty state is cleared before leaving GrayscaleTab
        browser.click('[data-e2e-gray-save="1"]');
        await pollUntil(async () => !browser.isEnabled('[data-e2e-gray-save="1"]'), {
          timeoutMs: 10_000,
          label: 'gray YAML second line saved cleanly',
        });

        // PRRT_kwDOAyqo687JJlTq: Explicit empty first gray override on a .txt gray branch ->
        // clearing inherited master text and clicking Save persists explicit content: "" (publishable draft!)
        assert(
          portalApi(browser, `/openapi/v1/apps/${appId}/appnamespaces`, {
            method: 'POST',
            body: {
              appId,
              name: 'banner',
              format: 'txt',
              isPublic: false,
              appendNamespacePrefix: false,
              comment: 'Empty first gray override regression',
              dataChangeCreatedBy: owner,
            },
          })?.ok,
          'Create banner.txt namespace failed',
        );
        const bannerKeyB64 = Buffer.from('content', 'utf8').toString('base64url');
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/banner.txt/encodedItems/${bannerKeyB64}?createIfNotExists=true`,
            {
              method: 'PUT',
              body: {
                key: 'content',
                value: 'hello',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Seed banner.txt content failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/banner.txt/releases`,
            {
              method: 'POST',
              body: { releaseTitle: 'banner-v1', releaseComment: '', releasedBy: owner },
            },
          )?.ok,
          'Publish banner.txt failed',
        );

        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=banner.txt`,
        );
        await browser.reload();
        await browser.waitForTestId('namespace-item-banner.txt', 15_000);
        browser.clickTestId('namespace-item-banner.txt');
        await browser.waitForTestId('tab-grayscale', 15_000);
        browser.clickTestId('tab-grayscale');
        await browser.waitForTestId('create-branch-btn', 15_000);
        browser.clickTestId('create-branch-btn');
        await browser.waitForTestId('branch-name-tag', 20_000);
        await pollUntil(
          async () =>
            browser.eval(`(() => {
              document.querySelectorAll('[data-e2e-banner-monaco="1"]').forEach((n) => n.removeAttribute('data-e2e-banner-monaco'));
              document.querySelectorAll('[data-e2e-banner-save="1"]').forEach((n) => n.removeAttribute('data-e2e-banner-save'));
              const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
              const active = editors.find((el) => el.getBoundingClientRect().height > 0);
              const lines = active ? active.querySelector('.view-lines') : null;
              if (!active || !lines || !(lines.innerText || '').includes('hello')) return false;
              active.setAttribute('data-e2e-banner-monaco', '1');
              const saveBtn = Array.from(document.querySelectorAll('[data-testid="save-text-btn"]')).find(
                (b) => b.getBoundingClientRect().height > 0,
              );
              if (saveBtn) saveBtn.setAttribute('data-e2e-banner-save', '1');
              return Boolean(saveBtn);
            })()`),
          {
            timeoutMs: 15_000,
            label: 'banner.txt gray Monaco editor prefilled with hello',
          },
        );

        await browser.setMonacoText('[data-e2e-banner-monaco="1"]', '');
        await pollUntil(async () => browser.isEnabled('[data-e2e-banner-save="1"]'), {
          timeoutMs: 10_000,
          label: 'banner.txt gray Save button enabled after clearing to empty',
        });
        browser.click('[data-e2e-banner-save="1"]');
        await pollUntil(async () => !browser.isEnabled('[data-e2e-banner-save="1"]'), {
          timeoutMs: 12_000,
          label: 'banner.txt empty first gray override saved',
        });
        await pollUntil(
          async () => {
            const b = portalApi(
              browser,
              `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/banner.txt/branches`,
            );
            const items = b?.data?.items ?? [];
            return items.some(
              (i) => i.key === 'content' && i.value === '' && !i.extendInfo?.isDeleted,
            );
          },
          {
            timeoutMs: 10_000,
            label: 'banner.txt gray branch persisted explicit empty content item',
          },
        );
        await pollUntil(async () => browser.isEnabled(testid('gray-publish-btn')), {
          timeoutMs: 10_000,
          label: 'banner.txt gray-publish-btn enabled for explicit empty override',
        });
      },
    );

    await step(
      'nobodyiam P1 #2: Typing during delayed YAML save preserves newer edits & guards unsaved switch',
      async () => {
        // Navigate via React Router SPA (/apps -> app Workbench) so browser Back has a real router history entry
        await browser.waitForTestId('nav-apps', 15_000);
        browser.clickTestId('nav-apps');
        await browser.waitForTestId('apps-search-input', 15_000);
        browser.fillTestId('apps-search-input', appId);
        await browser.waitForTestId(`app-card-${appId}`, 15_000);
        await pollUntil(
          async () => {
            if (browser.getUrl().includes(`/apps/${appId}`)) return true;
            browser.click(`${testid(`app-card-${appId}`)} a`);
            return false;
          },
          { timeoutMs: 12_000, intervalMs: 300, label: `SPA navigation to /apps/${appId}` },
        );
        await browser.waitForTestId('namespace-item-routing.yaml', 15_000);
        browser.clickTestId('namespace-item-routing.yaml');
        await browser.waitForTestId('tab-text', 15_000);
        browser.clickTestId('tab-text');
        await browser.waitForTestId('save-text-btn', 15_000);
        await pollUntil(
          async () =>
            browser.eval(`(() => {
            const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
            const active = editors.find((el) => el.getBoundingClientRect().height > 0);
            return Boolean(active && active.querySelector('.view-lines'));
          })()`),
          { timeoutMs: 15_000, label: 'visible master YAML Monaco editor' },
        );

        // Install a scoped window.fetch wrapper delaying ONLY PUT .../routing.yaml/items by 1500ms
        // AND failing the subsequent background GET .../clusters/default/namespaces refresh with 503
        // to prove WorkbenchPage keeps Monaco mounted with newer edits intact + shows non-destructive banner!
        browser.eval(`(() => {
        if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
        window.__e2eYamlSaveStarted = false;
        window.__e2eYamlSaveDone = false;
        window.__e2eFailWbNs503 = true;
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          if (method === 'PUT' && url.includes('/namespaces/routing.yaml/items')) {
            window.__e2eYamlSaveStarted = true;
            await new Promise((resolve) => setTimeout(resolve, 1500));
            try {
              return await window.__e2eOrigFetch(input, init);
            } finally {
              window.__e2eYamlSaveDone = true;
            }
          }
          if (
            window.__e2eFailWbNs503 &&
            window.__e2eYamlSaveDone &&
            method === 'GET' &&
            url.includes('/clusters/default/namespaces') &&
            !url.includes('/namespaces/')
          ) {
            return new Response(
              JSON.stringify({ message: 'Simulated 503 on background namespaces refresh' }),
              { status: 503, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return window.__e2eOrigFetch(input, init);
        };
      })()`);

        try {
          await browser.setMonacoText(testid('monaco-source-editor'), 'first: saved-line\n');
          await pollUntil(async () => browser.isEnabled(testid('save-text-btn')), {
            timeoutMs: 10_000,
            label: 'save-text-btn enabled after first YAML edit',
          });
          browser.clickTestId('save-text-btn');

          // Wait for delayed PUT to start, then IMMEDIATELY type a second line while save is still in flight!
          await pollUntil(async () => Boolean(browser.eval('window.__e2eYamlSaveStarted')), {
            timeoutMs: 8_000,
            intervalMs: 100,
            label: 'delayed YAML save in flight',
          });
          await browser.setMonacoText(
            testid('monaco-source-editor'),
            'first: saved-line\nsecond: typed-while-saving\n',
          );

          // Wait for the delayed save + failed background namespaces refresh banner
          await pollUntil(async () => Boolean(browser.eval('window.__e2eYamlSaveDone')), {
            timeoutMs: 10_000,
            intervalMs: 150,
            label: 'delayed YAML save finished',
          });
          await browser.waitForTestId('workbench-namespaces-error-alert', 15_000);
          await browser.waitForTestId('workbench-namespaces-retry-btn', 10_000);

          const editorText = browser.eval(`(() => {
          const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
          const active = editors.find((el) => el.getBoundingClientRect().height > 0);
          const lines = active ? active.querySelector('.view-lines') : null;
          return (lines ? lines.innerText : '').replace(/\\u00a0/g, ' ');
        })()`);
          assert(
            editorText.includes('first: saved-line') &&
              editorText.includes('second: typed-while-saving'),
            `Expected newer typed YAML line preserved even when background namespaces refresh returns 503, got ${JSON.stringify(editorText)}`,
          );
          assertEqual(
            browser.isEnabled(testid('save-text-btn')),
            true,
            'Save button must stay enabled for newer unsaved edits typed during save',
          );

          // Clear 503 and click Retry on banner -> banner hides while Monaco edits stay intact!
          browser.eval('window.__e2eFailWbNs503 = false');
          browser.clickTestId('workbench-namespaces-retry-btn');
          await browser.waitForHidden(testid('workbench-namespaces-error-alert'), 15_000);

          // Attempt to switch namespace while dirty -> unsaved confirmation modal must guard edits!
          browser.clickTestId('namespace-item-application');
          await browser.waitForTestId('unsaved-stay-btn', 10_000);
          await browser.waitForTestId('unsaved-discard-btn', 10_000);
          browser.clickTestId('unsaved-stay-btn');
          await browser.waitModalClosed();

          // Router-native useBlocker (1): AppShell sidebar click (`Applications`) blocked while dirty!
          await browser.waitForTestId('nav-apps', 10_000);
          browser.clickTestId('nav-apps');
          await browser.waitForTestId('unsaved-nav-modal', 10_000);
          await browser.waitForTestId('unsaved-stay-btn', 10_000);
          browser.clickTestId('unsaved-stay-btn');
          await browser.waitModalClosed();
          assert(
            browser.getUrl().includes(`/apps/${appId}`),
            'Canceling sidebar nav blocker must keep user on Workbench',
          );

          // Router-native useBlocker (2): Browser history.back() blocked while dirty!
          browser.eval('window.history.back()');
          await browser.waitForTestId('unsaved-nav-modal', 10_000);
          await browser.waitForTestId('unsaved-stay-btn', 10_000);
          browser.clickTestId('unsaved-stay-btn');
          await browser.waitModalClosed();
          assert(
            browser.getUrl().includes(`/apps/${appId}`),
            'Canceling browser Back blocker must keep user on Workbench',
          );

          // Confirm we stayed on routing.yaml with edits intact
          const keptText = browser.eval(`(() => {
          const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
          const active = editors.find((el) => el.getBoundingClientRect().height > 0);
          const lines = active ? active.querySelector('.view-lines') : null;
          return (lines ? lines.innerText : '').replace(/\\u00a0/g, ' ');
        })()`);
          assert(
            keptText.includes('second: typed-while-saving'),
            'Canceling unsaved-changes dialog must preserve typed YAML edits',
          );

          // Now switch and discard cleanly so subsequent navigations are clean
          browser.clickTestId('namespace-item-application');
          await browser.waitForTestId('unsaved-discard-btn', 10_000);
          browser.clickTestId('unsaved-discard-btn');
          await browser.waitModalClosed();
        } finally {
          browser.eval(`(() => {
          if (window.__e2eOrigFetch) {
            window.fetch = window.__e2eOrigFetch;
            delete window.__e2eOrigFetch;
          }
        })()`);
        }
      },
    );

    await step(
      'nobodyiam 503 guards: AssociateNamespaceModal & ConfigDiffPage block stale/fake UI and recover on Retry',
      async () => {
        // 1. AssociateNamespaceModal HTTP 503 on target namespace metadata read
        browser.open(`${cfg.portalBaseUrl}#/apps/${consumerAppId}?env=LOCAL&cluster=east`);
        await browser.waitForTestId('associate-namespace-btn', 15_000);
        browser.eval(`(() => {
        if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
        window.__e2eFailAssoc503 = true;
        window.__e2eAssocPostCount = 0;
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          if (method === 'POST' && url.includes('/openapi/v1/namespaces')) {
            window.__e2eAssocPostCount += 1;
          }
          if (
            window.__e2eFailAssoc503 &&
            method === 'GET' &&
            url.includes('/clusters/east/namespaces') &&
            url.includes('fillItemDetail=false')
          ) {
            return new Response(JSON.stringify({ message: 'Simulated 503' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return window.__e2eOrigFetch(input, init);
        };
      })()`);

        try {
          browser.clickTestId('associate-namespace-btn');
          await browser.waitForTestId('associate-target-read-error', 15_000);
          await browser.waitForTestId('associate-target-retry-btn', 10_000);
          const modalOkDisabled = browser.eval(`(() => {
          const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap')).filter(
            (w) => window.getComputedStyle(w).display !== 'none',
          );
          const top = wraps[wraps.length - 1];
          const ok = top ? top.querySelector('.ant-modal-footer button.ant-btn-primary') : null;
          return Boolean(ok && ok.disabled);
        })()`);
          assertEqual(
            modalOkDisabled,
            true,
            'Associate modal submit button must be disabled when a target metadata read returns 503',
          );
          assertEqual(
            browser.eval('window.__e2eAssocPostCount'),
            0,
            'Zero POST /openapi/v1/namespaces calls allowed during target metadata read 503',
          );

          // Recover on Retry
          browser.eval('window.__e2eFailAssoc503 = false');
          browser.clickTestId('associate-target-retry-btn');
          await browser.waitForHidden(testid('associate-target-read-error'), 15_000);
          await closeTopModal(browser);
        } finally {
          browser.eval(`(() => {
          if (window.__e2eOrigFetch) {
            window.fetch = window.__e2eOrigFetch;
            delete window.__e2eOrigFetch;
          }
        })()`);
        }

        // 2. ConfigDiffPage HTTP 503 on right-side fetchSingleNamespace read
        browser.open(`${cfg.portalBaseUrl}#/apps/${appId}/diff`);
        await browser.waitForTestId('diff-right-cluster', 15_000);
        await browser.waitForTestId('diff-right-namespace', 15_000);
        await browser.selectAntOption(testid('diff-right-cluster'), 'secondary');
        browser.eval(`(() => {
        if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
        window.__e2eFailDiff503 = true;
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          if (
            window.__e2eFailDiff503 &&
            method === 'GET' &&
            url.includes('/clusters/secondary/namespaces/routing.yaml')
          ) {
            return new Response(JSON.stringify({ message: 'Simulated 503 on right side' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return window.__e2eOrigFetch(input, init);
        };
      })()`);

        try {
          await browser.selectAntOption(testid('diff-right-namespace'), 'routing.yaml');
          await browser.waitForTestId('diff-read-error', 15_000);
          await browser.waitForTestId('diff-retry-btn', 10_000);
          const errText = browser.getText(testid('diff-read-error'));
          assert(
            /secondary|right|右|routing\.yaml/i.test(errText),
            `Expected diff-read-error to identify failing side, got "${errText}"`,
          );
          assertEqual(
            browser.getCount('.monaco-diff-editor'),
            0,
            'Monaco diff editor must NOT render fake diff when right-side read returns 503',
          );
          assertEqual(
            browser.getCount('tr.ant-table-row'),
            0,
            'Diff table must NOT render fake only-left rows when right-side read returns 503',
          );

          // Recover on Retry, mount Side-by-Side Monaco DiffEditor & verify clean unmount (0 Canceled: Canceled errors)
          browser.eval('window.__e2eFailDiff503 = false');
          browser.clickTestId('diff-retry-btn');
          await browser.waitForHidden(testid('diff-read-error'), 15_000);
          browser.eval(`(() => {
            const seg = document.querySelector('[data-testid="diff-view-mode"]');
            if (!seg) return;
            const opts = Array.from(seg.querySelectorAll('.ant-segmented-item'));
            const monacoOpt = opts[opts.length - 1];
            if (monacoOpt) monacoOpt.click();
          })()`);
          await browser.waitForVisible('.monaco-diff-editor', 15_000);
        } finally {
          browser.eval(`(() => {
          if (window.__e2eOrigFetch) {
            window.fetch = window.__e2eOrigFetch;
            delete window.__e2eOrigFetch;
          }
        })()`);
        }

        // Navigate away immediately from mounted Monaco DiffEditor -> assert 0 Canceled: Canceled page errors
        browser.open(`${cfg.portalBaseUrl}#/apps/${appId}/sync`);
        await browser.waitForTestId('sync-targets-select', 15_000);
        await sleep(300);
        browser.assertZeroErrors('05-review-regressions (ConfigDiffPage Monaco unmount)');

        // 3. ConfigSyncPage HTTP 503 on target current-value fetch during preview ->
        //    sync-target-read-error-alert visible + sync-confirm-btn disabled -> Retry recovers!
        await browser.selectAntOption(testid('sync-targets-select'), 'secondary', {
          closeAfter: true,
        });
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eFailSyncTarget503 = true;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (
              window.__e2eFailSyncTarget503 &&
              method === 'GET' &&
              url.includes('/clusters/secondary/namespaces/application')
            ) {
              return new Response(JSON.stringify({ message: 'Simulated 503 on sync target read' }), {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);

        try {
          await pollUntil(async () => browser.isEnabled(testid('sync-preview-btn')), {
            timeoutMs: 10_000,
            label: 'sync-preview-btn enabled for 503 test',
          });
          browser.clickTestId('sync-preview-btn');
          await browser.waitForTestId('sync-target-read-error-alert', 15_000);
          await browser.waitForTestId('sync-target-retry-btn', 10_000);
          assertEqual(
            browser.isEnabled(testid('sync-confirm-btn')),
            false,
            'sync-confirm-btn must be disabled when target current-value fetch returns 503',
          );

          // Clear 503 and click Retry -> error alert clears and sync-confirm-btn re-enables!
          browser.eval('window.__e2eFailSyncTarget503 = false');
          browser.clickTestId('sync-target-retry-btn');
          await browser.waitForHidden(testid('sync-target-read-error-alert'), 15_000);
          await pollUntil(async () => browser.isEnabled(testid('sync-confirm-btn')), {
            timeoutMs: 10_000,
            label: 'sync-confirm-btn re-enabled after sync target retry',
          });
        } finally {
          browser.eval(`(() => {
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }

        // 4. SystemAdminPage Delete Namespace tab: /deletion-check HTTP 503 blocks Delete even after typing name -> Retry recovers!
        browser.open(`${cfg.portalBaseUrl}#/admin/system?tab=delete`);
        await browser.waitForTestId('delete-appns-app-input', 15_000);
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eFailAdminDelCheck503 = true;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (
              window.__e2eFailAdminDelCheck503 &&
              method === 'GET' &&
              url.includes('/deletion-check')
            ) {
              return new Response(
                JSON.stringify({ message: 'Simulated 503 on /deletion-check' }),
                { status: 503, headers: { 'Content-Type': 'application/json' } },
              );
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);

        try {
          browser.fillTestId('delete-appns-app-input', appId);
          browser.fillTestId('delete-appns-name-input', syncPubNs);
          browser.clickTestId('delete-appns-lookup-btn');
          await browser.waitForTestId('admin-deletion-check-error-alert', 15_000);
          await browser.waitForTestId('admin-deletion-check-retry-btn', 10_000);
          if (browser.isVisible(testid('delete-appns-confirm-input'))) {
            browser.fillTestId('delete-appns-confirm-input', syncPubNs);
          }
          if (browser.isVisible(testid('delete-appns-submit-btn'))) {
            assertEqual(
              browser.isEnabled(testid('delete-appns-submit-btn')),
              false,
              'delete-appns-submit-btn must stay disabled when /deletion-check returns 503',
            );
          }

          // Clear 503 and click Retry -> error alert clears and Delete button becomes enabled!
          browser.eval('window.__e2eFailAdminDelCheck503 = false');
          browser.clickTestId('admin-deletion-check-retry-btn');
          await browser.waitForHidden(testid('admin-deletion-check-error-alert'), 15_000);
          await browser.waitForTestId('delete-appns-confirm-input', 10_000);
          browser.fillTestId('delete-appns-confirm-input', syncPubNs);
          await pollUntil(async () => browser.isEnabled(testid('delete-appns-submit-btn')), {
            timeoutMs: 10_000,
            label: 'delete-appns-submit-btn enabled after /deletion-check retry',
          });
        } finally {
          browser.eval(`(() => {
            window.__e2eFailAdminDelCheck503 = false;
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }

        // 5. WorkbenchPage per-env HTTP 200 outage (code: 500 on requested env in /env-cluster-info) ->
        //    URL keeps requested env (does NOT jump to LOCAL), workbench-env-outage-alert renders, Retry recovers!
        //    Use SampleApp so envClusterInfo('SampleApp') is guaranteed uncached in React Query.
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eFailEnvOutage = true;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (
              window.__e2eFailEnvOutage &&
              method === 'GET' &&
              url.includes('/apps/SampleApp/env-cluster-info')
            ) {
              return new Response(
                JSON.stringify([
                  {
                    env: 'LOCAL',
                    code: 200,
                    clusters: [{ name: 'default', appId: 'SampleApp' }],
                  },
                  {
                    env: 'PROD',
                    code: 500,
                    errorMessage: 'Simulated PROD cluster outage',
                    clusters: [],
                  },
                ]),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              );
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);

        try {
          browser.eval(
            `window.location.hash = '#/apps/SampleApp?env=PROD&cluster=default&namespace=application'`,
          );
          await browser.waitForTestId('workbench-env-outage-alert', 15_000);
          await browser.waitForTestId('workbench-env-retry-btn', 10_000);
          assert(
            browser.getUrl().includes('env=PROD'),
            `Expected URL to keep requested env=PROD during per-env outage, got "${browser.getUrl()}"`,
          );

          // Clear outage and click Retry -> outage alert disappears cleanly
          browser.eval('window.__e2eFailEnvOutage = false');
          browser.clickTestId('workbench-env-retry-btn');
          await browser.waitForHidden(testid('workbench-env-outage-alert'), 15_000);
        } finally {
          browser.eval(`(() => {
            window.__e2eFailEnvOutage = false;
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }
      },
    );

    await step(
      'P2 #5 & P1 #3: Non-default east-only linked namespace Permissions pre-select + Usage-aware Delete Modal',
      async () => {
        // Create public namespace on appId, publish an item, and link it ONLY in consumerAppId / east
        const nsCreate = portalApi(browser, `/openapi/v1/apps/${appId}/appnamespaces`, {
          method: 'POST',
          body: {
            appId,
            name: pubShort,
            format: 'properties',
            isPublic: true,
            appendNamespacePrefix: true,
            comment: 'Public ns for P2 #5 & P1 #3',
            dataChangeCreatedBy: owner,
          },
        });
        assert(
          nsCreate?.ok && nsCreate.data?.name,
          `Create public ns failed: ${JSON.stringify(nsCreate)}`,
        );
        resolvedPubNs = nsCreate.data.name;

        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${encodeURIComponent(resolvedPubNs)}/items`,
            {
              method: 'POST',
              body: {
                key: 'pub.flag',
                value: 'on',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Seed public ns item failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${encodeURIComponent(resolvedPubNs)}/releases`,
            {
              method: 'POST',
              body: { releaseTitle: 'pub-v1', releaseComment: '', releasedBy: owner },
            },
          )?.ok,
          'Publish public ns failed',
        );

        // Associate public namespace ONLY in consumerAppId / LOCAL / east (NOT default!)
        assert(
          portalApi(browser, '/openapi/v1/namespaces', {
            method: 'POST',
            body: [
              {
                appId: consumerAppId,
                env: 'LOCAL',
                clusterName: 'east',
                appNamespaceName: resolvedPubNs,
              },
            ],
          })?.ok,
          'Associate public ns into east cluster failed',
        );

        // Publish a child override on consumerAppId/east so ConfigService audits the instance
        // directly against the linked namespace release (and poll until usage flush reports instanceCount >= 1)
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${consumerAppId}/clusters/east/namespaces/${encodeURIComponent(resolvedPubNs)}/items`,
            {
              method: 'POST',
              body: {
                key: 'pub.flag',
                value: 'east-override',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Create override on east linked namespace failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${consumerAppId}/clusters/east/namespaces/${encodeURIComponent(resolvedPubNs)}/releases`,
            {
              method: 'POST',
              body: { releaseTitle: 'east-pub-v1', releaseComment: '', releasedBy: owner },
            },
          )?.ok,
          'Publish east linked namespace failed',
        );

        // P2 #5: From Workbench on consumerAppId / east / resolvedPubNs (linked ONLY in east!) -> More -> Permissions
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${consumerAppId}?env=LOCAL&cluster=east&namespace=${encodeURIComponent(resolvedPubNs)}`,
        );
        await browser.reload();
        await browser.waitForTestId(`namespace-item-${resolvedPubNs}`, 15_000);
        browser.clickTestId(`namespace-item-${resolvedPubNs}`);
        await pollUntil(
          async () =>
            browser.eval(
              `document.querySelector(${JSON.stringify(testid(`namespace-item-${resolvedPubNs}`))})?.getAttribute('aria-current') === 'true'`,
            ),
          {
            timeoutMs: 10_000,
            label: `linked namespace ${resolvedPubNs} selected before Permissions`,
          },
        );
        // P2 #5 + Systemic Class 1/5: Intercept east cluster /namespaces 503 while deep-linking
        // from Workbench -> Permissions -> verify permissions-cluster-read-error-alert renders,
        // selectedNamespace is NOT reset to 'application', and Retry recovers cleanly!
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eFailPermCluster503 = true;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (
              window.__e2eFailPermCluster503 &&
              method === 'GET' &&
              url.includes('/clusters/east/namespaces') &&
              url.includes('fillItemDetail=false')
            ) {
              return new Response(
                JSON.stringify({ message: 'Simulated 503 on east namespaces meta' }),
                { status: 503, headers: { 'Content-Type': 'application/json' } },
              );
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);

        try {
          await browser.waitForTestId('namespace-more-btn', 15_000);
          browser.clickTestId('namespace-more-btn');
          await pollUntil(
            async () =>
              browser.eval(`(() => {
            document.querySelectorAll('[data-e2e-ns-perm="1"]').forEach((n) => n.removeAttribute('data-e2e-ns-perm'));
            const items = Array.from(document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item'));
            const target = items.find((i) => /permission|权限/i.test(i.textContent || ''));
            if (!target) return false;
            target.setAttribute('data-e2e-ns-perm', '1');
            return true;
          })()`),
            { timeoutMs: 8_000, label: 'Namespace Permissions dropdown item' },
          );
          await sleep(180);
          browser.click('[data-e2e-ns-perm="1"]');

          await browser.waitForTestId('permissions-cluster-read-error-alert', 15_000);
          await browser.waitForTestId('permissions-cluster-read-retry-btn', 10_000);
          await browser.waitForTestId('permissions-namespace-select', 10_000);
          assert(
            !browser.getText(testid('permissions-namespace-select')).includes('application'),
            `Cluster /namespaces 503 must NOT reset selectedNamespace to application, got "${browser.getText(testid('permissions-namespace-select'))}"`,
          );

          // Clear 503 and click Retry -> error alert clears and LOCAL + resolvedPubNs are pre-selected!
          browser.eval('window.__e2eFailPermCluster503 = false');
          browser.clickTestId('permissions-cluster-read-retry-btn');
          await browser.waitForHidden(testid('permissions-cluster-read-error-alert'), 15_000);
        } finally {
          browser.eval(`(() => {
            window.__e2eFailPermCluster503 = false;
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }
        await pollUntil(
          async () => {
            const url = decodeURIComponent(browser.getUrl());
            const envText = browser.getText(testid('permissions-env-select'));
            const nsText = browser.getText(testid('permissions-namespace-select'));
            return (
              url.includes('tab=permissions') &&
              url.includes('cluster=east') &&
              envText.includes('LOCAL') &&
              nsText.includes(resolvedPubNs)
            );
          },
          {
            timeoutMs: 15_000,
            label: `Permissions deep-link pre-selected LOCAL + ${resolvedPubNs}`,
          },
        );
        browser.screenshot(
          '05-p2-permissions-east-linked-preselect.png',
          'P2 #5 Permissions page pre-selecting east-only linked public namespace',
        );

        // Re-review P2 #6 + P2 #1 (mixed linked `east` + unlinked `default` multi-target Associate):
        // Open Associate modal from `east` (where resolvedPubNs is already linked), select BOTH `east` AND `default`,
        // pick resolvedPubNs, and submit -> must filter out already-linked `east` (0 HTTP 400 / 0 console errors) and link `default`!
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${consumerAppId}?env=LOCAL&cluster=east&namespace=${encodeURIComponent(resolvedPubNs)}`,
        );
        await browser.waitForTestId('associate-namespace-btn', 15_000);
        browser.clickTestId('associate-namespace-btn');
        await browser.waitForTestId('associate-clusters-select', 15_000);
        await browser.selectAntOption(testid('associate-clusters-select'), 'default', {
          closeAfter: true,
        });
        await pollUntil(
          async () =>
            browser.eval(`(() => {
            const sel = document.querySelector('[data-testid="associate-clusters-select"]');
            if (!sel) return false;
            const tags = Array.from(sel.querySelectorAll('.ant-select-selection-item')).map((i) =>
              (i.textContent || '').trim(),
            );
            return tags.some((t) => /east/i.test(t)) && tags.some((t) => /default/i.test(t));
          })()`),
          { timeoutMs: 8_000, label: 'associate targets include both east and default' },
        );
        await browser.waitForTestId('associate-ns-select', 10_000);
        await browser.selectAntOption(testid('associate-ns-select'), resolvedPubNs, {
          searchText: resolvedPubNs,
        });
        await browser.waitForTestId('associate-partial-linked-note', 10_000);
        await browser.clickModalPrimary();
        await browser.waitModalClosed();
        browser.assertZeroErrors('05-review-regressions (mixed linked+unlinked associate)');

        // Verify `default` cluster now has resolvedPubNs linked cleanly, then unlink `default` to preserve east-only state for downstream tests
        await pollUntil(
          async () => {
            const r = portalApi(
              browser,
              `/openapi/v1/envs/LOCAL/apps/${consumerAppId}/clusters/default/namespaces/${encodeURIComponent(resolvedPubNs)}`,
            );
            return Boolean(r?.ok && r.data?.namespaceName === resolvedPubNs);
          },
          { timeoutMs: 12_000, label: 'default cluster linked with resolvedPubNs' },
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/apps/${consumerAppId}/envs/LOCAL/clusters/default/namespaces/${encodeURIComponent(resolvedPubNs)}?operator=${encodeURIComponent(owner)}`,
            { method: 'DELETE' },
          )?.ok,
          'Cleanup unlink of default cluster namespace failed',
        );

        // Re-review P1 #2: On owned public namespace WITH linked consumer (`consumerAppId/east`),
        // switching Delete modal to single-cluster scope MUST warn about linked consumers & gate on force checkbox
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=${encodeURIComponent(resolvedPubNs)}`,
        );
        await browser.reload();
        await browser.waitForTestId(`namespace-item-${resolvedPubNs}`, 15_000);
        browser.clickTestId(`namespace-item-${resolvedPubNs}`);
        await pollUntil(
          async () =>
            browser.eval(
              `document.querySelector(${JSON.stringify(testid(`namespace-item-${resolvedPubNs}`))})?.getAttribute('aria-current') === 'true'`,
            ),
          { timeoutMs: 10_000, label: `owned namespace ${resolvedPubNs} selected for P1 #2` },
        );
        await openNamespaceDeleteModal(browser);
        await browser.waitForTestId('delete-ns-scope-radio', 10_000);
        await pollUntil(
          async () => {
            const isChecked = browser.eval(
              `Boolean(document.querySelector(${JSON.stringify(testid('delete-ns-scope-cluster'))})?.checked)`,
            );
            if (isChecked) return true;
            browser.eval(`(() => {
            const r = document.querySelector(${JSON.stringify(testid('delete-ns-scope-cluster'))});
            if (!r) return;
            const target = r.closest('label') || r;
            target.click();
          })()`);
            return false;
          },
          { timeoutMs: 8_000, intervalMs: 200, label: 'delete-ns-scope-cluster selected' },
        );
        await browser.waitForTestId('delete-ns-usage-warning', 15_000);
        await browser.waitForTestId('delete-ns-linked-apps', 10_000);
        assert(
          /[1-9]/.test(browser.getText(testid('delete-ns-linked-apps'))),
          `Expected >= 1 linked app in single-cluster owned public delete warning, got "${browser.getText(testid('delete-ns-linked-apps'))}"`,
        );
        assertEqual(
          browser.isEnabled(testid('delete-ns-confirm-btn')),
          false,
          'Single-cluster delete of owned public namespace with linked consumer must stay disabled until force checkbox is checked',
        );
        await checkDeleteForceCheckbox(browser, 'single-cluster owned public ns force checkbox');
        await pollUntil(async () => browser.isEnabled(testid('delete-ns-confirm-btn')), {
          timeoutMs: 8_000,
          label: 'single-cluster delete enabled after force checkbox',
        });
        await closeTopModal(browser);

        // Re-review P1 #1 + P1 #3 (Part A): Open Unlink modal on consumerAppId/east BEFORE any client poll ->
        // verify clean 0 usage -> close -> poll live client 10.55.66.77 -> reopen in-place ->
        // verify fresh usage detects the new client & requires delete-ns-force-checkbox!
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${consumerAppId}?env=LOCAL&cluster=east&namespace=${encodeURIComponent(resolvedPubNs)}`,
        );
        await openNamespaceDeleteModal(browser);
        await browser.waitForTestId('delete-ns-unlink-info', 10_000);
        await browser.waitForTestId('delete-ns-usage-clean', 15_000);
        await closeTopModal(browser);

        // Poll ConfigService on consumerAppId/east/resolvedPubNs so live active client count >= 1
        await pollConfigService(
          cfg.configServiceUrl,
          { appId: consumerAppId, cluster: 'east', namespace: resolvedPubNs, ip: '10.55.66.77' },
          (d) => d.configurations?.['pub.flag'] === 'east-override',
          'Live client poll on east linked public namespace',
        );
        await pollUntil(
          async () => {
            const u = portalApi(
              browser,
              `/openapi/v1/apps/${consumerAppId}/envs/LOCAL/clusters/east/namespaces/${encodeURIComponent(resolvedPubNs)}/usage`,
            );
            return Array.isArray(u?.data) && u.data.some((row) => (row.instanceCount ?? 0) >= 1);
          },
          {
            timeoutMs: 15_000,
            intervalMs: 500,
            label: 'linked namespace usage flushed instanceCount >= 1',
          },
        );

        // Reopen Delete/Unlink modal in-place (same mounted Workbench!) -> MUST fetch fresh usage & show active client
        await openNamespaceDeleteModal(browser);
        await browser.waitForTestId('delete-ns-unlink-info', 10_000);
        await browser.waitForTestId('delete-ns-usage-warning', 15_000);
        await browser.waitForTestId('delete-ns-active-clients', 10_000);
        assert(
          /[1-9]/.test(browser.getText(testid('delete-ns-active-clients'))),
          `Expected >= 1 active client in reopened usage warning, got "${browser.getText(testid('delete-ns-active-clients'))}"`,
        );
        assertEqual(
          browser.isEnabled(testid('delete-ns-confirm-btn')),
          false,
          'Unlink confirm button must stay disabled until force checkbox is checked',
        );
        browser.screenshot(
          '05-p1-delete-ns-usage-unlink.png',
          'P1 #3 Usage-aware Unlink modal showing live client count and force checkbox after reopen',
        );

        await checkDeleteForceCheckbox(browser, 'unlink delete-ns-force-checkbox checked');
        await pollUntil(async () => browser.isEnabled(testid('delete-ns-confirm-btn')), {
          timeoutMs: 8_000,
          label: 'delete-ns-confirm-btn enabled after force checkbox',
        });
        browser.clickTestId('delete-ns-confirm-btn');
        await browser.waitModalClosed();
        await browser.waitForHidden(testid(`namespace-item-${resolvedPubNs}`), 15_000);

        // P1 #3 (Part B): Usage-aware Owned Namespace Delete modal (scope radio + typed confirmation)
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=${encodeURIComponent(resolvedPubNs)}`,
        );
        await browser.reload();
        await browser.waitForTestId(`namespace-item-${resolvedPubNs}`, 15_000);
        browser.clickTestId(`namespace-item-${resolvedPubNs}`);
        await pollUntil(
          async () =>
            browser.eval(
              `document.querySelector(${JSON.stringify(testid(`namespace-item-${resolvedPubNs}`))})?.getAttribute('aria-current') === 'true'`,
            ),
          { timeoutMs: 10_000, label: `owned namespace ${resolvedPubNs} selected` },
        );
        await openNamespaceDeleteModal(browser);
        await browser.waitForTestId('delete-ns-scope-radio', 10_000);
        await browser.waitForTestId('delete-ns-confirm-input', 10_000);
        await pollUntil(
          async () =>
            browser.isVisible(testid('delete-ns-usage-warning')) ||
            browser.isVisible(testid('delete-ns-usage-clean')),
          { timeoutMs: 15_000, label: 'owned namespace usage query finished' },
        );
        assertEqual(
          browser.isEnabled(testid('delete-ns-confirm-btn')),
          false,
          'Owned namespace delete must stay disabled until exact name is typed',
        );
        if (browser.isVisible(testid('delete-ns-usage-warning'))) {
          await checkDeleteForceCheckbox(browser, 'owned delete-ns-force-checkbox checked');
        }
        browser.fillTestId('delete-ns-confirm-input', resolvedPubNs);
        await pollUntil(async () => browser.isEnabled(testid('delete-ns-confirm-btn')), {
          timeoutMs: 8_000,
          label: 'owned namespace delete-ns-confirm-btn enabled after typing name',
        });
        browser.clickTestId('delete-ns-confirm-btn');
        await browser.waitModalClosed();
        await browser.waitForHidden(testid(`namespace-item-${resolvedPubNs}`), 15_000);
      },
    );

    await step(
      'P2 #6: Seed 53 releases, paginate via Load More History to Release #1, inspect Diff & Rollback',
      async () => {
        // Create private namespace hist53 and seed 53 releases in a single fast in-browser async loop
        assert(
          portalApi(browser, `/openapi/v1/apps/${appId}/appnamespaces`, {
            method: 'POST',
            body: {
              appId,
              name: histNs,
              format: 'properties',
              isPublic: false,
              appendNamespacePrefix: false,
              comment: '53-release pagination test',
              dataChangeCreatedBy: owner,
            },
          })?.ok,
          'Create hist53 namespace failed',
        );

        const seeded = browser.eval(`(async () => {
        const keyB64 = btoa('seq').replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
        for (let i = 1; i <= 53; i += 1) {
          const r1 = await fetch(
            '/openapi/v1/envs/LOCAL/apps/' + encodeURIComponent(${JSON.stringify(appId)}) +
            '/clusters/default/namespaces/' + encodeURIComponent(${JSON.stringify(histNs)}) +
            '/encodedItems/' + keyB64 + '?createIfNotExists=true',
            {
              method: 'PUT',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                key: 'seq',
                value: String(i),
                type: 0,
                comment: '',
                dataChangeCreatedBy: ${JSON.stringify(owner)},
                dataChangeLastModifiedBy: ${JSON.stringify(owner)},
              }),
            },
          );
          if (!r1.ok) return { ok: false, step: 'item', i, status: r1.status };
          const title = 'rel-' + String(i).padStart(2, '0');
          const r2 = await fetch(
            '/openapi/v1/envs/LOCAL/apps/' + encodeURIComponent(${JSON.stringify(appId)}) +
            '/clusters/default/namespaces/' + encodeURIComponent(${JSON.stringify(histNs)}) +
            '/releases',
            {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                releaseTitle: title,
                releaseComment: 'Seed release #' + i,
                releasedBy: ${JSON.stringify(owner)},
              }),
            },
          );
          if (!r2.ok) return { ok: false, step: 'release', i, status: r2.status };
        }
        return { ok: true };
      })()`);
        assert(seeded?.ok, `Seeding 53 releases failed: ${JSON.stringify(seeded)}`);

        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=${histNs}`,
        );
        await browser.reload();
        await browser.waitForTestId(`namespace-item-${histNs}`, 15_000);
        browser.clickTestId(`namespace-item-${histNs}`);
        await browser.waitForTestId('tab-history', 15_000);
        browser.clickTestId('tab-history');
        await browser.waitForTestId('history-search-input', 15_000);
        await browser.waitForBodyText('rel-53');
        await browser.waitForTestId('history-load-more-btn', 15_000);

        // Click Load More History until all 53 server-side pages are loaded (button hides when exhausted)
        for (let attempt = 0; attempt < 8; attempt += 1) {
          if (!browser.isVisible(testid('history-load-more-btn'))) break;
          await pollUntil(async () => browser.isEnabled(testid('history-load-more-btn')), {
            timeoutMs: 10_000,
            label: 'history-load-more-btn ready',
          });
          browser.clickTestId('history-load-more-btn');
          await sleep(500);
        }
        // Filter table to rel-01 so it is visible on page 1 regardless of table pageSize
        browser.fillTestId('history-search-input', 'rel-01');
        await browser.waitForBodyText('rel-01', 15_000);
        browser.screenshot(
          '05-p2-history-53-load-more.png',
          'P2 #6 Release History paginated past 50 releases to reach rel-01',
        );

        // Find inspect-diff and rollback-to testids on rel-01's row
        const rel01Btns = browser.eval(`(() => {
        const rows = Array.from(document.querySelectorAll('tr.ant-table-row'));
        const row = rows.find((r) => (r.innerText || '').includes('rel-01'));
        if (!row) return null;
        const diffBtn = row.querySelector('[data-testid^="inspect-diff-"]');
        const rbBtn = row.querySelector('[data-testid^="rollback-to-"]');
        return {
          diffTestId: diffBtn ? diffBtn.getAttribute('data-testid') : null,
          rollbackTestId: rbBtn ? rbBtn.getAttribute('data-testid') : null,
        };
      })()`);
        assert(
          rel01Btns?.diffTestId && rel01Btns?.rollbackTestId,
          `Expected diff & rollback buttons on rel-01 row, got ${JSON.stringify(rel01Btns)}`,
        );

        // Inspect Diff on Release #1
        browser.clickTestId(rel01Btns.diffTestId);
        await browser.waitForVisible('.ant-modal-wrap .monaco-diff-editor', 15_000);
        browser.eval(`(() => {
        const closeBtns = Array.from(document.querySelectorAll('.ant-modal-wrap .ant-modal-close'))
          .filter((b) => b.getBoundingClientRect().height > 0);
        const topClose = closeBtns[closeBtns.length - 1];
        if (topClose) topClose.click();
      })()`);
        await browser.waitModalClosed();

        // Rollback 503 fail-closed + Retry -> then Rollback to Release #1 and verify ConfigService returns seq === '1'
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eFailRollback503 = true;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (
              window.__e2eFailRollback503 &&
              method === 'GET' &&
              url.includes('/releases/active')
            ) {
              return new Response(
                JSON.stringify({ message: 'Simulated 503 on rollback active release read' }),
                { status: 503, headers: { 'Content-Type': 'application/json' } },
              );
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);

        try {
          browser.clickTestId(rel01Btns.rollbackTestId);
          await browser.waitForTestId('rollback-preview-error-alert', 15_000);
          await browser.waitForTestId('rollback-preview-retry-btn', 10_000);
          assertEqual(
            browser.isEnabled(testid('rollback-confirm-btn')),
            false,
            'rollback-confirm-btn must stay disabled when active release read returns 503',
          );

          browser.eval('window.__e2eFailRollback503 = false');
          browser.clickTestId('rollback-preview-retry-btn');
          await browser.waitForHidden(testid('rollback-preview-error-alert'), 15_000);
          await browser.waitForVisible('.ant-modal-wrap .monaco-diff-editor', 15_000);
          await pollUntil(async () => browser.isEnabled(testid('rollback-confirm-btn')), {
            timeoutMs: 10_000,
            label: 'rollback-confirm-btn enabled after retry',
          });
          browser.clickTestId('rollback-confirm-btn');
          await browser.waitModalClosed();
        } finally {
          browser.eval(`(() => {
            window.__e2eFailRollback503 = false;
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }

        await pollConfigService(
          cfg.configServiceUrl,
          { appId, cluster: 'default', namespace: histNs },
          (d) => d.configurations?.seq === '1',
          'Rollback to Release #1 live on ConfigService',
        );
      },
    );

    await step(
      'P2 #7: InstancesTab Refresh updates latest release & Outdated Clients lists stale Release N IP',
      async () => {
        assert(
          portalApi(browser, `/openapi/v1/apps/${appId}/appnamespaces`, {
            method: 'POST',
            body: {
              appId,
              name: instNs,
              format: 'properties',
              isPublic: false,
              appendNamespacePrefix: false,
              comment: 'Instances refresh + outdated clients test',
              dataChangeCreatedBy: owner,
            },
          })?.ok,
          'Create instcheck namespace failed',
        );

        // Publish Release N (ver=1) and poll with client IP 10.77.1.1
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${instNs}/items`,
            {
              method: 'POST',
              body: { key: 'ver', value: '1', type: 0, comment: '', dataChangeCreatedBy: owner },
            },
          )?.ok,
          'Seed ver=1 failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${instNs}/releases`,
            {
              method: 'POST',
              body: { releaseTitle: 'inst-rel-1', releaseComment: '', releasedBy: owner },
            },
          )?.ok,
          'Publish inst-rel-1 failed',
        );
        const pollN = await pollConfigService(
          cfg.configServiceUrl,
          { appId, cluster: 'default', namespace: instNs, ip: '10.77.1.1' },
          (d) => d.configurations?.ver === '1',
          'Client 10.77.1.1 polls Release N',
        );
        assertEqual(pollN.configurations.ver, '1', 'Client 10.77.1.1 received ver=1');

        // Open InstancesTab -> Latest Release -> verify inst-rel-1 & 10.77.1.1
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=${instNs}`,
        );
        await browser.reload();
        await browser.waitForTestId(`namespace-item-${instNs}`, 15_000);
        await pollUntil(
          async () => {
            const selected = browser.eval(
              `document.querySelector(${JSON.stringify(testid(`namespace-item-${instNs}`))})?.getAttribute('aria-current') === 'true'`,
            );
            if (selected) return true;
            browser.clickTestId(`namespace-item-${instNs}`);
            return false;
          },
          { timeoutMs: 10_000, intervalMs: 250, label: `${instNs} namespace selected` },
        );
        await browser.waitForTestId('tab-instances', 15_000);
        browser.clickTestId('tab-instances');
        await browser.waitForTestId('instances-scope-latest', 15_000);
        browser.clickTestId('instances-scope-latest');
        await pollUntil(
          async () => {
            const text = browser.eval('document.body.innerText');
            if (text.includes('10.77.1.1') && text.includes('inst-rel-1')) return true;
            browser.eval(
              `document.querySelector('[data-testid="instances-refresh-btn"]')?.click()`,
            );
            return false;
          },
          {
            timeoutMs: 20_000,
            intervalMs: 1_200,
            label: 'Latest release shows 10.77.1.1 on inst-rel-1',
          },
        );

        // Publish Release N+1 (ver=2) via API and poll with a SECOND client IP 10.77.2.2
        const verKeyB64 = Buffer.from('ver', 'utf8').toString('base64url');
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${instNs}/encodedItems/${verKeyB64}?createIfNotExists=false`,
            {
              method: 'PUT',
              body: {
                key: 'ver',
                value: '2',
                type: 0,
                comment: '',
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Update ver=2 failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${instNs}/releases`,
            {
              method: 'POST',
              body: { releaseTitle: 'inst-rel-2', releaseComment: '', releasedBy: owner },
            },
          )?.ok,
          'Publish inst-rel-2 failed',
        );
        await pollConfigService(
          cfg.configServiceUrl,
          { appId, cluster: 'default', namespace: instNs, ip: '10.77.2.2' },
          (d) => d.configurations?.ver === '2',
          'Client 10.77.2.2 polls Release N+1',
        );

        // Click InstancesTab Refresh WITHOUT reloading page -> latest tag MUST update to inst-rel-2 + show 10.77.2.2
        await pollUntil(
          async () => {
            browser.eval(
              `document.querySelector('[data-testid="instances-refresh-btn"]')?.click()`,
            );
            await sleep(500);
            const tagText = browser.isVisible(testid('instances-latest-release-tag'))
              ? browser.getText(testid('instances-latest-release-tag'))
              : '';
            const bodyText = browser.eval('document.body.innerText');
            return tagText.includes('inst-rel-2') && bodyText.includes('10.77.2.2');
          },
          {
            timeoutMs: 20_000,
            intervalMs: 1_200,
            label: 'InstancesTab Refresh updates Latest Release to inst-rel-2 with 10.77.2.2',
          },
        );

        // Round-2 #5 (InstancesTab): verify Latest scope shows queried active release name (`inst-rel-2`)
        // and valid fetch time (from releaseDeliveryTime), while All scope never shows creation time as fetch time!
        await browser.waitForTestId('instance-release-name', 10_000);
        assert(
          browser.getText(testid('instance-release-name')).includes('inst-rel-2'),
          `Expected Latest scope instance-release-name to show inst-rel-2, got "${browser.getText(testid('instance-release-name'))}"`,
        );
        await browser.waitForTestId('instance-fetch-time', 10_000);
        assert(
          !/unknown|未知/i.test(browser.getText(testid('instance-fetch-time'))),
          `Expected Latest scope instance-fetch-time to show real delivery time, got "${browser.getText(testid('instance-fetch-time'))}"`,
        );

        browser.clickTestId('instances-scope-all');
        await browser.waitForBodyText('10.77.1.1', 15_000);
        const allScopeFetchTexts = browser.eval(`(() => {
          return Array.from(document.querySelectorAll('[data-testid="instance-fetch-time"]')).map((el) =>
            (el.textContent || '').trim(),
          );
        })()`);
        for (const t of allScopeFetchTexts ?? []) {
          assert(
            /unknown|未知|—|-/i.test(t),
            `All-scope instance-fetch-time must show Unknown when releaseDeliveryTime is absent (never dataChangeCreatedTime), got "${t}"`,
          );
        }

        // Switch to Outdated Releases view -> verify stale client 10.77.1.1 appears under outdated group
        browser.clickTestId('instances-scope-outdated');
        await browser.waitForTestId('instances-outdated-view', 15_000);
        await pollUntil(
          async () => {
            const text = browser.getText(testid('instances-outdated-view'));
            if (text.includes('10.77.1.1')) return true;
            browser.eval(
              `document.querySelector('[data-testid="instances-refresh-btn"]')?.click()`,
            );
            return false;
          },
          {
            timeoutMs: 20_000,
            intervalMs: 1_200,
            label: 'Outdated Clients view lists stale client 10.77.1.1 on inst-rel-1',
          },
        );
        assert(
          browser.getCount('[data-testid^="outdated-release-group-"]') >= 1,
          'Expected at least one outdated-release-group card',
        );
        browser.screenshot(
          '05-p2-instances-outdated-clients.png',
          'P2 #7 InstancesTab Outdated Releases view listing stale client 10.77.1.1',
        );
      },
    );

    await step(
      'nobodyiam Round-2 #1 & #5: Concurrent gray rule conflict guard + Gray Refresh live instances',
      async () => {
        // Create public namespace `r2gray` on appId and link into consumerAppId so ConfigService routes consumerAppId to gray!
        const r2PubShort = `r2g${cfg.runId}`;
        const r2NsRes = portalApi(browser, `/openapi/v1/apps/${appId}/appnamespaces`, {
          method: 'POST',
          body: {
            appId,
            name: r2PubShort,
            format: 'properties',
            isPublic: true,
            appendNamespacePrefix: true,
            comment: 'Round-2 #1 & #5 gray rules + instances test',
            dataChangeCreatedBy: owner,
          },
        });
        assert(
          r2NsRes?.ok && r2NsRes.data?.name,
          `Create r2gray failed: ${JSON.stringify(r2NsRes)}`,
        );
        const r2GrayNs = r2NsRes.data.name;

        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${encodeURIComponent(r2GrayNs)}/items`,
            {
              method: 'POST',
              body: {
                key: 'mode',
                value: 'master',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
              },
            },
          )?.ok,
          'Seed r2gray master item failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${encodeURIComponent(r2GrayNs)}/releases`,
            {
              method: 'POST',
              body: { releaseTitle: 'r2gray-m1', releaseComment: '', releasedBy: owner },
            },
          )?.ok,
          'Publish r2gray master failed',
        );
        assert(
          portalApi(browser, '/openapi/v1/namespaces', {
            method: 'POST',
            body: [
              {
                appId: consumerAppId,
                env: 'LOCAL',
                clusterName: 'default',
                appNamespaceName: r2GrayNs,
              },
            ],
          })?.ok,
          'Associate r2gray into consumerAppId failed',
        );

        // Create gray branch, seed mode=canary, gray publish, and seed initial rule for `appId` (acting as order-api)
        const brCreate = portalApi(
          browser,
          `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${encodeURIComponent(r2GrayNs)}/branches`,
          { method: 'POST', body: {} },
        );
        const r2Branch = brCreate?.data?.clusterName;
        assert(r2Branch, `Create r2gray branch failed: ${JSON.stringify(brCreate)}`);

        const modeKeyB64 = Buffer.from('mode', 'utf8').toString('base64url');
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/${encodeURIComponent(r2Branch)}/namespaces/${encodeURIComponent(r2GrayNs)}/encodedItems/${modeKeyB64}?createIfNotExists=true`,
            {
              method: 'PUT',
              body: {
                key: 'mode',
                value: 'canary',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Seed r2gray branch canary failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${encodeURIComponent(r2GrayNs)}/branches/${encodeURIComponent(r2Branch)}/releases`,
            {
              method: 'POST',
              body: { releaseTitle: 'r2gray-g1', releaseComment: '', releasedBy: owner },
            },
          )?.ok,
          'Publish r2gray branch failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${encodeURIComponent(r2GrayNs)}/branches/${encodeURIComponent(r2Branch)}/rules`,
            {
              method: 'PUT',
              body: {
                appId,
                clusterName: 'default',
                namespaceName: r2GrayNs,
                branchName: r2Branch,
                ruleItems: [
                  { clientAppId: appId, clientIpList: ['10.10.1.1'], clientLabelList: [] },
                ],
                dataChangeCreatedBy: owner,
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Seed initial gray rule failed',
        );

        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=${encodeURIComponent(r2GrayNs)}`,
        );
        await browser.reload();
        await browser.waitForTestId(`namespace-item-${r2GrayNs}`, 15_000);
        browser.clickTestId(`namespace-item-${r2GrayNs}`);
        await browser.waitForTestId('tab-grayscale', 15_000);
        browser.clickTestId('tab-grayscale');
        await browser.waitForTestId('gray-subtab-rules', 15_000);
        browser.clickTestId('gray-subtab-rules');
        await browser.waitForTestId(`edit-rule-${appId}`, 15_000);

        // Session A opens Edit modal for appId (order-api)
        browser.clickTestId(`edit-rule-${appId}`);
        await browser.waitForTestId('gray-rule-ips-input', 10_000);

        // Session B concurrently adds consumerAppId (payment-api, 10.20.2.2) rule while Session A's modal is open!
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/${encodeURIComponent(r2GrayNs)}/branches/${encodeURIComponent(r2Branch)}/rules`,
            {
              method: 'PUT',
              body: {
                appId,
                clusterName: 'default',
                namespaceName: r2GrayNs,
                branchName: r2Branch,
                ruleItems: [
                  { clientAppId: appId, clientIpList: ['10.10.1.1'], clientLabelList: [] },
                  { clientAppId: consumerAppId, clientIpList: ['10.20.2.2'], clientLabelList: [] },
                ],
                dataChangeCreatedBy: owner,
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Session B concurrent gray rule add failed',
        );

        // Session A edits appId IP to 10.10.1.9 and clicks Save -> conflict alert MUST abort stale overwrite!
        browser.fillTestId('gray-rule-ips-input', '10.10.1.9');
        browser.clickTestId('gray-rule-save-btn');
        await browser.waitForTestId('gray-rule-conflict-alert', 15_000);
        await closeTopModal(browser);

        // Live rules refreshed -> consumerAppId rule MUST be present! Re-open appId and save merged update cleanly.
        await browser.waitForTestId(`edit-rule-${consumerAppId}`, 15_000);
        browser.clickTestId(`edit-rule-${appId}`);
        await browser.waitForTestId('gray-rule-ips-input', 10_000);
        browser.fillTestId('gray-rule-ips-input', '10.10.1.9');
        browser.clickTestId('gray-rule-save-btn');
        await browser.waitModalClosed();

        // Verify ConfigService STILL serves mode=canary to consumerAppId (10.20.2.2) — Session B's rule was preserved!
        await pollConfigService(
          cfg.configServiceUrl,
          { appId: consumerAppId, cluster: 'default', namespace: r2GrayNs, ip: '10.20.2.2' },
          (d) => d.configurations?.mode === 'canary',
          'ConfigService serves canary to consumerAppId (10.20.2.2) after Session A conflict merge',
        );

        // Round-2 #5 (GrayscaleTab Instances): click Gray Instances tab + Refresh WITHOUT reloading page!
        browser.clickTestId('gray-subtab-instances');
        await browser.waitForTestId('gray-instances-refresh-btn', 15_000);
        await pollUntil(
          async () => {
            browser.clickTestId('gray-instances-refresh-btn');
            await sleep(500);
            const body = browser.eval('document.body.innerText');
            return body.includes('10.20.2.2');
          },
          {
            timeoutMs: 20_000,
            intervalMs: 1_200,
            label: 'Gray Instances Refresh populates 10.20.2.2 without page reload',
          },
        );
        await browser.waitForTestId('gray-instance-release-name', 10_000);
        assert(
          browser.getText(testid('gray-instance-release-name')).includes('r2gray-g1'),
          `Expected gray-instance-release-name to show r2gray-g1, got "${browser.getText(testid('gray-instance-release-name'))}"`,
        );
        await browser.waitForTestId('gray-instance-fetch-time', 10_000);
        assert(
          !/unknown|未知/i.test(browser.getText(testid('gray-instance-fetch-time'))),
          `Expected gray-instance-fetch-time to show real delivery time, got "${browser.getText(testid('gray-instance-fetch-time'))}"`,
        );
      },
    );

    await step(
      'nobodyiam Round-2 #2: Delayed /env-cluster-info blocks writes to default until new cluster resolves',
      async () => {
        const delayedCluster = 'r2delayed';
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=application`,
        );
        await browser.waitForTestId('create-cluster-btn', 15_000);

        // Delay GET /env-cluster-info by 2000ms after POST /clusters succeeds
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eDelayClusterCreated = false;
          window.__e2eDelayEnvFetchDone = false;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (method === 'POST' && url.includes('/clusters')) {
              const res = await window.__e2eOrigFetch(input, init);
              window.__e2eDelayClusterCreated = true;
              return res;
            }
            if (
              window.__e2eDelayClusterCreated &&
              !window.__e2eDelayEnvFetchDone &&
              method === 'GET' &&
              url.includes('/env-cluster-info')
            ) {
              await new Promise((resolve) => setTimeout(resolve, 2000));
              try {
                return await window.__e2eOrigFetch(input, init);
              } finally {
                window.__e2eDelayEnvFetchDone = true;
              }
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);

        try {
          browser.clickTestId('create-cluster-btn');
          await browser.waitForTestId('create-cluster-name-input', 10_000);
          browser.fillTestId('create-cluster-name-input', delayedCluster);
          await browser.clickModalPrimary();
          await browser.waitModalClosed();

          // While /env-cluster-info is delayed: workbench-target-resolving MUST appear and add-item-btn MUST NOT be actionable
          await browser.waitForTestId('workbench-target-resolving', 8_000);
          assertEqual(
            browser.isVisible(testid('add-item-btn')) && browser.isEnabled(testid('add-item-btn')),
            false,
            'add-item-btn must NOT be actionable while requested new cluster is still resolving',
          );

          // Wait for delayed /env-cluster-info to finish -> r2delayed selected -> add item via UI!
          await browser.waitForHidden(testid('workbench-target-resolving'), 15_000);
          await browser.waitForTestId(`cluster-item-${delayedCluster}`, 15_000);
          await pollUntil(
            async () =>
              browser.eval(
                `document.querySelector(${JSON.stringify(testid(`cluster-item-${delayedCluster}`))})?.getAttribute('aria-current') === 'true'`,
              ),
            { timeoutMs: 12_000, label: `${delayedCluster} active after topology resolved` },
          );

          await browser.waitForTestId('add-item-btn', 15_000);
          browser.clickTestId('add-item-btn');
          await browser.waitForTestId('item-key-input', 10_000);
          browser.fillTestId('item-key-input', 'delayed.target.key');
          browser.fillTestId('item-value-input', 'on-new-cluster');
          await browser.clickModalPrimary();
          await browser.waitModalClosed();

          // Verify item landed ONLY on r2delayed (default untouched!)
          const newClusterItems = portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/${delayedCluster}/namespaces/application/items?page=0&size=50`,
          );
          const defClusterItems = portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/application/items?page=0&size=50`,
          );
          assert(
            (newClusterItems?.data?.content ?? []).some(
              (i) => i.key === 'delayed.target.key' && i.value === 'on-new-cluster',
            ),
            'Expected delayed.target.key written to r2delayed cluster',
          );
          assert(
            !(defClusterItems?.data?.content ?? []).some((i) => i.key === 'delayed.target.key'),
            'default cluster must remain untouched by write intended for r2delayed',
          );
        } finally {
          browser.eval(`(() => {
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }
      },
    );

    await step(
      'nobodyiam Round-2 #3: Undo back to baseline + Refresh adopts User B server value with Save disabled',
      async () => {
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=routing.yaml`,
        );
        await browser.reload();
        await browser.waitForTestId('namespace-item-routing.yaml', 15_000);
        browser.clickTestId('namespace-item-routing.yaml');
        await browser.waitForTestId('tab-text', 15_000);
        browser.clickTestId('tab-text');
        await browser.waitForTestId('save-text-btn', 15_000);
        await pollUntil(
          async () =>
            browser.eval(`(() => {
              const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
              const active = editors.find((el) => el.getBoundingClientRect().height > 0);
              const lines = active ? active.querySelector('.view-lines') : null;
              return Boolean(lines && (lines.innerText || '').replace(/\\u00a0/g, ' ').includes('first: saved-line'));
            })()`),
          { timeoutMs: 15_000, label: 'routing.yaml loaded baseline first: saved-line' },
        );
        assertEqual(browser.isEnabled(testid('save-text-btn')), false, 'Save starts disabled');

        // Session A edits then undoes back to exact baseline ('first: saved-line\n') -> Save returns to disabled!
        await browser.setMonacoText(
          testid('monaco-source-editor'),
          'first: saved-line\ntemp: undo-me\n',
        );
        await pollUntil(async () => browser.isEnabled(testid('save-text-btn')), {
          timeoutMs: 8_000,
          label: 'Save enabled after edit',
        });
        await browser.setMonacoText(testid('monaco-source-editor'), 'first: saved-line\n');
        await pollUntil(async () => !browser.isEnabled(testid('save-text-btn')), {
          timeoutMs: 8_000,
          label: 'Save returns to disabled after Undo back to baseline',
        });

        // Session B saves new value via API
        const contentKeyB64 = Buffer.from('content', 'utf8').toString('base64url');
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/routing.yaml/encodedItems/${contentKeyB64}?createIfNotExists=true`,
            {
              method: 'PUT',
              body: {
                key: 'content',
                value: 'first: saved-line\nfromB: server-updated-v2\n',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Session B YAML update failed',
        );

        // Session A clicks Workbench Refresh -> editor MUST adopt User B's value and Save MUST stay disabled!
        browser.eval(`(() => {
          const pub = document.querySelector('[data-testid="publish-cta-btn"]');
          const bar = pub?.closest('.flex, .ant-space');
          const btns = Array.from((bar || document).querySelectorAll('button'));
          const refresh = btns.find((b) => /refresh|刷新/i.test(b.textContent || ''));
          if (refresh) refresh.click();
        })()`);
        await pollUntil(
          async () =>
            browser.eval(`(() => {
              const editors = Array.from(document.querySelectorAll('[data-testid="monaco-source-editor"]'));
              const active = editors.find((el) => el.getBoundingClientRect().height > 0);
              const lines = active ? active.querySelector('.view-lines') : null;
              return Boolean(lines && (lines.innerText || '').replace(/\\u00a0/g, ' ').includes('fromB: server-updated-v2'));
            })()`),
          { timeoutMs: 12_000, label: 'Session A editor adopted User B value after Refresh' },
        );
        assertEqual(
          browser.isEnabled(testid('save-text-btn')),
          false,
          'Save button must remain disabled after adopting User B value on Refresh',
        );
      },
    );

    await step(
      'nobodyiam Round-2 #4: Overlong 33-char namespace names stay untruncated, show error & send 0 POSTs; 32-char succeeds',
      async () => {
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=application`,
        );
        await browser.waitForTestId('create-namespace-btn', 15_000);
        browser.eval(`(() => {
          if (!window.__e2eOrigFetch) window.__e2eOrigFetch = window.fetch.bind(window);
          window.__e2eNsCreatePosts = 0;
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (method === 'POST' && url.includes('/appnamespaces')) {
              window.__e2eNsCreatePosts += 1;
            }
            return window.__e2eOrigFetch(input, init);
          };
        })()`);

        try {
          browser.clickTestId('create-namespace-btn');
          await browser.waitForTestId('create-ns-name-input', 10_000);

          // 1. Private properties: 33 chars -> full 33 chars preserved, 33/32 counter, 0 POSTs
          const over33 = 'a'.repeat(33);
          browser.fillTestId('create-ns-name-input', over33);
          assertEqual(
            browser.getValue(testid('create-ns-name-input')).length,
            33,
            '33-char namespace input must NOT be silently truncated to 32',
          );
          await pollUntil(
            async () => browser.getText(testid('create-ns-length-counter')).includes('33/32'),
            { timeoutMs: 5_000, label: '33/32 counter for private properties' },
          );
          await browser.clickModalPrimary();
          await sleep(250);
          assertEqual(
            browser.eval('window.__e2eNsCreatePosts'),
            0,
            '0 POSTs allowed for 33-char private properties name',
          );

          // 2. Private YAML: 28 + ".yaml"(5) = 33 chars -> blocked, 0 POSTs
          await browser.selectAntOption('.ant-modal-wrap .ant-select', /^yaml$/);
          browser.fillTestId('create-ns-name-input', '');
          browser.fillTestId('create-ns-name-input', 'y'.repeat(28));
          await pollUntil(
            async () => browser.getText(testid('create-ns-length-counter')).includes('33/32'),
            { timeoutMs: 5_000, label: '33/32 counter for 28-char .yaml' },
          );
          await browser.clickModalPrimary();
          await sleep(250);
          assertEqual(
            browser.eval('window.__e2eNsCreatePosts'),
            0,
            '0 POSTs allowed for 33-char resolved .yaml name',
          );

          // 3. Public with org prefix (TEST1.): 6 + 27 = 33 chars -> blocked, 0 POSTs
          await browser.selectAntOption('.ant-modal-wrap .ant-select', /^properties$/);
          browser.eval(`(() => {
            const radios = Array.from(document.querySelectorAll('.ant-modal-wrap .ant-radio-wrapper'));
            const pub = radios.find((r) => /public|公共/i.test(r.textContent || ''));
            if (pub) pub.click();
          })()`);
          browser.fillTestId('create-ns-name-input', '');
          browser.fillTestId('create-ns-name-input', 'p'.repeat(27));
          await pollUntil(
            async () => browser.getText(testid('create-ns-length-counter')).includes('33/32'),
            { timeoutMs: 5_000, label: '33/32 counter for public TEST1. + 27 chars' },
          );
          await browser.clickModalPrimary();
          await sleep(250);
          assertEqual(
            browser.eval('window.__e2eNsCreatePosts'),
            0,
            '0 POSTs allowed for 33-char public prefixed name',
          );

          // 4. Valid 32-char final name succeeds!
          browser.eval(`(() => {
            const radios = Array.from(document.querySelectorAll('.ant-modal-wrap .ant-radio-wrapper'));
            const priv = radios.find((r) => /private|私有/i.test(r.textContent || ''));
            if (priv) priv.click();
          })()`);
          const exact32 = `ns${cfg.runId}${'z'.repeat(32 - 2 - cfg.runId.length)}`;
          browser.fillTestId('create-ns-name-input', '');
          browser.fillTestId('create-ns-name-input', exact32);
          await pollUntil(
            async () => browser.getText(testid('create-ns-length-counter')).includes('32/32'),
            { timeoutMs: 5_000, label: '32/32 counter for exact 32-char name' },
          );
          await browser.clickModalPrimary();
          await browser.waitModalClosed();
          assertEqual(
            browser.eval('window.__e2eNsCreatePosts'),
            1,
            'Exactly 1 POST sent for valid 32-char namespace name',
          );
          await browser.waitForTestId(`namespace-item-${exact32}`, 15_000);
        } finally {
          browser.eval(`(() => {
            if (window.__e2eOrigFetch) {
              window.fetch = window.__e2eOrigFetch;
              delete window.__e2eOrigFetch;
            }
          })()`);
        }
      },
    );

    await step(
      'nobodyiam Round-2 #6: OpenAPI Consumer Assign after reload (on-demand token) & Revoke confirmation context',
      async () => {
        const r2Consumer = `r2cons-${cfg.runId}`;
        const orgsRes = portalApi(browser, '/openapi/v1/organizations');
        const org = orgsRes?.data?.[0];
        assert(org, 'Expected org for Round-2 consumer test');
        assert(
          portalApi(browser, '/openapi/v1/consumers', {
            method: 'POST',
            body: {
              appId: r2Consumer,
              name: 'Round-2 Reload Consumer',
              orgId: org.orgId,
              orgName: org.orgName,
              ownerName: owner,
              ownerEmail: `${owner}@apollo.dev`,
            },
          })?.ok,
          'Create Round-2 consumer failed',
        );

        // Reload OpenApiConsumersPage so consumer list loads with token=null, then Assign NamespaceRole from row!
        browser.open(`${cfg.portalBaseUrl}#/admin/open`);
        await browser.reload();
        await browser.waitForTestId('consumers-search-input', 15_000);
        browser.fillTestId('consumers-search-input', r2Consumer);
        await browser.waitForTestId(`consumer-assign-btn-${r2Consumer}`, 15_000);

        browser.clickTestId(`consumer-assign-btn-${r2Consumer}`);
        await browser.waitForTestId('assign-role-appid-input', 15_000);
        // Wait until on-demand fetchConsumerTokenByAppId populates the token input
        await pollUntil(
          async () => {
            const v = browser.eval(`(() => {
              const el = document.querySelector('[data-testid="assign-role-token-input"] input, input[data-testid="assign-role-token-input"]');
              return el ? el.value : '';
            })()`);
            return typeof v === 'string' && v.trim().length >= 16;
          },
          { timeoutMs: 12_000, label: 'on-demand consumer token populated after reload' },
        );
        browser.click('label:has([data-testid="assign-role-type-namespace"])');
        await pollUntil(
          async () =>
            browser.eval(
              `Boolean(document.querySelector('[data-testid="assign-role-type-namespace"]')?.checked)`,
            ),
          { timeoutMs: 8_000, intervalMs: 150, label: 'NamespaceRole radio selected' },
        );
        browser.fill(
          '[data-testid="assign-role-appid-input"] input, input[data-testid="assign-role-appid-input"]',
          appId,
        );
        await browser.waitForTestId('assign-role-namespace-input', 10_000);
        browser.fill(
          '[data-testid="assign-role-namespace-input"] input, input[data-testid="assign-role-namespace-input"]',
          'application',
        );
        await browser.clickModalPrimary();
        await browser.waitModalClosed();

        // Open Roles modal -> click Revoke -> assert Popconfirm shows consumer, target app, env, and namespace!
        browser.clickTestId(`consumer-roles-btn-${r2Consumer}`);
        await browser.waitForTestId('roles-modal-assign-btn', 15_000);
        const revokeBtnTestId = await pollUntil(
          async () =>
            browser.eval(`(() => {
              const btn = document.querySelector('[data-testid^="revoke-consumer-role-"]');
              return btn ? btn.getAttribute('data-testid') : null;
            })()`),
          { timeoutMs: 12_000, label: 'revoke-consumer-role button in roles modal' },
        );
        browser.clickTestId(revokeBtnTestId);
        await browser.waitForTestId('revoke-consumer-role-confirm-desc', 10_000);
        const revokeDesc = browser.getText(testid('revoke-consumer-role-confirm-desc'));
        assert(
          revokeDesc.includes(r2Consumer) &&
            revokeDesc.includes(appId) &&
            revokeDesc.includes('application') &&
            /all|local|所有|环境/i.test(revokeDesc),
          `Revoke Popconfirm must display consumer, app, env, and namespace, got "${revokeDesc}"`,
        );
        await browser.confirmPopconfirm();
        await browser.waitForHidden(testid(revokeBtnTestId), 15_000);
        await closeTopModal(browser);
      },
    );

    await step(
      'nobodyiam Round-2 #7: Global Search pageSize=10 paginates 25 matching items into 10, 10, 5',
      async () => {
        const searchPrefix = `r2srch.${cfg.runId}.`;
        const seeded = browser.eval(`(async () => {
          for (let i = 1; i <= 25; i += 1) {
            const key = ${JSON.stringify(searchPrefix)} + 'k' + String(i).padStart(2, '0');
            const keyB64 = btoa(key).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
            const r = await fetch(
              '/openapi/v1/envs/LOCAL/apps/' + encodeURIComponent(${JSON.stringify(appId)}) +
              '/clusters/default/namespaces/application/encodedItems/' + keyB64 + '?createIfNotExists=true',
              {
                method: 'PUT',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  key,
                  value: 'search-val-' + i,
                  type: 0,
                  comment: '',
                  dataChangeCreatedBy: ${JSON.stringify(owner)},
                  dataChangeLastModifiedBy: ${JSON.stringify(owner)},
                }),
              },
            );
            if (!r.ok) return { ok: false, i, status: r.status };
          }
          return { ok: true };
        })()`);
        assert(seeded?.ok, `Seeding 25 Global Search items failed: ${JSON.stringify(seeded)}`);

        browser.open(`${cfg.portalBaseUrl}#/search`);
        await browser.waitForTestId('global-search-key-input', 15_000);
        browser.fillTestId('global-search-key-input', searchPrefix);
        browser.clickTestId('global-search-submit-btn');
        await pollUntil(async () => browser.getText(testid('global-search-count')).includes('25'), {
          timeoutMs: 15_000,
          label: 'Global Search found 25 items',
        });

        // Switch pageSize dropdown to 10 / page -> assert 3 pages of 10, 10, 5!
        await browser.selectAntOption('.ant-pagination-options-size-changer', /\b10\b/, {
          closeAfter: true,
        });
        await pollUntil(async () => browser.getCount('tr.ant-table-row') === 10, {
          timeoutMs: 10_000,
          label: 'Global Search page 1 shows 10 rows',
        });
        await pollUntil(
          async () => {
            const active = browser.eval(
              `document.querySelector('.ant-pagination-item-active')?.textContent?.trim()`,
            );
            if (active === '2' && browser.getCount('tr.ant-table-row') === 10) return true;
            browser.eval(`(() => {
              const a = document.querySelector('.ant-pagination-item-2 a') || document.querySelector('.ant-pagination-next button');
              if (a) {
                a.scrollIntoView({ block: 'center' });
                a.click();
              }
            })()`);
            return false;
          },
          {
            timeoutMs: 10_000,
            intervalMs: 300,
            label: 'Global Search page 2 active and shows 10 rows',
          },
        );
        await pollUntil(
          async () => {
            const active = browser.eval(
              `document.querySelector('.ant-pagination-item-active')?.textContent?.trim()`,
            );
            if (active === '3' && browser.getCount('tr.ant-table-row') === 5) return true;
            browser.eval(`(() => {
              const a = document.querySelector('.ant-pagination-item-3 a') || document.querySelector('.ant-pagination-next button');
              if (a) {
                a.scrollIntoView({ block: 'center' });
                a.click();
              }
            })()`);
            return false;
          },
          {
            timeoutMs: 10_000,
            intervalMs: 300,
            label: 'Global Search page 3 active and shows 5 rows',
          },
        );
      },
    );

    await step(
      'P2 #4: Effective permissions for read-only, modify-only, and release-only users + Request Access guidance (0 403s)',
      async () => {
        const roUser = `ro${cfg.runId}`;
        const modUser = `mod${cfg.runId}`;
        const relUser = `rel${cfg.runId}`;
        const userPass = 'ApolloE2e!2026';

        // Create 3 local test users via OpenAPI
        for (const u of [roUser, modUser, relUser]) {
          const res = portalApi(browser, '/openapi/v1/users?isCreate=true', {
            method: 'POST',
            body: {
              username: u,
              userDisplayName: `E2E ${u}`,
              email: `${u}@apollo.dev`,
              password: userPass,
              enabled: 1,
            },
          });
          if (!res?.ok && /unsupported/i.test(res?.raw || '')) {
            // Non-DB auth profile (LDAP/OIDC): skip local-user creation gracefully
            return;
          }
          assert(res?.ok, `Create local user ${u} failed: ${JSON.stringify(res)}`);
        }

        // Grant ModifyNamespace ONLY to modUser, ReleaseNamespace ONLY to relUser on appId/application
        assert(
          portalApi(
            browser,
            `/openapi/v1/apps/${appId}/namespaces/application/roles/ModifyNamespace?userId=${encodeURIComponent(modUser)}&operator=${encodeURIComponent(owner)}`,
            { method: 'POST', body: {} },
          )?.ok,
          'Grant ModifyNamespace to modUser failed',
        );
        assert(
          portalApi(
            browser,
            `/openapi/v1/apps/${appId}/namespaces/application/roles/ReleaseNamespace?userId=${encodeURIComponent(relUser)}&operator=${encodeURIComponent(owner)}`,
            { method: 'POST', body: {} },
          )?.ok,
          'Grant ReleaseNamespace to relUser failed',
        );

        // Ensure there is an unpublished draft on application so Release-only user sees enabled Publish
        // while Modify-only user sees disabled Publish!
        const permKeyB64 = Buffer.from('perm.draft.key', 'utf8').toString('base64url');
        assert(
          portalApi(
            browser,
            `/openapi/v1/envs/LOCAL/apps/${appId}/clusters/default/namespaces/application/encodedItems/${permKeyB64}?createIfNotExists=true`,
            {
              method: 'PUT',
              body: {
                key: 'perm.draft.key',
                value: 'pending-release',
                type: 0,
                comment: '',
                dataChangeCreatedBy: owner,
                dataChangeLastModifiedBy: owner,
              },
            },
          )?.ok,
          'Seed draft item for permission check failed',
        );

        // Wait for PortalConfig's refresh cycle (if we toggled role.create-application.enabled=true in Step 1)
        // so the non-privileged local user `roUser` has hasCreateApplicationPermission === false
        if (createAppCfgToggled) {
          await pollUntil(
            async () => {
              const p = portalApi(
                browser,
                `/openapi/v1/system/roles/create-application?userId=${encodeURIComponent(roUser)}`,
              );
              return Boolean(p?.ok && p.data && p.data.hasCreateApplicationPermission === false);
            },
            {
              timeoutMs: 70_000,
              intervalMs: 1_500,
              label: 'PortalConfig refreshed role.create-application.enabled=true for roUser',
            },
          );
        }

        // 1. Read-Only user: neither Modify nor Release -> both disabled + Request Access banner + Create App disabled/hidden + 0 console errors
        await switchUserSession(browser, cfg.portalBaseUrl, roUser, userPass);
        currentSessionUser = roUser;

        // Compatibility #3: Non-privileged user sees Create App disabled on /apps and hidden in Command Palette (0 HTTP 403)
        if (createAppCfgToggled) {
          browser.open(`${cfg.portalBaseUrl}#/apps`);
          await browser.waitForTestId('create-app-btn', 15_000);
          await pollUntil(async () => !browser.isEnabled(testid('create-app-btn')), {
            timeoutMs: 10_000,
            label: 'create-app-btn disabled for unauthorized user',
          });

          await browser.waitForTestId('cmd-k-trigger', 10_000);
          browser.clickTestId('cmd-k-trigger');
          await browser.waitForTestId('command-palette', 10_000);
          assertEqual(
            browser.getCount(testid('palette-create-app-footer-btn')),
            0,
            'CommandPalette footer Create App button must be hidden for unauthorized user',
          );
          const hasCreateCmd = browser.eval(`(() => {
          const pal = document.querySelector('[data-testid="command-palette"]');
          return Boolean(pal && /create application|create app|创建应用/i.test(pal.innerText || ''));
        })()`);
          assertEqual(
            hasCreateCmd,
            false,
            'CommandPalette must NOT expose Create Application command for unauthorized user',
          );
          browser.eval(`(() => {
            const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap')).filter(
              (w) => window.getComputedStyle(w).display !== 'none',
            );
            const top = wraps[wraps.length - 1];
            if (top) {
              top.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
              top.click();
            }
          })()`);
          await browser.waitModalClosed();
          browser.assertZeroErrors('05-review-regressions (create-app permission guard)');
        }

        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=application`,
        );
        await browser.waitForTestId('request-access-banner', 15_000);
        await browser.waitForTestId('add-item-btn', 10_000);
        assertEqual(
          browser.isEnabled(testid('add-item-btn')),
          false,
          'Read-only: Add Config disabled',
        );
        assertEqual(
          browser.isEnabled(testid('publish-cta-btn')),
          false,
          'Read-only: Publish disabled',
        );
        assertEqual(
          browser.isEnabled(testid('create-cluster-btn')),
          false,
          'Read-only: Create Cluster disabled',
        );
        browser.screenshot(
          '05-p2-permissions-readonly.png',
          'P2 #4 Read-only user Workbench with disabled actions and Request Access banner',
        );
        browser.assertZeroErrors('05-review-regressions (read-only user)');

        // 2. Modify-Only user: Add Config enabled, Publish disabled, Request Access guidance visible, 0 console errors
        await switchUserSession(browser, cfg.portalBaseUrl, modUser, userPass);
        currentSessionUser = modUser;
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=application`,
        );
        await browser.waitForTestId('request-access-banner', 15_000);
        await pollUntil(async () => browser.isEnabled(testid('add-item-btn')), {
          timeoutMs: 10_000,
          label: 'Modify-only: Add Config enabled',
        });
        assertEqual(
          browser.isEnabled(testid('publish-cta-btn')),
          false,
          'Modify-only: Publish must be disabled',
        );
        browser.assertZeroErrors('05-review-regressions (modify-only user)');

        // 3. Release-Only user: Add Config disabled, Publish enabled (draft exists!), Request Access guidance visible, 0 errors
        await switchUserSession(browser, cfg.portalBaseUrl, relUser, userPass);
        currentSessionUser = relUser;
        browser.open(
          `${cfg.portalBaseUrl}#/apps/${appId}?env=LOCAL&cluster=default&namespace=application`,
        );
        await browser.waitForTestId('request-access-banner', 15_000);
        await browser.waitForTestId('add-item-btn', 10_000);
        assertEqual(
          browser.isEnabled(testid('add-item-btn')),
          false,
          'Release-only: Add Config must be disabled',
        );
        await pollUntil(async () => browser.isEnabled(testid('publish-cta-btn')), {
          timeoutMs: 10_000,
          label: 'Release-only: Publish enabled for pending drafts',
        });
        browser.assertZeroErrors('05-review-regressions (release-only user)');

        // Verify clean zero-error fetch check on ConfigService
        const healthPoll = await fetchConfigService(cfg.configServiceUrl, {
          appId,
          cluster: 'default',
          namespace: histNs,
        });
        assert(healthPoll.ok, 'Expected ConfigService healthy after permission checks');
      },
    );
  } finally {
    // Always restore role.create-application.enabled in PortalDB ServerConfig
    if (createAppCfgToggled) {
      try {
        if (currentSessionUser !== owner) {
          await switchUserSession(browser, cfg.portalBaseUrl, owner, cfg.password);
          currentSessionUser = owner;
        }
        if (prevCreateAppCfg) {
          portalApi(browser, '/openapi/v1/server/portal-db/config', {
            method: 'POST',
            body: {
              key: 'role.create-application.enabled',
              value: prevCreateAppCfg.value,
              comment: prevCreateAppCfg.comment ?? '',
            },
          });
        } else {
          portalApi(
            browser,
            '/openapi/v1/server/portal-db/config?key=role.create-application.enabled',
            { method: 'DELETE' },
          );
        }
      } catch {
        // Best-effort restore on error teardown
      }
    }
  }
}
