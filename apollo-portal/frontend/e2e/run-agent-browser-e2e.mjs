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
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENT_BROWSER_BIN, DEFAULT_CONFIG, runSuite } from './helpers.mjs';
import { runAuthThemeSuite } from './suites/01-auth-theme.mjs';
import { runWorkbenchCoreSuite } from './suites/02-workbench-core.mjs';
import { runPhase2SubpagesSuite } from './suites/03-phase2-subpages.mjs';
import { runPhase3GovernanceSuite } from './suites/04-phase3-governance.mjs';
import { runReviewRegressionsSuite } from './suites/05-review-regressions.mjs';

const ALL_SUITES = [
  { id: '01-auth-theme', aliases: ['01', 'auth', 'theme'], fn: runAuthThemeSuite },
  { id: '02-workbench-core', aliases: ['02', 'workbench', 'core'], fn: runWorkbenchCoreSuite },
  { id: '03-phase2-subpages', aliases: ['03', 'phase2', 'subpages'], fn: runPhase2SubpagesSuite },
  {
    id: '04-phase3-governance',
    aliases: ['04', 'phase3', 'governance'],
    fn: runPhase3GovernanceSuite,
  },
  {
    id: '05-review-regressions',
    aliases: ['05', 'review', 'regressions'],
    fn: runReviewRegressionsSuite,
  },
];

function selectSuites(spec) {
  const normalized = (spec || 'all').trim().toLowerCase();
  if (!normalized || normalized === 'all') {
    return ALL_SUITES;
  }
  const tokens = normalized
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    const valid = ALL_SUITES.map((s) => s.id).join(', ');
    throw new Error(
      `Invalid E2E_SUITES "${spec}": no suites selected. Valid suites: all, ${valid}`,
    );
  }

  const selected = [];
  for (const token of tokens) {
    const match = ALL_SUITES.find(
      (s) => s.id === token || s.id.startsWith(token) || s.aliases.includes(token),
    );
    if (!match) {
      const valid = ALL_SUITES.map((s) => s.id).join(', ');
      throw new Error(`Unknown E2E_SUITES entry "${token}". Valid suites: all, ${valid}`);
    }
    if (!selected.includes(match)) {
      selected.push(match);
    }
  }
  return selected;
}

async function main() {
  const runId = (process.env.E2E_RUN_ID || Date.now().toString(36).slice(-5))
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();

  const cfg = {
    ...DEFAULT_CONFIG,
    runId,
  };

  const suites = selectSuites(process.env.E2E_SUITES || 'all');
  const parallel = process.env.E2E_PARALLEL === '1';

  console.log('Apollo Modern Portal UI — agent-browser E2E Runner');
  console.log(`  agent-browser : ${AGENT_BROWSER_BIN}`);
  console.log(`  PORTAL_BASE   : ${cfg.portalBaseUrl}`);
  console.log(`  CONFIG_SVC    : ${cfg.configServiceUrl}`);
  console.log(`  E2E_SHOT_DIR  : ${cfg.shotDir || '(disabled)'}`);
  console.log(`  E2E_SUITES    : ${suites.map((s) => s.id).join(', ')}`);
  console.log(`  E2E_PARALLEL  : ${parallel ? 'true' : 'false'}`);
  console.log(`  RUN_ID        : ${cfg.runId}`);

  const results = [];
  const startedAt = Date.now();
  let failedCount = 0;

  const execOne = async (suite) => {
    try {
      return await runSuite(suite.id, cfg, suite.fn);
    } catch (err) {
      failedCount += 1;
      return {
        suiteName: suite.id,
        passed: false,
        durationMs: 0,
        error: err.message,
        screenshots: [],
      };
    }
  };

  if (parallel && suites.length > 1) {
    const scriptPath = fileURLToPath(import.meta.url);
    const settled = await Promise.all(
      suites.map(
        (suite) =>
          new Promise((resolve) => {
            const suiteStart = Date.now();
            const child = spawn(process.execPath, [scriptPath], {
              env: {
                ...process.env,
                E2E_SUITES: suite.id,
                E2E_PARALLEL: '0',
                E2E_RUN_ID: cfg.runId,
              },
              stdio: 'inherit',
            });
            child.on('exit', (code) => {
              const passed = code === 0;
              if (!passed) failedCount += 1;
              resolve({
                suiteName: suite.id,
                passed,
                durationMs: Date.now() - suiteStart,
                error: passed ? '' : `Exited with code ${code}`,
                screenshots: [],
              });
            });
          }),
      ),
    );
    results.push(...settled);
  } else {
    for (const suite of suites) {
      results.push(await execOne(suite));
    }
  }

  const totalSecs = ((Date.now() - startedAt) / 1000).toFixed(2);
  console.log('\n============================================================');
  console.log(`E2E Summary (${totalSecs}s total):`);
  for (const r of results) {
    const status = r.passed ? 'PASS' : 'FAIL';
    const dur = r.durationMs ? `${(r.durationMs / 1000).toFixed(2)}s` : '-';
    console.log(`  [${status}] ${r.suiteName} (${dur})${r.error ? ` — ${r.error}` : ''}`);
  }
  const totalShots = results.reduce((acc, r) => acc + r.screenshots.length, 0);
  if (cfg.shotDir) {
    console.log(`  Screenshots saved: ${totalShots} in ${cfg.shotDir}`);
  }
  console.log('============================================================');

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
