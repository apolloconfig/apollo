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
import re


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


if __name__ == "__main__":
    targets = destinations(json.loads(os.environ["PR_EVENT_SUBSCRIPTIONS"]))
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        print("targets=" + json.dumps(targets, separators=(",", ":")), file=out)
