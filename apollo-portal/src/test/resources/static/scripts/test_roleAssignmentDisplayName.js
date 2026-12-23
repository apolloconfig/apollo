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
