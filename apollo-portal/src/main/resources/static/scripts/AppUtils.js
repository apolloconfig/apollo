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
appUtil.service('AppUtil', ['toastr', '$window', '$q', '$translate', 'prefixLocation', function (toastr, $window, $q, $translate, prefixLocation) {

    function parseErrorMsg(response) {
        if (response.status == -1) {
            return $translate.instant('Common.LoginExpiredTips');
        }
        var msg = "Code:" + response.status;
        if (response.data.message != null) {
            msg += " Msg:" + response.data.message;
        }
        return msg;
    }

    function parsePureErrorMsg(response) {
        if (response.status == -1) {
            return $translate.instant('Common.LoginExpiredTips');
        }
        if (response.data.message != null) {
            return response.data.message;
        }
        return "";
    }

    function ajax(resource, requestParams, requestBody) {
        var d = $q.defer();
        if (requestBody) {
            resource(requestParams, requestBody, function (result) {
                d.resolve(result);
            },
                function (result) {
                    d.reject(result);
                });
        } else {
            resource(requestParams, function (result) {
                d.resolve(result);
            },
                function (result) {
                    d.reject(result);
                });
        }

        return d.promise;
    }

    var USER_PREFS_STORAGE_KEY = 'ApolloPortalUserPrefsV1';
    var USER_PREFS_KEY_PREFIX = 'ApolloPortalUserPrefsV1:';

    function getLocalStorage() {
        try {
            if ($window && $window.localStorage) {
                return $window.localStorage;
            }
            if (typeof localStorage !== 'undefined') {
                return localStorage;
            }
        } catch (e) {
            return null;
        }
        return null;
    }

    function readStorageObject(storageKey) {
        var storage = getLocalStorage();
        if (!storage) {
            return {};
        }
        try {
            var raw = storage.getItem(storageKey);
            if (!raw) {
                return {};
            }
            var parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parsed;
            }
        } catch (e) {
            return {};
        }
        return {};
    }

    function writeStorageObject(storageKey, value) {
        var storage = getLocalStorage();
        if (!storage) {
            return false;
        }
        try {
            storage.setItem(storageKey, JSON.stringify(value));
            return true;
        } catch (e) {
            return false;
        }
    }

    function removeStorageItem(storageKey) {
        var storage = getLocalStorage();
        if (!storage) {
            return false;
        }
        try {
            if (typeof storage.removeItem === 'function') {
                storage.removeItem(storageKey);
                return true;
            }
            storage.setItem(storageKey, '{}');
            return true;
        } catch (e) {
            return false;
        }
    }

    function getUserPrefStorageKey(userId) {
        return USER_PREFS_KEY_PREFIX + encodeURIComponent(userId);
    }

    function getUserPreferences(userId) {
        if (!userId) {
            return {};
        }
        var storage = getLocalStorage();
        if (!storage) {
            return {};
        }
        var prefKey = getUserPrefStorageKey(userId);
        var hasDedicatedKey = false;
        try {
            hasDedicatedKey = storage.getItem(prefKey) !== null;
        } catch (e) {
            return {};
        }
        var userPrefs = null;
        if (hasDedicatedKey) {
            userPrefs = readStorageObject(prefKey);
        } else {
            var allLegacyPrefs = readStorageObject(USER_PREFS_STORAGE_KEY);
            if (Object.prototype.hasOwnProperty.call(allLegacyPrefs, userId)) {
                userPrefs = allLegacyPrefs[userId];
            }
        }
        if (!userPrefs || typeof userPrefs !== 'object' || Array.isArray(userPrefs)) {
            return {};
        }
        var copy = {};
        Object.keys(userPrefs).forEach(function (k) {
            copy[k] = userPrefs[k];
        });
        return copy;
    }

    function updateUserPreference(userId, key, value) {
        if (!userId || !key) {
            return false;
        }
        var current = getUserPreferences(userId);
        if (value === undefined || value === null) {
            delete current[key];
        } else {
            current[key] = value;
        }
        var prefKey = getUserPrefStorageKey(userId);
        var saved = false;
        if (Object.keys(current).length === 0) {
            var allLegacyPrefs = readStorageObject(USER_PREFS_STORAGE_KEY);
            if (Object.prototype.hasOwnProperty.call(allLegacyPrefs, userId)) {
                delete allLegacyPrefs[userId];
                var legacyCleared = Object.keys(allLegacyPrefs).length === 0
                    ? removeStorageItem(USER_PREFS_STORAGE_KEY)
                    : writeStorageObject(USER_PREFS_STORAGE_KEY, allLegacyPrefs);
                if (!legacyCleared) {
                    return false;
                }
            }
            saved = removeStorageItem(prefKey);
        } else {
            saved = writeStorageObject(prefKey, current);
            if (saved) {
                var legacyMap = readStorageObject(USER_PREFS_STORAGE_KEY);
                if (Object.prototype.hasOwnProperty.call(legacyMap, userId)) {
                    delete legacyMap[userId];
                    if (Object.keys(legacyMap).length === 0) {
                        removeStorageItem(USER_PREFS_STORAGE_KEY);
                    } else {
                        writeStorageObject(USER_PREFS_STORAGE_KEY, legacyMap);
                    }
                }
            }
        }
        return saved;
    }

    /**
     * Check if a JSON string contains duplicate keys at any nesting level.
     * Performs a character-level scan to detect duplicate keys per object scope,
     * since JSON.parse silently deduplicates keys.
     * Returns true if duplicate keys are found.
     */
    function hasDuplicateKeys(text) {
        try {
            // Character-level scan because JSON.parse reviver cannot detect
            // duplicates (browser already deduplicates).
            // Note: keys are compared after JSON decoding, so unicode escape equivalences are resolved.
            // Strategy: scan for "key": patterns respecting nesting depth.
            var i = 0;
            var len = text.length;
            var depth = 0;
            var keySets = [];

            while (i < len) {
                var ch = text.charAt(i);
                if (ch === '"') {
                    // Read the full string
                    var strStart = i;
                    i++; // skip opening quote
                    while (i < len) {
                        if (text.charAt(i) === '\\') {
                            i += 2; // skip escaped char
                        } else if (text.charAt(i) === '"') {
                            break;
                        } else {
                            i++;
                        }
                    }
                    var strEnd = i;
                    i++; // skip closing quote

                    // Check if this string is a key (followed by ':')
                    var j = i;
                    while (j < len && (text.charAt(j) === ' ' || text.charAt(j) === '\t' ||
                           text.charAt(j) === '\n' || text.charAt(j) === '\r')) {
                        j++;
                    }
                    if (j < len && text.charAt(j) === ':') {
                        var rawKey = text.substring(strStart + 1, strEnd);
                        var key;
                        try {
                            key = JSON.parse('"' + rawKey + '"');
                        } catch (e) {
                            // If decoding fails, fall back to raw key (invalid JSON, but we still compare raw)
                            key = rawKey;
                        }
                        if (depth >= 0 && depth < keySets.length) {
                            if (key in keySets[depth]) {
                                return true;
                            }
                            keySets[depth][key] = true;
                        }
                    }
                } else if (ch === '{') {
                    depth++;
                    while (keySets.length <= depth) {
                        keySets.push(Object.create(null));
                    }
                    keySets[depth] = Object.create(null);
                    i++;
                } else if (ch === '}') {
                    depth--;
                    i++;
                } else {
                    i++;
                }
            }
            return false;
        } catch (e) {
            return false;
        }
    }

    var VISITED_APPS_STORAGE_KEY = 'VisitedAppsV2';
    var VISITED_APPS_META_KEY_PREFIX = 'VisitedAppsMetaV1:';
    var MAX_VISITED_APPS = 6;

    function getVisitedAppsMetaKey(userId) {
        return VISITED_APPS_META_KEY_PREFIX + encodeURIComponent(userId);
    }

    function getVisitedApps(userId) {
        if (!userId) {
            return [];
        }
        var allVisited = readStorageObject(VISITED_APPS_STORAGE_KEY);
        if (!Object.prototype.hasOwnProperty.call(allVisited, userId)) {
            return [];
        }
        var userVisited = allVisited[userId];
        if (!Array.isArray(userVisited)) {
            return [];
        }
        var seen = Object.create(null);
        var result = [];
        for (var i = userVisited.length - 1; i >= 0; i--) {
            var appId = userVisited[i];
            if (typeof appId === 'string' && appId.length > 0 && !seen[appId]) {
                seen[appId] = true;
                result.push(appId);
            }
        }
        return result;
    }

    function recordVisitedApp(userId, appId, maxItems, visitTimestamp) {
        if (!userId || !appId) {
            return [];
        }
        var limit = typeof maxItems === 'number' && maxItems > 0 ? maxItems : MAX_VISITED_APPS;
        var ts = typeof visitTimestamp === 'number' && !isNaN(visitTimestamp) ? visitTimestamp : Date.now();
        var metaKey = getVisitedAppsMetaKey(userId);
        var meta = readStorageObject(metaKey);
        if (typeof meta.clearedAt === 'number' && ts <= meta.clearedAt) {
            return getVisitedApps(userId);
        }

        var existingTimestamps = meta.timestamps && typeof meta.timestamps === 'object' && !Array.isArray(meta.timestamps)
            ? meta.timestamps
            : {};
        var allVisited = readStorageObject(VISITED_APPS_STORAGE_KEY);
        var existing = Object.prototype.hasOwnProperty.call(allVisited, userId) && Array.isArray(allVisited[userId])
            ? allVisited[userId]
            : [];

        var entries = [];
        var entryMap = Object.create(null);
        existing.forEach(function (item, idx) {
            if (typeof item !== 'string' || item.length === 0 || entryMap[item]) {
                return;
            }
            var itemTs = Object.prototype.hasOwnProperty.call(existingTimestamps, item)
                && typeof existingTimestamps[item] === 'number'
                ? existingTimestamps[item]
                : (idx + 1);
            var entry = { appId: item, ts: itemTs, order: idx };
            entryMap[item] = entry;
            entries.push(entry);
        });

        if (entryMap[appId]) {
            if (ts >= entryMap[appId].ts) {
                entryMap[appId].ts = ts;
                entryMap[appId].order = entries.length;
            }
        } else {
            var newEntry = { appId: appId, ts: ts, order: entries.length };
            entryMap[appId] = newEntry;
            entries.push(newEntry);
        }

        entries.sort(function (a, b) {
            if (a.ts !== b.ts) {
                return a.ts - b.ts;
            }
            return a.order - b.order;
        });

        if (entries.length > limit) {
            entries = entries.slice(entries.length - limit);
        }

        var updated = [];
        var nextTimestamps = {};
        entries.forEach(function (entry) {
            updated.push(entry.appId);
            nextTimestamps[entry.appId] = entry.ts;
        });

        allVisited[userId] = updated;
        writeStorageObject(VISITED_APPS_STORAGE_KEY, allVisited);
        writeStorageObject(metaKey, {
            clearedAt: typeof meta.clearedAt === 'number' ? meta.clearedAt : 0,
            timestamps: nextTimestamps
        });
        return getVisitedApps(userId);
    }

    function clearVisitedApps(userId, clearedAt) {
        if (!userId) {
            return false;
        }
        var clearTs = typeof clearedAt === 'number' && !isNaN(clearedAt) ? clearedAt : Date.now();
        var metaKey = getVisitedAppsMetaKey(userId);
        var metaSaved = writeStorageObject(metaKey, {
            clearedAt: clearTs,
            timestamps: {}
        });
        if (!metaSaved) {
            return false;
        }
        var allVisited = readStorageObject(VISITED_APPS_STORAGE_KEY);
        if (Object.prototype.hasOwnProperty.call(allVisited, userId)) {
            delete allVisited[userId];
            return writeStorageObject(VISITED_APPS_STORAGE_KEY, allVisited);
        }
        return true;
    }

    return {
        prefixPath: function(){
            return prefixLocation;
        },
        errorMsg: parseErrorMsg,
        pureErrorMsg: parsePureErrorMsg,
        ajax: ajax,
        getUserPreferences: getUserPreferences,
        updateUserPreference: updateUserPreference,
        showErrorMsg: function (response, title) {
            toastr.error(parseErrorMsg(response), title);
        },
        parseParams: function (query, notJumpToHomePage) {
            if (!query) {
                //如果不传这个参数或者false则返回到首页(参数出错)
                if (!notJumpToHomePage) {
                    $window.location.href = prefixLocation + '/index.html';
                } else {
                    return {};
                }
            }
            if (query.indexOf('/') == 0) {
                query = query.substring(1, query.length);
            }

            var anchorIndex = query.indexOf('#');
            if (anchorIndex >= 0) {
                query = query.substring(0, anchorIndex);
            }

            var params = query.split("&");
            var result = {};
            params.forEach(function (param) {
                var kv = param.split("=");
                result[kv[0]] = decodeURIComponent(kv[1]);
            });
            return result;
        },
        collectData: function (response) {
            var data = [];
            response.entities.forEach(function (entity) {
                if (entity.code == 200) {
                    data.push(entity.body);
                } else {
                    toastr.warning(entity.message);
                }
            });
            return data;
        },
        showModal: function (modal) {
            $(modal).modal("show");
        },
        hideModal: function (modal) {
            $(modal).modal("hide");
        },
        checkIPV4: function (ip) {
            return /^(([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])\.){3}([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])$|^(([a-zA-Z]|[a-zA-Z][a-zA-Z0-9\-]*[a-zA-Z0-9])\.)*([A-Za-z]|[A-Za-z][A-Za-z0-9\-]*[A-Za-z0-9])$|^\s*((([0-9A-Fa-f]{1,4}:){7}([0-9A-Fa-f]{1,4}|:))|(([0-9A-Fa-f]{1,4}:){6}(:[0-9A-Fa-f]{1,4}|((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9A-Fa-f]{1,4}:){5}(((:[0-9A-Fa-f]{1,4}){1,2})|:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9A-Fa-f]{1,4}:){4}(((:[0-9A-Fa-f]{1,4}){1,3})|((:[0-9A-Fa-f]{1,4})?:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9A-Fa-f]{1,4}:){3}(((:[0-9A-Fa-f]{1,4}){1,4})|((:[0-9A-Fa-f]{1,4}){0,2}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9A-Fa-f]{1,4}:){2}(((:[0-9A-Fa-f]{1,4}){1,5})|((:[0-9A-Fa-f]{1,4}){0,3}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9A-Fa-f]{1,4}:){1}(((:[0-9A-Fa-f]{1,4}){1,6})|((:[0-9A-Fa-f]{1,4}){0,4}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(:(((:[0-9A-Fa-f]{1,4}){1,7})|((:[0-9A-Fa-f]{1,4}){0,5}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:)))(%.+)?\s*$/.test(ip);
        },
        hasDuplicateKeys: hasDuplicateKeys,
        getVisitedApps: getVisitedApps,
        recordVisitedApp: recordVisitedApp,
        clearVisitedApps: clearVisitedApps
    }
}]);
