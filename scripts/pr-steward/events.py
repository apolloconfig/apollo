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

"""Resolve an unprivileged workflow signal against GitHub's current PR and review objects."""

import hashlib
import re

from github_io import query_string


BASE = "apolloconfig/apollo"
AUTHOR = "nobodyiam"
FORK = AUTHOR + "/apollo"
LABEL = "pr-steward-pilot"
RELAY = ".github/workflows/pr-steward-events.yml"
CI_FILES = {
    "build", "code-style-check", "license", "cla", "javascript-test", "openapi-compatibility",
    "portal-ui-e2e", "portal-login-e2e", "external-discovery-smoke", "docker-validation",
    "commit_lint", "codeql",
}
BOTS = {"github-actions[bot]", "coderabbitai[bot]", "copilot-pull-request-reviewer[bot]",
        "chatgpt-codex-connector[bot]"}
REVIEWS = {"issue_comment", "pull_request_review_comment", "pull_request_review"}
TERMINAL_FAILURE = {"failure", "timed_out", "action_required"}


def destination(pr):
    head, base = pr["head"], pr["base"]
    repo = head.get("repo") or {}
    ref = head["ref"]
    if (pr["state"] != "open" or pr["draft"] or pr["user"]["login"] != AUTHOR
            or base["repo"]["full_name"] != BASE or base["ref"] != "master"
            or repo.get("full_name") != FORK or repo.get("private", True)
            or ref in {repo.get("default_branch"), "main", "master", "gh-pages"}
            or ref.startswith(("release/", "release-", "ghsa-", "dependabot/"))
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,195}", ref)
            or not re.fullmatch(r"[0-9a-f]{40}", head["sha"])):
        return None
    return {"number": pr["number"], "repo": repo["full_name"], "ref": ref, "head": head["sha"]}


def review_event(api, run, pr, object_id):
    number, kind = pr["number"], run["event"]
    url = f"https://api.github.com/repos/{BASE}"
    if kind == "pull_request_review_comment":
        item = api.get(f"pulls/comments/{object_id}")
        belongs = item["pull_request_url"] == f"{url}/pulls/{number}"
    elif kind == "pull_request_review":
        item = api.get(f"pulls/{number}/reviews/{object_id}")
        belongs = item["pull_request_url"] == f"{url}/pulls/{number}"
    else:
        item = api.get(f"issues/comments/{object_id}")
        belongs = item["issue_url"] == f"{url}/issues/{number}"
    user = item["user"]
    body = item.get("body") or ""
    if not belongs or item["id"] != object_id:
        return None
    if kind == "pull_request_review" and item["state"] == "DISMISSED":
        # GitHub keeps the original author on a review dismissed by a maintainer.
        # A dismissal can only wake a fresh read of the current review state.
        return {"kind": "status", "id": f"dismissed-{object_id}"}
    if (user["id"] != run["actor"]["id"] or
            user["login"] == "github-actions[bot]" and "<!-- apollo-pr-steward:" in body):
        return None
    # A participant can ask a question on an enrolled PR. Bot input is limited to
    # the installed review apps so that status reporters cannot start feedback loops.
    if user["type"] == "Bot" and user["login"] not in BOTS:
        return None
    fingerprint = hashlib.sha256(body.encode()).hexdigest()[:16]
    event = {"kind": kind, "id": f"{kind}-{object_id}-{fingerprint}", "body": body[:16000],
             "url": item["html_url"], "author": user["login"], "author_type": user["type"],
             "association": item.get("author_association")}
    if kind == "pull_request_review_comment":
        event.update(path=item["path"], line=item.get("line"), hunk=item.get("diff_hunk", "")[-3500:],
                     root=item.get("in_reply_to_id") or object_id)
        # Previous-head comments can still describe the same bug. Let the model
        # compare the hunk with the actual file at the head used for publication.
    if (not body.strip() or kind == "pull_request_review" and item["state"] == "APPROVED"
            or "<!-- codex-review-state:v1 " in body and user["login"] == "chatgpt-codex-connector[bot]"):
        event["kind"] = "status"
    return event


def identify(api, run):
    if (api.repo != BASE or (run.get("repository") or {}).get("full_name") != BASE
            or run["status"] != "completed"):
        return None
    # For non-push events GitHub can append @refs/... to the path.
    path = run["path"].split("@", 1)[0]
    if path == RELAY:
        if (run["conclusion"] != "success" or run["event"] not in REVIEWS | {"check_run"}
                or run["workflow_id"] != api.get("actions/workflows/pr-steward-events.yml")["id"]):
            return None
        match = re.fullmatch(r"steward (\d+) (\d+)", run["display_title"])
        if not match:
            return None
        number, object_id = map(int, match.groups())
        if run["event"] == "check_run":
            # App check runs can finish after the last GitHub-hosted CI workflow.
            # A fork check may have an empty pull_requests array.
            check = api.get(f"check-runs/{object_id}")
            if (not object_id or number or check["id"] != object_id or check["status"] != "completed"
                    or check["app"]["slug"] == "github-actions"):
                return None
            head = check["head_sha"]
            pulls = api.list(f"commits/{head}/pulls?per_page=100")
            eligible = [p for p in pulls if destination(p) and p["head"]["sha"] == head]
            if len(eligible) != 1:
                return None
            pr = api.get(f"pulls/{eligible[0]['number']}")
            ticket = destination(pr)
            if not ticket or ticket["head"] != head:
                return None
            return pr, ticket, {"kind": "status", "id": f"check-{object_id}"}
        if not number or not object_id:
            return None
        pr = api.get(f"pulls/{number}")
        ticket = destination(pr)
        if not ticket:
            return None
        if run["event"] != "issue_comment":
            # On fork reviews GitHub can report the base repository and omit
            # pull_requests, but it still supplies the PR's source branch.
            linked = [p["number"] for p in run["pull_requests"]]
            if run["head_branch"] != ticket["ref"] or linked and number not in linked:
                return None
        # The source workflow's title is untrusted. Re-fetch the actual comment
        # and verify its PR and actor before using it as feedback.
        event = review_event(api, run, pr, object_id)
    else:
        if (path not in {f".github/workflows/{name}.yml" for name in CI_FILES}
                or run["event"] not in {"pull_request", "pull_request_target"}
                or run["conclusion"] not in TERMINAL_FAILURE | {"success", "neutral", "skipped"}
                or run["workflow_id"] != api.get("actions/workflows/" + path.rsplit("/", 1)[1])["id"]):
            return None
        numbers = [p["number"] for p in run["pull_requests"]]
        head_repo = (run.get("head_repository") or {}).get("full_name")
        if not numbers and head_repo == FORK and run["event"] == "pull_request":
            head = query_string(head_repo.split("/")[0] + ":" + run["head_branch"])
            numbers = [p["number"] for p in api.list(f"pulls?state=open&base=master&head={head}")]
        if len(numbers) != 1:
            return None
        pr = api.get(f"pulls/{numbers[0]}")
        ticket = destination(pr)
        if not ticket:
            return None
        if run["event"] == "pull_request_target":
            # The CLA workflow runs on the base SHA. Its results can wake a fresh
            # readiness check but cannot authorize a repair to the head branch.
            event = {"kind": "status", "id": f"status-{run['id']}"}
        else:
            if (ticket["head"], ticket["repo"], ticket["ref"]) != (
                    run["head_sha"], head_repo, run["head_branch"]):
                return None
            kind = "ci" if run["conclusion"] in TERMINAL_FAILURE else "status"
            event = {"kind": kind, "id": f"ci-{run['id']}-{run['run_attempt']}", "url": run["html_url"],
                     "run": run["id"], "attempt": run["run_attempt"], "workflow": run["name"]}
    return (pr, ticket, event) if event else None


def allowed_path(name):
    if (len(name) > 240 or not re.fullmatch(r"[\w./-]+", name)
            or any(part.startswith(".") or not part for part in name.split("/"))):
        return False
    if name in {"README.md", "SECURITY.md", "CONTRIBUTING.md", "CHANGES.md"}:
        return True
    if name.startswith(("docs/", "doc/", "changes/")) and name.endswith(".md"):
        return True
    if not re.fullmatch(r"apollo-[\w-]+/src/(?:main|test)/java/[\w./-]+\.java", name):
        return False
    return not re.search(r"auth|permission|credential|secret|security|token|encrypt|migration|openapi",
                         name, re.IGNORECASE)


def pilot_files(api, pr):
    if pr["changed_files"] > 8 or pr["additions"] + pr["deletions"] > 400:
        return []
    files = api.list(f"pulls/{pr['number']}/files?per_page=100")
    if (len(files) != pr["changed_files"] or any(
            not allowed_path(f["filename"]) or f["status"] not in {"added", "modified"}
            or not f.get("patch") for f in files)):
        return []
    return files


def admitted(api, pr):
    if LABEL in {label["name"] for label in pr["labels"]}:
        return True
    members = api.list(f"issues?state=all&labels={LABEL}&per_page=100")
    return len([i for i in members if "pull_request" in i]) < 5
