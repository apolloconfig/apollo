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

  await step('Sign in & seed isolated regression apps/clusters via Portal OpenAPI', async () => {
    await signInPortal(browser, cfg);

    // Fetch first org dynamically so setup works across any PortalDB seed
    const orgsRes = portalApi(browser, '/openapi/v1/organizations');
    assert(orgsRes?.ok && Array.isArray(orgsRes.data) && orgsRes.data.length > 0, 'Expected orgs');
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

      await browser.waitForTestId('permissions-namespace-select', 15_000);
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

      // Rollback to Release #1 and verify ConfigService returns seq === '1'
      browser.clickTestId(rel01Btns.rollbackTestId);
      await browser.waitForVisible('.ant-modal-wrap .monaco-diff-editor', 15_000);
      await browser.clickModalPrimary();
      await browser.waitModalClosed();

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
      browser.clickTestId(`namespace-item-${instNs}`);
      await browser.waitForTestId('tab-instances', 15_000);
      browser.clickTestId('tab-instances');
      await browser.waitForTestId('instances-scope-latest', 15_000);
      browser.clickTestId('instances-scope-latest');
      await pollUntil(
        async () => {
          const text = browser.eval('document.body.innerText');
          if (text.includes('10.77.1.1') && text.includes('inst-rel-1')) return true;
          browser.eval(`document.querySelector('[data-testid="instances-refresh-btn"]')?.click()`);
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
          browser.eval(`document.querySelector('[data-testid="instances-refresh-btn"]')?.click()`);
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

      // Switch to Outdated Releases view -> verify stale client 10.77.1.1 appears under outdated group
      browser.clickTestId('instances-scope-outdated');
      await browser.waitForTestId('instances-outdated-view', 15_000);
      await pollUntil(
        async () => {
          const text = browser.getText(testid('instances-outdated-view'));
          if (text.includes('10.77.1.1')) return true;
          browser.eval(`document.querySelector('[data-testid="instances-refresh-btn"]')?.click()`);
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

      // 1. Read-Only user: neither Modify nor Release -> both disabled + Request Access banner + 0 console errors
      await switchUserSession(browser, cfg.portalBaseUrl, roUser, userPass);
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
}
