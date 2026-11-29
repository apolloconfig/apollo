# Forwarding PR events to forks

A contributor can opt in to receive events for open PRs from their fork. The receiver runs on the fork's default branch. It gets two string inputs, `source_repository` and `source_run_id`, and can use the Actions API to look up the original run. On a **PR event signal** run the title contains the PR number and the review, comment or check ID. For external checks the PR number is zero and the check's commit identifies the PR. A comment-triggered CI workflow, such as CLA Assistant, uses the same title format to link its completion to the actual PR comment.

1. In the fork, put a workflow with those two `workflow_dispatch` inputs on its default branch and enable Actions.
2. In the upstream repository, create the `pr-event-forwarder` Actions environment, restrict deployments to the default branch, and set a separate environment secret named `PR_EVENT_DISPATCH_<fork repository ID>` for each subscriber. Use the numeric ID from `gh api repos/OWNER/REPO --jq .id`. Each token needs **Actions: write** on its destination fork. Fork owners can rotate or revoke their credentials independently.
3. Set the upstream repository variable `PR_EVENT_SUBSCRIPTIONS` to a JSON object mapping each opted-in fork's full name to its workflow filename, for example `{"contributor/project":"receive-pr-event.yml"}`. Removing a fork from the variable stops delivery. An empty variable disables forwarding.

The signal workflow records GitHub identifiers with an empty permissions block. The forwarder runs trusted default-branch code when that signal or one of the PR CI workflows finishes. It reads the event's PR from GitHub and sends a dispatch only to its registered head repository. The subscription and the fork's default branch determine the destination. The fork owns feedback handling, retries and write credentials. Re-running the forwarder can deliver the same source run twice, so receivers should deduplicate using GitHub's object IDs and the current PR state.

[GitHub workflow dispatch API](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
