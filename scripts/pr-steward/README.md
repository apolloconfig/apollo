# PR Steward pilot

PR Steward handles reviews on up to five low-risk pull requests opened by `nobodyiam` against `apolloconfig/apollo:master`. The source branch can be in `nobodyiam/apollo` or the upstream repository. The `pr-steward-pilot` label records admission. Keep it on closed PRs so they continue to count toward the five slots.

A new inline comment, submitted review, PR conversation, or CI result wakes the worker. It checks the current PR and independently assesses the feedback. A question gets an answer in the original thread where possible. An applicable fix becomes a commit on the existing source branch and goes through the PR's normal CI. Obsolete feedback is silent. PR Steward mentions the author on the PR when it is ready for a maintainer's approval or when a decision is needed.

The event workflow carries numeric GitHub IDs. The worker runs from upstream `master`, reads current GitHub objects, and gives Codex a read-only copy of the relevant text. A separate job validates each edit and verifies the original branch and parent before pushing. Concurrent events are queued. A change to the head or discussion invalidates a stale plan.

## Configuration

- Set the upstream repository variable `APOLLO_PR_STEWARD_ENABLED` to `true` to enable the pilot. Set it to `false` to pause it.
- Configure the repository's `OPENAI_API_KEY` for the assessment job.
- Install a write-enabled deploy key on the pilot fork. Store its private part in `PR_STEWARD_FORK_SSH_KEY` in the upstream `pr-steward-fork-publisher` environment, with deployments restricted to the `master` branch. Revoking the fork deploy key revokes fork write access.
- To replay a missed event, run the **PR Steward** workflow on `master` with the original **PR Steward events** or CI run ID. The worker reads the source event and verifies the current PR again.

Run `python3 -m unittest discover -s scripts/pr-steward -v` to exercise event routing, publication and concurrent branch updates locally.
