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
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_AGENT_BROWSER_BIN = fs.existsSync('/opt/homebrew/bin/agent-browser')
  ? '/opt/homebrew/bin/agent-browser'
  : 'agent-browser';

export const AGENT_BROWSER_BIN = process.env.AGENT_BROWSER_BIN || DEFAULT_AGENT_BROWSER_BIN;

export const DEFAULT_CONFIG = {
  portalBaseUrl: (process.env.PORTAL_BASE_URL || 'http://127.0.0.1:8070/v2/').replace(/\/+$/, '/'),
  configServiceUrl: (process.env.CONFIG_SERVICE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, ''),
  shotDir: process.env.E2E_SHOT_DIR ? path.resolve(process.env.E2E_SHOT_DIR) : '',
  username: process.env.PORTAL_USERNAME || 'apollo',
  password: process.env.PORTAL_PASSWORD || 'admin',
  ignoreHttpsErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
};

/**
 * Escapes a value for safe use inside a CSS attribute selector double-quoted string.
 * @param {string} val
 */
export function cssAttrEscape(val) {
  return String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Builds a CSS selector for a `data-testid` attribute.
 * @param {string} id
 */
export function testid(id) {
  return `[data-testid="${cssAttrEscape(id)}"]`;
}

/**
 * Assertion helper with clear failure diagnostics.
 * @param {unknown} condition
 * @param {string} message
 */
export function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

/**
 * Strict equality assertion helper.
 * @param {unknown} actual
 * @param {unknown} expected
 * @param {string} message
 */
export function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      `Assertion failed: ${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`,
    );
  }
}

/**
 * Sleep helper for short polling loops.
 * @param {number} ms
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Polls an async predicate until it succeeds or times out.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{ timeoutMs?: number, intervalMs?: number, label?: string }} [opts]
 * @returns {Promise<T>}
 */
export async function pollUntil(fn, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const intervalMs = opts.intervalMs ?? 400;
  const label = opts.label ?? 'condition';
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const res = await fn();
      if (res) {
        return res;
      }
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  const suffix = lastErr ? ` (last error: ${lastErr.message})` : '';
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}${suffix}`);
}

/**
 * Logs a structured sub-step with elapsed time.
 * @template T
 * @param {string} title
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function step(title, fn) {
  const start = Date.now();
  process.stdout.write(`  - ${title} ... `);
  try {
    const result = await fn();
    const elapsed = ((Date.now() - start) / 1000).toFixed(2);
    process.stdout.write(`OK (${elapsed}s)\n`);
    return result;
  } catch (err) {
    const elapsed = ((Date.now() - start) / 1000).toFixed(2);
    process.stdout.write(`FAIL (${elapsed}s)\n`);
    throw err;
  }
}

/**
 * Fetches live configuration directly from Apollo ConfigService (`/configs/...`).
 * Also acts as a real client poll that registers an instance IP in AdminService/ConfigService!
 *
 * @param {string} configServiceUrl
 * @param {{ appId: string, cluster?: string, namespace?: string, ip?: string, label?: string }} target
 */
export async function fetchConfigService(configServiceUrl, target) {
  const cluster = target.cluster || 'default';
  const namespace = target.namespace || 'application';
  const url = new URL(
    `${configServiceUrl}/configs/${encodeURIComponent(target.appId)}/${encodeURIComponent(cluster)}/${encodeURIComponent(namespace)}`,
  );
  if (target.ip) url.searchParams.set('ip', target.ip);
  if (target.label) url.searchParams.set('label', target.label);

  const res = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return { status: res.status, ok: false, data: null, raw: text, url: url.toString() };
  }
  const data = await res.json();
  return { status: res.status, ok: true, data, url: url.toString() };
}

/**
 * Polls ConfigService until the returned `configurations` satisfies `predicate`.
 * Handles Apollo ConfigService's short cache/notification refresh delay cleanly.
 *
 * @param {string} configServiceUrl
 * @param {{ appId: string, cluster?: string, namespace?: string, ip?: string, label?: string }} target
 * @param {(data: { configurations?: Record<string, string>, releaseKey?: string }) => boolean} predicate
 * @param {string} label
 * @param {number} [timeoutMs]
 */
export async function pollConfigService(
  configServiceUrl,
  target,
  predicate,
  label,
  timeoutMs = 20_000,
) {
  let lastPayload = null;
  return pollUntil(
    async () => {
      const resp = await fetchConfigService(configServiceUrl, target);
      lastPayload = resp;
      if (resp.ok && resp.data && predicate(resp.data)) {
        return resp.data;
      }
      return null;
    },
    {
      timeoutMs,
      intervalMs: 600,
      label: `${label} [last=${JSON.stringify(lastPayload?.data?.configurations ?? lastPayload?.status)}]`,
    },
  );
}

/**
 * Thin, deterministic Node wrapper around `/opt/homebrew/bin/agent-browser` (v0.37.1+).
 */
export class AgentBrowser {
  /**
   * @param {{ session: string, shotDir?: string, ignoreHttpsErrors?: boolean }} options
   */
  constructor(options) {
    this.session = options.session;
    this.shotDir = options.shotDir || '';
    this.ignoreHttpsErrors = Boolean(options.ignoreHttpsErrors);
    /** @type {Array<{ path: string, caption: string }>} */
    this.screenshots = [];
    this._closed = false;
  }

  /**
   * Executes an `agent-browser` CLI command and returns the parsed JSON `data` payload.
   * @param {string[]} args
   * @param {{ timeoutMs?: number, allowFailure?: boolean, rawText?: boolean }} [opts]
   */
  exec(args, opts = {}) {
    const cliArgs = ['--session', this.session];
    if (this.ignoreHttpsErrors) {
      cliArgs.push('--ignore-https-errors');
    }
    if (!opts.rawText) {
      cliArgs.push('--json');
    }
    cliArgs.push(...args);

    let stdout = '';
    try {
      stdout = execFileSync(AGENT_BROWSER_BIN, cliArgs, {
        encoding: 'utf8',
        timeout: opts.timeoutMs ?? 35_000,
        maxBuffer: 20 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      const stderr = err.stderr ? String(err.stderr).trim() : '';
      const out = err.stdout ? String(err.stdout).trim() : '';
      if (opts.allowFailure) {
        return { success: false, error: stderr || out || err.message, data: null };
      }
      throw new Error(
        `agent-browser ${args.slice(0, 3).join(' ')} failed: ${stderr || out || err.message}`,
      );
    }

    if (opts.rawText) {
      return stdout.trim();
    }

    const trimmed = stdout.trim();
    if (!trimmed) {
      return null;
    }

    // Parse last JSON line in case daemon startup printed an informational prefix line
    const lines = trimmed.split('\n').filter((l) => l.trim().startsWith('{'));
    const jsonText = lines.length > 0 ? lines[lines.length - 1] : trimmed;
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      if (opts.allowFailure) {
        return { success: false, error: `Non-JSON output: ${trimmed}`, data: null };
      }
      throw new Error(
        `agent-browser ${args.slice(0, 3).join(' ')} returned non-JSON: ${trimmed.slice(0, 300)}`,
      );
    }

    if (parsed.success === false) {
      if (opts.allowFailure) {
        return parsed;
      }
      throw new Error(
        `agent-browser ${args.slice(0, 3).join(' ')} error: ${parsed.error || JSON.stringify(parsed)}`,
      );
    }
    return parsed.data;
  }

  open(url) {
    return this.exec(['open', url], { timeoutMs: 45_000 });
  }

  async reload() {
    this.eval('window.__e2eReloadMarker = true');
    this.exec(['reload'], { timeoutMs: 30_000 });
    await pollUntil(async () => this.eval('!window.__e2eReloadMarker'), {
      timeoutMs: 15_000,
      intervalMs: 150,
      label: 'page reload committed',
    });
    this.exec(['wait', '--load', 'networkidle'], { timeoutMs: 20_000, allowFailure: true });
    await sleep(250);
  }

  setViewport(width = 1440, height = 900) {
    return this.exec(['set', 'viewport', String(width), String(height)]);
  }

  snapshot(interactiveOnly = true) {
    const args = ['snapshot'];
    if (interactiveOnly) args.push('-i');
    return this.exec(args);
  }

  getUrl() {
    const data = this.exec(['get', 'url']);
    return data?.url ?? '';
  }

  getTitle() {
    const data = this.exec(['get', 'title']);
    return data?.title ?? '';
  }

  getText(selector) {
    const data = this.exec(['get', 'text', selector]);
    return data?.text ?? '';
  }

  getValue(selector) {
    const data = this.exec(['get', 'value', selector]);
    return data?.value ?? '';
  }

  getAttr(selector, attr) {
    const data = this.exec(['get', 'attr', selector, attr]);
    return data?.value ?? data?.attr ?? null;
  }

  getCount(selector) {
    const data = this.exec(['get', 'count', selector]);
    return Number(data?.count ?? 0);
  }

  isVisible(selector) {
    const resp = this.exec(['is', 'visible', selector], { allowFailure: true });
    if (resp && resp.success === false) {
      const errMsg = String(resp.error || '');
      if (/element not found/i.test(errMsg)) {
        return false;
      }
      throw new Error(`agent-browser is visible ${selector} failed: ${errMsg}`);
    }
    return Boolean(resp?.visible);
  }

  isEnabled(selector) {
    const data = this.exec(['is', 'enabled', selector]);
    return Boolean(data?.enabled);
  }

  click(selector) {
    // Scroll target into view and arm a one-shot capture sentinel to detect silent CDP click drops
    this.eval(`(() => {
      window.__e2eClickLanded = false;
      const el = document.querySelector(${JSON.stringify(selector)});
      if (el) {
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        const handler = () => { window.__e2eClickLanded = true; };
        window.__e2eClickHandler = handler;
        document.addEventListener('click', handler, { capture: true, once: true });
      }
    })()`);
    const res = this.exec(['click', selector], { allowFailure: true });
    if (res && res.success === false) {
      const errMsg = String(res.error || '');
      if (errMsg.includes('ant-message')) {
        // Transient AntD toast briefly overlapped click point — dispatch direct DOM click
        this.eval(`(() => {
          if (window.__e2eClickHandler) {
            document.removeEventListener('click', window.__e2eClickHandler, { capture: true });
            window.__e2eClickHandler = null;
          }
          const el = document.querySelector(${JSON.stringify(selector)});
          if (el && typeof el.click === 'function') el.click();
        })()`);
        return res;
      }
      throw new Error(`agent-browser click ${selector} failed: ${errMsg}`);
    }
    const needsFallback = this.eval(`(() => {
      const armed = Boolean(window.__e2eClickHandler);
      if (window.__e2eClickHandler) {
        document.removeEventListener('click', window.__e2eClickHandler, { capture: true });
        window.__e2eClickHandler = null;
      }
      return armed && !window.__e2eClickLanded;
    })()`);
    if (needsFallback) {
      // Fallback if agent-browser returned success without dispatching a mouse click event
      this.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (el && typeof el.click === 'function') el.click();
      })()`);
    }
    return res;
  }

  clickTestId(id) {
    return this.click(testid(id));
  }

  fill(selector, value) {
    const str = String(value);
    if (str === '') {
      // Clear React controlled inputs/textareas reliably without risking Backspace back-navigation
      this.eval(`(() => {
        const root = document.querySelector(${JSON.stringify(selector)});
        if (!root) return false;
        const el =
          root.tagName === 'INPUT' || root.tagName === 'TEXTAREA'
            ? root
            : root.querySelector('input, textarea');
        if (!el) return false;
        const proto =
          el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, '');
        else el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      return null;
    }
    return this.exec(['fill', selector, str]);
  }

  fillTestId(id, value) {
    return this.fill(testid(id), value);
  }

  type(selector, value) {
    return this.exec(['type', selector, String(value)]);
  }

  focus(selector) {
    return this.exec(['focus', selector]);
  }

  press(key) {
    return this.exec(['press', key]);
  }

  keyboardInsertText(text) {
    return this.exec(['keyboard', 'inserttext', String(text)]);
  }

  hover(selector) {
    return this.exec(['hover', selector]);
  }

  check(selector) {
    return this.exec(['check', selector]);
  }

  uncheck(selector) {
    return this.exec(['uncheck', selector]);
  }

  upload(selector, filePaths) {
    const files = Array.isArray(filePaths) ? filePaths : [filePaths];
    return this.exec(['upload', selector, ...files]);
  }

  download(selector, destPath) {
    fs.mkdirSync(path.dirname(path.resolve(destPath)), { recursive: true });
    return this.exec(['download', selector, destPath], { timeoutMs: 30_000 });
  }

  wait(selectorOrMs) {
    return this.exec(['wait', String(selectorOrMs)], { timeoutMs: 30_000 });
  }

  waitText(text) {
    return this.exec(['wait', '--text', text], { timeoutMs: 30_000 });
  }

  waitUrl(pattern) {
    return this.exec(['wait', '--url', pattern], { timeoutMs: 30_000 });
  }

  waitLoad(state = 'networkidle') {
    return this.exec(['wait', '--load', state], { timeoutMs: 30_000 });
  }

  waitFn(expr, timeoutMs = 25_000) {
    return this.exec(['wait', '--fn', expr], { timeoutMs });
  }

  /**
   * Evaluates arbitrary JS safely via base64 (`eval -b`), returning `data.result`.
   * @param {string} jsExpression
   */
  eval(jsExpression) {
    const b64 = Buffer.from(jsExpression, 'utf8').toString('base64');
    const data = this.exec(['eval', '-b', b64]);
    return data?.result;
  }

  /**
   * Waits for a selector to appear and be visible in DOM.
   * @param {string} selector
   * @param {number} [timeoutMs]
   */
  async waitForVisible(selector, timeoutMs = 20_000) {
    await pollUntil(
      async () =>
        this.eval(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return false;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        })()`),
      { timeoutMs, intervalMs: 250, label: `visible selector ${selector}` },
    );
  }

  /**
   * Waits for a `data-testid` element to be visible.
   * @param {string} id
   * @param {number} [timeoutMs]
   */
  waitForTestId(id, timeoutMs = 20_000) {
    return this.waitForVisible(testid(id), timeoutMs);
  }

  /**
   * Waits for a selector to become hidden or detached.
   * @param {string} selector
   * @param {number} [timeoutMs]
   */
  async waitForHidden(selector, timeoutMs = 15_000) {
    await pollUntil(
      async () =>
        this.eval(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return true;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') return true;
          const rect = el.getBoundingClientRect();
          return rect.width === 0 || rect.height === 0;
        })()`),
      { timeoutMs, intervalMs: 250, label: `hidden selector ${selector}` },
    );
  }

  /**
   * Waits until `document.body.innerText` contains `substring`.
   * @param {string} substring
   * @param {number} [timeoutMs]
   */
  async waitForBodyText(substring, timeoutMs = 20_000) {
    await pollUntil(
      async () =>
        this.eval(
          `document.body && document.body.innerText.includes(${JSON.stringify(substring)})`,
        ),
      { timeoutMs, intervalMs: 300, label: `body text "${substring}"` },
    );
  }

  /**
   * Selects an option from an Ant Design 6 `<Select>` component reliably.
   * @param {string} selectSelector CSS selector for `.ant-select` (e.g. `testid('...')`)
   * @param {string | RegExp} matchText Substring or regex matching `.ant-select-item-option`
   * @param {{ searchText?: string, closeAfter?: boolean }} [opts]
   */
  async selectAntOption(selectSelector, matchText, opts = {}) {
    await this.waitForVisible(selectSelector);
    const patternStr = matchText instanceof RegExp ? matchText.source : null;
    const patternFlags = matchText instanceof RegExp ? matchText.flags : null;
    const literalStr = matchText instanceof RegExp ? null : String(matchText);

    const openAndSearch = async () => {
      await sleep(180);
      this.click(selectSelector);
      if (opts.searchText) {
        await sleep(150);
        const hasInput = this.eval(
          `Boolean(document.querySelector(${JSON.stringify(selectSelector)} + ' input'))`,
        );
        if (hasInput) {
          this.fill(`${selectSelector} input`, opts.searchText);
          // Allow debounced remote user/item search (e.g. 250ms debounce) to trigger before matching options
          await sleep(350);
        }
      }
    };

    const tagMatchingOption = () =>
      this.eval(`(() => {
        document.querySelectorAll('[data-e2e-ant-opt="1"]').forEach((n) => n.removeAttribute('data-e2e-ant-opt'));
        const dropdowns = Array.from(document.querySelectorAll('.ant-select-dropdown'))
          .filter((d) => !d.classList.contains('ant-select-dropdown-hidden') && d.getBoundingClientRect().height > 0);
        const dropdown = dropdowns[dropdowns.length - 1];
        if (!dropdown) return 'closed';
        if (dropdown.querySelector('.ant-spin-spinning, .ant-spin')) return 'loading';
        const options = Array.from(
          dropdown.querySelectorAll('.ant-select-item-option:not(.ant-select-item-option-disabled)'),
        );
        const regex = ${patternStr ? `new RegExp(${JSON.stringify(patternStr)}, ${JSON.stringify(patternFlags || '')})` : 'null'};
        const literal = ${JSON.stringify(literalStr)};
        const target = options.find((opt) => {
          const rect = opt.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;
          const text = (opt.textContent || '').trim();
          return regex ? regex.test(text) : text.includes(literal);
        });
        if (!target) return 'no-match';
        target.setAttribute('data-e2e-ant-opt', '1');
        target.scrollIntoView({ block: 'nearest' });
        return 'ok';
      })()`);

    const isSelectionCommitted = () =>
      Boolean(
        this.eval(`(() => {
          const sel = document.querySelector(${JSON.stringify(selectSelector)});
          if (!sel) return false;
          const regex = ${patternStr ? `new RegExp(${JSON.stringify(patternStr)}, ${JSON.stringify(patternFlags || '')})` : 'null'};
          const literal = ${JSON.stringify(literalStr)};
          const matches = (t) => (regex ? regex.test(t) : t.includes(literal));
          const valueNodes = Array.from(
            sel.querySelectorAll(
              '.ant-select-selection-item, .ant-select-content-has-value, .ant-select-selection-overflow-item',
            ),
          );
          if (valueNodes.some((n) => matches((n.textContent || '').trim()))) return true;
          const dropdowns = Array.from(document.querySelectorAll('.ant-select-dropdown'))
            .filter((d) => !d.classList.contains('ant-select-dropdown-hidden') && d.getBoundingClientRect().height > 0);
          const dd = dropdowns[dropdowns.length - 1];
          if (dd) {
            const selectedOpts = Array.from(dd.querySelectorAll('.ant-select-item-option-selected'));
            if (selectedOpts.some((o) => matches((o.textContent || '').trim()))) return true;
          }
          return false;
        })()`),
      );

    for (let selectRound = 0; selectRound < 2; selectRound += 1) {
      await openAndSearch();

      let attempts = 0;
      await pollUntil(
        async () => {
          attempts += 1;
          const found = tagMatchingOption();
          if (found === 'ok') return true;
          if (found === 'closed' && attempts % 3 === 0) {
            // Re-trigger open via mousedown + click on AntD 6 Select trigger if modal animation swallowed 1st click
            this.eval(`(() => {
              const sel = document.querySelector(${JSON.stringify(selectSelector)});
              if (!sel) return;
              const target = sel.querySelector('input, .ant-select-content') || sel;
              target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
              target.click();
            })()`);
            if (opts.searchText) {
              await sleep(120);
              const hasInput = this.eval(
                `Boolean(document.querySelector(${JSON.stringify(selectSelector)} + ' input'))`,
              );
              if (hasInput) {
                this.fill(`${selectSelector} input`, opts.searchText);
              }
            }
          }
          return false;
        },
        { timeoutMs: 12_000, intervalMs: 250, label: `AntD option ${String(matchText)}` },
      );

      // Let AntD Select dropdown slide animation settle, then re-tag in case async search re-rendered options
      await sleep(180);
      tagMatchingOption();
      try {
        this.click('[data-e2e-ant-opt="1"]');
      } catch {
        this.eval(`(() => {
          const dropdowns = Array.from(document.querySelectorAll('.ant-select-dropdown'))
            .filter((d) => !d.classList.contains('ant-select-dropdown-hidden') && d.getBoundingClientRect().height > 0);
          const dropdown = dropdowns[dropdowns.length - 1];
          if (!dropdown) return;
          const regex = ${patternStr ? `new RegExp(${JSON.stringify(patternStr)}, ${JSON.stringify(patternFlags || '')})` : 'null'};
          const literal = ${JSON.stringify(literalStr)};
          const opt =
            document.querySelector('[data-e2e-ant-opt="1"]') ||
            Array.from(dropdown.querySelectorAll('.ant-select-item-option:not(.ant-select-item-option-disabled)')).find(
              (o) => {
                const t = (o.textContent || '').trim();
                return regex ? regex.test(t) : t.includes(literal);
              },
            );
          if (opt) {
            opt.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
            opt.click();
          }
        })()`);
      }
      this.eval(
        `document.querySelectorAll('[data-e2e-ant-opt="1"]').forEach((n) => n.removeAttribute('data-e2e-ant-opt'))`,
      );

      const committed = await pollUntil(async () => isSelectionCommitted(), {
        timeoutMs: 2_500,
        intervalMs: 150,
        label: `AntD selection committed (${String(matchText)})`,
      })
        .then(() => true)
        .catch(() => false);
      if (committed) break;
    }

    if (opts.closeAfter) {
      this.press('Escape');
      this.eval(`(() => {
        if (document.activeElement && typeof document.activeElement.blur === 'function') {
          document.activeElement.blur();
        }
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        document.body.click();
      })()`);
      await pollUntil(
        async () =>
          this.eval(`(() => {
            const open = Array.from(document.querySelectorAll('.ant-select-dropdown'))
              .filter((d) => !d.classList.contains('ant-select-dropdown-hidden') && d.getBoundingClientRect().height > 0);
            return open.length === 0;
          })()`),
        { timeoutMs: 4_000, intervalMs: 120, label: 'AntD Select dropdown closed' },
      ).catch(() => {});
    }
  }

  /**
   * Clicks the primary confirm button of the currently visible topmost AntD Modal.
   */
  async clickModalPrimary() {
    await pollUntil(
      async () =>
        this.eval(`(() => {
          document.querySelectorAll('[data-e2e-modal-ok="1"]').forEach((n) => n.removeAttribute('data-e2e-modal-ok'));
          const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap'))
            .filter((w) => window.getComputedStyle(w).display !== 'none');
          const topWrap = wraps[wraps.length - 1];
          if (!topWrap) return false;
          const btn = topWrap.querySelector('.ant-modal-footer button.ant-btn-primary:not([disabled])');
          if (!btn) return false;
          btn.setAttribute('data-e2e-modal-ok', '1');
          return true;
        })()`),
      { timeoutMs: 12_000, intervalMs: 200, label: 'visible AntD modal primary button' },
    );
    // Dismiss any open AutoComplete/Select dropdown inside the modal before clicking OK
    this.eval(`(() => {
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    })()`);
    try {
      this.click('[data-e2e-modal-ok="1"]');
    } catch {
      this.eval(`(() => {
        const btn = document.querySelector('[data-e2e-modal-ok="1"]');
        if (btn) btn.click();
      })()`);
    }
  }

  /**
   * Waits until no AntD Modal is open.
   */
  async waitModalClosed(timeoutMs = 15_000) {
    await pollUntil(
      async () =>
        this.eval(`(() => {
          const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap'))
            .filter((w) => window.getComputedStyle(w).display !== 'none' && w.getBoundingClientRect().height > 0);
          return wraps.length === 0;
        })()`),
      { timeoutMs, intervalMs: 250, label: 'AntD modal closed' },
    );
  }

  /**
   * Confirms the currently visible AntD Popconfirm.
   */
  async confirmPopconfirm() {
    await pollUntil(
      async () =>
        this.eval(`(() => {
          document.querySelectorAll('[data-e2e-pop-ok="1"]').forEach((n) => n.removeAttribute('data-e2e-pop-ok'));
          const pops = Array.from(document.querySelectorAll('.ant-popconfirm'))
            .filter((p) => !p.classList.contains('ant-popover-hidden') && p.getBoundingClientRect().height > 0);
          const topPop = pops[pops.length - 1];
          if (!topPop) return false;
          const btn = topPop.querySelector('.ant-popconfirm-buttons button.ant-btn-primary, .ant-popconfirm-buttons button:last-child');
          if (!btn) return false;
          btn.setAttribute('data-e2e-pop-ok', '1');
          return true;
        })()`),
      { timeoutMs: 10_000, intervalMs: 200, label: 'visible AntD Popconfirm OK button' },
    );
    // Let AntD Popconfirm zoom-in animation settle before clicking
    await sleep(250);
    try {
      this.click('[data-e2e-pop-ok="1"]');
    } catch {
      this.eval(`(() => {
        const btn = document.querySelector('[data-e2e-pop-ok="1"]');
        if (btn) btn.click();
      })()`);
    }
  }

  /**
   * Clicks a visible button matching text inside a container (default `document`).
   * @param {string} text
   * @param {string} [containerSel]
   */
  async clickButtonByText(text, containerSel = 'body') {
    await pollUntil(
      async () =>
        this.eval(`(() => {
          document.querySelectorAll('[data-e2e-btn-txt="1"]').forEach((n) => n.removeAttribute('data-e2e-btn-txt'));
          const root = document.querySelector(${JSON.stringify(containerSel)}) || document.body;
          const btns = Array.from(root.querySelectorAll('button')).filter((b) => {
            if (b.disabled) return false;
            const rect = b.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && (b.textContent || '').trim().includes(${JSON.stringify(text)});
          });
          const target = btns[btns.length - 1];
          if (!target) return false;
          target.setAttribute('data-e2e-btn-txt', '1');
          return true;
        })()`),
      { timeoutMs: 10_000, intervalMs: 200, label: `button containing "${text}"` },
    );
    this.click('[data-e2e-btn-txt="1"]');
  }

  /**
   * Replaces text inside a Monaco CodeEditor container reliably.
   * @param {string} containerSelector
   * @param {string} text
   */
  async setMonacoText(containerSelector, text) {
    await this.waitForVisible(`${containerSelector} .monaco-editor .view-lines`);
    this.click(`${containerSelector} .monaco-editor .view-lines`);
    this.focus(`${containerSelector} .monaco-editor textarea.inputarea`);
    await sleep(100);
    // Dispatch real KeyboardEvents with explicit keyCode (65=KeyA, 8=Backspace) that Monaco's
    // StandardKeyboardEvent listens for across both macOS (metaKey) and Linux (ctrlKey).
    this.eval(`(() => {
      const ta = document.querySelector(${JSON.stringify(`${containerSelector} .monaco-editor textarea.inputarea`)});
      if (!ta) return;
      ta.focus();
      const isMac = /mac/i.test(navigator.platform || navigator.userAgent || '');
      ta.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'a',
        code: 'KeyA',
        keyCode: 65,
        which: 65,
        metaKey: isMac,
        ctrlKey: !isMac,
        bubbles: true,
        cancelable: true,
      }));
      ta.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Backspace',
        code: 'Backspace',
        keyCode: 8,
        which: 8,
        bubbles: true,
        cancelable: true,
      }));
    })()`);
    await sleep(100);
    if (String(text).length > 0) {
      this.keyboardInsertText(text);
    }
    await sleep(200);
  }

  /**
   * Captures a 1440x900 full-window screenshot if `E2E_SHOT_DIR` is configured.
   * @param {string} filename
   * @param {string} [caption]
   */
  screenshot(filename, caption = '') {
    if (!this.shotDir) return null;
    fs.mkdirSync(this.shotDir, { recursive: true });
    const fullPath = path.join(this.shotDir, filename);
    this.exec(['screenshot', fullPath]);
    this.screenshots.push({ path: fullPath, caption: caption || filename });
    console.log(`  Screenshot: ${fullPath} | ${caption || filename}`);
    return fullPath;
  }

  /**
   * Clears both console and page error buffers.
   */
  clearLogs() {
    this.exec(['console', '--clear'], { allowFailure: true });
    this.exec(['errors', '--clear'], { allowFailure: true });
  }

  /**
   * Returns console messages of type `error`.
   */
  getConsoleErrors() {
    const data = this.exec(['console'], { allowFailure: true });
    const messages = data?.messages ?? data?.data?.messages ?? [];
    return messages.filter((m) => m.type === 'error');
  }

  /**
   * Returns uncaught page errors.
   */
  getPageErrors() {
    const data = this.exec(['errors'], { allowFailure: true });
    return data?.errors ?? data?.data?.errors ?? [];
  }

  /**
   * Asserts 0 console errors and 0 uncaught page errors.
   * @param {string} suiteName
   */
  assertZeroErrors(suiteName) {
    const consoleErrors = this.getConsoleErrors();
    const pageErrors = this.getPageErrors();
    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      const details = [
        consoleErrors.length > 0
          ? `Console errors (${consoleErrors.length}):\n${consoleErrors.map((e) => `  - ${e.text}`).join('\n')}`
          : '',
        pageErrors.length > 0
          ? `Page errors (${pageErrors.length}):\n${pageErrors.map((e) => `  - ${typeof e === 'string' ? e : JSON.stringify(e)}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
      throw new Error(`[${suiteName}] Expected 0 runtime errors:\n${details}`);
    }
  }

  /**
   * Closes the browser session cleanly (never throws).
   */
  close() {
    if (this._closed) return;
    this._closed = true;
    try {
      execFileSync(AGENT_BROWSER_BIN, ['--session', this.session, 'close'], {
        encoding: 'utf8',
        timeout: 10_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      // Ignore cleanup errors if daemon already exited
    }
  }
}

/**
 * Reusable sign-in flow for authenticated suites (`02`, `03`, `04`).
 * @param {AgentBrowser} browser
 * @param {{ portalBaseUrl: string, username: string, password: string }} cfg
 */
export async function signInPortal(browser, cfg) {
  browser.open(cfg.portalBaseUrl);
  await pollUntil(
    async () => {
      const url = browser.getUrl();
      return url.includes('/v2/signin') || url.includes('#/apps') || url.includes('/apps');
    },
    { timeoutMs: 20_000, label: 'redirect to /v2/signin or /apps' },
  );

  if (browser.getUrl().includes('/signin')) {
    await browser.waitForTestId('login-submit-btn');
    await pollUntil(async () => browser.isEnabled(testid('login-submit-btn')), {
      timeoutMs: 10_000,
      label: 'login submit button enabled (CSRF loaded)',
    });
    browser.fill('input[name="username"]', cfg.username);
    browser.fill('input[name="password"]', cfg.password);
    browser.clickTestId('login-submit-btn');
  }

  await browser.waitForTestId('user-menu', 25_000);
  // Clear any expected pre-auth 401 probe before suite runtime assertions
  browser.clearLogs();
}

/**
 * Creates a fresh isolated Apollo application via the Create App modal on `/#/apps`.
 * @param {AgentBrowser} browser
 * @param {string} portalBaseUrl
 * @param {{ appId: string, name: string }} app
 */
export async function createAppViaUi(browser, portalBaseUrl, app) {
  browser.open(`${portalBaseUrl}#/apps`);
  await browser.waitForTestId('create-app-btn');
  await sleep(200);
  browser.clickTestId('create-app-btn');
  await browser.waitForVisible('.ant-modal-wrap input[id="appId"]');
  // Wait for async /openapi/v1/organizations to resolve and auto-populate orgId & ownerName selects (AntD 6)
  await pollUntil(
    async () =>
      browser.eval(`(() => {
        const items = Array.from(
          document.querySelectorAll('.ant-modal-wrap .ant-select-content-has-value, .ant-modal-wrap .ant-select-selection-item'),
        );
        return items.length >= 2 && items.every((el) => (el.textContent || '').trim().length > 0);
      })()`),
    { timeoutMs: 15_000, intervalMs: 200, label: 'CreateAppModal org & owner auto-populated' },
  );
  await sleep(150);
  browser.fill('.ant-modal-wrap input[id="appId"]', app.appId);
  browser.fill('.ant-modal-wrap input[id="name"]', app.name);
  await browser.clickModalPrimary();
  await browser.waitModalClosed();
  await pollUntil(async () => browser.getUrl().includes(`/apps/${app.appId}`), {
    timeoutMs: 20_000,
    label: `workbench navigation to /apps/${app.appId}`,
  });
  await browser.waitForTestId('cluster-list');
}

/**
 * Wraps a suite execution with isolated session creation, 1440x900 viewport,
 * zero-error assertion, failure screenshot capture, and guaranteed `close()`.
 *
 * @param {string} suiteName
 * @param {typeof DEFAULT_CONFIG & { runId: string }} cfg
 * @param {(browser: AgentBrowser, cfg: typeof DEFAULT_CONFIG & { runId: string }) => Promise<void>} fn
 */
export async function runSuite(suiteName, cfg, fn) {
  const session = `apollo-e2e-${suiteName.replace(/[^a-z0-9]/gi, '-')}-${process.pid}-${Date.now().toString(36).slice(-4)}`;
  const browser = new AgentBrowser({
    session,
    shotDir: cfg.shotDir,
    ignoreHttpsErrors: cfg.ignoreHttpsErrors,
  });

  const startedAt = Date.now();
  console.log(`\n=== Suite: ${suiteName} (session: ${session}) ===`);
  try {
    browser.open('about:blank');
    browser.setViewport(1440, 900);
    await fn(browser, cfg);
    await step('Assert 0 console & page errors', async () => {
      browser.assertZeroErrors(suiteName);
    });
    const secs = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(`PASS: ${suiteName} (${secs}s)`);
    return {
      suiteName,
      passed: true,
      durationMs: Date.now() - startedAt,
      screenshots: browser.screenshots,
    };
  } catch (err) {
    if (cfg.shotDir) {
      try {
        browser.screenshot(`FAIL-${suiteName}.png`, `Failure state for ${suiteName}`);
      } catch {
        // Ignore failure screenshot errors
      }
    }
    const secs = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.error(`FAIL: ${suiteName} (${secs}s) -> ${err.message}`);
    throw err;
  } finally {
    browser.close();
  }
}
