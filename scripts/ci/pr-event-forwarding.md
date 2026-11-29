# Receiving PR events

Each configured receiver gets the same upstream PR review, inline comment, PR conversation, external check and PR CI completion events. Receivers choose which authors, forks, branches and changes they handle.

1. Add a workflow to the receiving repository's default branch with two required string inputs on `workflow_dispatch`: `source_repository` and `source_run_id`.
2. In the upstream repository's Actions variables, set `PR_EVENT_SUBSCRIPTIONS`. Each key names the repository **receiving** the dispatch. For example:

   ```json
   {"example/automation":{"workflow":"receive-pr-event.yml","token_id":"42"}}
   ```

3. In the upstream `pr-event-forwarder` environment, store `PR_EVENT_DISPATCH_TOKEN_42` with **Actions: write** on `example/automation`. Choose a stable numeric identifier for each receiving credential. Restrict the environment to the upstream default branch. Removing a receiver from the variable stops its deliveries.

The forwarder listens for completed workflows, including newly added PR CI, and excludes itself by name. The signal workflow records the PR number and comment, review or check ID in its run title. The forwarder sends the upstream repository name and original run ID to each receiver's configured workflow on its own default branch. The dispatch job uses the configured receiver and credential independently of PR-controlled content. Receivers can look up the original run, verify the event against GitHub and deduplicate redeliveries. On a completed external check the check's commit identifies the PR. Comment-triggered CI such as CLA Assistant uses the PR and comment IDs in its run title.

[GitHub workflow dispatch API](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)

A `ready_for_review` transition emits `PR event <number> 0` from a `pull_request_target` workflow, including when the PR has merge conflicts. Receivers can look up the numbered PR to check its current head and draft state. The forwarding tests run in a separate PR workflow so their completion also reaches subscribers when they finish last.

Terminal commit statuses from integrations using GitHub's commit status API emit `Commit status <sha> <state>`. A receiver can use the SHA to find the current PR and refresh its checks. A pending status produces no delivery.

To receive feedback and failed CI immediately and coalesce successful CI, add the receiver's repository name to the optional, whitespace-separated repository variable `PR_EVENT_COALESCE_CI_FOR`. The default is full delivery. For opted-in receivers, completed checks on a draft, a closed PR, an older head or a PR with checks still running can be dropped before dispatch. Overlapping terminal status deliveries for the same receiver, PR and head share a pending slot. The receiver rechecks readiness on the live PR. A draft becoming ready for review emits its own signal. If the forwarder cannot establish PR status, it delivers the original event.
