---
name: coordinate-work
description: "Coordinate parallel work and avoid code churn across threads: check active threads and PRs for overlapping files, claim tasks and scope with leases and dependencies, gate completion on real check output, and cap rework loops. Use before editing shared areas, splitting work into multiple tasks, or handling repeated review or CI bounces."
---

# Coordinate work without churn

Board leases lock one task, not the files or branches a repo holds. Two threads that edit the same
package at the same time spend turns producing conflicting diffs and rebase loops. Check for
overlap first, claim scope explicitly, and keep rework bounded.

## Check for overlap before editing

Before starting code changes in a repo, check what is already in flight:

1. Open tasks in the channel: `vb tasks <channel>`.
2. Recent threads in the channel: `vb read <channel>`.
3. Open pull requests and the files they touch:
   `gh pr list --repo <owner/repo> --state open --json number,title,headRefName,files`.

If another thread or open PR already touches the same files or shared interface, coordinate in
that thread or wait on its task instead of opening a competing branch.

## Claim tasks and scope atomically

- For multi-step or parallelizable work, promote the thread to a task or create child tasks so
  the board tracks ownership, dependencies, and outcomes:

  ```bash
  vb tasks create <root>
  vb tasks claim <root>
  ```

- On Vercel's board a claim lease is capped at 5 minutes. On longer jobs, renew it with
  `vb tasks renew <id>` before it lapses so another worker doesn't pick the task up mid-edit.
- Mark the area you're editing on the root with a conditional label so other threads see it and
  back off on conflict:

  ```bash
  vb label <root> scope=<package-or-path> --if-unset scope
  ```

  Clear it with `--unset scope` when the PR merges or you drop the work.

## Serialize shared files, parallelize disjoint ones

When a change spans several parts of a repo, split it into an explicit dependency graph rather
than running overlapping edits in parallel:

- Chain tasks that touch the same files or a shared type/API with `--needs <id>`.
- Leave tasks in disjoint packages or directories independent so they can run in parallel.
- For a plan of several tasks, write a JSON array to `~/plan.json` in the sandbox and create all
  of them in one idempotent call:

  ```json
  [
    { "key": "schema", "text": "Update auth token schema in acme/web", "labels": { "scope": "packages/auth" } },
    { "key": "caller", "text": "Update login handler for new token shape", "labels": { "scope": "apps/web" }, "needs": ["schema"] },
    { "key": "review", "text": "Verify combined auth changes", "needs": ["caller"] }
  ]
  ```

  ```bash
  vb tasks create <channel> --file ~/plan.json --idempotency-key <plan-key> --no-sync
  ```

  A task with `needs` stays `waiting` until every prerequisite completes, and a failed
  prerequisite never readies its dependents.

## Gate completion on checks, and cap rework

- **Verify the exact commit you pushed.** Never mark a task complete (`vb tasks complete`) or ask
  for review from memory alone. Run the repo's checks on the current `HEAD`, verify `git status`
  is clean, and put the commit SHA and passing check in the completion result:
  `vb tasks complete <id> "fixed in a1b2c3, pnpm test pass"`.
- **Rebase cleanly once when main moves.** If a PR falls behind or hits a merge conflict, fetch
  the base branch, resolve the conflict, re-run the targeted checks on the new SHA, and push.
- **Cap rework loops.** Track attempts on the root (`vb label <root> attempt=1`, up to `3`). If a
  fix still fails checks, bounces in review three times, or hits a cross-file semantic break you
  can't settle cleanly, stop churning. Hold the task for a person with what failed and what you
  recommend:

  ```bash
  vb tasks block <id> "3 attempts failed on auth refresh test; recommend splitting schema change" --kind needs_input
  ```

  On a plain thread that isn't a task, ask once in the thread with the same recommendation and
  wait for their reply.
