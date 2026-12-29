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
const configNamespaceControllerSource = fs.readFileSync(
    path.join(staticRoot, 'scripts/controller/config/ConfigNamespaceController.js'), 'utf8');
const indexHtmlSource = fs.readFileSync(path.join(staticRoot, 'index.html'), 'utf8');

function plain(value) {
    return JSON.parse(JSON.stringify(value));
}

async function flushMicrotasks() {
    for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
    }
}

function createDeferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function createMemoryStorage(initialEntries = {}, options = {}) {
    const store = new Map(Object.entries(initialEntries));
    return {
        getItem(key) {
            if (options.throwOnGet) {
                throw new Error('SecurityError');
            }
            return store.has(key) ? store.get(key) : null;
        },
        setItem(key, value) {
            if (options.throwOnSet) {
                throw new Error('QuotaExceededError');
            }
            store.set(key, String(value));
        },
        removeItem(key) {
            if (options.throwOnRemove) {
                throw new Error('QuotaExceededError');
            }
            store.delete(key);
        },
        clear() {
            store.clear();
        },
        keys() {
            return Array.from(store.keys());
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
    getPageSettingFn = null,
    publicNamespaces = [],
    appsByQuery = {},
    findAppsFn = null,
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
    const toastrCalls = { success: [], warning: [], error: [], info: [] };
    const scopeListeners = {};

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

    const $scope = {
        $on(eventName, listener) {
            scopeListeners[eventName] = scopeListeners[eventName] || [];
            scopeListeners[eventName].push(listener);
        }
    };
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
        info: msg => toastrCalls.info.push(msg),
        warning: (msg, title) => toastrCalls.warning.push({ msg, title }),
        error: (msg, title) => toastrCalls.error.push({ msg, title })
    };
    const AppService = {
        has_create_application_role: () => Promise.resolve({ hasCreateApplicationPermission: true }),
        find_app_by_self: () => Promise.resolve([]),
        find_apps: query => {
            findAppsCalls.push(query);
            if (findAppsFn) {
                return findAppsFn(query);
            }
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
        getPageSetting: () => {
            if (getPageSettingFn) {
                return getPageSettingFn();
            }
            return pageSettingRejected ? Promise.reject(new Error('failed')) : Promise.resolve(pageSetting);
        }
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
        navigateHistory(nextUrl) {
            currentUrl = nextUrl;
            (scopeListeners.$locationChangeSuccess || []).forEach(fn => fn());
        },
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
    pageSetting = { homeRecentVisitedAppsEnabled: true },
    getPageSettingFn = null,
    nowFn = null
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

    const dateGlobal = nowFn ? Object.assign({}, Date, { now: nowFn }) : Date;

    vm.runInNewContext(configBaseControllerSource, {
        application_module: {
            controller(name, definition) {
                if (name === 'ConfigBaseInfoController') {
                    controllerFn = definition.at(-1);
                }
            }
        },
        $,
        Date: dateGlobal,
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
    const CommonService = {
        getPageSetting: () => (getPageSettingFn ? getPageSettingFn() : Promise.resolve(pageSetting))
    };

    controllerFn($rootScope, $scope, $window, $location, $translate, toastr, EventManager, UserService,
        AppService, FavoriteService, PermissionService, CommonService, AppUtil);
    await flushMicrotasks();

    return { AppUtil, $rootScope, $scope };
}

async function loadConfigNamespaceController({
    pageContext,
    namespacesByEnvCluster
} = {}) {
    const { AppUtil } = loadAppUtil(createMemoryStorage(), '');
    let controllerFn;
    let refreshHandler;
    const loadNamespaceCalls = [];
    const toastrCalls = { info: [], error: [], success: [], warning: [] };

    const $ = () => ({
        removeClass() {},
        modal() {}
    });

    vm.runInNewContext(configNamespaceControllerSource, {
        application_module: {
            controller(name, definition) {
                if (name === 'ConfigNamespaceController') {
                    controllerFn = definition.at(-1);
                }
            }
        },
        $,
        Clipboard: function () {
            return { on() {} };
        },
        _: { escape: s => s }
    });

    const $rootScope = { pageContext };
    const $scope = {};
    const $translate = {
        instant(key, params) {
            return params ? `${key}:${JSON.stringify(params)}` : key;
        }
    };
    const toastr = {
        info: msg => toastrCalls.info.push(msg),
        error: (msg, title) => toastrCalls.error.push({ msg, title }),
        success: msg => toastrCalls.success.push(msg),
        warning: msg => toastrCalls.warning.push(msg)
    };
    const EventManager = {
        EventType: { REFRESH_NAMESPACE: 'REFRESH_NAMESPACE', ROLLBACK_NAMESPACE: 'ROLLBACK_NAMESPACE' },
        subscribe(event, fn) {
            if (event === 'REFRESH_NAMESPACE') {
                refreshHandler = fn;
            }
        },
        emit() {}
    };
    const ConfigService = {
        load_all_namespaces: (appId, env, cluster) =>
            Promise.resolve((namespacesByEnvCluster[`${env}/${cluster}`] || []).map(ns => ({
                baseInfo: { namespaceName: ns }
            }))),
        load_namespace: (appId, env, cluster, nsName) => {
            loadNamespaceCalls.push({ appId, env, cluster, nsName });
            return Promise.resolve({ baseInfo: { namespaceName: nsName } });
        }
    };
    const PermissionService = {
        get_app_role_users: () => Promise.resolve({ masterUsers: [] })
    };
    const UserService = { load_user: () => Promise.resolve({ userId: 'alice' }) };
    const NamespaceBranchService = {};
    const NamespaceService = {
        getNamespacePublishInfo: () => Promise.resolve({})
    };

    controllerFn($rootScope, $scope, $translate, toastr, AppUtil, EventManager, ConfigService,
        PermissionService, UserService, NamespaceBranchService, NamespaceService);
    await flushMicrotasks();

    return {
        $rootScope,
        $scope,
        loadNamespaceCalls,
        toastrCalls,
        async triggerRefresh(context) {
            refreshHandler(context || {});
            await flushMicrotasks();
        }
    };
}

test('AppUtil visited apps uses true LRU eviction, newest-first order, and per-user isolation', () => {
    const storage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({
            alice: ['app1', 'app2', 'app3', 'app4', 'app5', 'app6'],
            bob: ['bob-app']
        })
    });
    const { AppUtil } = loadAppUtil(storage);

    assert.deepEqual(plain(AppUtil.getVisitedApps('alice')), ['app6', 'app5', 'app4', 'app3', 'app2', 'app1']);

    assert.deepEqual(plain(AppUtil.recordVisitedApp('alice', 'app1', 6, 1000)),
        ['app1', 'app6', 'app5', 'app4', 'app3', 'app2']);

    assert.deepEqual(plain(AppUtil.recordVisitedApp('alice', 'app7', 6, 2000)),
        ['app7', 'app1', 'app6', 'app5', 'app4', 'app3']);

    assert.equal(AppUtil.clearVisitedApps('alice', 2500), true);
    assert.deepEqual(plain(AppUtil.getVisitedApps('alice')), []);
    assert.deepEqual(plain(AppUtil.getVisitedApps('bob')), ['bob-app']);
});

test('AppUtil uses dedicated per-user preference keys, propagates write failures, and survives corrupt JSON', () => {
    const storage = createMemoryStorage({
        ApolloPortalUserPrefsV1: '{not valid json',
        VisitedAppsV2: '{broken'
    });
    const { AppUtil } = loadAppUtil(storage);

    assert.deepEqual(plain(AppUtil.getUserPreferences('alice')), {});
    assert.deepEqual(plain(AppUtil.getVisitedApps('alice')), []);

    assert.equal(AppUtil.updateUserPreference('alice', 'hideRecentVisitedApps', true), true);
    assert.equal(AppUtil.updateUserPreference('bob', 'hideRecentVisitedApps', false), true);
    assert.ok(storage.keys().includes('ApolloPortalUserPrefsV1:alice'));
    assert.ok(storage.keys().includes('ApolloPortalUserPrefsV1:bob'));
    assert.equal(AppUtil.getUserPreferences('alice').hideRecentVisitedApps, true);
    assert.equal(AppUtil.getUserPreferences('bob').hideRecentVisitedApps, false);

    // Storage write failures propagate as false without throwing
    const writeFailStorage = createMemoryStorage(
        { VisitedAppsV2: JSON.stringify({ alice: ['app1'] }) },
        { throwOnSet: true }
    );
    const { AppUtil: failWriteUtil } = loadAppUtil(writeFailStorage);
    assert.equal(failWriteUtil.updateUserPreference('alice', 'hideRecentVisitedApps', true), false);
    assert.equal(failWriteUtil.clearVisitedApps('alice'), false);
    assert.deepEqual(plain(failWriteUtil.getVisitedApps('alice')), ['app1']);
});

test('IndexController gates home features fail-closed while page-settings is pending or failed and supports retry', async () => {
    const storage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({ alice: ['app1'] })
    });
    const deferredSetting = createDeferred();
    let attempt = 0;

    const ctx = await loadIndexController({
        initialUrl: '/tab=recent',
        localStorageImpl: storage,
        publicNamespaces: [{ appId: 'platform', name: 'ORG.common' }],
        appsByQuery: { app1: { appId: 'app1', name: 'App1' } },
        getPageSettingFn: () => {
            attempt += 1;
            if (attempt === 1) {
                return deferredSetting.promise;
            }
            return Promise.resolve({
                homeRecentVisitedAppsEnabled: true,
                homePublicNamespaceQuickEntryEnabled: true
            });
        }
    });

    // While pending: fail-closed (quick card hidden, no visited app fetch yet)
    assert.equal(ctx.$scope.pageSettingState, 'loading');
    assert.equal(ctx.$scope.isPublicNamespaceQuickEntryVisible(), false);
    assert.equal(ctx.$scope.isRecentVisitedFeatureEnabled(), false);
    assert.deepEqual(ctx.findAppsCalls, []);

    // On failure: stays fail-closed and redirects /tab=recent to My Projects
    deferredSetting.reject(new Error('503'));
    await flushMicrotasks();
    assert.equal(ctx.$scope.pageSettingState, 'failed');
    assert.equal(ctx.$scope.isPublicNamespaceQuickEntryVisible(), false);
    assert.equal(ctx.$scope.isRecentVisitedVisible(), false);
    assert.equal(ctx.$scope.whichContent, '1');
    assert.deepEqual(ctx.findAppsCalls, []);

    // Retry succeeds -> enables quick card and loads recent projects
    ctx.$scope.retryLoadPageSetting();
    await flushMicrotasks();
    assert.equal(ctx.$scope.pageSettingState, 'loaded');
    assert.equal(ctx.$scope.isPublicNamespaceQuickEntryVisible(), true);
    assert.equal(ctx.$scope.isRecentVisitedVisible(), true);
    assert.deepEqual(plain(ctx.$scope.visitedApps.map(a => a.appId)), ['app1']);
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

test('IndexController updates active tab on browser Back/Forward history navigation', async () => {
    const ctx = await loadIndexController({
        publicNamespaces: [{ appId: 'platform', name: 'ORG.common' }]
    });

    ctx.$scope.changeContent('2');
    assert.equal(ctx.getCurrentUrl(), '/tab=favorites');
    ctx.$scope.changeContent('3');
    assert.equal(ctx.getCurrentUrl(), '/tab=public');
    assert.equal(ctx.$scope.whichContent, '3');

    // Browser Back to favorites updates whichContent
    ctx.navigateHistory('/tab=favorites');
    assert.equal(ctx.$scope.whichContent, '2');

    // Navigating Back to /tab=recent when recent is empty/unavailable guards back to My Projects
    ctx.navigateHistory('/tab=recent');
    assert.equal(ctx.$scope.whichContent, '1');
    assert.equal(ctx.getCurrentUrl(), '/tab=my');
});

test('IndexController discards stale pending recent-app load after Clear history', async () => {
    const storage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({ alice: ['app1'] })
    });
    let pendingLookup;
    let callCount = 0;

    const ctx = await loadIndexController({
        localStorageImpl: storage,
        findAppsFn: () => {
            callCount += 1;
            if (callCount === 1) {
                return Promise.resolve([{ appId: 'app1', name: 'App 1' }]);
            }
            pendingLookup = createDeferred();
            return pendingLookup.promise;
        }
    });

    // Hide then Show starts a second in-flight request while old list is visible
    ctx.$scope.hideRecentVisitedApps();
    ctx.$scope.showRecentVisitedApps();
    assert.equal(callCount, 2);

    // Clear history before the second request completes
    ctx.$scope.changeContent('4');
    ctx.$scope.clearVisitedApps();
    assert.deepEqual(plain(ctx.$scope.visitedApps), []);
    assert.equal(ctx.$scope.whichContent, '1');

    // Late resolution of pre-clear request must NOT repopulate cleared list
    pendingLookup.resolve([{ appId: 'app1', name: 'App 1' }]);
    await flushMicrotasks();
    assert.deepEqual(plain(ctx.$scope.visitedApps), []);
    assert.equal(ctx.$scope.isRecentVisitedVisible(), false);
});

test('IndexController keeps Clear history reachable when all stored apps are deleted or lookup fails', async () => {
    // Case 1: All stored appIds were deleted (lookup returns [])
    const deletedStorage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({ alice: ['deleted-app-1', 'deleted-app-2'] })
    });
    const deletedCtx = await loadIndexController({
        initialUrl: '/tab=recent',
        localStorageImpl: deletedStorage,
        appsByQuery: {}
    });

    assert.equal(deletedCtx.$scope.hasStoredVisitedApps(), true);
    assert.equal(deletedCtx.$scope.isRecentVisitedVisible(), true);
    assert.equal(deletedCtx.$scope.whichContent, '4');
    assert.deepEqual(plain(deletedCtx.$scope.visitedApps), []);

    deletedCtx.$scope.clearVisitedApps();
    assert.equal(deletedCtx.$scope.hasStoredVisitedApps(), false);
    assert.equal(deletedCtx.$scope.isRecentVisitedVisible(), false);
    assert.equal(deletedCtx.$scope.whichContent, '1');

    // Case 2: AppService.find_apps rejects -> surfaces warning + failed state with retry/clear reachable
    const failedStorage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({ alice: ['app1'] })
    });
    const failedCtx = await loadIndexController({
        initialUrl: '/tab=recent',
        localStorageImpl: failedStorage,
        findAppsFn: () => Promise.reject({ status: 500, data: { message: 'boom' } })
    });

    assert.equal(failedCtx.$scope.recentVisitedLoadFailed, true);
    assert.equal(failedCtx.$scope.isRecentVisitedVisible(), true);
    assert.equal(failedCtx.$scope.whichContent, '4');
    assert.equal(failedCtx.toastrCalls.warning.length, 1);
});

test('IndexController reports error and keeps UI state intact when localStorage writes fail', async () => {
    const storage = createMemoryStorage(
        { VisitedAppsV2: JSON.stringify({ alice: ['app1'] }) },
        { throwOnSet: true }
    );
    const ctx = await loadIndexController({
        localStorageImpl: storage,
        appsByQuery: { app1: { appId: 'app1', name: 'App 1' } }
    });

    ctx.$scope.changeContent('4');
    ctx.$scope.clearVisitedApps();
    assert.equal(ctx.toastrCalls.success.length, 0);
    assert.equal(ctx.toastrCalls.error.length, 1);
    assert.equal(ctx.$scope.visitedApps.length, 1);

    ctx.$scope.hideRecentVisitedApps();
    assert.equal(ctx.$scope.hideRecentVisited, false);
    assert.equal(ctx.toastrCalls.error.length, 2);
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

    assert.ok(ctx.removedClasses.some(e => e.selector === '#app-list' && e.cls === 'hidden'));
    assert.equal(ctx.$scope.whichContent, '3');
    assert.equal(ctx.$scope.isPublicNamespaceQuickEntryVisible(), true);
    assert.equal(ctx.$scope.quickPublicNamespaces.length, 3);

    ctx.$scope.publicNamespaceQuick.filter = 'redis';
    ctx.$scope.updateQuickPublicNamespaces();
    assert.deepEqual(plain(ctx.$scope.quickPublicNamespaces.map(n => n.name)), ['ORG.redis.properties']);

    ctx.$scope.togglePublicNamespaceQuickCard();
    assert.equal(ctx.$scope.publicNamespaceQuickCollapsed, true);
    assert.equal(ctx.AppUtil.getUserPreferences('alice').collapsePublicNamespaceQuickEntry, true);

    ctx.$scope.goToAppHomePage('platform', 'ORG.common.yml');
    assert.equal(ctx.$window.location.href, '/portal/config.html?#/appid=platform&namespace=ORG.common.yml');

    const options = ctx.select2Configs['#public-name-spaces-search-list'].data;
    assert.notEqual(options[0].id, options[1].id);
    ctx.triggerPublicNamespaceSelect([{ id: options[1].id }]);
    assert.equal(ctx.$window.location.href, '/portal/config.html?#/appid=platform&namespace=ORG.redis.properties');
});

test('ConfigNamespaceController handles deep-linked namespace missing from remembered env/cluster cleanly', async () => {
    const ctx = await loadConfigNamespaceController({
        pageContext: {
            appId: 'platform',
            env: 'FAT',
            clusterName: 'custom',
            namespaceName: 'ORG.common.yml',
            item: ''
        },
        namespacesByEnvCluster: {
            'FAT/custom': ['application'],
            'PRO/default': ['application', 'ORG.common.yml']
        }
    });

    // Initial load in FAT/custom where ORG.common.yml does not exist: no 404 load_namespace call, friendly prompt shown
    await ctx.triggerRefresh({ firstLoad: true });
    assert.deepEqual(ctx.loadNamespaceCalls, []);
    assert.equal(ctx.toastrCalls.error.length, 0);
    assert.equal(ctx.toastrCalls.info.length, 1);
    assert.match(ctx.toastrCalls.info[0], /Config\.NamespaceNotFoundInCurrentEnvCluster/);

    // When user switches to PRO/default where ORG.common.yml exists, it auto-expands once
    ctx.$rootScope.pageContext.env = 'PRO';
    ctx.$rootScope.pageContext.clusterName = 'default';
    await ctx.triggerRefresh({});
    assert.equal(ctx.loadNamespaceCalls.length, 1);
    assert.equal(ctx.loadNamespaceCalls[0].nsName, 'ORG.common.yml');
});

test('ConfigBaseInfoController preserves visit order across out-of-order settings responses and rechecks hide/clear', async () => {
    const sharedStorage = createMemoryStorage({
        VisitedAppsV2: JSON.stringify({ alice: ['a1', 'a2', 'a3', 'a4', 'a5'] })
    });
    const tab1Setting = createDeferred();
    const tab2Setting = createDeferred();

    // Tab 1 opens earlier (t=1000), Tab 2 opens later (t=2000), Tab 2 settings resolve FIRST
    await loadConfigBaseInfoController({
        url: '/appid=tab1-older',
        localStorageImpl: sharedStorage,
        getPageSettingFn: () => tab1Setting.promise,
        nowFn: () => 1000
    });
    await loadConfigBaseInfoController({
        url: '/appid=tab2-newer',
        localStorageImpl: sharedStorage,
        getPageSettingFn: () => tab2Setting.promise,
        nowFn: () => 2000
    });

    tab2Setting.resolve({ homeRecentVisitedAppsEnabled: true });
    await flushMicrotasks();
    tab1Setting.resolve({ homeRecentVisitedAppsEnabled: true });
    await flushMicrotasks();

    const { AppUtil } = loadAppUtil(sharedStorage);
    // tab2-newer (t=2000) stays newest ahead of tab1-older (t=1000); a1 (oldest) evicted instead of tab2-newer
    assert.deepEqual(plain(AppUtil.getVisitedApps('alice')),
        ['tab2-newer', 'tab1-older', 'a5', 'a4', 'a3', 'a2']);

    // Visit started before Clear in another tab must NOT repopulate cleared history
    const preClearSetting = createDeferred();
    await loadConfigBaseInfoController({
        url: '/appid=pre-clear-app',
        localStorageImpl: sharedStorage,
        getPageSettingFn: () => preClearSetting.promise,
        nowFn: () => 3000
    });
    AppUtil.clearVisitedApps('alice', 3500);
    preClearSetting.resolve({ homeRecentVisitedAppsEnabled: true });
    await flushMicrotasks();
    assert.deepEqual(plain(AppUtil.getVisitedApps('alice')), []);

    // Visit started before Hide in another tab must NOT write after Hide
    const preHideSetting = createDeferred();
    await loadConfigBaseInfoController({
        url: '/appid=pre-hide-app',
        localStorageImpl: sharedStorage,
        getPageSettingFn: () => preHideSetting.promise,
        nowFn: () => 4000
    });
    AppUtil.updateUserPreference('alice', 'hideRecentVisitedApps', true);
    preHideSetting.resolve({ homeRecentVisitedAppsEnabled: true });
    await flushMicrotasks();
    assert.deepEqual(plain(AppUtil.getVisitedApps('alice')), []);
});

test('index.html promotes Public Namespaces above Recent Projects and wires clear/hide/restore/retry controls', () => {
    const publicNavPos = indexHtmlSource.indexOf('public-namespace-list-show');
    const visitedNavPos = indexHtmlSource.indexOf('visited-list-show');
    assert.ok(publicNavPos > 0 && visitedNavPos > 0);
    assert.ok(publicNavPos < visitedNavPos, 'Public namespaces nav should appear above Recent projects');
    assert.match(indexHtmlSource, /ng-click="goToAppHomePage\(app\.appId, app\.name\)"/);
    assert.match(indexHtmlSource, /class="public-ns-quick-card"/);
    assert.match(indexHtmlSource, /ng-click="clearVisitedApps\(\)"/);
    assert.match(indexHtmlSource, /ng-click="hideRecentVisitedApps\(\)"/);
    assert.match(indexHtmlSource, /ng-click="showRecentVisitedApps\(\)"/);
    assert.match(indexHtmlSource, /ng-click="retryLoadPageSetting\(\)"/);
    assert.match(indexHtmlSource, /hasStoredVisitedApps\(\)/);
});
