# Working on INTAFACED

Agent rules: [`AGENTS.md`](AGENTS.md).

## 1 · How a change lands

A short-lived branch in your own worktree, a pull request with its proof, required checks green on its exact head, then squash merge. No direct pushes to `main`; never `--no-verify`; never bypass a required check or weaken a gate. Branches `feat/<scope>-<what>`, `fix/…`, `chore/…`, `docs/…`; PR titles `<type>(<scope>): <what changed>`, and a gate-file change needs a `ci:` or `gate:` title. Don't turn on required approvals or code-owner reviews, or open PRs whose only job is status. `pnpm install` turns on `.githooks`: `pre-push` blocks pushes to `main`, `pre-commit` checks formatting. Built means merged on `main`, nothing more: a merge naming a slice means started. A journey is done only when its live steps pass in the Real-app journeys run on `main`; a pass on a pull request's head is not done.

## 2 · Worktrees are mandatory

Nobody works in the main checkout. A T3 agent uses the worktree T3 made, or gets one with `t3_worktree_handoff`; never `git worktree add` there. Others use `git worktree add ../intafaced-worktrees/<name> -b feat/<scope>-<what> origin/main`, then `pnpm install`.
T3 installs its worktree in the background (`tooling/t3/setup-worktree.mjs`): while `node_modules/.t3-setup/setup-running` names a live process, wait; otherwise run `pnpm install` once unless `setup-done` exists.
Remove only your own worktree, never with `--force`; never delete a branch; never run `pnpm wt:rm`, `pnpm wt:gc:apply` or `orca worktree rm`.

## 3 · Checks

`node tooling/ci/gates.mjs --changed` diagnoses a red gate.

## 4 · Day one

Infrastructure ports (Postgres `5433`, Redis `6380`) are non-standard on purpose. Conventional commits; the squash title lands on `main`.
