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
    envsRejected = false,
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
        find_all_envs: () => (envsRejected ? Promise.reject(new Error('503')) : Promise.resolve(envs))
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
    appExists = true,
    localStorageImpl = createMemoryStorage(),
    sessionStorageImpl = createMemoryStorage(),
    navTreeNodes = [
        { env: 'PRO', clusters: [{ name: 'default' }] },
        { env: 'DEV', clusters: [{ name: 'default' }, { name: 'canary' }] }
    ],
    deferNavTree = false,
    deferMissEnvs = false
} = {}) {
    const { AppUtil, $window } = loadAppUtil(localStorageImpl, '');
    let controllerFn;
    let treeviewConfig = null;
    const emittedEvents = [];
    const missingNamespaceCalls = [];
    const toastrCalls = { success: [], info: [], warning: [], error: [] };
    const navTreeDeferred = deferNavTree ? createDeferred() : null;
    const missEnvsDeferred = deferMissEnvs ? createDeferred() : null;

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
        load: appId => (appExists
            ? Promise.resolve({
                appId,
                orgName: 'Org',
                orgId: 'ORG1',
                ownerDisplayName: 'Alice',
                ownerName: 'alice'
            })
            : Promise.reject({ status: 404, data: { message: 'Not found' } })),
        load_nav_tree: () => {
            const payload = {
                entities: navTreeNodes.map(node => ({ code: 200, body: node }))
            };
            return navTreeDeferred ? navTreeDeferred.promise.then(() => payload) : Promise.resolve(payload);
        },
        find_miss_envs: () => (missEnvsDeferred
            ? missEnvsDeferred.promise.then(() => ({ entities: [] }))
            : Promise.resolve({ entities: [] })),
        find_missing_namespaces: (appId, env, clusterName) => {
            missingNamespaceCalls.push({ appId, env, clusterName });
            return Promise.resolve({ entities: [] });
        }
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
        missingNamespaceCalls,
        toastrCalls,
        getTreeviewConfig: () => treeviewConfig,
        async finishNavTree() {
            navTreeDeferred.resolve();
            await flushMicrotasks();
        },
        async finishMissEnvs() {
            missEnvsDeferred.resolve();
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

test('AppUtil uses per-user localStorage keys, migrates legacy entries, and propagates persistence failure', () => {
    const storage = createMemoryStorage({
        ApolloPortalUserPrefsV1: JSON.stringify({
            alice: { defaultEnv: 'PRO' },
            bob: { defaultEnv: 'DEV' }
        })
    });
    const { AppUtil } = loadAppUtil(storage);

    // Reads legacy entries and isolates updates into separate per-user keys
    assert.equal(AppUtil.getUserPreferences('alice').defaultEnv, 'PRO');
    assert.equal(AppUtil.updateUserPreference('alice', 'defaultEnv', 'UAT'), true);
    assert.ok(storage.keys().includes('ApolloPortalUserPrefsV1:alice'));
    assert.equal(AppUtil.getUserPreferences('alice').defaultEnv, 'UAT');
    assert.equal(AppUtil.getUserPreferences('bob').defaultEnv, 'DEV');

    // Resetting clears both dedicated key and legacy entry without resurrecting old value
    assert.equal(AppUtil.updateUserPreference('alice', 'defaultEnv', null), true);
    assert.equal(AppUtil.getUserPreferences('alice').defaultEnv, undefined);
    assert.equal(AppUtil.getUserPreferences('bob').defaultEnv, 'DEV');

    // Failed write returns false
    const readOnlyStorage = createMemoryStorage(
        { 'ApolloPortalUserPrefsV1:alice': JSON.stringify({ defaultEnv: 'PRO' }) },
        { throwOnSet: true, throwOnRemove: true }
    );
    const { AppUtil: failUtil } = loadAppUtil(readOnlyStorage);
    assert.equal(failUtil.updateUserPreference('alice', 'defaultEnv', 'DEV'), false);
    assert.equal(failUtil.updateUserPreference('alice', 'defaultEnv', null), false);
    assert.equal(failUtil.getUserPreferences('alice').defaultEnv, 'PRO');
});

test('apollonav deduplicates canonical env names, handles empty env list reset, and guards storage failure', async () => {
    const storage = createMemoryStorage({
        'ApolloPortalUserPrefsV1:alice': JSON.stringify({ defaultEnv: 'UAT' }),
        'ApolloPortalUserPrefsV1:bob': JSON.stringify({ defaultEnv: 'DEV' })
    });

    // Duplicate canonical entries (FAT, FWS, FAT, DEV) deduplicated preserving first-seen order
    const dedupNav = await loadApolloNavDirective({
        userId: 'alice',
        envs: ['FAT', 'FWS', 'FAT', 'DEV'],
        localStorageImpl: storage
    });
    assert.deepEqual(plain(dedupNav.scope.availableEnvs), ['FAT', 'DEV']);
    assert.equal(dedupNav.scope.isSavedDefaultEnvUnavailable(), true);

    // Selecting an active env updates only alice
    dedupNav.scope.setPreferredDefaultEnv('DEV');
    assert.equal(dedupNav.scope.preferredDefaultEnv, 'DEV');
    assert.equal(dedupNav.AppUtil.getUserPreferences('alice').defaultEnv, 'DEV');
    assert.equal(dedupNav.AppUtil.getUserPreferences('bob').defaultEnv, 'DEV');

    // Successful empty env response keeps Reset reachable and marks saved env unavailable
    const emptyEnvNav = await loadApolloNavDirective({
        userId: 'alice',
        envs: [],
        localStorageImpl: storage
    });
    assert.equal(emptyEnvNav.scope.showDefaultEnvMenu(), true);
    assert.equal(emptyEnvNav.scope.isSavedDefaultEnvUnavailable(), true);
    emptyEnvNav.scope.setPreferredDefaultEnv('');
    assert.equal(emptyEnvNav.scope.preferredDefaultEnv, '');
    assert.equal(emptyEnvNav.AppUtil.getUserPreferences('alice').defaultEnv, undefined);

    // Storage write failure retains previous preferredDefaultEnv and reports error toast
    const failStorage = createMemoryStorage(
        { 'ApolloPortalUserPrefsV1:alice': JSON.stringify({ defaultEnv: 'PRO' }) },
        { throwOnSet: true, throwOnRemove: true }
    );
    const failNav = await loadApolloNavDirective({
        userId: 'alice',
        envs: ['PRO', 'DEV'],
        localStorageImpl: failStorage
    });
    failNav.scope.setPreferredDefaultEnv('DEV');
    assert.equal(failNav.scope.preferredDefaultEnv, 'PRO');
    assert.equal(failNav.toastrCalls.success.length, 0);
    assert.equal(failNav.toastrCalls.error.length, 1);

    failNav.scope.setPreferredDefaultEnv('');
    assert.equal(failNav.scope.preferredDefaultEnv, 'PRO');
    assert.equal(failNav.toastrCalls.error.length, 2);
});

test('portal-config-xss compatibility: sessionStorage[appId].cluster is immediately readable even when app is missing', async () => {
    const payload = '<script>window.clusterXssHits.push("script")</script>';
    const session = createMemoryStorage();

    // First visit with missing app (404) and explicit URL env + cluster
    const firstCtx = await loadConfigBaseInfoController({
        url: '/appid=xss-regression-missing-app&env=LOCAL&cluster=' + encodeURIComponent(payload),
        userId: 'test-user',
        appExists: false,
        sessionStorageImpl: session
    });
    assert.equal(firstCtx.$rootScope.pageContext.clusterName, payload);
    assert.equal(JSON.parse(session.getItem('xss-regression-missing-app')).cluster, payload);

    // Revisit without cluster in URL replays saved cluster
    const revisitCtx = await loadConfigBaseInfoController({
        url: '/appid=xss-regression-missing-app&env=LOCAL',
        userId: 'test-user',
        appExists: false,
        sessionStorageImpl: session
    });
    assert.equal(revisitCtx.$rootScope.pageContext.clusterName, payload);
    assert.equal(JSON.parse(session.getItem('xss-regression-missing-app')).cluster, payload);

    // Pre-seeded legacy sessionStorage (without userId) replays cluster cleanly
    const legacySession = createMemoryStorage({
        'xss-regression-missing-app': JSON.stringify({ env: 'LOCAL', cluster: payload })
    });
    const legacyCtx = await loadConfigBaseInfoController({
        url: '/appid=xss-regression-missing-app&env=LOCAL',
        userId: 'test-user',
        appExists: false,
        sessionStorageImpl: legacySession
    });
    assert.equal(legacyCtx.$rootScope.pageContext.clusterName, payload);
    assert.equal(JSON.parse(legacySession.getItem('xss-regression-missing-app')).cluster, payload);
});

test('SAFETY: explicit URL env/cluster NEVER falls back to another environment such as PRO', async () => {
    const userPrefsStorage = createMemoryStorage({
        'ApolloPortalUserPrefsV1:alice': JSON.stringify({ defaultEnv: 'PRO' })
    });

    // Explicit env=FAT missing from navTree (e.g. FAT outage) MUST stay FAT, never switch to PRO!
    const outageCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app&env=FAT',
        localStorageImpl: userPrefsStorage,
        sessionStorageImpl: createMemoryStorage(),
        navTreeNodes: [
            { env: 'PRO', clusters: [{ name: 'default' }] },
            { env: 'DEV', clusters: [{ name: 'default' }] }
        ]
    });
    assert.equal(outageCtx.$rootScope.pageContext.env, 'FAT');
    assert.equal(outageCtx.toastrCalls.info.length, 0);

    // Explicit env=DEV&cluster=canary where canary is missing MUST stay canary, never substitute default!
    const clusterCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app&env=DEV&cluster=canary',
        localStorageImpl: userPrefsStorage,
        sessionStorageImpl: createMemoryStorage(),
        navTreeNodes: [
            { env: 'PRO', clusters: [{ name: 'default' }] },
            { env: 'DEV', clusters: [{ name: 'default' }] }
        ]
    });
    assert.equal(clusterCtx.$rootScope.pageContext.env, 'DEV');
    assert.equal(clusterCtx.$rootScope.pageContext.clusterName, 'canary');
});

test('ConfigBaseInfoController resolves env priority and isolates same-tab user switches', async () => {
    const prefsStorage = createMemoryStorage({
        'ApolloPortalUserPrefsV1:alice': JSON.stringify({ defaultEnv: 'PRO' }),
        'ApolloPortalUserPrefsV1:bob': JSON.stringify({ defaultEnv: 'DEV' })
    });
    const sharedTabSession = createMemoryStorage();

    // 1. Alice opens app without URL env -> uses Alice's userPref (PRO), does NOT pollute session env
    const aliceCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        userId: 'alice',
        localStorageImpl: prefsStorage,
        sessionStorageImpl: sharedTabSession,
        navTreeNodes: [
            { env: 'FAT', clusters: [{ name: 'default' }] },
            { env: 'PRO', clusters: [{ name: 'default' }] },
            { env: 'DEV', clusters: [{ name: 'default' }] }
        ]
    });
    assert.equal(aliceCtx.$rootScope.pageContext.env, 'PRO');
    assert.equal(JSON.parse(sharedTabSession.getItem('demo-app')).env, '');

    // 2. Alice explicitly selects PRO in treeview -> saved as Alice's session scene
    aliceCtx.getTreeviewConfig().onNodeSelected({}, { text: 'PRO' });
    assert.deepEqual(JSON.parse(sharedTabSession.getItem('demo-app')), {
        env: 'PRO',
        cluster: 'default',
        userId: 'alice'
    });

    // 3. Same tab switches to Bob -> Alice's session scene is ignored, Bob gets Bob's userPref (DEV)!
    const bobCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        userId: 'bob',
        localStorageImpl: prefsStorage,
        sessionStorageImpl: sharedTabSession,
        navTreeNodes: [
            { env: 'FAT', clusters: [{ name: 'default' }] },
            { env: 'PRO', clusters: [{ name: 'default' }] },
            { env: 'DEV', clusters: [{ name: 'default' }] }
        ]
    });
    assert.equal(bobCtx.$rootScope.pageContext.env, 'DEV');

    // 4. Bob explicitly selects FAT -> Bob returning without URL env stays on FAT (session > userPref)
    bobCtx.getTreeviewConfig().onNodeSelected({}, { text: 'FAT' });
    const bobReturnCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        userId: 'bob',
        localStorageImpl: prefsStorage,
        sessionStorageImpl: sharedTabSession,
        navTreeNodes: [
            { env: 'FAT', clusters: [{ name: 'default' }] },
            { env: 'PRO', clusters: [{ name: 'default' }] },
            { env: 'DEV', clusters: [{ name: 'default' }] }
        ]
    });
    assert.equal(bobReturnCtx.$rootScope.pageContext.env, 'FAT');
});

test('Temporary fallback does not overwrite userPref or remembered session scene, and namespace discovery waits for resolution', async () => {
    const prefsStorage = createMemoryStorage({
        'ApolloPortalUserPrefsV1:alice': JSON.stringify({ defaultEnv: 'UAT' })
    });
    const tabSession = createMemoryStorage();

    // UAT unavailable -> falls back temporarily to PRO without overwriting sessionStorage env
    const outageCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        userId: 'alice',
        localStorageImpl: prefsStorage,
        sessionStorageImpl: tabSession,
        navTreeNodes: [
            { env: 'UAT', clusters: [] },
            { env: 'PRO', clusters: [{ name: 'default' }] }
        ]
    });
    assert.equal(outageCtx.$rootScope.pageContext.env, 'PRO');
    assert.equal(outageCtx.toastrCalls.info.length, 1);
    assert.equal(JSON.parse(tabSession.getItem('demo-app')).env, '');

    // When UAT recovers on reload in same tab, Alice's userPref (UAT) is consulted again!
    const recoveredCtx = await loadConfigBaseInfoController({
        url: '/appid=demo-app',
        userId: 'alice',
        localStorageImpl: prefsStorage,
        sessionStorageImpl: tabSession,
        navTreeNodes: [
            { env: 'UAT', clusters: [{ name: 'custom-cluster' }] },
            { env: 'PRO', clusters: [{ name: 'default' }] }
        ],
        deferNavTree: true,
        deferMissEnvs: true
    });
    // findMissEnvs finishes BEFORE loadNavTree -> must NOT query default cluster yet!
    await recoveredCtx.finishMissEnvs();
    assert.deepEqual(recoveredCtx.missingNamespaceCalls, []);

    // Once loadNavTree finishes and selects UAT/custom-cluster, findMissingNamespaces runs against resolved target
    await recoveredCtx.finishNavTree();
    assert.equal(recoveredCtx.$rootScope.pageContext.env, 'UAT');
    assert.equal(recoveredCtx.$rootScope.pageContext.clusterName, 'custom-cluster');
    assert.deepEqual(recoveredCtx.missingNamespaceCalls, [
        { appId: 'demo-app', env: 'UAT', clusterName: 'custom-cluster' }
    ]);
});

test('nav.html exposes default environment selector with track by env and empty-list reset support', () => {
    assert.match(navHtmlSource, /showDefaultEnvMenu\(\)/);
    assert.match(navHtmlSource, /ng-repeat="env in availableEnvs track by env"/);
    assert.match(navHtmlSource, /Common\.Nav\.DefaultEnv/);
    assert.match(navHtmlSource, /Common\.Nav\.DefaultEnvSystem/);
    assert.match(navHtmlSource, /ng-click="setPreferredDefaultEnv\(''\)"/);
    assert.match(navHtmlSource, /ng-click="setPreferredDefaultEnv\(env\)"/);
    assert.match(navHtmlSource, /isSavedDefaultEnvUnavailable\(\)/);
    assert.match(navHtmlSource, /Common\.Nav\.UserToken/);
    assert.match(navHtmlSource, /Common\.Nav\.Logout/);
});
