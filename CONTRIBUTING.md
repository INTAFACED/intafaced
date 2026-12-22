# Working on INTAFACED

The rules, and how a change goes in, are in [`AGENTS.md`](AGENTS.md). This page is only about branches and worktrees.

## 1 · Branches

No direct pushes to `main`, and never `--no-verify`. Name a branch `feat/<scope>-<what>`, `fix/…`, `chore/…` or `docs/…`. The pull request's title becomes the commit on `main`. `pnpm install` turns on `.githooks`: `pre-push` refuses a push to `main`, `pre-commit` checks the formatting.

## 2 · Worktrees are mandatory

Nobody works in the main checkout. A T3 agent uses the worktree T3 made, or gets one from T3's worktree handoff tool; never `git worktree add` there. Others use `git worktree add ../intafaced-worktrees/<name> -b feat/<scope>-<what> origin/main`, then `pnpm install`.
T3 installs its worktree in the background (`tooling/t3/setup-worktree.mjs`): while `node_modules/.t3-setup/setup-running` names a live process, wait; otherwise run `pnpm install` once unless `setup-done` exists.
