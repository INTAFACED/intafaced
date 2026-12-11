# Working on INTAFACED

People and AI agents share one repo. The rules every agent follows are in [`AGENTS.md`](AGENTS.md); what is where is in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## 1 · How a change lands

A short-lived branch in your own worktree, a pull request with its proof, the required checks green on its exact head, then a squash merge. No direct pushes to `main` (`.githooks/pre-push` blocks them); `pnpm install` turns the hooks on; never use `--no-verify`. Never bypass a required check or weaken a gate to get green.

Branches: `feat/<scope>-<what>`, `fix/<scope>-<what>`, `chore/<what>`, `docs/<what>`. PR titles: `<type>(<scope>): <what changed>`; a gate-file change needs a `ci:` or `gate:` title. Don't turn on required approvals or code-owner reviews, and don't open PRs whose only job is status.

## 2 · Worktrees are mandatory

Nobody works in the main checkout. Each branch gets its own directory, `node_modules` and dev server.

A T3 agent works in the worktree T3 made for it, or a thread with none gets one with `t3_worktree_handoff`; never `git worktree add`. Everyone else:

```bash
git worktree add ../intafaced-worktrees/<name> -b feat/<scope>-<what> origin/main
(cd ../intafaced-worktrees/<name> && pnpm install)
```

Keep worktrees in a `<checkout-folder>-worktrees` folder beside the main checkout.

A worktree T3 makes is installed in the background (`tooling/t3/setup-worktree.mjs`), with markers in `node_modules/.t3-setup`. While `setup-running` names a live process, wait and do not run `pnpm install`. Otherwise, unless `setup-done` exists, run `pnpm install` once.

Remove only your own worktree, never with `--force`. Never delete a branch. Never run `pnpm wt:rm`, `pnpm wt:gc:apply` or `orca worktree rm`; they delete branches or force-remove.

## 3 · Checks

Which checks a change needs, and what to do with a red, is in AGENTS.md. To diagnose a red gate, `node tooling/ci/gates.mjs --changed` runs every gate, and the tooling tests only when your diff against `origin/main` touches `tooling/` or `.github/`.

## 4 · Day one

```bash
gh repo clone Phantom-X-007/intafaced && cd intafaced
pnpm install
cp .env.example .env
pnpm platform:up        # or: pnpm infra:up for only the infrastructure
pnpm build && pnpm test
```

Infrastructure ports (Postgres `5433`, Redis `6380`) are non-standard on purpose.

## 5 · Commits

Conventional commits (`feat(svc-ledger): …`). The squash-merge title lands on `main`, so make that one good.
