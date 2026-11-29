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

"""Exercise event routing, review outcomes and Git publication without contacting GitHub."""

from contextlib import ExitStack
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

import events
from events import BASE, FORK, LABEL
from github_io import push_fork
import review
import steward


HEAD = "a" * 40


def pull():
    return {"number": 7, "state": "open", "draft": False, "user": {"login": "nobodyiam"},
            "base": {"ref": "master", "repo": {"full_name": BASE}},
            "head": {"ref": "docs/guide", "sha": HEAD,
                     "repo": {"full_name": FORK, "private": False, "default_branch": "master"}},
            "changed_files": 1, "additions": 1, "deletions": 1, "labels": [{"name": LABEL}],
            "title": "Document the default", "body": "Explain the value."}


def inline():
    return {"id": 21, "user": {"type": "Bot", "login": "coderabbitai[bot]", "id": 17},
            "author_association": "CONTRIBUTOR", "body": "Which value is used?",
            "path": "docs/guide.md", "line": 3, "diff_hunk": "@@ -2 +2 @@",
            "html_url": "https://github.com/apolloconfig/apollo/pull/7#discussion_r21",
            "pull_request_url": "https://api.github.com/repos/apolloconfig/apollo/pulls/7"}


def signal():
    return {"id": 11, "workflow_id": 123, "repository": {"full_name": BASE},
            "pull_requests": [], "head_branch": "docs/guide",
            "path": events.RELAY, "conclusion": "success", "status": "completed",
            "display_title": "steward 7 21", "actor": {"id": 17},
            "event": "pull_request_review_comment"}


class GitHubFixture:
    repo = BASE

    def __init__(self):
        self.pr = pull()
        self.item = inline()
        self.files = [{"filename": "docs/guide.md", "sha": "b" * 40, "patch": "@@... +three", "status": "modified"}]
        self.threads = [{"isResolved": False, "isOutdated": False, "path": "docs/guide.md",
                         "first": {"nodes": [{"databaseId": 21, "body": "Which value?",
                                              "author": {"login": "coderabbitai"}}]}, "last": {"nodes": []}}]
        self.issue_comments = []
        self.review_comments = [self.item]
        self.writes = []
        self.pr_commits = []
        self.members = []
        self.reviews = []

    def get(self, path):
        values = {"actions/workflows/pr-steward-events.yml": {"id": 123},
                  "actions/workflows/build.yml": {"id": 42}, "pulls/7": self.pr,
                  "pulls/comments/21": self.item, "issues/comments/21": self.item,
                  "pulls/7/reviews/21": self.item}
        return values[path]

    def list(self, path):
        if path.startswith("pulls?state=open"):
            return [self.pr]
        if path.startswith("issues?state=all"):
            return self.members
        return {"pulls/7/files": self.files, "issues/7/comments": self.issue_comments,
                "pulls/7/comments": self.review_comments, "pulls/7/commits": self.pr_commits,
                "pulls/7/reviews": self.reviews}[path.split("?")[0]]

    def graphql(self, query, **kwargs):
        return {"repository": {"pullRequest": {"headRefOid": self.pr["head"]["sha"],
                "mergeable": "MERGEABLE", "reviewDecision": "REVIEW_REQUIRED",
                "baseRef": {"branchProtectionRule": {"requiredStatusCheckContexts": []}},
                "reviewThreads": {"pageInfo": {"hasNextPage": False}, "nodes": self.threads}}}}

    def blob(self, repo, oid):
        return "The default is three.\n"

    def request(self, path):
        return {"tree": [{"path": "docs/guide.md", "mode": "100644", "type": "blob", "sha": "b" * 40}]}

    def post(self, path, data):
        self.writes.append((path, data))
        if path.endswith("replies"):
            self.review_comments.append({"user": {"login": "github-actions[bot]"}, "body": data["body"]})
        if path == "issues/7/comments":
            self.issue_comments.append({"user": {"login": "github-actions[bot]"}, "body": data["body"]})


class Events(unittest.TestCase):
    def setUp(self):
        self.api = GitHubFixture()

    def test_review_binds_real_actor_to_original_fork_pr(self):
        _, ticket, event = events.identify(self.api, signal())
        self.assertEqual((FORK, "docs/guide", HEAD), (ticket["repo"], ticket["ref"], ticket["head"]))
        self.assertEqual(("pull_request_review_comment", 21), (event["kind"], event["root"]))
        other = dict(signal(), actor={"id": 18})
        self.assertIsNone(events.identify(self.api, other))
        self.api.item["pull_request_url"] += "1"
        self.assertIsNone(events.identify(self.api, signal()))

    def test_general_review_and_conversation(self):
        self.api.item["issue_url"] = f"https://api.github.com/repos/{BASE}/issues/7"
        event = events.identify(self.api, dict(signal(), event="issue_comment"))[2]
        self.assertEqual(event["kind"], "issue_comment")
        self.api.item["state"] = "APPROVED"
        self.assertEqual("status", events.identify(self.api, dict(signal(), event="pull_request_review"))[2]["kind"])
        different_actor = dict(signal(), event="pull_request_review", actor={"id": 999})
        self.assertIsNone(events.identify(self.api, different_actor))
        self.api.item["state"] = "DISMISSED"
        self.assertEqual({"kind": "status", "id": "dismissed-21"}, events.identify(self.api, different_actor)[2])
        self.api.item["pull_request_url"] += "1"
        self.assertIsNone(events.identify(self.api, different_actor))

    def test_rejects_spoofed_workflow_and_closed_or_foreign_branch(self):
        for change in [dict(workflow_id=122), dict(path=".github/workflows/unrelated.yml"),
                       dict(display_title="steward 7 $(anything)"), dict(event="push"), dict(head_branch="other"),
                       dict(pull_requests=[{"number": 8}])]:
            self.assertIsNone(events.identify(self.api, dict(signal(), **change)))
        pr = self.api.pr
        for name in ["master", "release/2.5", "gh-pages"]:
            pr["head"]["ref"] = name
            self.assertIsNone(events.destination(pr))
        pr["head"]["ref"] = "docs/guide"
        pr["head"]["repo"]["full_name"] = "other/apollo"
        self.assertIsNone(events.destination(pr))
        pr["head"]["repo"]["full_name"] = BASE
        self.assertIsNone(events.destination(pr))
        pr["head"]["repo"]["full_name"] = FORK
        pr["state"] = "closed"
        self.assertIsNone(events.destination(pr))

    def test_ci_on_fork_with_no_associated_pulls_requires_exact_head(self):
        run = dict(signal(), workflow_id=42, name="build", path=".github/workflows/build.yml",
                   event="pull_request", pull_requests=[], head_repository={"full_name": FORK},
                   head_branch="docs/guide", head_sha=HEAD, run_attempt=1, conclusion="failure", html_url="url")
        self.assertEqual("ci", events.identify(self.api, run)[2]["kind"])
        for change in [dict(head_sha="c" * 40), dict(head_branch="stale"), dict(head_repository={"full_name": BASE})]:
            self.assertIsNone(events.identify(self.api, dict(run, **change)))

    def test_no_echoes_and_ineligible_or_full_pilot(self):
        self.api.item["user"]["login"] = "github-actions[bot]"
        self.assertIsNotNone(events.identify(self.api, signal()))
        self.api.item["body"] += "\n\n" + review.marker("the-steward-reply")
        self.assertIsNone(events.identify(self.api, signal()))
        self.api.pr["labels"] = []
        self.api.members = [{"pull_request": {}, "state": "closed"}] * 5
        self.assertFalse(events.admitted(self.api, self.api.pr))
        self.api.pr["labels"] = [{"name": LABEL}]
        self.assertTrue(events.admitted(self.api, self.api.pr))
        for name in [".github/workflows/build.yml", "docs/../README.md", "scripts/sql/example.sql",
                     "apollo-portal/src/main/java/PermissionService.java", "docs/.private/test.md"]:
            self.assertFalse(events.allowed_path(name))
        self.api.files[0]["status"] = "renamed"
        self.assertEqual([], events.pilot_files(self.api, self.api.pr))

    def test_external_check_wakes_only_the_current_head(self):
        run = dict(signal(), event="check_run", display_title="steward 0 81")
        check = {"id": 81, "status": "completed", "app": {"slug": "coderabbitai"}, "head_sha": HEAD}
        original_get = self.api.get
        with patch.object(self.api, "get", side_effect=lambda path: check if path == "check-runs/81" else original_get(path)), \
             patch.object(self.api, "list", return_value=[self.api.pr]):
            self.assertEqual("status", events.identify(self.api, run)[2]["kind"])
            self.api.pr["head"]["sha"] = "b" * 40
            self.assertIsNone(events.identify(self.api, run))


class Handling(unittest.TestCase):
    def setUp(self):
        self.api = GitHubFixture()
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.folder = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        stack.enter_context(patch.dict(os.environ, {"GITHUB_OUTPUT": str(self.folder / "output"),
                                                   "FORK_DEPLOY_KEY": "fixture"}))

    def prepare(self, final=False):
        steward.prepare(self.api, signal(), final, self.folder)

    def publish(self, action, text="", edits=None, subject="", final=False):
        steward.save(self.folder / "plan.json", dict(action=action, pilot_eligible=True, text=text, edits=edits or [], subject=subject))
        steward.publish(self.api, signal(), final, 0, self.folder)

    def test_factual_reply_once_in_original_thread_and_skip_is_silent(self):
        self.prepare()
        self.assertIn("Which value is used?", (self.folder / "prompt.md").read_text())
        self.publish("skip")
        self.assertFalse(any(p.startswith(("issues/", "pulls/")) for p, _ in self.api.writes))
        self.publish("reply", "The guide uses three.")
        self.publish("reply", "The guide uses three.")
        self.assertEqual(1, sum(p == "pulls/7/comments/21/replies" for p, _ in self.api.writes))
        self.prepare()
        self.assertEqual("skip", steward.read(self.folder / "plan.json")["action"])

    def test_fix_uses_the_original_branch_and_no_comment(self):
        self.prepare()
        with patch("steward.push_fork") as push:
            self.publish("fix", subject="docs: correct the default",
                         edits=[{"path": "docs/guide.md", "before": "three", "after": "four"}])
        _, ticket, contents, message, _ = push.call_args.args
        self.assertEqual((FORK, HEAD, "docs/guide"), (ticket["repo"], ticket["head"], ticket["ref"]))
        self.assertEqual({"docs/guide.md": "The default is four.\n"}, contents)
        self.assertIn("Steward-feedback: thread-21", message)
        self.assertFalse(self.api.writes)
        self.api.pr_commits.append({"commit": {"message": message}})
        self.prepare()
        self.assertEqual("skip", steward.read(self.folder / "plan.json")["action"])

    def test_stale_head_or_resolved_thread_cannot_publish(self):
        self.prepare()
        self.api.pr["head"]["sha"] = "c" * 40
        self.publish("reply", "The guide uses three.")
        self.assertEqual(["actions/workflows/pr-steward.yml/dispatches"], [p for p, _ in self.api.writes])
        self.api.writes.clear()
        self.api.pr["head"]["sha"] = HEAD
        self.api.threads[0]["isResolved"] = True
        self.publish("reply", "The guide uses three.")
        self.assertEqual(["actions/workflows/pr-steward.yml/dispatches"], [p for p, _ in self.api.writes])
        self.assertEqual("true", self.api.writes[0][1]["inputs"]["final_only"])

    def test_ready_rechecks_current_threads_and_all_checks(self):
        self.api.threads = []
        with patch("steward.ready_checks", return_value=True):
            self.prepare(final=True)
            self.publish("ready", "All checks passed.", final=True)
            self.publish("ready", "All checks passed.", final=True)
        self.assertEqual(1, sum(p == "issues/7/comments" for p, _ in self.api.writes))
        self.assertIn("@nobodyiam", self.api.issue_comments[0]["body"])
        self.api.issue_comments.append({"user": {"login": "reviewer", "type": "User"}, "body": "Thanks!"})
        with patch("steward.ready_checks", return_value=True):
            self.prepare(final=True)
            self.publish("ready", "All checks passed.", final=True)
        self.assertEqual(1, sum(p == "issues/7/comments" for p, _ in self.api.writes))
        self.api.issue_comments.clear()
        with patch("steward.ready_checks", return_value=True):
            self.prepare(final=True)
        with patch("steward.ready_checks", return_value=False):
            self.publish("ready", "All checks passed.", final=True)
        self.assertEqual([], self.api.issue_comments)

    def test_wait_for_in_progress_review_of_the_current_head(self):
        status = {"code_review": {"commit_sha": HEAD, "status": "running"}}
        self.api.issue_comments.append({"user": {"login": "chatgpt-codex-connector[bot]"},
                                        "body": "<!-- codex-review-state:v1 " + json.dumps(status) + " -->"})
        self.prepare(final=True)
        self.assertFalse((self.folder / "ticket.json").exists())
        self.assertFalse(review.review_in_progress("b" * 40, self.api.issue_comments))

    def test_refuses_out_of_scope_ambiguous_and_noop_edits(self):
        files = {"README.md": {"text": "a a"}}
        for path, old, new in [("README.md", "a", "b"), ("README.md", "", "x"),
                               (".github/workflows/a.yml", "a", "b"), ("README.md", "a a", "a a")]:
            with self.assertRaises(ValueError):
                review.edit_files({"edits": [{"path": path, "before": old, "after": new}]}, files)

    def test_high_risk_candidate_does_not_consume_a_pilot_slot(self):
        self.api.pr["labels"] = []
        self.prepare()
        plan = dict(steward.simple("decision"), pilot_eligible=False)
        steward.save(self.folder / "plan.json", plan)
        steward.publish(self.api, signal(), False, 0, self.folder)
        self.assertEqual([], self.api.writes)

    def test_scope_handoff_posts_once_across_repeated_signals(self):
        self.api.pr["changed_files"] = 9
        self.api.threads = []
        for _ in range(3):
            self.prepare(final=True)
            steward.publish(self.api, signal(), True, 0, self.folder)
        self.assertEqual(1, len(self.api.issue_comments))
        self.assertIn("outside the low-risk pilot", self.api.issue_comments[0]["body"])

    def test_editing_an_earlier_answer_reopens_assessment(self):
        for is_inline in (False, True):
            with self.subTest(is_inline=is_inline):
                original = {"id": 40, "user": {"login": "nobodyiam", "type": "User"},
                            "body": "Investigating", "created_at": "2026-10-01"}
                comments, inline = [], []
                if is_inline:
                    original["in_reply_to_id"] = 21
                    inline.append(original)
                else:
                    comments.append(original)
                tag = review.decision_tag(HEAD, review.conversation(comments, [], inline))
                comments.append({"id": 41, "user": {"login": "github-actions[bot]", "type": "Bot"},
                                 "body": tag, "created_at": "2026-10-10"})
                self.assertTrue(review.awaiting_decision(review.conversation(comments, [], inline), HEAD))
                original["body"] = "Use the existing client behavior."
                self.assertFalse(review.awaiting_decision(review.conversation(comments, [], inline), HEAD))
                original["updated_at"] = "2026-10-11"
                self.assertEqual(40, review.conversation(comments, [], inline)[-1]["id"])

    def test_ci_fix_rechecks_discussion_when_a_new_thread_arrives(self):
        event = {"kind": "ci", "id": "ci-15-1", "workflow": "build", "run": 15, "attempt": 1}
        pr = self.api.pr
        current = (pr, events.destination(pr), event, self.api.files)
        with patch("steward.snapshot", return_value=current), patch("steward.ci_evidence", return_value=[]), \
             patch("steward.push_fork") as push:
            self.prepare()
            self.api.threads = [dict(self.api.threads[0], path="docs/other.md")]
            self.publish("fix", subject="docs: correct the default",
                         edits=[{"path": "docs/guide.md", "before": "three", "after": "four"}])
            push.assert_not_called()
        self.assertEqual("actions/workflows/pr-steward.yml/dispatches", self.api.writes[-1][0])

    def test_fresh_approval_cannot_bypass_a_standalone_question_or_decision(self):
        self.api.threads = []
        self.api.reviews.append({"user": {"login": "reviewer", "type": "User"}, "commit_id": HEAD,
                                 "state": "APPROVED", "body": ""})
        self.api.issue_comments.append({"user": {"login": "reviewer", "type": "User"},
                                        "body": "Which clients should receive this change?", "id": 88})
        with patch("steward.ready_checks", return_value=True):
            self.prepare(final=True)
            self.assertIn("Which clients", (self.folder / "prompt.md").read_text())
            self.publish("decision", "Which clients should receive the change?", final=True)
            (self.folder / "output").write_text("")
            self.prepare(final=True)
            self.assertEqual("", (self.folder / "output").read_text())
            answer = {"user": {"login": "nobodyiam", "type": "User"}, "id": 90,
                      "created_at": "2026-11-29T04:00:00Z", "body": "Only the existing clients."}
            for channel in (self.api.issue_comments, self.api.review_comments):
                channel.append(dict(answer, in_reply_to_id=21) if channel is self.api.review_comments else answer)
                (self.folder / "prompt.md").unlink(missing_ok=True)
                self.prepare(final=True)
                self.assertIn("Only the existing clients", (self.folder / "prompt.md").read_text())
                channel.pop()

    def test_ci_retries_only_the_failed_jobs_of_the_first_attempt(self):
        pr = self.api.pr
        event = {"kind": "ci", "id": "ci-15-1", "workflow": "build", "run": 15, "attempt": 1, "url": "url"}
        ticket = events.destination(pr)
        steward.save(self.folder / "ticket.json", dict(ticket, event=event["id"], final=False))
        with patch("steward.snapshot", return_value=(pr, ticket, event, self.api.files)), \
             patch.object(self.api, "get", return_value={"run_attempt": 1}):
            self.publish("retry")
        self.assertEqual([("actions/runs/15/rerun-failed-jobs", {})], self.api.writes)
        event.update(id="ci-15-2", attempt=2)
        steward.save(self.folder / "ticket.json", dict(ticket, event=event["id"], final=False))
        with patch("steward.snapshot", return_value=(pr, ticket, event, self.api.files)), \
             patch.object(self.api, "get", return_value={"run_attempt": 2}):
            self.publish("retry")
        self.assertEqual("issues/7/comments", self.api.writes[-1][0])

    def test_check_gate_includes_additional_branch_protection_contexts(self):
        ticket, state = events.destination(self.api.pr), review.review_state(self.api, events.destination(self.api.pr))[0]
        state["baseRef"]["branchProtectionRule"]["requiredStatusCheckContexts"].append("extra")
        items = [{"name": n, "conclusion": "SUCCESS"} for n in review.QUEUE_CHECKS]
        def result(*args, **kwargs):
            return json.dumps({"headRefOid": HEAD, "statusCheckRollup": items})
        with patch("review.subprocess.check_output", side_effect=result):
            self.assertFalse(review.ready_checks(self.api, ticket, state))
            items.append({"context": "extra", "state": "SUCCESS"})
            self.assertTrue(review.ready_checks(self.api, ticket, state))
            items.append({"name": "optional", "status": "IN_PROGRESS"})
            self.assertFalse(review.ready_checks(self.api, ticket, state))


class ForkPush(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.remote, self.source = self.root / "fork.git", self.root / "source"
        self.real_git = shutil.which("git")
        self.git("init", "-q", "--bare", str(self.remote))
        self.git("init", "-q", "-b", "topic", str(self.source))
        def commit(body):
            (self.source / "README.md").write_text(body)
            self.git("add", "README.md", cwd=self.source)
            self.git("-c", "user.name=Test", "-c", "user.email=test@example.org",
                     "commit", "-qm", "docs: edit", cwd=self.source)
            return self.git("rev-parse", "HEAD", cwd=self.source)
        self.parent = commit("old\n")
        self.head = commit("new\n")
        self.git("push", str(self.remote), "refs/heads/topic", cwd=self.source)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        stack.enter_context(patch.dict(os.environ, {"PATH": str(self.bin) + os.pathsep + os.environ["PATH"]}))
        self.ticket = {"head": self.head, "repo": FORK, "ref": "topic"}
        self.api = Mock()
        self.api.request.return_value = {"ssh_keys": []}

    def git(self, *args, cwd=None):
        return subprocess.check_output([self.real_git, *args], cwd=cwd, stderr=subprocess.PIPE, text=True).strip()

    def use_local_transport(self, rewind=False):
        opts = []
        for url in [f"https://github.com/{FORK}.git", f"ssh://git@ssh.github.com:443/{FORK}.git"]:
            opts.extend(["-c", f"url.{self.remote}.insteadOf={url}"])
        script = "#!/bin/sh\nset -eu\n"
        if rewind:
            # Simulate a maintainer moving the branch after fetch, before send-pack.
            command = shlex.join([self.real_git, "-C", str(self.remote), "update-ref", "refs/heads/topic", self.parent])
            script += 'if [ "$3" = push ]; then ' + command + '; fi\n'
        script += "exec " + shlex.join([self.real_git, *opts]) + ' "$@"\n'
        wrapper = self.bin / "git"
        wrapper.write_text(script)
        wrapper.chmod(0o700)

    def test_push_preserves_the_parent_and_updates_the_existing_ref(self):
        self.use_local_transport()
        new = push_fork(self.api, self.ticket, {"README.md": "fixed\n"}, "docs: fix guide", "test only")
        self.assertEqual(new, self.git("rev-parse", "refs/heads/topic", cwd=self.remote))
        self.assertEqual(self.head, self.git("rev-parse", new + "^", cwd=self.remote))
        self.assertEqual("fixed", self.git("show", new + ":README.md", cwd=self.remote))

    def test_pre_push_compare_rejects_even_a_rewind_to_an_ancestor(self):
        self.use_local_transport(rewind=True)
        with self.assertRaises(subprocess.CalledProcessError):
            push_fork(self.api, self.ticket, {"README.md": "fixed\n"}, "docs: fix guide", "test only")
        self.assertEqual(self.parent, self.git("rev-parse", "refs/heads/topic", cwd=self.remote))
