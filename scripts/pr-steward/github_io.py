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

"""GitHub API and a non-forcing, compare-and-swap push to a pilot PR branch."""

import base64
import json
import os
from pathlib import Path
import shlex
import subprocess
import tempfile
from urllib.parse import quote


class GitHub:
    def __init__(self, repo):
        self.repo = repo
        self.prefix = f"repos/{repo}/"

    def request(self, path, method="GET", data=None, pages=False):
        args = ["gh", "api", "--hostname", "github.com", "--method", method]
        if pages:
            args += ["--paginate", "--slurp"]
        if data is not None:
            args += ["--input", "-"]
        result = subprocess.run(
            args + [path], input=None if data is None else json.dumps(data).encode(),
            check=True, capture_output=True, timeout=90,
        )
        value = json.loads(result.stdout) if result.stdout else None
        if pages:
            return [item for page in value for item in page]
        return value

    def get(self, path):
        return self.request(self.prefix + path)

    def list(self, path):
        return self.request(self.prefix + path, pages=True)

    def post(self, path, data):
        return self.request(self.prefix + path, "POST", data)

    def blob(self, repo, oid):
        obj = self.request(f"repos/{repo}/git/blobs/{oid}")
        if obj["sha"] != oid or obj["encoding"] != "base64":
            raise ValueError("Unexpected Git blob response")
        return base64.b64decode(obj["content"]).decode("utf-8")

    def graphql(self, query, **variables):
        result = self.request("graphql", "POST", {"query": query, "variables": variables})
        if result.get("errors"):
            raise ValueError("GitHub rejected the GraphQL operation")
        return result["data"]


def query_string(value):
    return quote(value, safe="")


def push_fork(api, ticket, contents, message, key):
    """Use only public Git objects. No checkout, PR hooks, filters, or tests run here."""
    repo, ref, old = ticket["repo"], ticket["ref"], ticket["head"]
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        private = root / "deploy"
        private.touch(mode=0o600)
        private.write_text(key.rstrip() + "\n")
        hosts = root / "known_hosts"
        hosts.write_text("".join("github.com " + k + "\n" for k in api.request("meta")["ssh_keys"]))
        hooks = root / "hooks"
        hooks.mkdir()
        # receive-pack compares the advertised remote OID again when it updates
        # the ref. The hook also rejects a rewind to an ancestor of our parent.
        hook = hooks / "pre-push"
        hook.write_text(
            '#!/bin/sh\nset -eu\nread -r local_ref local_oid remote_ref remote_oid\n'
            '[ "$remote_ref" = "$STEWARD_REF" ] && [ "$remote_oid" = "$STEWARD_PARENT" ] '
            '&& [ "$local_oid" = "$STEWARD_NEW" ] && ! read -r extra\n'
        )
        hook.chmod(0o700)
        env = {
            "PATH": os.environ["PATH"], "HOME": tmp, "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_TERMINAL_PROMPT": "0", "GIT_NO_REPLACE_OBJECTS": "1",
            "GIT_AUTHOR_NAME": "Apollo PR Steward", "GIT_COMMITTER_NAME": "Apollo PR Steward",
            "GIT_AUTHOR_EMAIL": "41898282+github-actions[bot]@users.noreply.github.com",
            "GIT_COMMITTER_EMAIL": "41898282+github-actions[bot]@users.noreply.github.com",
            "STEWARD_PARENT": old, "STEWARD_REF": f"refs/heads/{ref}",
        }

        def git(*args, payload=None):
            return subprocess.run(
                ["git", "-c", f"core.hooksPath={hooks}", *args], cwd=root, env=env,
                input=payload, check=True, capture_output=True, timeout=120,
            ).stdout.decode().strip()

        git("init", "--bare", "-q")
        git("check-ref-format", "refs/heads/" + ref)
        git("fetch", "--no-tags", "--depth=1", f"https://github.com/{repo}.git", "refs/heads/" + ref)
        if git("rev-parse", "FETCH_HEAD") != old:
            raise ValueError("The branch changed before the fix could be pushed")
        git("read-tree", old)
        for name, content in contents.items():
            entry = git("ls-tree", old, "--", name).split("\t", 1)
            if len(entry) != 2 or entry[0].split()[:2] != ["100644", "blob"]:
                raise ValueError("The publisher only edits existing regular text files")
            oid = git("hash-object", "-w", "--stdin", payload=content.encode())
            git("update-index", "--cacheinfo", "100644", oid, name)
        tree = git("write-tree")
        new = git("commit-tree", tree, "-p", old, payload=message.encode())
        env["STEWARD_NEW"] = new
        env["GIT_SSH_COMMAND"] = shlex.join([
            "ssh", "-F", "/dev/null", "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
            "-o", "StrictHostKeyChecking=yes", "-o", "HostKeyAlias=github.com",
            "-o", f"UserKnownHostsFile={hosts}", "-i", str(private), "-p", "443",
        ])
        git("push", f"ssh://git@ssh.github.com:443/{repo}.git", f"{new}:refs/heads/{ref}")
        return new


def push_upstream(api, ticket, contents, title, trailer):
    mutation = """mutation($input:CreateCommitOnBranchInput!) {
      createCommitOnBranch(input:$input) { commit { oid } }
    }"""
    result = api.graphql(mutation, input={
        "branch": {"repositoryNameWithOwner": ticket["repo"], "branchName": ticket["ref"]},
        "expectedHeadOid": ticket["head"], "message": {"headline": title, "body": trailer},
        "fileChanges": {"additions": [
            {"path": path, "contents": base64.b64encode(text.encode()).decode()} for path, text in contents.items()
        ]},
    })
    return result["createCommitOnBranch"]["commit"]["oid"]
