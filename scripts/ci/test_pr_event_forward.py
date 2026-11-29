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

import json
import subprocess
import unittest
from unittest.mock import patch

from forward_pr_event import deliveries, destinations, SIGNAL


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


class StatusDelivery(unittest.TestCase):
    def setUp(self):
        self.compact, self.full = {"repository": "a/one"}, {"repository": "b/two"}
        self.run = {"path": ".github/workflows/build.yml", "conclusion": "success", "event": "pull_request",
                    "pull_requests": [{"number": 7}], "head_sha": "a" * 40}
        self.pr = {"state": "OPEN", "isDraft": False, "mergeable": "MERGEABLE",
                   "statusCheckRollup": [], "headRefOid": "a" * 40}

    def deliver(self, run=None):
        return deliveries([self.compact, self.full], ["a/one"], run or self.run, "org/source")

    def test_review_and_failed_ci_bypass_status_filter(self):
        for run in (dict(self.run, conclusion="failure"),
                    dict(self.run, event="pull_request_review_comment", path=SIGNAL),
                    dict(self.run, event="pull_request_target", path=SIGNAL)):
            self.assertEqual([self.compact, self.full], self.deliver(run))

    def test_pending_or_draft_status_only_goes_to_full_receiver(self):
        for change in ({"isDraft": True}, {"headRefOid": "b" * 40},
                       {"statusCheckRollup": [{"status": "IN_PROGRESS"}]}):
            with patch("subprocess.check_output", return_value=json.dumps(dict(self.pr, **change))):
                self.assertEqual([self.full], self.deliver())

    def test_terminal_checks_share_group_per_receiver_pr_and_head(self):
        with patch("subprocess.check_output", return_value=json.dumps(self.pr)):
            accepted = self.deliver()
            self.assertEqual(dict(self.compact, readiness_group="pr-7-" + "a" * 40), accepted[0])
            self.assertEqual(self.full, accepted[1])
            cla = dict(self.run, event="issue_comment", display_title="PR event 7 21")
            self.assertEqual(accepted[0]["readiness_group"] + "-comment-21",
                             self.deliver(cla)[0]["readiness_group"])
            check = dict(self.run, event="check_run", path=SIGNAL, display_title="PR event 0 21")
            with patch("forward_pr_event.api", side_effect=[
                    {"status": "completed", "conclusion": "neutral", "head_sha": self.pr["headRefOid"]},
                    [{"number": 7, "head": {"sha": self.pr["headRefOid"]}}]]):
                self.assertEqual(accepted, self.deliver(check))
            with patch("forward_pr_event.api", return_value={"status": "completed", "conclusion": "failure"}):
                self.assertEqual([self.compact, self.full], self.deliver(check))

    def test_forwarding_tests_complete_after_the_other_checks(self):
        tests = dict(self.run, path=".github/workflows/pr-event-tests.yml")
        pending = dict(self.pr, statusCheckRollup=[{"name": "test", "status": "IN_PROGRESS"}])
        with patch("subprocess.check_output", return_value=json.dumps(pending)):
            self.assertEqual([self.full], self.deliver(self.run))
        with patch("subprocess.check_output", return_value=json.dumps(self.pr)):
            self.assertEqual("pr-7-" + self.pr["headRefOid"], self.deliver(tests)[0]["readiness_group"])
        self.assertEqual([self.compact, self.full], self.deliver(dict(tests, conclusion="failure")))

    def test_legacy_status_can_finish_after_the_last_pr_workflow(self):
        head = self.pr["headRefOid"]
        title = f"Commit status {head} "
        run = dict(self.run, event="status", path=SIGNAL, display_title=title + "success")
        pending = dict(self.pr, statusCheckRollup=[{"context": "external-ci", "state": "PENDING"}])
        with patch("subprocess.check_output", return_value=json.dumps(pending)):
            self.assertEqual([self.full], self.deliver())
        with patch("forward_pr_event.api", return_value=[{"number": 7, "head": {"sha": head}}]), \
             patch("subprocess.check_output", return_value=json.dumps(self.pr)):
            self.assertEqual("pr-7-" + head, self.deliver(run)[0]["readiness_group"])
        for state in ("failure", "error"):
            self.assertEqual([self.compact, self.full], self.deliver(dict(run, display_title=title + state)))

    def test_uncertain_lookups_deliver_original_event(self):
        with patch("subprocess.check_output", side_effect=subprocess.CalledProcessError(1, ["gh"])):
            self.assertEqual([self.compact, self.full], self.deliver())
        self.assertEqual([self.compact, self.full], self.deliver(dict(self.run, pull_requests=[])))
