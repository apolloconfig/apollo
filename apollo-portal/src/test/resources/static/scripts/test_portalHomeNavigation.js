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
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const staticRoot = path.resolve(__dirname, '../../../../main/resources/static');
const appUtilsSource = fs.readFileSync(path.join(staticRoot, 'scripts/AppUtils.js'), 'utf8');
const indexControllerSource = fs.readFileSync(path.join(staticRoot, 'scripts/controller/IndexController.js'), 'utf8');
const configBaseControllerSource = fs.readFileSync(
    path.join(staticRoot, 'scripts/controller/config/ConfigBaseInfoController.js'), 'utf8');
const indexHtmlSource = fs.readFileSync(path.join(staticRoot, 'index.html'), 'utf8');

function plain(value) {
    return JSON.parse(JSON.stringify(value));
}

async function flushMicrotasks() {
    for (let i = 0; i < 10; i += 1) {
        await Promise.resolve();
    }
}

function createMemoryStorage(initialEntries = {}) {
    const store = new Map(Object.entries(initialEntries));
    return {
        getItem(key) {
            return store.has(key) ? store.get(key) : null;
        },
        setItem(key, value) {
            store.set(key, String(value));
        },
        removeItem(key) {
            store.delete(key);
        },
        clear() {
            store.clear();
        }
    };
}

function loadAppUtil(localStorageImpl, prefixLocation = '') {
    let factory;
    const windowObj = { location: { href: '' }, localStorage: localStorageImpl };
    vm.runInNewContext(appUtilsSource, {
        appUtil: {
            service(name, definition) {
                if (name === 'AppUtil') {
                    factory = definition.at(-1);
                }
            }
        },
        localStorage: localStorageImpl
    });
    const toastr = { error() {}, warning() {}, success() {} };
    const translate = { instant: key => key };
    const q = { defer: () => ({ promise: Promise.resolve(null), resolve() {}, reject() {} }) };
    return {
        AppUtil: factory(toastr, windowObj, q, translate, prefixLocation),
        $window: windowObj
    };
}

async function loadIndexController({
    userId = 'alice',
    initialUrl = '',
    localStorageImpl = createMemoryStorage(),
    pageSetting = { homeRecentVisitedAppsEnabled: true, homePublicNamespaceQuickEntryEnabled: true },
    pageSettingRejected = false,
    publicNamespaces = [],
    appsByQuery = {},
    favoritesPending = false,
    prefixLocation = '/portal'
} = {}) {
    const { AppUtil, $window } = loadAppUtil(localStorageImpl, prefixLocation);
    let controllerFn;
    let currentUrl = initialUrl;
    let replaceCount = 0;
    const removedClasses = [];
    const select2Configs = {};
    const select2Handlers = {};
    let select2SelectedData = [];
    const findAppsCalls = [];
    const toastrCalls = { success: [], warning: [], error: [] };

    const $ = selector => ({
        removeClass(cls) {
            removedClasses.push({ selector, cls });
        },
        select2(arg) {
            if (arg === 'data') {
                return select2SelectedData;
            }
            select2Configs[selector] = arg;
        },
        on(event, handler) {
            select2Handlers[`${selector}:${event}`] = handler;
        }
    });

    const angular = {
        forEach(items, fn) {
            (items || []).forEach(fn);
        }
    };

    vm.runInNewContext(indexControllerSource, {
        index_module: {
            controller(name, definition) {
                if (name === 'IndexController') {
                    controllerFn = definition.at(-1);
                }
            }
        },
        $,
        angular,
        localStorage: localStorageImpl
    });

    const $scope = {};
    const $location = {
        url(next) {
            if (typeof next === 'string') {
                currentUrl = next;
                return {
                    replace() {
                        replaceCount += 1;
                    }
                };
            }
            return currentUrl;
        }
    };
    const $translate = { instant: key => key };
    const toastr = {
        success: msg => toastrCalls.success.push(msg),
        warning: (msg, title) => toastrCalls.warning.push({ msg, title }),
        error: (msg, title) => toastrCalls.error.push({ msg, title })
    };
    const AppService = {
        has_create_application_role: () => Promise.resolve({ hasCreateApplicationPermission: true }),
        find_app_by_self: () => Promise.resolve([]),
        find_apps: query => {
            findAppsCalls.push(query);
            const result = query.split(',').filter(Boolean).map(id => appsByQuery[id]).filter(Boolean);
            return Promise.resolve(result);
        }
    };
    const UserService = {
        load_user: () => Promise.resolve({ userId })
    };
    const FavoriteService = {
        findFavorites: () => (favoritesPending ? new Promise(() => {}) : Promise.resolve([])),
        toTop: () => Promise.resolve({}),
        deleteFavorite: () => Promise.resolve({})
    };
    const NamespaceService = {
        find_public_namespaces: () => Promise.resolve(publicNamespaces)
    };
    const CommonService = {
        getPageSetting: () => (pageSettingRejected ? Promise.reject(new Error('failed')) : Promise.resolve(pageSetting))
    };

    controllerFn($scope, $window, $location, $translate, toastr, AppUtil, AppService, UserService,
        FavoriteService, NamespaceService, CommonService);
    await flushMicrotasks();

    return {
        $scope,
        $window,
        AppUtil,
        getCurrentUrl: () => currentUrl,
        getReplaceCount: () => replaceCount,
        removedClasses,
        select2Configs,
        findAppsCalls,
        toastrCalls,
        triggerPublicNamespaceSelect(selected) {
            select2SelectedData = selected;
            select2Handlers['#public-name-spaces-search-list:select2:select']();
        }
    };
}

async function loadConfigBaseInfoController({
    url = '/appid=app-target',
    userId = 'alice',
    localStorageImpl = createMemoryStorage(),
    sessionStorageImpl = createMemoryStorage(),
    pageSetting = { homeRecentVisitedAppsEnabled: true }
} = {}) {
    const { AppUtil, $window } = loadAppUtil(localStorageImpl, '');
    let controllerFn;
    const $ = () => ({
        removeClass() {},
        treeview() {},
        hover() {},
        modal() {},
        resize() {}
    });

    vm.runInNewContext(configBaseControllerSource, {
        application_module: {
            controller(name, definition) {
                if (name === 'ConfigBaseInfoController') {
                    controllerFn = definition.at(-1);
                }
            }
        },
        $,
        window: { innerWidth: 1400 },
        localStorage: localStorageImpl,
        sessionStorage: sessionStorageImpl,
        location: { reload() {} }
    });

    const $rootScope = {};
    const $scope = { $apply: fn => fn() };
    const $location = { $$url: url };
    const $translate = { instant: key => key };
    const toastr = { success() {}, warning() {}, error() {} };
    const EventManager = {
        EventType: { CHANGE_ENV_CLUSTER: 'CHANGE_ENV_CLUSTER', REFRESH_NAMESPACE: 'REFRESH_NAMESPACE' },
        subscribe() {},
        emit() {}
    };
    const UserService = { load_user: () => Promise.resolve({ userId }) };
    const AppService = {
        load: appId => Promise.resolve({
            appId,
            orgName: 'Org',
            orgId: 'ORG1',
            ownerDisplayName: 'Alice',
            ownerName: 'alice'
        }),
        load_nav_tree: () => Promise.resolve({
            entities: [{ code: 200, body: { env: 'DEV', clusters: [{ name: 'default' }] } }]
        }),
        find_miss_envs: () => Promise.resolve({ entities: [] }),
        find_missing_namespaces: () => Promise.resolve({ entities: [] })
    };
    const FavoriteService = { findFavorites: () => Promise.resolve([]) };
    const PermissionService = {
        has_create_namespace_permission: () => Promise.resolve({ hasPermission: true }),
        has_create_cluster_permission: () => Promise.resolve({ hasPermission: true }),
        has_assign_user_permission: () => Promise.resolve({ hasPermission: true })
    };
    const CommonService = { getPageSetting: () => Promise.resolve(pageSetting) };

    controllerFn($rootScope, $scope, $window, $location, $translate, toastr, EventManager, UserService,
        AppService, FavoriteService, PermissionService, CommonService, AppUtil);
    await flushMicrotasks();

    return { AppUtil, $rootScope, $scope };
}

test('AppUtil visited apps uses true LRU eviction, newest-first order, and per-user isolation', () => {
    const storage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({
            alice: ['app1', 'app2', 'app3', 'app4', 'app5', 'app6'],
            bob: ['bob-app']
        })
    });
    const { AppUtil } = loadAppUtil(storage);

    // Pre-existing VisitedAppsV2 array (oldest..newest) is read newest-first
    assert.deepEqual(plain(AppUtil.getVisitedApps('alice')), ['app6', 'app5', 'app4', 'app3', 'app2', 'app1']);

    // Revisiting app1 promotes it to most-recent instead of staying FIFO oldest
    assert.deepEqual(plain(AppUtil.recordVisitedApp('alice', 'app1')), ['app1', 'app6', 'app5', 'app4', 'app3', 'app2']);

    // Visiting a 7th app evicts app2 (least recently used), keeping revisited app1
    assert.deepEqual(plain(AppUtil.recordVisitedApp('alice', 'app7')), ['app7', 'app1', 'app6', 'app5', 'app4', 'app3']);

    // Clearing alice preserves bob's visited history
    AppUtil.clearVisitedApps('alice');
    assert.deepEqual(plain(AppUtil.getVisitedApps('alice')), []);
    assert.deepEqual(plain(AppUtil.getVisitedApps('bob')), ['bob-app']);
});

test('AppUtil preferences isolate users and survive corrupt or blocked localStorage', () => {
    const storage = createMemoryStorage({
        ApolloPortalUserPrefsV1: '{not valid json',
        VisitedAppsV2: '{broken'
    });
    const { AppUtil } = loadAppUtil(storage);

    assert.deepEqual(plain(AppUtil.getUserPreferences('alice')), {});
    assert.deepEqual(plain(AppUtil.getVisitedApps('alice')), []);

    AppUtil.updateUserPreference('alice', 'hideRecentVisitedApps', true);
    AppUtil.updateUserPreference('bob', 'hideRecentVisitedApps', false);
    assert.equal(AppUtil.getUserPreferences('alice').hideRecentVisitedApps, true);
    assert.equal(AppUtil.getUserPreferences('bob').hideRecentVisitedApps, false);

    const throwingStorage = {
        getItem() { throw new Error('SecurityError'); },
        setItem() { throw new Error('QuotaExceededError'); }
    };
    const { AppUtil: safeUtil } = loadAppUtil(throwingStorage);
    assert.deepEqual(plain(safeUtil.getUserPreferences('alice')), {});
    assert.deepEqual(plain(safeUtil.recordVisitedApp('alice', 'app1')), []);
    assert.doesNotThrow(() => safeUtil.clearVisitedApps('alice'));
});

test('IndexController disables recent projects when ServerConfig toggle is false and redirects recent tab', async () => {
    const storage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({ alice: ['app1', 'app2'] })
    });
    const ctx = await loadIndexController({
        initialUrl: '/tab=recent',
        localStorageImpl: storage,
        pageSetting: { homeRecentVisitedAppsEnabled: false, homePublicNamespaceQuickEntryEnabled: true },
        appsByQuery: { app1: { appId: 'app1' }, app2: { appId: 'app2' } }
    });

    assert.equal(ctx.$scope.isRecentVisitedFeatureEnabled(), false);
    assert.equal(ctx.$scope.isRecentVisitedVisible(), false);
    assert.deepEqual(plain(ctx.$scope.visitedApps), []);
    assert.deepEqual(ctx.findAppsCalls, []);
    assert.equal(ctx.$scope.whichContent, '1');
    assert.equal(ctx.getCurrentUrl(), '/tab=my');
});

test('IndexController displays visited apps newest-first and supports clear, hide, and restore', async () => {
    const storage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({
            alice: ['app-old', 'app-new'],
            bob: ['bob-only']
        })
    });
    const ctx = await loadIndexController({
        localStorageImpl: storage,
        appsByQuery: {
            'app-old': { appId: 'app-old', name: 'Old' },
            'app-new': { appId: 'app-new', name: 'New' }
        }
    });

    assert.equal(ctx.$scope.isRecentVisitedVisible(), true);
    assert.deepEqual(plain(ctx.$scope.visitedApps.map(a => a.appId)), ['app-new', 'app-old']);

    // Switch to recent tab, then hide -> persists preference and returns to My Projects
    ctx.$scope.changeContent('4');
    assert.equal(ctx.$scope.whichContent, '4');
    assert.equal(ctx.getCurrentUrl(), '/tab=recent');

    ctx.$scope.hideRecentVisitedApps();
    assert.equal(ctx.$scope.hideRecentVisited, true);
    assert.equal(ctx.$scope.isRecentVisitedVisible(), false);
    assert.equal(ctx.$scope.whichContent, '1');
    assert.equal(ctx.AppUtil.getUserPreferences('alice').hideRecentVisitedApps, true);

    // Restore reloads visited apps
    ctx.$scope.showRecentVisitedApps();
    await flushMicrotasks();
    assert.equal(ctx.$scope.hideRecentVisited, false);
    assert.equal(ctx.$scope.isRecentVisitedVisible(), true);
    assert.deepEqual(plain(ctx.$scope.visitedApps.map(a => a.appId)), ['app-new', 'app-old']);

    // Clear removes only alice's history and switches off tab 4
    ctx.$scope.changeContent('4');
    ctx.$scope.clearVisitedApps();
    assert.deepEqual(plain(ctx.$scope.visitedApps), []);
    assert.equal(ctx.$scope.whichContent, '1');
    assert.deepEqual(plain(ctx.AppUtil.getVisitedApps('alice')), []);
    assert.deepEqual(plain(ctx.AppUtil.getVisitedApps('bob')), ['bob-only']);
    assert.equal(ctx.toastrCalls.success.length, 1);
});

test('IndexController public namespace quick card, filtering, collapse persistence, and deep links', async () => {
    const publicNamespaces = [
        { appId: 'platform', name: 'ORG.common.yml', format: 'yml' },
        { appId: 'platform', name: 'ORG.redis.properties', format: 'properties' },
        { appId: 'payments', name: 'ORG.pay.json', format: 'json' }
    ];
    const storage = createMemoryStorage();
    const ctx = await loadIndexController({
        initialUrl: '/tab=public',
        localStorageImpl: storage,
        publicNamespaces,
        favoritesPending: true
    });

    // Home container reveals even while favorites request is still pending
    assert.ok(ctx.removedClasses.some(e => e.selector === '#app-list' && e.cls === 'hidden'));
    assert.equal(ctx.$scope.whichContent, '3');
    assert.equal(ctx.$scope.isPublicNamespaceQuickEntryVisible(), true);
    assert.equal(ctx.$scope.quickPublicNamespaces.length, 3);

    // Quick card filter matches by appId or namespace name
    ctx.$scope.publicNamespaceQuick.filter = 'redis';
    ctx.$scope.updateQuickPublicNamespaces();
    assert.deepEqual(plain(ctx.$scope.quickPublicNamespaces.map(n => n.name)), ['ORG.redis.properties']);

    // Collapse state persists per user
    ctx.$scope.togglePublicNamespaceQuickCard();
    assert.equal(ctx.$scope.publicNamespaceQuickCollapsed, true);
    assert.equal(ctx.AppUtil.getUserPreferences('alice').collapsePublicNamespaceQuickEntry, true);

    // Direct navigation preserves encoded &namespace= parameter
    ctx.$scope.goToAppHomePage('platform', 'ORG.common.yml');
    assert.equal(ctx.$window.location.href, '/portal/config.html?#/appid=platform&namespace=ORG.common.yml');

    // Select2 options have distinct IDs for same appId and navigate with namespace intact
    const options = ctx.select2Configs['#public-name-spaces-search-list'].data;
    assert.notEqual(options[0].id, options[1].id);
    ctx.triggerPublicNamespaceSelect([{ id: options[1].id }]);
    assert.equal(ctx.$window.location.href, '/portal/config.html?#/appid=platform&namespace=ORG.redis.properties');
});

test('ConfigBaseInfoController respects server toggle, user hide pref, and updates LRU order', async () => {
    const enabledStorage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({ alice: ['app-target', 'app-other'] })
    });
    const enabledCtx = await loadConfigBaseInfoController({
        url: '/appid=app-target',
        localStorageImpl: enabledStorage,
        pageSetting: { homeRecentVisitedAppsEnabled: true }
    });
    assert.deepEqual(plain(enabledCtx.AppUtil.getVisitedApps('alice')), ['app-target', 'app-other']);

    // Disabled by ServerConfig -> does not record
    const serverDisabledStorage = createMemoryStorage();
    const serverDisabledCtx = await loadConfigBaseInfoController({
        url: '/appid=app-target',
        localStorageImpl: serverDisabledStorage,
        pageSetting: { homeRecentVisitedAppsEnabled: false }
    });
    assert.deepEqual(plain(serverDisabledCtx.AppUtil.getVisitedApps('alice')), []);

    // Hidden by user preference -> does not record
    const userHiddenStorage = createMemoryStorage({
        ApolloPortalUserPrefsV1: JSON.stringify({ alice: { hideRecentVisitedApps: true } })
    });
    const userHiddenCtx = await loadConfigBaseInfoController({
        url: '/appid=app-target',
        localStorageImpl: userHiddenStorage,
        pageSetting: { homeRecentVisitedAppsEnabled: true }
    });
    assert.deepEqual(plain(userHiddenCtx.AppUtil.getVisitedApps('alice')), []);
});

test('index.html promotes Public Namespaces above Recent Projects and deep-links rows with namespace', () => {
    const publicNavPos = indexHtmlSource.indexOf('public-namespace-list-show');
    const visitedNavPos = indexHtmlSource.indexOf('visited-list-show');
    assert.ok(publicNavPos > 0 && visitedNavPos > 0);
    assert.ok(publicNavPos < visitedNavPos, 'Public namespaces nav should appear above Recent projects');
    assert.match(indexHtmlSource, /ng-click="goToAppHomePage\(app\.appId, app\.name\)"/);
    assert.match(indexHtmlSource, /class="public-ns-quick-card"/);
    assert.match(indexHtmlSource, /ng-click="clearVisitedApps\(\)"/);
    assert.match(indexHtmlSource, /ng-click="hideRecentVisitedApps\(\)"/);
    assert.match(indexHtmlSource, /ng-click="showRecentVisitedApps\(\)"/);
});
