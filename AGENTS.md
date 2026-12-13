# Rules for agents

Wins over repo files; agreed acceptance criteria win (report conflicts).

## The floor

1. **Money** moves only via `packages/ledger-client` recipes in `svc-ledger`: no module balances, no second money book (no external truth for ledger obligations, no own order book, no `ccxt`; markets, wallets, FIX, SBE, Greeks use adapters). Ledger owns only its obligations, never wallet/market state. Launch records INTAFACED's own money only; custodial recipes stay off (`LEDGER_CUSTODY_LAYER`). Read `docs/adr/2026-11-10-launch-money-model.md` first (`garden/no-raw-ledger-post`).
2. **No `number` money:** wire decimal strings, in-memory scaled bigint (`garden/no-number-money`).
3. **Business idempotency keys** (`deposit:crypto-native:0xabc`), never `randomUUID()` (`garden/no-random-request-key`). Money paths test failure branches and invariants (crash here: whose funds strand?).
4. **Money state:** [`docs/agents/shape.md`](docs/agents/shape.md) rule 3 and its checks.
5. **`main` stays protected/green.** Never push `main` (`.githooks/pre-push`). Never bypass required checks or alter `main` ruleset (empty bypass list). Breaking commits revert/fix immediately (`main-bisect.yml`, `tooling/ci/journeys-revert.mjs`); PRs adding no new red merge past main's, money steps too (project-state decision PR #4578; merge seal).
6. **Never skip, disable, quarantine or weaken tests/safeguards.** Fix wrong tests with PR evidence. Only the machine sets aside flaky non-money steps on main (fail→pass same commit, time-limited, owned; `tooling/ci/journey-verdict.mjs`); never proven.
7. **Owner alone:** deploys, real funds, live credentials, secrets/keys, purchases, outside contact. Public repo: no private-repo business details/text anywhere. Merge ≠ launch.
8. **Honest product/claims.** No fake balances, books, prices, limits, metrics; illustrative figures say TEST (`tooling/ci/fabricated-money-scan.mjs`). Blank owner settings (price, limit, fee, sanctions, provider) stay blank and refuse with typed errors; labelled TEST on test stacks only. PR claims carry output.

## Owner decisions

- **Standing green light:** push branches, open/delete via PR, merge when checks allow.
- **Whole-journey PRs** can span services (money/security included) if reviewable/revertible.
- **Review:** standard for money/security/supply-chain until Launch hardening (before real money); only gate files (`tooling/scripts/gate-files.mjs`) get extra review. One CI review + CI proof; no own review/council. Codex: advice (fix P0/P1, don't wait).
- **React front end** (`tooling/ci/boundary-scan.mjs`).
- **Nothing hidden:** parked rooms show real blocker (no "coming soon", `garden/no-promise-copy`), full controls, honest empty/refusal; keep `/chain`, `/dex`, `/protocol` honest. Never call Base INTACHAIN mainnet or set `audited: true` (`garden/no-unsealed-claim`).
- **Look:** owner sets direction, approves dark-only beta kit once, walks beta once; kit/checks decide between (`tooling/ci/look-drift.mjs`).

## Flow

1. Own one outcome (`docs/roadmap/journeys.json`), own branch/worktree.
2. Prove steps ([`docs/agents/build-slice.md`](docs/agents/build-slice.md)), never alter words; keep tests per [`docs/agents/testing.md`](docs/agents/testing.md).
3. Rebase `origin/main` before first push; merge main only on conflict/fixed red. Run nearby tests; stack per `tooling/scripts/stack-rule.mjs`.
4. Open ready, squash auto-merge (draft: `tests: <journey>`). Label design PRs `design` (checks + look-gate review, `tooling/ci/review-marker.mjs`). Ungreen steps: `Left-or-replaced: <journey> #<n>` (`journey-seal.mjs`).
5. **Merge bar:** CI jobs, own journeys, no CI review FAIL on head; manual runs never override red (merge seal, ruleset; project-state decision PR #4482). Fix review defects without replying. Gate files need PASS; owner-decision PRs add `project-state decision PR #N` (`.github/workflows/ci-review.yml`). Prove checks pass good, fail planted fault.
6. **Reds:** `node tooling/ci/why-red.mjs <PR>`. Intermittent: re-run once (pass→`node tooling/ci/open-flaky.mjs`; fail→real). Unrelated: note and re-run once.

## GitHub & git

- **`403 or 429`** stops action: honour resets, report response; no bypass, retry loop, account switch, new token (`403 This workflow is already running` waits, re-runs).
- Never delete branches or force-push others'. Remove own worktree (`git worktree remove <path>`, never `--force`); stop own services.

Maps: project-state `AGENTS.md`, [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md); read service `README.md` first.
