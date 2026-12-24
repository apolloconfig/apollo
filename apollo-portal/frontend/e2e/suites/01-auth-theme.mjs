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
import { assert, assertEqual, pollUntil, sleep, step, testid } from '../helpers.mjs';

/**
 * Reads computed style and geometry of the `<ApolloLogo />` SVG element.
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {string} scopeSelector
 */
function inspectApolloLogo(browser, scopeSelector) {
  return browser.eval(`(() => {
    const scope = document.querySelector(${JSON.stringify(scopeSelector)});
    if (!scope) return null;
    const svg = scope.querySelector('[data-testid="apollo-logo"] svg, svg[data-testid="apollo-logo"], svg');
    if (!svg) return { hasSvg: false };
    const rect = svg.getBoundingClientRect();
    const style = window.getComputedStyle(svg);
    const ringFill = (name) => {
      const g = svg.querySelector('[data-apollo-ring="' + name + '"]');
      if (!g) return null;
      return {
        attr: g.getAttribute('fill'),
        computed: window.getComputedStyle(g).fill,
      };
    };
    return {
      hasSvg: true,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      color: style.color,
      fill: style.fill,
      primaryRing: ringFill('primary'),
      secondaryRing: ringFill('secondary'),
      accentRing: ringFill('accent'),
    };
  })()`);
}

/**
 * Ensures the Theme & Color Popover is open and visible before clicking an option inside it.
 * @param {import('../helpers.mjs').AgentBrowser} browser
 */
async function ensureThemePopoverOpen(browser) {
  const isOpen = () =>
    browser.eval(`(() => {
      const el = document.querySelector('[data-testid="custom-color-picker"]');
      if (!el) return false;
      const pop = el.closest('.ant-popover');
      if (pop && pop.classList.contains('ant-popover-hidden')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 10 && r.height > 10;
    })()`);

  if (!isOpen()) {
    browser.clickTestId('theme-switcher');
    await pollUntil(async () => isOpen(), {
      timeoutMs: 8_000,
      intervalMs: 150,
      label: 'Theme Popover opened',
    });
    await sleep(300);
  }
}

/**
 * Suite 01: Auth lifecycle (`/v2/signin`), `<ApolloLogo />` SVG mode-following,
 * click-to-select Language & Theme/Color Popover persistence, Logout, and untouched legacy `/signin`.
 *
 * @param {import('../helpers.mjs').AgentBrowser} browser
 * @param {import('../helpers.mjs').DEFAULT_CONFIG & { runId: string }} cfg
 */
export async function runAuthThemeSuite(browser, cfg) {
  const portalUrl = new URL(cfg.portalBaseUrl);
  const contextPath = portalUrl.pathname.replace(/\/v2(?:\/.*)?$/, '').replace(/\/+$/, '');
  const legacyHomeUrl = `${portalUrl.origin}${contextPath}/`;
  const legacySignInUrl = `${portalUrl.origin}${contextPath}/signin`;

  await step('Unauthenticated /v2/ redirects to /v2/signin', async () => {
    browser.open(cfg.portalBaseUrl);
    await pollUntil(async () => browser.getUrl().includes('/v2/signin'), {
      timeoutMs: 15_000,
      label: 'redirect to /v2/signin',
    });
    await browser.waitForTestId('login-brand');
    await browser.waitForTestId('login-submit-btn');
    await pollUntil(async () => browser.isEnabled(testid('login-submit-btn')), {
      timeoutMs: 10_000,
      label: 'CSRF token loaded and login submit enabled',
    });
    browser.screenshot('01-signin-light.png', 'Modern /v2/signin in Light mode');
  });

  await step(
    'ApolloLogo SVG: 2 neutral rings follow Light/Dark + 1 accent ring uses colorPrimary',
    async () => {
      const lightLogo = inspectApolloLogo(browser, testid('login-brand'));
      assert(lightLogo?.hasSvg, 'Expected inline SVG <ApolloLogo /> inside login-brand');
      assert(lightLogo.width > 16 && lightLogo.height > 16, 'Expected non-zero SVG dimensions');
      assert(
        lightLogo.accentRing && lightLogo.primaryRing && lightLogo.secondaryRing,
        'Expected 3 ApolloLogo SVG rings (primary, secondary, accent)',
      );
      assert(
        lightLogo.accentRing.computed !== lightLogo.primaryRing.computed &&
          lightLogo.accentRing.computed !== lightLogo.secondaryRing.computed,
        `Expected distinct accent ring color (${lightLogo.accentRing.computed}) vs neutral rings (${lightLogo.primaryRing.computed}, ${lightLogo.secondaryRing.computed})`,
      );

      await ensureThemePopoverOpen(browser);
      await browser.waitForTestId('theme-option-dark');
      browser.clickTestId('theme-option-dark');
      await pollUntil(
        async () => browser.eval('document.documentElement.getAttribute("data-theme")') === 'dark',
        { timeoutMs: 8_000, label: 'html[data-theme="dark"]' },
      );
      await sleep(350);

      const darkLogo = inspectApolloLogo(browser, testid('login-brand'));
      assert(darkLogo?.hasSvg, 'Expected inline SVG <ApolloLogo /> in Dark mode');
      assert(
        darkLogo.color !== lightLogo.color,
        `Expected ApolloLogo primary neutral color to adapt between Light (${lightLogo.color}) and Dark (${darkLogo.color})`,
      );
      assert(
        darkLogo.secondaryRing?.computed !== lightLogo.secondaryRing?.computed,
        `Expected ApolloLogo secondary neutral ring to adapt between Light (${lightLogo.secondaryRing?.computed}) and Dark (${darkLogo.secondaryRing?.computed})`,
      );
      browser.screenshot(
        '01-signin-dark.png',
        'Modern /v2/signin in Dark mode with 2-neutral + 1-accent SVG logo',
      );

      // Restore Light mode before login
      browser.clickTestId('theme-option-default');
      await pollUntil(
        async () =>
          browser.eval('document.documentElement.getAttribute("data-theme")') === 'default',
        { timeoutMs: 8_000, label: 'html[data-theme="default"]' },
      );
      await sleep(250);
      browser.clickTestId('theme-switcher');
    },
  );

  await step('Invalid credentials redirect to /v2/signin?error with Alert', async () => {
    browser.fill('input[name="username"]', cfg.username);
    browser.fill('input[name="password"]', 'wrong-password-e2e-check');
    browser.clickTestId('login-submit-btn');

    await pollUntil(async () => browser.getUrl().includes('error'), {
      timeoutMs: 15_000,
      label: '/v2/signin?error redirect',
    });
    await browser.waitForTestId('login-error-alert');
    browser.screenshot('01-signin-error.png', 'Invalid login error alert on /v2/signin?error');
  });

  await step('Valid login (apollo/admin) lands on /v2/#/apps', async () => {
    await pollUntil(async () => browser.isEnabled(testid('login-submit-btn')), {
      timeoutMs: 10_000,
      label: 'CSRF token ready after error redirect',
    });
    browser.fill('input[name="username"]', cfg.username);
    browser.fill('input[name="password"]', cfg.password);
    browser.clickTestId('login-submit-btn');

    await browser.waitForTestId('user-menu', 20_000);
    await browser.waitForTestId('app-card-SampleApp', 20_000);
    assert(
      browser.getUrl().includes('/apps'),
      `Expected /apps route after login, got ${browser.getUrl()}`,
    );
    // Clear pre-login 401/error probes before runtime assertions
    browser.clearLogs();
  });

  await step(
    'Sidebar ApolloLogo SVG adapts across Light/Dark/Glass + Polar Green persistence',
    async () => {
      const lightSidebarLogo = inspectApolloLogo(browser, testid('sidebar-brand'));
      assert(lightSidebarLogo?.hasSvg, 'Expected inline SVG <ApolloLogo /> in sidebar-brand');

      // Open Theme Popover and test Dark + Glass + Default
      await ensureThemePopoverOpen(browser);
      browser.clickTestId('theme-option-dark');
      await pollUntil(
        async () => browser.eval('document.documentElement.getAttribute("data-theme")') === 'dark',
        { timeoutMs: 8_000, label: 'dark theme in shell' },
      );
      await sleep(350);
      const darkSidebarLogo = inspectApolloLogo(browser, testid('sidebar-brand'));
      assert(
        darkSidebarLogo.color !== lightSidebarLogo.color,
        `Expected sidebar ApolloLogo color to adapt Light (${lightSidebarLogo.color}) -> Dark (${darkSidebarLogo.color})`,
      );
      browser.screenshot('01-apps-dark.png', 'Applications directory in Dark mode');

      await ensureThemePopoverOpen(browser);
      browser.clickTestId('theme-option-glass');
      await pollUntil(
        async () => browser.eval('document.documentElement.getAttribute("data-theme")') === 'glass',
        { timeoutMs: 8_000, label: 'glass theme in shell' },
      );
      await sleep(350);
      browser.screenshot('01-apps-glass.png', 'Applications directory in neutral Glass mode');

      await ensureThemePopoverOpen(browser);
      browser.clickTestId('theme-option-default');
      await pollUntil(
        async () =>
          browser.eval('document.documentElement.getAttribute("data-theme")') === 'default',
        { timeoutMs: 8_000, label: 'default theme in shell' },
      );
      await sleep(350);

      // Select AntD 6 Polar Green #52c41a and verify accent ring + CSS var + persistence across reload
      await ensureThemePopoverOpen(browser);
      browser.clickTestId('color-preset-green');
      await pollUntil(
        async () =>
          browser.eval(
            'getComputedStyle(document.documentElement).getPropertyValue("--apollo-primary").trim()',
          ) === '#52c41a',
        { timeoutMs: 8_000, intervalMs: 250, label: '--apollo-primary === #52c41a' },
      );
      const greenSidebarLogo = inspectApolloLogo(browser, testid('sidebar-brand'));
      assertEqual(
        greenSidebarLogo?.accentRing?.attr?.toLowerCase(),
        '#52c41a',
        'ApolloLogo accent ring updates to Polar Green #52c41a',
      );
      const storedColor = browser.eval('window.localStorage.getItem("apollo.portal.primaryColor")');
      assertEqual(storedColor, '#52c41a', 'Polar Green saved in localStorage');
      browser.screenshot(
        '01-apps-polar-green.png',
        'Applications directory with Polar Green #52c41a',
      );

      await browser.reload();
      await browser.waitForTestId('app-card-SampleApp', 20_000);
      await browser.waitForTestId('theme-switcher', 10_000);
      const persistedColor = browser.eval(
        'getComputedStyle(document.documentElement).getPropertyValue("--apollo-primary").trim()',
      );
      assertEqual(persistedColor, '#52c41a', 'Polar Green persisted across reload');

      // Reset accent color back to AntD 6 Daybreak Blue #1677ff
      await ensureThemePopoverOpen(browser);
      await browser.waitForTestId('reset-color-btn');
      browser.clickTestId('reset-color-btn');
      await pollUntil(
        async () =>
          browser.eval(
            'getComputedStyle(document.documentElement).getPropertyValue("--apollo-primary").trim()',
          ) === '#1677ff',
        { timeoutMs: 8_000, label: 'reset primary color to #1677ff' },
      );
      browser.clickTestId('theme-switcher');
    },
  );

  await step(
    'Click-to-select Language switcher toggles zh-CN and en (incl. bottom-left Back to Legacy)',
    async () => {
      // Verify bottom-left Back to Legacy link is inside Sider footer (NOT top Header)
      const legacyEn = browser.eval(`(() => {
      const el = document.querySelector('[data-testid="legacy-ui-link"]');
      if (!el) return null;
      return {
        inSider: Boolean(el.closest('.ant-layout-sider, aside')),
        inHeader: Boolean(el.closest('.ant-layout-header, header')),
        text: (el.textContent || '').trim(),
      };
    })()`);
      assert(
        legacyEn?.inSider && !legacyEn?.inHeader,
        'legacy-ui-link must be in Sider footer, not Header',
      );
      assert(
        legacyEn.text.includes('Back to Legacy'),
        `Expected EN "Back to Legacy", got "${legacyEn.text}"`,
      );

      browser.clickTestId('lang-switcher');
      await browser.waitForTestId('lang-option-zh-CN');
      await sleep(250);
      browser.clickTestId('lang-option-zh-CN');
      await pollUntil(async () => browser.getText(testid('create-app-btn')).includes('创建应用'), {
        timeoutMs: 8_000,
        label: 'Chinese UI copy (创建应用)',
      });
      const legacyZh = browser.getText(testid('legacy-ui-link')).trim();
      assert(legacyZh.includes('回到旧版'), `Expected ZH "回到旧版", got "${legacyZh}"`);
      browser.screenshot('01-apps-zh-cn.png', 'Applications directory in Simplified Chinese');

      browser.clickTestId('lang-switcher');
      await browser.waitForTestId('lang-option-en');
      await sleep(250);
      browser.clickTestId('lang-option-en');
      await pollUntil(
        async () => browser.getText(testid('create-app-btn')).includes('Create App'),
        {
          timeoutMs: 8_000,
          label: 'English UI copy (Create App)',
        },
      );
    },
  );

  await step(
    'Workspace IA isolation, SVG favicon, Help dropdown (wiki + shortcuts) & Admin Center Hub',
    async () => {
      // 1. Verify SVG favicon linked in <head>
      const faviconHref = browser.eval(
        'document.querySelector(\'link[rel="icon"]\')?.getAttribute("href") || ""',
      );
      assert(
        faviconHref.includes('favicon.svg'),
        `Expected SVG favicon link, got "${faviconHref}"`,
      );

      // 2. Verify /apps Workspace sidebar has ZERO Admin clutter
      const adminClutter = browser.eval(`({
      search: Boolean(document.querySelector('[data-testid="nav-global-search"]')),
      consumers: Boolean(document.querySelector('[data-testid="nav-openapi-consumers"]')),
      audit: Boolean(document.querySelector('[data-testid="nav-audit-logs"]')),
      system: Boolean(document.querySelector('[data-testid="nav-system-admin"]')),
      adminHome: Boolean(document.querySelector('[data-testid="nav-admin-home"]')),
    })`);
      assert(
        !adminClutter.search &&
          !adminClutter.consumers &&
          !adminClutter.audit &&
          !adminClutter.system &&
          !adminClutter.adminHome,
        `Workspace /apps sidebar must NOT contain Admin items: ${JSON.stringify(adminClutter)}`,
      );

      // 3. Verify Header Help dropdown (wikiAddress link + Keyboard Shortcuts modal)
      await browser.waitForTestId('header-help-btn');
      browser.clickTestId('header-help-btn');
      await browser.waitForTestId('help-wiki-link', 8_000);
      await sleep(200);
      const wikiHref = browser.getAttr(testid('help-wiki-link'), 'href') || '';
      assert(
        wikiHref.startsWith('http'),
        `Expected valid wiki URL on help-wiki-link, got "${wikiHref}"`,
      );
      browser.screenshot('01-header-help-menu.png', 'Header Help dropdown with Wiki & Shortcuts');

      await browser.waitForTestId('help-shortcuts-item');
      browser.clickTestId('help-shortcuts-item');
      await browser.waitForTestId('shortcuts-modal-content', 8_000);
      browser.eval(`(() => {
      const closeBtns = Array.from(document.querySelectorAll('.ant-modal-wrap .ant-modal-close'))
        .filter((b) => b.getBoundingClientRect().height > 0);
      const topClose = closeBtns[closeBtns.length - 1];
      if (topClose) topClose.click();
    })()`);
      await browser.waitModalClosed();

      // 4. Verify single Header Admin entry -> dedicated Admin Center Hub (/admin) + Admin Sider
      await browser.waitForTestId('header-admin-btn');
      browser.clickTestId('header-admin-btn');
      await browser.waitForTestId('admin-center-page', 15_000);
      await browser.waitForTestId('admin-back-to-apps');
      await browser.waitForTestId('nav-global-search');
      await browser.waitForTestId('nav-openapi-consumers');
      await browser.waitForTestId('nav-system-admin');
      const adminCardsCount = browser.getCount('[data-testid^="admin-card-"]');
      assert(adminCardsCount >= 8, `Expected >= 8 Admin Center cards, got ${adminCardsCount}`);
      browser.screenshot(
        '01-admin-center.png',
        'Dedicated Admin Center Hub (/admin) with Admin Sider',
      );

      // Return to /apps via Back to Applications
      browser.clickTestId('admin-back-to-apps');
      await browser.waitForTestId('app-card-SampleApp', 15_000);
    },
  );

  await step(
    'Authenticated legacy / and config.html?#/appid=SampleApp show #switch-to-modern-ui and deep-link to /v2/#/apps/SampleApp',
    async () => {
      browser.open(legacyHomeUrl);
      await browser.waitForVisible('#switch-to-modern-ui', 15_000);
      const homeHref = browser.getAttr('#switch-to-modern-ui', 'href') || '';
      assert(
        homeHref.includes('/v2/'),
        `Expected legacy home navbar link to target /v2/, got "${homeHref}"`,
      );

      // Click SampleApp on legacy home -> navigates to config.html?#/appid=SampleApp
      await pollUntil(
        async () =>
          browser.eval(`(() => {
            document.querySelectorAll('[data-e2e-legacy-app="1"]').forEach((n) => n.removeAttribute('data-e2e-legacy-app'));
            const candidates = Array.from(
              document.querySelectorAll('tr[ng-click*="goToAppHomePage"], .app-item, a[href*="appid=SampleApp"]'),
            );
            const target = candidates.find((el) => {
              const r = el.getBoundingClientRect();
              return r.height > 0 && r.width > 0 && (el.innerText || '').includes('SampleApp');
            });
            if (!target) return false;
            target.setAttribute('data-e2e-legacy-app', '1');
            return true;
          })()`),
        { timeoutMs: 15_000, label: 'SampleApp row on legacy home' },
      );
      browser.click('[data-e2e-legacy-app="1"]');
      await pollUntil(
        async () => {
          const url = browser.getUrl();
          return url.includes('config.html') && url.includes('SampleApp');
        },
        { timeoutMs: 15_000, label: 'legacy config.html?#/appid=SampleApp navigation' },
      );

      await browser.waitForVisible('#switch-to-modern-ui', 15_000);
      await pollUntil(
        async () =>
          (browser.getAttr('#switch-to-modern-ui', 'href') || '').includes('/v2/#/apps/SampleApp'),
        { timeoutMs: 10_000, label: 'legacy config.html #switch-to-modern-ui deep-link href' },
      );
      browser.click('#switch-to-modern-ui');
      await pollUntil(async () => browser.getUrl().includes('/v2/#/apps/SampleApp'), {
        timeoutMs: 15_000,
        label: 'navigate from legacy config.html directly to /v2/#/apps/SampleApp',
      });
      await browser.waitForTestId('namespace-item-application', 15_000);
      await browser.waitForTestId('user-menu', 15_000);
    },
  );

  await step('Logout redirects to /v2/signin?logout with success Alert', async () => {
    browser.clickTestId('user-menu');
    let attempts = 0;
    await pollUntil(
      async () => {
        attempts += 1;
        const ready = browser.eval(`(() => {
          document.querySelectorAll('[data-e2e-logout="1"]').forEach((n) => n.removeAttribute('data-e2e-logout'));
          const dropdowns = Array.from(document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden)'))
            .filter((d) => {
              const s = window.getComputedStyle(d);
              const r = d.getBoundingClientRect();
              return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity || 1) >= 0.9 && r.height > 20 && r.width > 40;
            });
          const dropdown = dropdowns[dropdowns.length - 1];
          if (!dropdown) return 'closed';
          const items = Array.from(dropdown.querySelectorAll('.ant-dropdown-menu-item'));
          const target = items.find((i) => /sign out|logout|退出/i.test(i.textContent || ''));
          if (!target) return 'no-item';
          const rect = target.getBoundingClientRect();
          if (rect.top < 48 || rect.height <= 20 || rect.width <= 40) return 'animating';
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          if (!hit || (!target.contains(hit) && hit !== target)) return 'covered';
          target.setAttribute('data-e2e-logout', '1');
          return 'ok';
        })()`);
        if (ready === 'ok') return true;
        if (ready === 'closed' && attempts % 4 === 0) {
          browser.clickTestId('user-menu');
        }
        return false;
      },
      { timeoutMs: 10_000, intervalMs: 200, label: 'logout menu item settled and unobstructed' },
    );
    await sleep(250);
    await pollUntil(
      async () => {
        try {
          browser.click('[data-e2e-logout="1"]');
          return true;
        } catch (err) {
          if (/covered by|not visible|element not found/i.test(err?.message || '')) {
            const clicked = browser.eval(`(() => {
              const items = Array.from(document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item'));
              const target = items.find((i) => /sign out|logout|退出/i.test(i.textContent || ''));
              if (!target) return false;
              target.setAttribute('data-e2e-logout', '1');
              const rect = target.getBoundingClientRect();
              if (rect.top >= 48 && rect.height > 20) {
                target.click();
                return true;
              }
              return false;
            })()`);
            return Boolean(clicked);
          }
          throw err;
        }
      },
      { timeoutMs: 8_000, intervalMs: 250, label: 'click logout menu item' },
    );
    await pollUntil(async () => browser.getUrl().includes('/v2/signin?logout'), {
      timeoutMs: 15_000,
      label: '/v2/signin?logout redirect',
    });
    await browser.waitForTestId('login-logout-alert');
    browser.screenshot('01-signin-logout.png', 'Logged out banner on /v2/signin?logout');
  });

  await step(
    'Legacy /signin remains functional and exposes #switch-to-modern-ui -> /v2/signin',
    async () => {
      browser.open(legacySignInUrl);
      await browser.waitForVisible('input[name="username"]', 15_000);
      await browser.waitForVisible('#switch-to-modern-ui', 15_000);
      const isModernForm = browser.eval('Boolean(document.querySelector("#v2-login-form"))');
      assertEqual(isModernForm, false, 'Legacy /signin must NOT render React #v2-login-form');
      const href = browser.getAttr('#switch-to-modern-ui', 'href') || '';
      assert(
        href.includes('v2/signin'),
        `Expected legacy /signin switch link to target v2/signin, got "${href}"`,
      );
      browser.click('#switch-to-modern-ui');
      await pollUntil(async () => browser.getUrl().includes('/v2/signin'), {
        timeoutMs: 15_000,
        label: 'navigate from legacy /signin to /v2/signin',
      });
      await browser.waitForTestId('login-submit-btn', 15_000);
    },
  );
}
