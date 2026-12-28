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
const directiveSource = fs.readFileSync(path.join(staticRoot, 'scripts/directive/directive.js'), 'utf8');
const configBaseControllerSource = fs.readFileSync(
    path.join(staticRoot, 'scripts/controller/config/ConfigBaseInfoController.js'), 'utf8');
const navHtmlSource = fs.readFileSync(path.join(staticRoot, 'views/common/nav.html'), 'utf8');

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

function loadAppUtil(localStorageImpl = createMemoryStorage(), prefixLocation = '') {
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

async function loadApolloNavDirective({
    userId = 'alice',
    userDisplayName = 'Alice',
    envs = ['PRO', 'DEV'],
    localStorageImpl = createMemoryStorage()
} = {}) {
    const { AppUtil, $window } = loadAppUtil(localStorageImpl);
    const directives = {};
    const toastrCalls = { success: [], info: [], warning: [], error: [] };

    const $ = () => ({
        on() {},
        select2() {}
    });

    vm.runInNewContext(directiveSource, {
        directive_module: {
            directive(name, fn) {
                directives[name] = fn;
            }
        },
        $,
        document: {},
        localStorage: localStorageImpl
    });

    const $translate = Object.assign(
        key => Promise.resolve(key),
        {
            instant(key, params) {
                return params ? `${key}:${JSON.stringify(params)}` : key;
            },
            use() {}
        }
    );
    const toastr = {
        success: msg => toastrCalls.success.push(msg),
        info: msg => toastrCalls.info.push(msg),
        warning: msg => toastrCalls.warning.push(msg),
        error: msg => toastrCalls.error.push(msg)
    };
    const AppService = {};
    const EnvService = {
        find_all_envs: () => Promise.resolve(envs)
    };
    const UserService = {
        load_user: () => Promise.resolve({ userId, name: userDisplayName })
    };
    const CommonService = {
        getPageSetting: () => Promise.resolve({})
    };
    const PermissionService = {
        has_root_permission: () => Promise.resolve({ hasPermission: false })
    };

    const definition = directives.apollonav(
        null, $window, $translate, toastr, AppUtil, AppService, EnvService, UserService,
        CommonService, PermissionService
    );
    const scope = { $apply: fn => fn() };
    definition.link(scope, {}, {});
    await flushMicrotasks();

    return { scope, AppUtil, toastrCalls };
}

async function loadConfigBaseInfoController({
    url = '/appid=demo-app',
    userId = 'alice',
    localStorageImpl = createMemoryStorage(),
    sessionStorageImpl = createMemoryStorage(),
    navTreeNodes = [
        { env: 'PRO', clusters: [{ name: 'default' }] },
        { env: 'DEV', clusters: [{ name: 'default' }, { name: 'canary' }] }
    ],
    deferNavTree = false
} = {}) {
    const { AppUtil, $window } = loadAppUtil(localStorageImpl, '');
    let controllerFn;
    let treeviewConfig = null;
    const emittedEvents = [];
    const toastrCalls = { success: [], info: [], warning: [], error: [] };
    let resolveNavTree;

    const $ = selector => ({
        removeClass() {},
        treeview(cfg) {
            if (selector === '#treeview' && typeof cfg === 'object') {
                treeviewConfig = cfg;
            }
        },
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
    const $translate = {
        instant(key, params) {
            return params ? `${key}:${JSON.stringify(params)}` : key;
        }
    };
    const toastr = {
        success: msg => toastrCalls.success.push(msg),
        info: msg => toastrCalls.info.push(msg),
        warning: msg => toastrCalls.warning.push(msg),
        error: msg => toastrCalls.error.push(msg)
    };
    const EventManager = {
        EventType: { CHANGE_ENV_CLUSTER: 'CHANGE_ENV_CLUSTER', REFRESH_NAMESPACE: 'REFRESH_NAMESPACE' },
        subscribe() {},
        emit(event, payload) {
            emittedEvents.push({ event, payload });
        }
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
        load_nav_tree: () => {
            const payload = {
                entities: navTreeNodes.map(node => ({ code: 200, body: node }))
            };
            if (deferNavTree) {
                return new Promise(resolve => {
                    resolveNavTree = () => resolve(payload);
                });
            }
            return Promise.resolve(payload);
        },
        find_miss_envs: () => Promise.resolve({ entities: [] }),
        find_missing_namespaces: () => Promise.resolve({ entities: [] })
    };
    const FavoriteService = { findFavorites: () => Promise.resolve([]) };
    const PermissionService = {
        has_create_namespace_permission: () => Promise.resolve({ hasPermission: true }),
        has_create_cluster_permission: () => Promise.resolve({ hasPermission: true }),
        has_assign_user_permission: () => Promise.resolve({ hasPermission: true })
    };

    controllerFn($rootScope, $scope, $window, $location, $translate, toastr, EventManager, UserService,
        AppService, FavoriteService, PermissionService, AppUtil);
    await flushMicrotasks();

    return {
        AppUtil,
        $rootScope,
        $scope,
        sessionStorageImpl,
        emittedEvents,
        toastrCalls,
        getTreeviewConfig: () => treeviewConfig,
        async finishNavTree() {
            resolveNavTree();
            await flushMicrotasks();
        }
    };
}

test('AppUtil.normalizeEnvName handles casing, whitespace, aliases, and invalid inputs', () => {
    const { AppUtil } = loadAppUtil();
    assert.equal(AppUtil.normalizeEnvName(' dev '), 'DEV');
    assert.equal(AppUtil.normalizeEnvName('prod'), 'PRO');
    assert.equal(AppUtil.normalizeEnvName('PROD'), 'PRO');
    assert.equal(AppUtil.normalizeEnvName('fws'), 'FAT');
    assert.equal(AppUtil.normalizeEnvName('Uat'), 'UAT');
    assert.equal(AppUtil.normalizeEnvName('   '), '');
    assert.equal(AppUtil.normalizeEnvName(null), '');
    assert.equal(AppUtil.normalizeEnvName(undefined), '');
});

test('apollonav manages per-user default environment and flags unavailable saved environments', async () => {
    const storage = createMemoryStorage({
        ApolloPortalUserPrefsV1: JSON.stringify({
            alice: { defaultEnv: 'UAT' },
            bob: { defaultEnv: 'DEV' }
        })
    });

    const aliceNav = await loadApolloNavDirective({
        userId: 'alice',
        envs: ['PRO', 'DEV'],
        localStorageImpl: storage
    });

    assert.deepEqual(plain(aliceNav.scope.availableEnvs), ['PRO', 'DEV']);
    assert.equal(aliceNav.scope.preferredDefaultEnv, 'UAT');
    assert.equal(aliceNav.scope.isSavedDefaultEnvUnavailable(), true);

    // Selecting an active env updates preference per user without affecting bob
    aliceNav.scope.setPreferredDefaultEnv('prod');
    assert.equal(aliceNav.scope.preferredDefaultEnv, 'PRO');
    assert.equal(aliceNav.scope.isPreferredDefaultEnv('PRO'), true);
    assert.equal(aliceNav.scope.isSavedDefaultEnvUnavailable(), false);
    assert.equal(aliceNav.AppUtil.getUserPreferences('alice').defaultEnv, 'PRO');
    assert.equal(aliceNav.AppUtil.getUserPreferences('bob').defaultEnv, 'DEV');
    assert.equal(aliceNav.toastrCalls.success.length, 1);

    // Clearing resets to follow system default while keeping bob intact
    aliceNav.scope.setPreferredDefaultEnv('');
    assert.equal(aliceNav.scope.preferredDefaultEnv, '');
    assert.equal(aliceNav.AppUtil.getUserPreferences('alice').defaultEnv, undefined);
    assert.equal(aliceNav.AppUtil.getUserPreferences('bob').defaultEnv, 'DEV');
    assert.equal(aliceNav.toastrCalls.success.length, 2);
});

test('ConfigBaseInfoController resolves env priority strictly: URL > sessionStorage > userPref > cluster envs[0]', async () => {
    const userPrefsStorage = createMemoryStorage({
        ApolloPortalUserPrefsV1: JSON.stringify({ alice: { defaultEnv: 'DEV' } })
    });

    // 1. URL env wins over sessionStorage, userPref, and nodes[0]
    //    and does not leak a custom cluster from a different sessionStorage env
    const urlCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app&env=FAT',
        localStorageImpl: userPrefsStorage,
        sessionStorageImpl: createMemoryStorage({
            'demo-app': JSON.stringify({ env: 'PRO', cluster: 'canary' })
        }),
        navTreeNodes: [
            { env: 'PRO', clusters: [{ name: 'default' }, { name: 'canary' }] },
            { env: 'DEV', clusters: [{ name: 'default' }] },
            { env: 'FAT', clusters: [{ name: 'default' }, { name: 'canary' }] }
        ]
    });
    assert.equal(urlCtx.$rootScope.pageContext.env, 'FAT');
    assert.equal(urlCtx.$rootScope.pageContext.clusterName, 'default');

    // 2. sessionStorage wins over userPref and nodes[0] when URL has no env
    const sessionCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        localStorageImpl: userPrefsStorage,
        sessionStorageImpl: createMemoryStorage({
            'demo-app': JSON.stringify({ env: 'PRO', cluster: 'default' })
        })
    });
    assert.equal(sessionCtx.$rootScope.pageContext.env, 'PRO');

    // 3. userPref wins over nodes[0] when URL and sessionStorage are absent
    const prefCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        localStorageImpl: userPrefsStorage,
        sessionStorageImpl: createMemoryStorage()
    });
    assert.equal(prefCtx.$rootScope.pageContext.env, 'DEV');
    assert.deepEqual(JSON.parse(prefCtx.sessionStorageImpl.getItem('demo-app')), {
        env: 'DEV',
        cluster: 'default'
    });
    assert.equal(prefCtx.toastrCalls.info.length, 0);

    // 4. Cluster envs[0] is selected when no URL, sessionStorage, or userPref is set
    //    and sessionStorage is NOT polluted with empty env before loadNavTree resolves
    const defaultSession = createMemoryStorage();
    const defaultCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        localStorageImpl: createMemoryStorage(),
        sessionStorageImpl: defaultSession,
        deferNavTree: true
    });
    assert.equal(defaultSession.getItem('demo-app'), null);
    await defaultCtx.finishNavTree();
    assert.equal(defaultCtx.$rootScope.pageContext.env, 'PRO');
    assert.deepEqual(JSON.parse(defaultSession.getItem('demo-app')), {
        env: 'PRO',
        cluster: 'default'
    });
});

test('ConfigBaseInfoController falls back safely when saved default env or cluster is unavailable', async () => {
    const storage = createMemoryStorage({
        ApolloPortalUserPrefsV1: JSON.stringify({ alice: { defaultEnv: 'UAT' } })
    });
    const session = createMemoryStorage();
    const ctx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        localStorageImpl: storage,
        sessionStorageImpl: session,
        navTreeNodes: [
            { env: 'UAT', clusters: [] },
            { env: 'PRO', clusters: [{ name: 'default' }] },
            { env: 'DEV', clusters: [{ name: 'default' }] }
        ]
    });

    // UAT has no clusters -> falls back cleanly to PRO (first valid node with clusters)
    assert.equal(ctx.$rootScope.pageContext.env, 'PRO');
    assert.equal(ctx.$rootScope.pageContext.clusterName, 'default');
    assert.deepEqual(JSON.parse(session.getItem('demo-app')), { env: 'PRO', cluster: 'default' });
    assert.equal(ctx.toastrCalls.info.length, 1);
    assert.equal(ctx.getTreeviewConfig().data[0].text, 'PRO');
    assert.equal(ctx.getTreeviewConfig().data[0].state.selected, true);

    // Alias matching: userPref='prod' resolves to canonical 'PRO' without fallback toast
    const aliasStorage = createMemoryStorage({
        ApolloPortalUserPrefsV1: JSON.stringify({ alice: { defaultEnv: 'prod' } })
    });
    const aliasCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        localStorageImpl: aliasStorage,
        sessionStorageImpl: createMemoryStorage(),
        navTreeNodes: [
            { env: 'DEV', clusters: [{ name: 'default' }] },
            { env: 'PRO', clusters: [{ name: 'custom-cluster' }] }
        ]
    });
    assert.equal(aliasCtx.$rootScope.pageContext.env, 'PRO');
    assert.equal(aliasCtx.$rootScope.pageContext.clusterName, 'custom-cluster');
    assert.equal(aliasCtx.toastrCalls.info.length, 0);
});

test('nav.html exposes default environment selector while preserving UserToken and Logout items', () => {
    assert.match(navHtmlSource, /Common\.Nav\.DefaultEnv/);
    assert.match(navHtmlSource, /Common\.Nav\.DefaultEnvSystem/);
    assert.match(navHtmlSource, /ng-click="setPreferredDefaultEnv\(''\)"/);
    assert.match(navHtmlSource, /ng-click="setPreferredDefaultEnv\(env\)"/);
    assert.match(navHtmlSource, /isSavedDefaultEnvUnavailable\(\)/);
    assert.match(navHtmlSource, /Common\.Nav\.UserToken/);
    assert.match(navHtmlSource, /Common\.Nav\.Logout/);
});
