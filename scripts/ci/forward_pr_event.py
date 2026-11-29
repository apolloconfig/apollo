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

"""Route a completed upstream run to the configured workflow on the PR author's fork."""

import json
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import urlencode


SIGNAL_PATH = ".github/workflows/pr-event-signal.yml"
REVIEW_EVENTS = {"pull_request_review", "pull_request_review_comment", "issue_comment"}


def github(path, *, paginate=False):
    options = ["--paginate", "--slurp"] if paginate else []
    result = json.loads(subprocess.check_output(["gh", "api", *options, path], timeout=60))
    return [item for page in result for item in page] if paginate else result


def edited_by(item, actor):
    if not item.get("node_id") or not actor.get("node_id"):
        return False
    query = "query($id:ID!){node(id:$id){... on Comment{editor{... on Node{id}}}}}"
    editor = subprocess.check_output(["gh", "api", "graphql", "-f", "query=" + query,
                                      "-f", "id=" + item["node_id"], "--jq", ".data.node.editor.id // empty"],
                                     timeout=30, text=True).strip()
    return editor == actor["node_id"]


def destinations(source, run, subscriptions, get=github, is_editor=edited_by):
    prefix = f"repos/{source}/"
    kind = run["event"]
    if (run["repository"]["full_name"] != source or run["status"] != "completed" or
            not subscriptions):
        return []
    number = None
    head_sha = None
    source_fork = None
    signal = run["path"].split("@", 1)[0] == SIGNAL_PATH
    if signal or kind == "issue_comment":
        if signal and (run["conclusion"] != "success" or kind not in REVIEW_EVENTS | {"check_run"} or
                       run["workflow_id"] != get(prefix + "actions/workflows/pr-event-signal.yml")["id"]):
            return []
        ids = re.fullmatch(r"PR event (\d+) ([1-9]\d*)", run["display_title"])
        if not ids:
            return []
        number, item_id = map(int, ids.groups())
        if kind == "check_run":
            if number:
                return []
            check = get(prefix + f"check-runs/{item_id}")
            if check["app"]["slug"] == "github-actions" or check["status"] != "completed":
                return []
            head_sha = check["head_sha"]
            pulls = get(prefix + f"commits/{head_sha}/pulls?per_page=100", paginate=True)
        else:
            # The source title can originate from a fork. Bind its numbers to a real upstream object.
            if not number:
                return []
            if kind == "issue_comment":
                item = get(prefix + f"issues/comments/{item_id}")
                link, expected = item["issue_url"], f"issues/{number}"
            else:
                path = f"pulls/comments/{item_id}" if kind == "pull_request_review_comment" else f"pulls/{number}/reviews/{item_id}"
                item = get(prefix + path)
                link, expected = item["pull_request_url"], f"pulls/{number}"
            if (link != f"https://api.github.com/{prefix}{expected}" or
                    (item["user"]["id"] != run["actor"]["id"] and
                     not (kind == "pull_request_review" and item.get("state") == "DISMISSED") and
                     not is_editor(item, run["actor"]))):
                return []
            pulls = [get(prefix + f"pulls/{number}")]
    elif kind in {"pull_request", "pull_request_target"}:
        head_repo = (run.get("head_repository") or {}).get("full_name")
        source_fork = head_repo if head_repo and head_repo != source else None
        if source_fork and source_fork not in subscriptions or kind == "pull_request" and not source_fork:
            return []
        if kind == "pull_request":
            head_sha = run["head_sha"]
        numbers = [pr["number"] for pr in run["pull_requests"]
                   if pr.get("url") == f"https://api.github.com/{prefix}pulls/{pr['number']}"]
        if numbers:
            pulls = [get(prefix + f"pulls/{number}") for number in numbers]
        elif source_fork:
            head = source_fork.split("/")[0] + ":" + run["head_branch"]
            query = urlencode({"state": "open", "head": head, "per_page": 100})
            pulls = get(prefix + "pulls?" + query, paginate=True)
        else:
            return []
    else:
        return []

    targets = {}
    for pr in pulls:
        fork = pr["head"].get("repo") or {}
        repo = fork.get("full_name")
        if (pr["state"] != "open" or pr["base"]["repo"]["full_name"] != source or
                not fork.get("fork") or repo == source or repo not in subscriptions or
                source_fork and repo != source_fork or head_sha and pr["head"]["sha"] != head_sha or
                kind in {"pull_request", "pull_request_review", "pull_request_review_comment"}
                and run["head_branch"] != pr["head"]["ref"] or
                kind == "pull_request_target" and source_fork and run["head_branch"] != pr["head"]["ref"]):
            continue
        workflow = subscriptions[repo]
        if not isinstance(workflow, str) or not re.fullmatch(r"[\w-]+\.ya?ml", workflow):
            raise ValueError("Use a workflow filename for each subscribed fork")
        targets[repo] = {"repository": repo, "id": str(fork["id"]), "workflow": workflow, "ref": fork["default_branch"]}
    return [targets[repo] for repo in sorted(targets)]


def main():
    source = os.environ["GITHUB_REPOSITORY"]
    run = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())["workflow_run"]
    subscriptions = json.loads(os.environ["PR_EVENT_SUBSCRIPTIONS"])
    if not isinstance(subscriptions, dict):
        raise ValueError("PR_EVENT_SUBSCRIPTIONS must map fork names to workflow filenames")
    targets = destinations(source, run, subscriptions)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print("targets=" + json.dumps(targets, separators=(",", ":")), file=output)


if __name__ == "__main__":
    main()
