/*
 * Copyright 2024 Apollo Authors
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
 *
 */
index_module.controller('IndexController', ['$scope', '$window', '$location', '$translate', 'toastr', 'AppUtil', 'AppService',
    'UserService', 'FavoriteService', 'NamespaceService', 'CommonService',
    IndexController]
)


function IndexController($scope, $window, $location, $translate, toastr, AppUtil, AppService, UserService, FavoriteService, NamespaceService, CommonService) {

    var TAB_NAME_TO_CONTENT = {
        my: '1',
        favorites: '2',
        public: '3',
        recent: '4'
    };
    var CONTENT_TO_TAB_NAME = {
        '1': 'my',
        '2': 'favorites',
        '3': 'public',
        '4': 'recent'
    };
    var PUBLIC_NAMESPACE_QUICK_LIMIT = 8;

    $scope.userId = '';
    $scope.whichContent = resolveInitialTab();
    $scope.pageSetting = {
        homeRecentVisitedAppsEnabled: true,
        homePublicNamespaceQuickEntryEnabled: true
    };
    $scope.hideRecentVisited = false;
    $scope.publicNamespaceQuickCollapsed = false;
    $scope.publicNamespaceQuick = { filter: '' };
    $scope.quickPublicNamespaces = [];
    $scope.quickPublicNamespaceMatchCount = 0;

    $scope.getUserCreatedApps = getUserCreatedApps;
    $scope.getUserFavorites = getUserFavorites;
    $scope.getPublicNamespaces = getPublicNamespaces;
    $scope.goToAppHomePage = goToAppHomePage;
    $scope.goToCreateAppPage = goToCreateAppPage;
    $scope.toggleOperationBtn = toggleOperationBtn;
    $scope.toTop = toTop;
    $scope.deleteFavorite = deleteFavorite;
    $scope.morePublicNamespace = morePublicNamespace;
    $scope.changeContent = changeContent;
    $scope.isRecentVisitedFeatureEnabled = isRecentVisitedFeatureEnabled;
    $scope.isRecentVisitedVisible = isRecentVisitedVisible;
    $scope.isPublicNamespaceQuickEntryVisible = isPublicNamespaceQuickEntryVisible;
    $scope.togglePublicNamespaceQuickCard = togglePublicNamespaceQuickCard;
    $scope.updateQuickPublicNamespaces = updateQuickPublicNamespaces;
    $scope.clearVisitedApps = clearVisitedApps;
    $scope.hideRecentVisitedApps = hideRecentVisitedApps;
    $scope.showRecentVisitedApps = showRecentVisitedApps;

    function resolveInitialTab() {
        var params = AppUtil.parseParams($location.url(), true);
        if (params && params.tab && TAB_NAME_TO_CONTENT[params.tab]) {
            return TAB_NAME_TO_CONTENT[params.tab];
        }
        return '1';
    }

    function encodePublicNamespaceOptionId(appId, namespaceName) {
        return encodeURIComponent(appId || '') + '/' + encodeURIComponent(namespaceName || '');
    }

    function safeDecodeURIComponent(value) {
        try {
            return decodeURIComponent(value);
        } catch (e) {
            return value;
        }
    }

    function decodePublicNamespaceOptionId(encodedId) {
        if (!encodedId || typeof encodedId !== 'string') {
            return { appId: '', namespaceName: '' };
        }
        var sepIndex = encodedId.indexOf('/');
        if (sepIndex < 0) {
            return { appId: safeDecodeURIComponent(encodedId), namespaceName: '' };
        }
        return {
            appId: safeDecodeURIComponent(encodedId.substring(0, sepIndex)),
            namespaceName: safeDecodeURIComponent(encodedId.substring(sepIndex + 1))
        };
    }

    function isRecentVisitedFeatureEnabled() {
        return !$scope.pageSetting || $scope.pageSetting.homeRecentVisitedAppsEnabled !== false;
    }

    function isRecentVisitedVisible() {
        return isRecentVisitedFeatureEnabled()
            && !$scope.hideRecentVisited
            && $scope.visitedApps
            && $scope.visitedApps.length > 0;
    }

    function isPublicNamespaceQuickEntryVisible() {
        return (!$scope.pageSetting || $scope.pageSetting.homePublicNamespaceQuickEntryEnabled !== false)
            && $scope.allPublicNamespaces
            && $scope.allPublicNamespaces.length > 0;
    }

    function ensureValidActiveTab() {
        if ($scope.whichContent === '4' && !isRecentVisitedVisible()) {
            $scope.whichContent = '1';
            if ($location.url()) {
                $location.url('/tab=my').replace();
            }
        }
    }

    function updateQuickPublicNamespaces() {
        var all = $scope.allPublicNamespaces || [];
        var keyword = ($scope.publicNamespaceQuick && $scope.publicNamespaceQuick.filter ? $scope.publicNamespaceQuick.filter : '').trim().toLowerCase();
        var matched = [];
        all.forEach(function (ns) {
            if (!keyword) {
                matched.push(ns);
                return;
            }
            var appId = (ns.appId || '').toLowerCase();
            var name = (ns.name || '').toLowerCase();
            if (appId.indexOf(keyword) >= 0 || name.indexOf(keyword) >= 0) {
                matched.push(ns);
            }
        });
        $scope.quickPublicNamespaceMatchCount = matched.length;
        $scope.quickPublicNamespaces = matched.slice(0, PUBLIC_NAMESPACE_QUICK_LIMIT);
    }

    function togglePublicNamespaceQuickCard() {
        $scope.publicNamespaceQuickCollapsed = !$scope.publicNamespaceQuickCollapsed;
        AppUtil.updateUserPreference(
            $scope.userId, 'collapsePublicNamespaceQuickEntry', $scope.publicNamespaceQuickCollapsed);
    }

    function clearVisitedApps() {
        AppUtil.clearVisitedApps($scope.userId);
        $scope.visitedApps = [];
        toastr.success($translate.instant('Index.RecentProjectsCleared'));
        ensureValidActiveTab();
    }

    function hideRecentVisitedApps() {
        $scope.hideRecentVisited = true;
        AppUtil.updateUserPreference($scope.userId, 'hideRecentVisitedApps', true);
        ensureValidActiveTab();
    }

    function showRecentVisitedApps() {
        $scope.hideRecentVisited = false;
        AppUtil.updateUserPreference($scope.userId, 'hideRecentVisitedApps', false);
        initUserVisitedApps();
    }

    function initCreateApplicationPermission() {
        AppService.has_create_application_role($scope.userId).then(
            function (value) {
                $scope.hasCreateApplicationPermission = value.hasCreateApplicationPermission;
            },
            function (reason) {
                toastr.warning(AppUtil.errorMsg(reason), $translate.instant('Index.GetCreateAppRoleFailed'));
            }
        )
    }

    UserService.load_user().then(function (result) {
        $scope.userId = result.userId;

        var userPrefs = AppUtil.getUserPreferences($scope.userId);
        $scope.hideRecentVisited = userPrefs.hideRecentVisitedApps === true;
        $scope.publicNamespaceQuickCollapsed = userPrefs.collapsePublicNamespaceQuickEntry === true;

        $scope.createdAppPage = 0;
        $scope.createdApps = [];
        $scope.hasMoreCreatedApps = false;
        $scope.favoritesPage = 0;
        $scope.favorites = [];
        $scope.hasMoreFavorites = false;
        $scope.publicNamespacePage = 0;
        $scope.publicNamespaces = [];
        $scope.hasMorePublicNamespaces = false;
        $scope.allPublicNamespaces = [];
        $scope.visitedApps = [];

        $("#app-list").removeClass("hidden");

        initCreateApplicationPermission();

        getUserCreatedApps();

        getUserFavorites();

        getPublicNamespaces();

        CommonService.getPageSetting().then(function (setting) {
            $scope.pageSetting = setting || {};
            if (isRecentVisitedFeatureEnabled() && !$scope.hideRecentVisited) {
                initUserVisitedApps();
            } else {
                $scope.visitedApps = [];
                ensureValidActiveTab();
            }
        }, function () {
            if (!$scope.hideRecentVisited) {
                initUserVisitedApps();
            } else {
                ensureValidActiveTab();
            }
        });

    });

    function getUserCreatedApps() {
        var size = 10;
        AppService.find_app_by_self($scope.createdAppPage, size)
            .then(function (result) {
                $scope.createdAppPage += 1;
                $scope.hasMoreCreatedApps = result.length == size;

                if (!result || result.length == 0) {
                    return;
                }
                result.forEach(function (app) {
                    $scope.createdApps.push(app);
                });

            })
    }

    function getUserFavorites() {
        var size = 11;
        FavoriteService.findFavorites($scope.userId, '', $scope.favoritesPage, size)
            .then(function (result) {
                $scope.favoritesPage += 1;
                $scope.hasMoreFavorites = result.length == size;

                if ($scope.favoritesPage == 1) {
                    $("#app-list").removeClass("hidden");
                }

                if (!result || result.length == 0) {
                    return;
                }
                var appIds = [];
                result.forEach(function (favorite) {
                    appIds.push(favorite.appId);
                });


                AppService.find_apps(appIds.join(","))
                    .then(function (apps) {
                        //sort
                        var appIdMapApp = {};
                        apps.forEach(function (app) {
                            appIdMapApp[app.appId] = app;
                        });
                        result.forEach(function (favorite) {
                            var app = appIdMapApp[favorite.appId];
                            if (!app) {
                                return;
                            }
                            app.favoriteId = favorite.id;
                            $scope.favorites.push(app);
                        });
                    });
            })
    }

    function getPublicNamespaces() {
        NamespaceService.find_public_namespaces()
            .then(function (result) {
                $scope.allPublicNamespaces = result || [];
                updateQuickPublicNamespaces();
                morePublicNamespace();
                var selectResult = [];
                angular.forEach($scope.allPublicNamespaces, function (app) {
                    selectResult.push({
                        id: encodePublicNamespaceOptionId(app.appId, app.name),
                        appId: app.appId,
                        namespaceName: app.name,
                        text: app.appId + ' / ' + app.name
                    })
                });
                $('#public-name-spaces-search-list').select2({
                    data: selectResult,
                });
                $('#public-name-spaces-search-list').on('select2:select', function () {
                    var selected = $('#public-name-spaces-search-list').select2('data');
                    if (selected && selected.length) {
                        var item = selected[0];
                        var targetAppId = item.appId;
                        var targetNamespaceName = item.namespaceName;
                        if (!targetAppId) {
                            var decoded = decodePublicNamespaceOptionId(item.id);
                            targetAppId = decoded.appId;
                            targetNamespaceName = decoded.namespaceName;
                        }
                        if (targetAppId) {
                            goToAppHomePage(targetAppId, targetNamespaceName);
                        }
                    }
                });
            })
    }

    function initUserVisitedApps() {
        if (!isRecentVisitedFeatureEnabled() || $scope.hideRecentVisited) {
            $scope.visitedApps = [];
            ensureValidActiveTab();
            return;
        }

        var userVisitedApps = AppUtil.getVisitedApps($scope.userId);
        if (userVisitedApps && userVisitedApps.length > 0) {
            AppService.find_apps(userVisitedApps.join(","))
                .then(function (apps) {
                    var appIdMapApp = {};
                    (apps || []).forEach(function (app) {
                        appIdMapApp[app.appId] = app;
                    });

                    var resolved = [];
                    userVisitedApps.forEach(function (appId) {
                        var app = appIdMapApp[appId];
                        if (app) {
                            resolved.push(app);
                        }
                    });
                    $scope.visitedApps = resolved;
                    ensureValidActiveTab();
                });
        } else {
            $scope.visitedApps = [];
            ensureValidActiveTab();
        }

    }

    function goToCreateAppPage() {
        $window.location.href = AppUtil.prefixPath() + "/app.html";
    }

    function goToAppHomePage(appId, namespaceName) {
        var url = AppUtil.prefixPath() + "/config.html?#/appid=" + encodeURIComponent(appId);
        if (namespaceName) {
            url += "&namespace=" + encodeURIComponent(namespaceName);
        }
        $window.location.href = url;
    }

    function toggleOperationBtn(app) {
        app.showOperationBtn = !app.showOperationBtn;
    }

    function toTop(favoriteId) {
        FavoriteService.toTop(favoriteId).then(function () {
            toastr.success($translate.instant('Index.Topped'));
            refreshFavorites();

        })
    }

    function deleteFavorite(favoriteId) {
        FavoriteService.deleteFavorite(favoriteId).then(function () {
            toastr.success($translate.instant('Index.CancelledFavorite'));
            refreshFavorites();
        })
    }

    function refreshFavorites() {
        $scope.favoritesPage = 0;
        $scope.favorites = [];
        $scope.hasMoreFavorites = true;

        getUserFavorites();
    }

    function morePublicNamespace() {
        var rest = $scope.allPublicNamespaces.length - $scope.publicNamespacePage * 10;
        if (rest <= 10) {
            for (var i = 0; i < rest; i++) {
                $scope.publicNamespaces.push($scope.allPublicNamespaces[$scope.publicNamespacePage * 10 + i])
            }
            $scope.hasMorePublicNamespaces = false;
        } else {
            for (var j = 0; j < 10; j++) {
                $scope.publicNamespaces.push($scope.allPublicNamespaces[$scope.publicNamespacePage * 10 + j])
            }
            $scope.hasMorePublicNamespaces = true;
        }
        $scope.publicNamespacePage += 1;
    }

    function changeContent(contentIndex) {
        if (contentIndex === '4' && !isRecentVisitedVisible()) {
            contentIndex = '1';
        }
        $scope.whichContent = contentIndex;
        if (CONTENT_TO_TAB_NAME[contentIndex]) {
            $location.url('/tab=' + CONTENT_TO_TAB_NAME[contentIndex]);
        }
    }

}
