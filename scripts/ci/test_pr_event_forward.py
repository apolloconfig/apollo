#
# Copyright 2026 Apollo Authors
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
#

"""Check the receiver matrix passed to the protected dispatch job."""

import unittest

from forward_pr_event import destinations


class Subscriptions(unittest.TestCase):
    def test_every_receiver_gets_its_workflow_and_token(self):
        result = destinations({"team/automation": {"workflow": "receive.yml", "token_id": "42"},
                               "other/inbox": {"workflow": "collect.yaml", "token_id": "93"}})
        self.assertEqual(result, [{"repository": "team/automation", "workflow": "receive.yml", "token_id": "42"},
                                  {"repository": "other/inbox", "workflow": "collect.yaml", "token_id": "93"}])
        self.assertEqual(destinations({}), [])

    def test_invalid_configuration_is_rejected_before_dispatch(self):
        config = {"workflow": "receive.yml", "token_id": "42"}
        for invalid in ([], {"team/..": config}, {"team/repo/more": config},
                        {"team/repo": "legacy.yml"}, {"team/repo": {"workflow": "receive.yml"}},
                        {"team/repo": dict(config, workflow="../elsewhere.yml")},
                        {"team/repo": dict(config, token_id="UNRELATED_SECRET")}):
            with self.subTest(config=invalid), self.assertRaises(ValueError):
                destinations(invalid)
