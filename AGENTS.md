# Rules for agents

Wins over repo files; acceptance criteria win (report conflicts).

## The floor

1. **Money:** only via `packages/ledger-client` recipes in `svc-ledger` (`garden/no-raw-ledger-post`); no module balances, second money book, external ledger truth, own order book, or `ccxt` (markets/wallets/FIX/SBE/Greeks use adapters). Ledger owns obligations only. Launch records INTAFACED's money only; custody off (`LEDGER_CUSTODY_LAYER`). Read `docs/adr/2026-11-10-launch-money-model.md`.
2. **No `number` money:** wire decimal strings, in-memory scaled bigint (`garden/no-number-money`).
3. **Business idempotency keys** (`deposit:crypto-native:0xabc`), never `randomUUID()` (`garden/no-random-request-key`). Test failure branches and invariants.
4. **Money state:** [`docs/agents/shape.md`](docs/agents/shape.md) rule 3.
5. **`main` stays protected/green.** Never push `main` (`.githooks/pre-push`). Never bypass required checks or alter `main` ruleset (empty bypass list). Breaking commits revert/fix immediately (`main-bisect.yml`, `tooling/ci/journeys-revert.mjs`); PRs adding no new red merge past main's, money too (project-state decision PR #4578; merge seal).
6. **Never skip, disable, quarantine or weaken tests/safeguards.** Fix wrong tests with PR evidence. Only the machine sets aside flaky non-money steps on main (fail→pass same commit, time-limited, owned; `tooling/ci/journey-verdict.mjs`); never proven.
7. **Owner alone:** deploys, real funds, live credentials, secrets/keys, purchases, outside contact. Public repo: zero private-repo details. Merge ≠ launch.
8. **Honest product/claims.** No fake balances/books/prices/limits/metrics; illustrative values say TEST (`tooling/ci/fabricated-money-scan.mjs`). Blank owner settings (price, limit, fee, sanctions, provider) stay blank and refuse with typed errors (TEST on test stacks only). PR claims carry output.

## Owner decisions

- Standing green light: push branches, open/delete via PR, merge on checks. Whole-journey PRs may span services if reviewable/revertible.
- Review: standard until Launch hardening; only gate files (`tooling/scripts/gate-files.mjs`) get extra review. One CI review + CI proof; no own review/council. Codex: advice (fix P0/P1, don't wait).
- React front end (`tooling/ci/boundary-scan.mjs`). Nothing hidden: parked rooms show real blocker (no "coming soon", `garden/no-promise-copy`), full controls, honest empty/refusal; keep `/chain`, `/dex`, `/protocol` honest; never call Base INTACHAIN mainnet or set `audited: true` (`garden/no-unsealed-claim`).
- Look: owner sets direction, approves dark-only beta kit once, walks beta once (`tooling/ci/look-drift.mjs`).

## Flow & git

1. Own one outcome (`docs/roadmap/journeys.json`), own branch/worktree. Prove steps ([`docs/agents/build-slice.md`](docs/agents/build-slice.md)), never alter words; keep tests per [`docs/agents/testing.md`](docs/agents/testing.md).
2. Rebase `origin/main` before first push; merge main on conflict/fixed red. Run nearby tests; stack per `tooling/scripts/stack-rule.mjs`.
3. Open ready, squash auto-merge (draft: `tests: <journey>`). Label design PRs `design` (`tooling/ci/review-marker.mjs`). Ungreen steps: `Left-or-replaced: <journey> #<n>` (`journey-seal.mjs`).
4. **Merge bar:** CI, own journeys, no CI review FAIL on head; manual runs never override red (project-state decision PR #4482). Fix review defects without replying. Gate files need PASS; owner-decision PRs add `project-state decision PR #N` (`.github/workflows/ci-review.yml`). Prove checks pass good, fail planted fault.
5. **Reds:** `node tooling/ci/why-red.mjs <PR>`. Intermittent: re-run once (pass→`node tooling/ci/open-flaky.mjs`; fail→real).
6. **`403 or 429`** stops action: honour resets, report; no bypass/retry/account switch (`403 This workflow is already running` waits/re-runs). Never delete branches or force-push others'. Remove own worktree (`git worktree remove <path>`, never `--force`); stop own services.

Maps: project-state `AGENTS.md`, [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md); read service `README.md`.
