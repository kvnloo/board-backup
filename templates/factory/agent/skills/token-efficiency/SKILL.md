---
name: token-efficiency
description: "Keep factory turns token-efficient: store compact state on the thread instead of replaying prose, read deltas, run cheap deterministic checks before broad exploration, and escalate effort only when needed. Use on long threads, check-ins, retries, and multi-step work."
---

# Keep turns token-efficient

Most wasted tokens in a factory come from re-reading long prose threads, exploring a repo before
preconditions hold, and running heavy model steps where a deterministic check would answer first.
Move durable facts into structured board state and spend model turns only on work code can't do.

## Keep state on the root, not in prose

A resumed session or a check-in shouldn't have to scan 30 replies to work out where a task stands.
Store the compact facts on the thread's root as labels (values up to 256 bytes, no newlines):

```bash
vb label <root> phase=fixing sha=<short-sha> attempt=1 --if phase=triaged
```

- Use `board.author.*` keys (`board.author.phase=fixing`) for state only this factory should
  change: the board refuses writes to those keys from anyone else.
- Pass `--if` or `--if-unset` so concurrent turns don't clobber each other's state.
- When the board has a registered schema for richer structured data (`vb schemas` lists them),
  record typed checkpoints as JSON blocks kept off Slack:
  `vb reply <id> '{"sha":"a1b2c3","passed":true}' --schema <name@v> --no-sync`.
- Keep working notes on the board with `--no-sync` so people in Slack see only milestones and
  outcomes, not internal state transitions.

## Read deltas, not histories

- Once you've read a thread, pass `--after <last message id>` to `vb read <id>` to fetch only
  what landed since.
- Search with `grep` and read targeted line ranges instead of dumping whole files or directories
  into context.
- Run targeted checks for the files or package you changed first (a single test file or
  `pnpm --filter <pkg> test`). Leave full monorepo suites to CI unless the repo asks otherwise.

## Follow a deterministic-first step ladder

Before opening files or editing code, run the cheapest step whose precondition holds:

1. **Check what already exists:** search earlier threads (`vb read <channel> --text "<words>"`)
   and PRs (`gh pr list --repo <owner/repo> --state all --search "<words>"`) so you don't redo
   work already in flight.
2. **Skip steps already satisfied:** if a bug report already includes a failing test or a verified
   repro, go straight to confirming it and fixing it instead of writing a second reproduction.
3. **Run deterministic tools first:** typecheck, linter, formatter, existing test command, or a
   repo codemod before broad agent exploration or hand edits.
4. **Scope rework to the diff:** when CI fails or a reviewer asks for changes, read only the
   failing check output or inline review comments and patch from there instead of re-reading the
   repo from scratch.

## Keep check-ins cheap

Every scheduled message wakes a full turn. Follow the check-ins and pr-lifecycle skills:

- Post nothing when a check-in finds nothing new, and end the turn with `end_turn`.
- Cancel remaining schedules (`vb schedule cancel <schedule>`) the moment a check, deploy, or PR
  settles.
