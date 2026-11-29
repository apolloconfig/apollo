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

"""Read the configured receiving workflows for a PR event broadcast."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlencode


def destinations(subscriptions):
    if not isinstance(subscriptions, dict):
        raise ValueError("Expected a map of receiving repositories")
    targets = []
    for repo, config in subscriptions.items():
        if not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+", repo) or repo.split("/")[1] in {".", ".."}:
            raise ValueError("Expected a receiving repository in owner/repo form")
        if not isinstance(config, dict) or set(config) != {"workflow", "token_id"}:
            raise ValueError("Each receiver needs a workflow and token_id")
        workflow, token_id = config["workflow"], config["token_id"]
        if not isinstance(workflow, str) or not re.fullmatch(r"[A-Za-z0-9_-]+\.ya?ml", workflow):
            raise ValueError("Expected a workflow filename")
        if not isinstance(token_id, str) or not re.fullmatch(r"[1-9][0-9]{0,19}", token_id):
            raise ValueError("Expected a numeric dispatch token identifier")
        targets.append({"repository": repo, "workflow": workflow, "token_id": token_id})
    return targets


SIGNAL = ".github/workflows/pr-event-signal.yml"
GREEN = {"success", "neutral", "skipped"}


def api(path):
    return json.loads(subprocess.check_output(["gh", "api", path], timeout=30))


def readiness_group(run, repo):
    """None preserves delivery, an empty string drops an intermediate status."""
    event = run["event"]
    signal = run["path"].split("@", 1)[0] == SIGNAL
    if run["conclusion"] not in GREEN or signal and event not in {"check_run", "status"}:
        return None
    numbers = [p["number"] for p in (run.get("pull_requests") or [])]
    head = None
    if signal:
        if event == "status":
            match = re.fullmatch(r"Commit status ([0-9a-f]{40}) success", run["display_title"])
            if not match:
                return None
            head = match[1]
        else:
            match = re.fullmatch(r"PR event 0 ([1-9]\d*)", run["display_title"])
            if not match:
                return None
            check = api(f"repos/{repo}/check-runs/{match[1]}")
            if check["status"] != "completed" or check["conclusion"] not in GREEN:
                return None
            head = check["head_sha"]
        numbers = [p["number"] for p in api(f"repos/{repo}/commits/{head}/pulls?per_page=100")
                   if p["head"]["sha"] == head]
    elif event == "issue_comment":
        match = re.fullmatch(r"PR event ([1-9]\d*) ([1-9]\d*)", run["display_title"])
        if not match:
            return None
        numbers = [int(match[1])]
    elif event in {"pull_request", "pull_request_target"}:
        if event == "pull_request":
            head = run["head_sha"]
        if not numbers:
            fork = (run.get("head_repository") or {}).get("full_name")
            if not fork or fork == repo:
                return None
            query = urlencode({"state": "open", "head": fork.split("/")[0] + ":" + run["head_branch"]})
            numbers = [p["number"] for p in api(f"repos/{repo}/pulls?{query}")]
    else:
        return None
    if len(numbers) != 1:
        return None
    number = numbers[0]
    pr = json.loads(subprocess.check_output(
        ["gh", "pr", "view", str(number), "--repo", repo, "--json",
         "state,isDraft,headRefOid,mergeable,statusCheckRollup"], timeout=30))
    if pr["state"] != "OPEN" or pr["isDraft"] or head and pr["headRefOid"] != head:
        return ""
    pending = any((c.get("status") or c.get("state")) in
                  {"QUEUED", "IN_PROGRESS", "PENDING", "WAITING", "REQUESTED", "EXPECTED"}
                  for c in pr["statusCheckRollup"])
    if pending and pr["mergeable"] != "CONFLICTING":
        return ""
    group = f"pr-{number}-{pr['headRefOid']}"
    # Comment-triggered CI is tied to one conversation item. A receiver may
    # ignore that item (e.g. its own reply), so it cannot replace a head wake.
    return group + "-comment-" + match[2] if event == "issue_comment" else group


def deliveries(targets, compact, run, repo):
    if not any(t["repository"] in compact for t in targets):
        return targets
    try:
        group = readiness_group(run, repo)
    except (subprocess.SubprocessError, OSError, ValueError, KeyError):
        # A lookup failure must not lose an event. Receivers verify the live PR.
        print("PR status unavailable; delivering the original run.", file=sys.stderr)
        group = None
    result = []
    for target in targets:
        if target["repository"] not in compact or group is None:
            result.append(target)
        elif group:
            result.append(dict(target, readiness_group=group))
    return result


if __name__ == "__main__":
    targets = destinations(json.loads(os.environ["PR_EVENT_SUBSCRIPTIONS"]))
    run = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())["workflow_run"]
    targets = deliveries(targets, os.environ.get("COALESCE_CI_FOR", "").split(), run, os.environ["GITHUB_REPOSITORY"])
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        print("targets=" + json.dumps(targets, separators=(",", ":")), file=out)
