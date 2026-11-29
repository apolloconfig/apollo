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

"""Exercise routing to a registered head repository without sending a dispatch."""

import unittest

from forward_pr_event import destinations, SIGNAL_PATH


BASE, FORK = "project/service", "contributor/service"
SHA = "c" * 40
CONFIG = {FORK: "handle-review.yml"}


class Routing(unittest.TestCase):
    def setUp(self):
        self.run = {"repository": {"full_name": BASE}, "status": "completed", "conclusion": "success",
                    "path": SIGNAL_PATH, "workflow_id": 40, "display_title": "PR event 7 23",
                    "event": "pull_request_review_comment", "actor": {"id": 4}, "head_branch": "topic"}
        self.pr = {"number": 7, "state": "open", "base": {"repo": {"full_name": BASE}},
                   "head": {"ref": "topic", "sha": SHA, "repo": {"full_name": FORK, "id": 42, "fork": True, "default_branch": "trunk"}}}
        self.item = {"user": {"id": 4}, "pull_request_url": f"https://api.github.com/repos/{BASE}/pulls/7",
                     "issue_url": f"https://api.github.com/repos/{BASE}/issues/7"}
        self.resources = {"actions/workflows/pr-event-signal.yml": {"id": 40}, "pulls/7": self.pr,
                          "pulls/comments/23": self.item, "issues/comments/23": self.item,
                          "pulls/7/reviews/23": self.item}
        self.expected = [{"repository": FORK, "id": "42", "workflow": "handle-review.yml", "ref": "trunk"}]

    def route(self, is_editor=lambda item, actor: False, **values):
        return destinations(BASE, dict(self.run, **values), CONFIG,
                            lambda path, **kwargs: self.resources[path.removeprefix(f"repos/{BASE}/")], is_editor)

    def test_reviews_and_conversation_use_the_pr_head_and_its_default_branch(self):
        for kind in ("pull_request_review_comment", "pull_request_review", "issue_comment"):
            with self.subTest(kind=kind):
                self.assertEqual(self.expected, self.route(event=kind))
        self.assertEqual([], self.route(workflow_id=99))
        self.assertEqual([], self.route(actor={"id": 5}))
        self.assertEqual(self.expected, self.route(actor={"id": 5}, is_editor=lambda item, actor: actor["id"] == 5))
        self.assertEqual([], self.route(head_branch="other"))
        self.item["state"] = "DISMISSED"
        self.assertEqual(self.expected, self.route(event="pull_request_review", actor={"id": 5}))
        self.item["pull_request_url"] += "2"
        self.assertEqual([], self.route())

    def test_only_registered_open_forks_of_the_source_pr_receive_events(self):
        self.pr["state"] = "closed"
        self.assertEqual([], self.route())
        self.pr["state"] = "open"
        self.pr["head"]["repo"]["full_name"] = "other/service"
        self.assertEqual([], self.route())
        self.pr["head"]["repo"]["full_name"] = FORK
        self.pr["base"]["repo"]["full_name"] = "other/base"
        self.assertEqual([], self.route())

    def test_fork_ci_with_or_without_pull_requests_requires_the_current_commit(self):
        ci = dict(path=".github/workflows/build.yml", event="pull_request", head_sha=SHA,
                  head_repository={"full_name": FORK}, pull_requests=[])
        self.resources["pulls?state=open&head=contributor%3Atopic&per_page=100"] = [self.pr]
        self.assertEqual(self.expected, self.route(**ci))
        ci["pull_requests"] = [{"number": 7, "url": f"https://api.github.com/repos/{BASE}/pulls/7"}]
        self.assertEqual(self.expected, self.route(**ci))
        ci["head_sha"] = "a" * 40
        self.assertEqual([], self.route(**ci))
        self.assertEqual([], self.route(path=".github/workflows/elsewhere.yml", event="push"))
        self.assertEqual([], self.route(path=".github/workflows/other.yml", event="workflow_run"))

    def test_comment_ci_uses_the_actual_pr_comment_and_target_ci_recovers_the_fork(self):
        ci = dict(path=".github/workflows/cla.yml", workflow_id=42, event="issue_comment", head_branch="main")
        self.assertEqual(self.expected, self.route(**ci))
        self.assertEqual([], self.route(**ci, display_title="A PR with the same title"))
        target = dict(ci, event="pull_request_target", head_repository={"full_name": FORK}, head_branch="topic",
                      head_sha="d" * 40, pull_requests=[])
        self.resources["pulls?state=open&head=contributor%3Atopic&per_page=100"] = [self.pr]
        self.assertEqual(self.expected, self.route(**target))
        target.update(head_repository={"full_name": BASE},
                      pull_requests=[{"number": 7, "url": "https://api.github.com/repos/other/project/pulls/7"}])
        self.assertEqual([], self.route(**target))

    def test_external_check_requires_an_open_pr_at_its_commit(self):
        check = {"app": {"slug": "external-check"}, "status": "completed", "head_sha": SHA}
        self.resources.update({"check-runs/23": check, f"commits/{SHA}/pulls?per_page=100": [self.pr]})
        self.assertEqual(self.expected, self.route(event="check_run", display_title="PR event 0 23"))
        self.pr["head"]["sha"] = "b" * 40
        self.assertEqual([], self.route(event="check_run", display_title="PR event 0 23"))
        check["app"]["slug"] = "github-actions"
        self.assertEqual([], self.route(event="check_run", display_title="PR event 0 23"))
