--
-- Copyright 2024 Apollo Authors
--
-- Licensed under the Apache License, Version 2.0 (the "License");
-- you may not use this file except in compliance with the License.
-- You may obtain a copy of the License at
--
-- http://www.apache.org/licenses/LICENSE-2.0
--
-- Unless required by applicable law or agreed to in writing, software
-- distributed under the License is distributed on an "AS IS" BASIS,
-- WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
-- See the License for the specific language governing permissions and
-- limitations under the License.
--
INSERT INTO "AppNamespace" (AppId, Name, IsPublic) VALUES ('paging', 'paging.public', true);

INSERT INTO "Cluster" (Id, AppId, Name, ParentClusterId) VALUES
  (900001, 'paging', 'parent', 0),
  (900002, 'paging', 'gray-1', 900001),
  (900003, 'paging', 'gray-2', 900001),
  (900004, 'paging', 'gray-3', 900001),
  (900005, 'paging', 'later', 0);

INSERT INTO "Namespace" (Id, AppId, ClusterName, NamespaceName) VALUES
  (900001, 'paging', 'parent', 'paging.public'),
  (900002, 'paging', 'gray-1', 'paging.public'),
  (900003, 'paging', 'gray-2', 'paging.public'),
  (900004, 'paging', 'gray-3', 'paging.public'),
  (900005, 'paging', 'later', 'paging.public');
