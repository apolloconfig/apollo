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

"""Assess one GitHub event and publish only a result verified against the live PR."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys

from events import BASE, LABEL, admitted, destination, identify, pilot_files
from github_io import GitHub, push_fork
from review import (
    awaiting_decision, ci_evidence, conversation, decision_tag, discussion_digest, edit_files, existing_clean_review,
    marker, ready_checks, ready_receipt, review_in_progress, review_state, safe_text, source_context,
    trusted_reviewer, was_sent,
)


def save(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def output(name, value):
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
        print(f"{name}={value}", file=stream)


def simple(action, text=""):
    return {"action": action, "pilot_eligible": True, "text": text, "subject": "", "edits": []}


def load_run(api):
    payload = read(Path(os.environ["GITHUB_EVENT_PATH"]))
    if "workflow_run" in payload:
        return payload["workflow_run"], False, 0
    args = payload["inputs"]
    source, attempt = args["source_run_id"], int(args.get("attempt") or 0)
    if not re.fullmatch(r"[1-9]\d{0,19}", source) or not 0 <= attempt <= 2:
        raise ValueError("Unexpected replay parameters")
    return api.get("actions/runs/" + source), args.get("final_only") == "true", attempt


def dispatch(api, run, final_only, attempt):
    api.post("actions/workflows/pr-steward.yml/dispatches", {
        "ref": "master", "inputs": {"source_run_id": str(run["id"]),
                                    "final_only": str(final_only).lower(), "attempt": str(attempt)},
    })


def comments_for(api, number):
    return api.list(f"issues/{number}/comments?per_page=100")


def feedback_key(event):
    if event["kind"] == "final":
        return "final-review"
    if event["kind"] == "ci":
        return "ci-" + event["workflow"]
    if "root" in event:
        return f"thread-{event['root']}"
    return event["id"]


def previous_fixes(api, number, event):
    commits = api.list(f"pulls/{number}/commits?per_page=100")
    trailers = [c["commit"]["message"].splitlines() for c in commits]
    seen = any("Steward-event: " + event["id"] in lines for lines in trailers)
    rounds = sum("Steward-feedback: " + feedback_key(event) in lines for lines in trailers)
    return seen, rounds


def snapshot(api, run):
    identified = identify(api, run)
    if not identified:
        return None
    pr, ticket, event = identified
    if not admitted(api, pr):
        return None
    files = pilot_files(api, pr)
    enrolled = LABEL in {label["name"] for label in pr["labels"]}
    if not files and not enrolled:
        return None
    return pr, ticket, event, files


def prepare(api, run, final_only, folder):
    current = snapshot(api, run)
    if not current:
        return
    pr, ticket, event, files = current
    number = ticket["number"]
    enrolled = any(label["name"] == LABEL for label in pr["labels"])
    trusted = event["kind"] in {"ci", "status"} or trusted_reviewer(event)
    if not trusted:
        return
    comments = comments_for(api, number)
    review, threads = review_state(api, ticket)
    if review is None:
        return
    reviews = api.list(f"pulls/{number}/reviews?per_page=100")
    inline = api.list(f"pulls/{number}/comments?per_page=100")
    discussion = conversation(comments, reviews, inline)
    digest = discussion_digest(threads, discussion)
    final = final_only or event["kind"] == "status"
    plan = None
    if not files:
        if was_sent(comments, marker("scope-" + ticket["head"])):
            return
        plan = dict(simple("decision"), pilot_eligible=False)
    elif final:
        if awaiting_decision(discussion, ticket["head"]) or review_in_progress(ticket["head"], comments):
            plan = simple("skip")
        elif review["mergeable"] == "CONFLICTING" and enrolled:
            plan = simple("decision", "The PR conflicts with master. Please decide how to reconcile the branches.")
        elif was_sent(comments, marker("ready-" + ticket["head"] + digest)) or not ready_checks(api, ticket, review):
            plan = simple("skip")
        elif enrolled and not threads and not discussion and existing_clean_review(ticket, comments, reviews):
            plan = simple("ready", "The required checks passed and an independent review found no outstanding findings.")
    else:
        if event["kind"] == "pull_request_review_comment":
            thread = next((t for t in threads if t["id"] == event["root"]), None)
            if thread is None:
                plan = simple("skip")
            elif was_sent(inline, marker(event["id"])):
                plan = simple("skip")
        if was_sent(comments, marker(event["id"])):
            plan = simple("skip")
        if plan is None and previous_fixes(api, number, event)[0]:
            plan = simple("skip")

    if plan and plan["action"] == "skip" and (final or not enrolled):
        return
    ticket["discussion"] = digest
    ticket["event"] = event["id"]
    ticket["final"] = final
    if plan is None:
        sources = source_context(api, ticket, files)
        if not sources:
            plan = simple("decision", "The current changes exceed the files I can verify automatically. Please review the PR.")
            plan["pilot_eligible"] = enrolled
        else:
            evidence = {"task": "final review" if final else "respond to feedback",
                        "head": ticket["head"], "title": pr["title"], "description": (pr["body"] or "")[:5000],
                        "feedback": None if final else event, "unresolved_threads": threads,
                        "conversation_and_reviews": discussion, "files": sources}
            if not final and event["kind"] == "ci":
                evidence["failures"] = ci_evidence(api, event)
            instructions = Path(__file__).with_name("prompt.md").read_text()
            (folder / "prompt.md").write_text(instructions + "\n\n" + json.dumps(evidence, ensure_ascii=False))
            output("model", "true")
    if plan:
        save(folder / "plan.json", plan)
    save(folder / "ticket.json", ticket)
    output("active", "true")


def note(api, number, event, text, receipt, inline=False):
    if inline:
        endpoint = f"pulls/{number}/comments/{event['root']}/replies"
        previous = api.list(f"pulls/{number}/comments?per_page=100")
    else:
        endpoint = f"issues/{number}/comments"
        previous = comments_for(api, number)
    if not was_sent(previous, receipt):
        api.post(endpoint, {"body": text + "\n\n" + receipt})


def reassess(api, run, ticket, event, final_only, attempt):
    if attempt < 2:
        dispatch(api, run, final_only, attempt + 1)
    else:
        note(api, ticket["number"], event, "@nobodyiam The branch or discussion changed during two retries. "
             "Please confirm which feedback is still current.", marker("changed-" + event["id"]))


def fix(api, ticket, event, files, plan):
    number = ticket["number"]
    seen, rounds = previous_fixes(api, number, event)
    if seen:
        return
    if rounds >= 2:
        note(api, number, event, "@nobodyiam Two fixes have already addressed this feedback. Which behavior should we keep?",
             marker("rounds-" + feedback_key(event)))
        return
    title = plan["subject"]
    if not re.fullmatch(r"(?:fix|test|docs|style|refactor)(?:\([a-z0-9-]+\))?: [^@\r\n\x00-\x1f]{3,90}", title):
        raise ValueError("Invalid Conventional Commit subject")
    edits = edit_files(plan, source_context(api, ticket, files))
    tree = api.request(f"repos/{ticket['repo']}/git/trees/{ticket['head']}?recursive=1")
    normal = {e["path"]: e["sha"] for e in tree["tree"] if e["type"] == "blob" and e["mode"] == "100644"}
    oids = {f["filename"]: f["sha"] for f in files}
    if any(normal.get(name) != oids[name] for name in edits):
        raise ValueError("The edit no longer matches a regular file at the expected head")
    trailer = "Steward-event: " + event["id"] + "\nSteward-feedback: " + feedback_key(event)
    if destination(api.get(f"pulls/{number}")) != {k: ticket[k] for k in ("number", "repo", "ref", "head")}:
        raise ValueError("PR changed during publication")
    push_fork(api, ticket, edits, title + "\n\n" + trailer, os.environ["FORK_DEPLOY_KEY"])


def publish(api, run, final_only, attempt, folder):
    expected, plan = read(folder / "ticket.json"), read(folder / "plan.json")
    current = snapshot(api, run)
    if not current:
        return
    pr, ticket, event, files = current
    number = ticket["number"]
    final = final_only or event["kind"] == "status"
    if (number, ticket["repo"], ticket["ref"], event["id"], final) != (
            expected["number"], expected["repo"], expected["ref"], expected["event"], expected["final"]):
        return
    if ticket["head"] != expected["head"]:
        reassess(api, run, ticket, event, final_only, attempt)
        return
    if event["kind"] == "pull_request_review_comment" or plan["action"] in {"ready", "fix", "decision", "reply"}:
        state, threads = review_state(api, ticket)
        if not state:
            reassess(api, run, ticket, event, final_only, attempt)
            return
        if not final and "root" in event and not any(t["id"] == event["root"] for t in threads):
            # A maintainer can answer and resolve the thread while this job is running.
            dispatch(api, run, True, 0)
            return
        reviews = api.list(f"pulls/{number}/reviews?per_page=100")
        inline = api.list(f"pulls/{number}/comments?per_page=100")
        comments = comments_for(api, number)
        discussion = conversation(comments, reviews, inline)
        digest = discussion_digest(threads, discussion)
        if digest != expected["discussion"] and plan["action"] != "skip":
            reassess(api, run, ticket, event, final_only, attempt)
            return
    enrolled = LABEL in {label["name"] for label in pr["labels"]}
    if plan["pilot_eligible"] is not True:
        if enrolled:
            note(api, number, event, "@nobodyiam The current changes need maintainer review outside the low-risk pilot.",
                 marker("scope-" + ticket["head"]))
        return
    if not enrolled:
        api.post(f"issues/{number}/labels", {"labels": [LABEL]})
    action = plan["action"]
    receipt = marker(event["id"])
    if action == "fix" and files:
        if final:
            event = {"kind": "final", "id": "final-" + ticket["head"]}
        try:
            fix(api, ticket, event, files, plan)
        except (ValueError, RuntimeError, OSError, subprocess.CalledProcessError):
            fresh = destination(api.get(f"pulls/{number}"))
            if fresh == ticket:
                raise
            if fresh and (fresh["repo"], fresh["ref"]) == (ticket["repo"], ticket["ref"]):
                reassess(api, run, fresh, event, final_only, attempt)
        return
    if action == "retry" and event["kind"] == "ci" and not final:
        live = api.get(f"actions/runs/{event['run']}")
        if live["run_attempt"] == event["attempt"] == 1:
            api.post(f"actions/runs/{event['run']}/rerun-failed-jobs", {})
        elif live["run_attempt"] == event["attempt"]:
            note(api, number, event, "@nobodyiam The CI infrastructure still failed after a retry. " + event["url"], receipt)
        return
    if action == "ready" and final:
        if (not awaiting_decision(discussion, ticket["head"]) and not review_in_progress(ticket["head"], comments)
                and ready_checks(api, ticket, state)):
            text = f"@nobodyiam Ready for a maintainer's final review at {ticket['head'][:10]}. " + safe_text(plan)
            note(api, number, event, text + "\n\n" + marker("ready-" + ticket["head"] + digest),
                 ready_receipt(ticket["head"], discussion))
        return
    if action == "decision":
        key = marker("decision-" + ticket["head"] + digest) if final else receipt
        origin = event["url"] + "\n\n" if "root" in event and not final else ""
        text = "@nobodyiam " + safe_text(plan) + "\n\n" + origin + decision_tag(ticket["head"], discussion)
        note(api, number, event, text, key)
    elif action == "reply" and not final and event["kind"] != "ci":
        inline = event["kind"] == "pull_request_review_comment"
        prefix = "" if inline else event["url"] + "\n\n"
        note(api, number, event, prefix + safe_text(plan), receipt, inline)
    elif action != "skip":
        raise ValueError("The proposed action does not apply to this event")
    if not final and action in {"reply", "skip"}:
        # This may be the final review after CI already passed.
        dispatch(api, run, True, 0)


def recover(api, run, final_only, attempt):
    current = snapshot(api, run)
    if not current:
        return
    _, ticket, event, _ = current
    if attempt == 0:
        dispatch(api, run, final_only, 1)
    else:
        url = f"https://github.com/{BASE}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
        note(api, ticket["number"], event, "@nobodyiam PR Steward needs help after a retry. "
             f"Please check the [workflow run]({url}).", marker("error-" + event["id"]))


if __name__ == "__main__":
    api = GitHub(os.environ["GITHUB_REPOSITORY"])
    if api.repo != BASE:
        sys.exit(0)
    run, final_only, attempt = load_run(api)
    folder = Path(os.environ["RUNNER_TEMP"]) / "steward"
    folder.mkdir(exist_ok=True)
    if sys.argv[1] == "prepare":
        prepare(api, run, final_only, folder)
    elif sys.argv[1] == "publish":
        publish(api, run, final_only, attempt, folder)
    elif sys.argv[1] == "recover":
        recover(api, run, final_only, attempt)
    else:
        raise ValueError("Unknown command")
