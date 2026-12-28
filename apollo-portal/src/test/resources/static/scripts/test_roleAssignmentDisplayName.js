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

function createSelect2Mock(selectorState) {
    return function $(selector) {
        if (!selectorState[selector]) {
            selectorState[selector] = {
                options: [],
                value: null,
                calls: []
            };
        }
        const state = selectorState[selector];
        const api = {
            select2(arg) {
                state.calls.push(['select2', arg]);
                if (arg === 'data') {
                    return state.options.filter(option => option.selected);
                }
                if (arg === 'val') {
                    state.value = arguments[1];
                }
                return api;
            },
            empty() {
                state.calls.push(['empty']);
                state.options = [];
                return api;
            },
            val(value) {
                state.calls.push(['val', value]);
                state.value = value;
                if (value === null || value === '') {
                    state.options = state.options.map(option => ({ ...option, selected: false }));
                }
                return api;
            },
            trigger(event) {
                state.calls.push(['trigger', event]);
                return api;
            },
            append() {
                return api;
            }
        };
        return api;
    };
}

function selectAjaxUser(state, incoming) {
    // Mirrors Select2 4.0.7: reuse cached option if same id already exists in <select>.
    const existing = state.options.find(option => String(option.id) === String(incoming.id));
    state.options.forEach(option => {
        option.selected = false;
    });
    if (existing) {
        existing.selected = true;
    } else {
        state.options.push({ ...incoming, selected: true });
    }
    state.value = incoming.id;
}

function noopPromise() {
    return {
        then() {
            return this;
        }
    };
}

function resolvedPromise(value) {
    return {
        then(onFulfilled) {
            if (onFulfilled) {
                onFulfilled(value);
            }
            return this;
        }
    };
}

function loadController(relativePath, moduleKey, globals) {
    const source = fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');
    let factory;
    const context = {
        ...globals,
        [moduleKey]: {
            controller(_name, definition) {
                factory = definition.at(-1);
            }
        }
    };
    vm.runInNewContext(source, context);
    assert.equal(typeof factory, 'function', 'Controller factory should be registered');
    return factory;
}

test('SettingController clears cached Select2 options so reselecting uses updated name', () => {
    const selectors = {};
    const $ = createSelect2Mock(selectors);
    const $scope = {
        appRoleUsers: { masterUsers: [] }
    };
    const factory = loadController(
        '../../../../main/resources/static/scripts/controller/SettingController.js',
        'setting_module',
        { $, toastr: { success() {}, warning() {}, error() {} } }
    );
    factory(
        $scope,
        { $$url: '?appid=demo-app' },
        { instant: key => key },
        { success() {}, warning() {}, error() {} },
        { load_app: () => noopPromise() },
        { parseParams: () => ({ appid: 'demo-app' }), errorMsg: () => 'err' },
        {
            has_assign_user_permission: () => noopPromise(),
            get_app_role_users: () => noopPromise(),
            assign_master_role: () => resolvedPromise({})
        },
        { find_organizations: () => noopPromise() }
    );

    const widgetKey = '.' + $scope.userSelectWidgetId;
    $(widgetKey);
    selectAjaxUser(selectors[widgetKey], { id: 'u-1', name: 'Old Name' });
    $scope.assignMasterRoleToUser();

    assert.deepEqual(Array.from($scope.appRoleUsers.masterUsers, u => ({ userId: u.userId, name: u.name })), [
        { userId: 'u-1', name: 'Old Name' }
    ]);
    assert.equal(selectors[widgetKey].options.length, 0);
    assert.equal(selectors[widgetKey].value, null);
    assert.deepEqual(selectors[widgetKey].calls.slice(-3), [
        ['empty'],
        ['val', null],
        ['trigger', 'change']
    ]);

    selectAjaxUser(selectors[widgetKey], { id: 'u-1', name: 'New Name' });
    $scope.assignMasterRoleToUser();
    assert.deepEqual(Array.from($scope.appRoleUsers.masterUsers, u => ({ userId: u.userId, name: u.name })), [
        { userId: 'u-1', name: 'Old Name' },
        { userId: 'u-1', name: 'New Name' }
    ]);
});

for (const [roleType, widgetProp, envProp, listProp, serviceMethod] of [
    ['ReleaseNamespace', 'releaseRoleWidgetId', 'releaseRoleSelectedEnv', 'releaseRoleUsers', 'assign_release_namespace_role'],
    ['ModifyNamespace', 'modifyRoleWidgetId', 'modifyRoleSelectedEnv', 'modifyRoleUsers', 'assign_modify_namespace_role']
]) {
    test(`NamespaceRoleController clears cached Select2 options for ${roleType}`, () => {
        const selectors = {};
        const $ = createSelect2Mock(selectors);
        const $scope = {
            rolesAssignedUsers: { releaseRoleUsers: [], modifyRoleUsers: [] },
            envRolesAssignedUsers: { DEV: { releaseRoleUsers: [], modifyRoleUsers: [] } }
        };
        const factory = loadController(
            '../../../../main/resources/static/scripts/controller/role/NamespaceRoleController.js',
            'role_module',
            { $, toastr: { success() {}, warning() {}, error() {} } }
        );
        factory(
            $scope,
            { $$url: '?appid=demo-app&namespaceName=application' },
            {},
            { instant: key => key },
            { success() {}, warning() {}, error() {} },
            {},
            {},
            { parseParams: () => ({ appid: 'demo-app', namespaceName: 'application' }), errorMsg: () => 'err' },
            { find_all_envs: () => noopPromise() },
            {
                has_assign_user_permission: () => noopPromise(),
                init_app_namespace_permission: () => noopPromise(),
                get_namespace_role_users: () => noopPromise(),
                get_namespace_env_role_users: () => noopPromise(),
                [serviceMethod]: () => resolvedPromise({}),
                assign_release_namespace_env_role: () => resolvedPromise({}),
                assign_modify_namespace_env_role: () => resolvedPromise({})
            }
        );

        const widgetKey = '.' + $scope[widgetProp];
        $(widgetKey);
        selectAjaxUser(selectors[widgetKey], { id: 'u-2', name: 'Initial Name' });
        $scope[envProp] = '';
        $scope.assignRoleToUser(roleType);

        assert.deepEqual(Array.from($scope.rolesAssignedUsers[listProp], u => ({ userId: u.userId, name: u.name })), [
            { userId: 'u-2', name: 'Initial Name' }
        ]);
        assert.equal(selectors[widgetKey].options.length, 0);
        assert.equal(selectors[widgetKey].value, null);
        assert.deepEqual(selectors[widgetKey].calls.slice(-3), [
            ['empty'],
            ['val', null],
            ['trigger', 'change']
        ]);

        selectAjaxUser(selectors[widgetKey], { id: 'u-2', name: 'Renamed User' });
        $scope[envProp] = 'DEV';
        $scope.assignRoleToUser(roleType);
        assert.deepEqual(Array.from($scope.envRolesAssignedUsers.DEV[listProp], u => ({ userId: u.userId, name: u.name })), [
            { userId: 'u-2', name: 'Renamed User' }
        ]);
        assert.equal(selectors[widgetKey].options.length, 0);
        assert.equal(selectors[widgetKey].value, null);
    });
}

for (const [roleType, widgetProp, listProp, serviceMethod] of [
    ['ReleaseNamespacesInCluster', 'releaseRoleWidgetId', 'releaseRoleUsers', 'assign_release_cluster_ns_role'],
    ['ModifyNamespacesInCluster', 'modifyRoleWidgetId', 'modifyRoleUsers', 'assign_modify_cluster_ns_role']
]) {
    test(`ClusterNamespaceRoleController preserves selected name and clears cached Select2 options for ${roleType}`, () => {
        const selectors = {};
        const $ = createSelect2Mock(selectors);
        const $scope = {
            rolesAssignedUsers: { releaseRoleUsers: [], modifyRoleUsers: [] }
        };
        const factory = loadController(
            '../../../../main/resources/static/scripts/controller/role/ClusterNamespaceRoleController.js',
            'role_module',
            { $, toastr: { success() {}, warning() {}, error() {} } }
        );
        factory(
            $scope,
            { $$url: '?appid=demo-app&env=DEV&clusterName=default' },
            {},
            { instant: key => key },
            { success() {}, warning() {}, error() {} },
            {},
            {},
            { parseParams: () => ({ appid: 'demo-app', env: 'DEV', clusterName: 'default' }), errorMsg: () => 'err' },
            {},
            {
                has_assign_user_permission: () => noopPromise(),
                init_cluster_ns_permission: () => noopPromise(),
                get_cluster_ns_role_users: () => noopPromise(),
                [serviceMethod]: () => resolvedPromise({})
            }
        );

        const widgetKey = '.' + $scope[widgetProp];
        $(widgetKey);
        selectAjaxUser(selectors[widgetKey], { id: 'u-3', name: 'Cluster User' });
        $scope.assignRoleToUser(roleType);

        assert.deepEqual(Array.from($scope.rolesAssignedUsers[listProp], u => ({ userId: u.userId, name: u.name })), [
            { userId: 'u-3', name: 'Cluster User' }
        ]);
        assert.equal(selectors[widgetKey].options.length, 0);
        assert.equal(selectors[widgetKey].value, null);
        assert.deepEqual(selectors[widgetKey].calls.slice(-3), [
            ['empty'],
            ['val', null],
            ['trigger', 'change']
        ]);

        selectAjaxUser(selectors[widgetKey], { id: 'u-3', name: 'Cluster User Renamed' });
        $scope.assignRoleToUser(roleType);
        assert.deepEqual(Array.from($scope.rolesAssignedUsers[listProp], u => ({ userId: u.userId, name: u.name })), [
            { userId: 'u-3', name: 'Cluster User' },
            { userId: 'u-3', name: 'Cluster User Renamed' }
        ]);
        assert.equal(selectors[widgetKey].options.length, 0);
        assert.equal(selectors[widgetKey].value, null);
    });
}

test('role membership templates render name with ID and expose data-user-id on every row', () => {
    const labelExpr = "ng-bind=\"user.name && user.name !== user.userId ? user.name + ' (' + user.userId + ')' : user.userId\"";
    const expectedCounts = [
        ['../../../../main/resources/static/app/setting.html', 1],
        ['../../../../main/resources/static/namespace/role.html', 4],
        ['../../../../main/resources/static/cluster/ns_role.html', 2]
    ];

    for (const [relativePath, expectedRowCount] of expectedCounts) {
        const html = fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');
        const labelMatches = html.split(labelExpr).length - 1;
        const dataUserIdMatches = html.split('data-user-id="{{user.userId}}"').length - 1;
        assert.equal(labelMatches, expectedRowCount, `${relativePath} should render name-and-ID label on all role rows`);
        assert.equal(dataUserIdMatches, expectedRowCount, `${relativePath} should expose data-user-id on all role rows`);
    }
});

function loadPortalHelpers() {
    const helperPath = path.resolve(__dirname, '../../../../../../e2e/portal-e2e/tests/helpers/portal-helpers.js');
    const source = fs.readFileSync(helperPath, 'utf8');
    const moduleObj = { exports: {} };
    const expectStub = (actual) => ({
        toBeTruthy() {
            assert.ok(actual);
        },
        toContain(item) {
            assert.ok(actual.includes(item), `Expected ${JSON.stringify(actual)} to contain ${item}`);
        },
        toBeVisible() {
            return Promise.resolve();
        }
    });
    const context = {
        module: moduleObj,
        exports: moduleObj.exports,
        require: (id) => {
            if (id === '@playwright/test') {
                return { expect: expectStub };
            }
            return require(id);
        },
        process,
        URL,
        RegExp,
        Array,
        Object,
        Promise,
        Set,
        Map,
        Date,
        Math,
        Error,
        encodeURIComponent,
        setTimeout
    };
    vm.runInNewContext(source, context, { filename: helperPath });
    return moduleObj.exports;
}

test('assignNamespaceRoleViaUiBySearch waits for initial role list rendering before capturing count', async () => {
    const { assignNamespaceRoleViaUiBySearch } = loadPortalHelpers();
    let initialListLoaded = false;
    let renderedRows = [];
    let countReadAfterInitialRender = false;
    const scope = {
        hasAssignUserPermission: true,
        rolesAssignedUsers: undefined
    };

    const fakeSection = {
        querySelector(sel) {
            if (sel.includes('ModifyNamespace')) {
                return { closest: () => fakeRoleSection };
            }
            return null;
        }
    };
    const fakeRoleSection = {
        querySelectorAll(sel) {
            if (sel.includes('rolesAssignedUsers.modifyRoleUsers')) {
                return renderedRows.map((user) => ({
                    getAttribute(name) {
                        return name === 'data-user-id' ? user.userId : null;
                    }
                }));
            }
            return [];
        }
    };

    const makeLocator = (selector) => ({
        first() { return this; },
        filter() { return this; },
        locator(sub) { return makeLocator(`${selector} >> ${sub}`); },
        async waitFor() {},
        async click() {},
        async fill() {},
        async innerText() { return 'alice | Alice Smith | alice@example.com'; },
        async count() {
            countReadAfterInitialRender = initialListLoaded;
            return renderedRows.length;
        }
    });

    const page = {
        async goto() {},
        locator: makeLocator,
        context() {
            return {
                request: {
                    async delete() {
                        return { status: () => 200 };
                    }
                }
            };
        },
        async waitForResponse() {
            return { status: () => 200 };
        },
        async waitForFunction(fn, arg) {
            const browserContext = {
                arg,
                document: {
                    querySelector(sel) {
                        return sel === 'section.panel[ng-controller="NamespaceRoleController"]' ? fakeSection : null;
                    }
                },
                window: {
                    angular: {
                        element(el) {
                            assert.equal(el, fakeSection);
                            return { scope: () => scope };
                        }
                    }
                }
            };
            const evalPredicate = () => vm.runInNewContext(`(${fn.toString()})(arg)`, browserContext);
            // Before initial role-users finishes loading, waitForFunction must remain false.
            assert.equal(evalPredicate(), false);
            // Scope updated but DOM not yet digested: must still remain false.
            scope.rolesAssignedUsers = { modifyRoleUsers: [{ userId: 'owner-1', name: 'Owner' }] };
            assert.equal(evalPredicate(), false);
            // DOM row created before data-user-id interpolation settles: must still remain false.
            renderedRows = [{ userId: '{{user.userId}}', name: 'Owner' }];
            assert.equal(evalPredicate(), false);
            // Once Angular renders the row with data-user-id, predicate turns true.
            renderedRows = [{ userId: 'owner-1', name: 'Owner' }];
            initialListLoaded = true;
            assert.equal(evalPredicate(), true);
        }
    };

    const result = await assignNamespaceRoleViaUiBySearch(page, 'demo-app', 'application', {
        roleType: 'ModifyNamespace',
        userKeyword: 'alice'
    });
    assert.equal(countReadAfterInitialRender, true);
    assert.equal(result.memberCountBeforeGrant, 1);
    assert.equal(result.selectedUserId, 'alice');
});

test('revokeNamespaceRoleViaUi matches exact data-user-id within requested role and environment', async () => {
    const { revokeNamespaceRoleViaUi } = loadPortalHelpers();

    async function runRevoke(options) {
        const locatorCalls = [];
        const makeLocator = (chain) => ({
            first() { return makeLocator([...chain, 'first()']); },
            filter(filterOpts) {
                return makeLocator([...chain, `filter(${filterOpts.has ? 'has' : JSON.stringify(filterOpts)})`]);
            },
            locator(sel) {
                const next = [...chain, sel];
                locatorCalls.push(next.join(' >> '));
                return makeLocator(next);
            },
            async waitFor() {},
            async click() {}
        });

        const page = {
            async goto() {},
            locator(sel) {
                locatorCalls.push(sel);
                return makeLocator([sel]);
            },
            async waitForResponse() {
                return { status: () => 200 };
            }
        };

        await revokeNamespaceRoleViaUi(page, 'demo-app', 'application', options);
        return locatorCalls;
    }

    const allEnvCalls = await runRevoke({ roleType: 'ModifyNamespace', userId: 'alice', env: '' });
    assert.ok(
        allEnvCalls.some((c) =>
            c.includes('.item-container:not([ng-repeat="env in envs"])')
            && c.includes('.btn-group.item-info[ng-repeat="user in rolesAssignedUsers.modifyRoleUsers"][data-user-id="alice"]')
        ),
        `Expected AllEnv exact data-user-id selector, got: ${JSON.stringify(allEnvCalls)}`
    );

    const specificEnvCalls = await runRevoke({ roleType: 'ReleaseNamespace', userId: 'corp\\alice"1', env: 'LOCAL' });
    assert.ok(
        specificEnvCalls.some((c) =>
            c.includes('.item-container[ng-repeat="env in envs"]')
            && c.includes('.btn-group.item-info[ng-repeat="user in envRolesAssignedUsers[env].releaseRoleUsers"][data-user-id="corp\\\\alice\\"1"]')
        ),
        `Expected env-scoped escaped data-user-id selector, got: ${JSON.stringify(specificEnvCalls)}`
    );
});
