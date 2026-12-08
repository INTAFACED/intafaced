# Rules for agents

INTAFACED is an exchange, a bank and a payments platform. This page wins over any other file here. Agreed acceptance criteria win; report conflicts. "Held by" names the code that refuses a breach; no code holds a rule without it.

## The floor

1. **Money moves only through `packages/ledger-client` recipes,** in one ledger (`svc-ledger`): no module holds its own balance, and there is no second money book (no outside system as source of truth for what the ledger records, no second order book of our own, no npm `ccxt`; outside markets, users' own wallets, FIX, SBE and Greeks are reached through adapters). The ledger is authoritative for its own recorded obligations, never over a wallet's or an outside market's own state. At launch it records only INTAFACED's own money; a recipe that touches a customer account is the custodial layer, kept and switched off (`LEDGER_CUSTODY_LAYER`). Read `docs/adr/2026-11-10-launch-money-model.md` before any money change. Held in part by `garden/no-raw-ledger-post`.
2. **Never store money in a `number`.** Decimal strings on the wire, scaled bigint in memory (held in part by `garden/no-number-money`).
3. **Idempotency keys are business keys** (`deposit:crypto-native:0xabc`), never `randomUUID()` (held by `garden/no-random-request-key`). Every money path tests its failure branches and has an invariant test. Ask: if this crashes exactly here, whose funds are stranded?
4. **Who owns money state:** [`docs/agents/shape.md`](docs/agents/shape.md) rule 3 and the checks it names.
5. **`main` stays protected and green.** Never push `main` (held by `.githooks/pre-push`). Never bypass a required check or change the `main` ruleset; its bypass list stays empty (held by the ruleset). A breaking commit is fixed or reverted at once (held by `main-bisect.yml` and `tooling/ci/journeys-revert.mjs`); until then a pull request that adds no new red merges past main's, money steps too (project-state decision PR #4578; held by the merge seal).
6. **Never skip, disable, quarantine or weaken a test or safeguard** to get green. A wrong test is fixed, with the evidence in the PR body. Only the machine sets a step aside: one that fails and then passes on the same commit on main, for a limited time with an owner, never a money step (held by `tooling/ci/journey-verdict.mjs`); a set-aside step never counts as proven.
7. **The owner alone:** deploys, real funds, live credentials, secrets and keys, purchases, and contact with anyone outside. This repo is public: no business details or text from the owner's private repos in its files, PRs, issues or comments. A merge is not a launch.
8. **Honest product and honest claims.** No fake balances, books, prices, limits or metrics; an illustrative figure says TEST (held in part by `tooling/ci/fabricated-money-scan.mjs`). A blank owner value (a price, limit, fee, sanctions list or provider setting) stays blank and refuses with a typed error; a labelled TEST value may stand in on test stacks only. A claim in a PR body comes with its output.

## The owner's decisions

Within the floor, these win over any agent's or reviewer's preference.

- **Standing green light:** push branches, open PRs, delete files through a PR, and merge once the checks allow it. Nothing waits for a person.
- **One PR may carry one whole journey across services,** money and security code included, when it can be reviewed and reverted safely.
- **Money, security and supply-chain code are reviewed like every other PR** until Launch hardening, the phase that must pass before any real money moves; only gate files keep their extra review (held by `tooling/scripts/gate-files.mjs`).
- **One automatic review per PR, the CI review, and proof in CI:** no `/code-review` of your own, no council, no review round before opening. The CI review's own rules change through a normal PR. The Codex bot's comment is advice: fix a real P0 or P1 it finds, never wait for it.
- **The front end is React** (held by `tooling/ci/boundary-scan.mjs`).
- **Nothing is hidden.** Parked means visible with its real blocker named. No "coming soon" (held by `garden/no-promise-copy`): every room gets its full layout and every control, with an honest empty or refusal state. `/chain`, `/dex` and `/protocol` stay visible with honest labels. Never call Base INTACHAIN mainnet, and never set `audited: true`; the audit is external (held by `garden/no-unsealed-claim`).
- **The owner sets the look's direction and approves the kit once** (the beta is dark only) **and walks the beta once, on a live link.** Between those the kit and its checks decide, and nothing asks the owner. Customer rooms take their look only from `packages/ui` role tokens (held by `tooling/ci/look-drift.mjs`).

## How work flows

1. **Own one outcome,** usually one whole journey in `docs/roadmap/journeys.json`.
2. **Your own branch, in your own worktree,** never a shared checkout ([`CONTRIBUTING.md`](CONTRIBUTING.md) section 2).
3. **Prove what was agreed** before merging: one test per journey step, the acceptance criteria, money invariants and failure branches ([`docs/agents/build-slice.md`](docs/agents/build-slice.md)). Never change a step's words to fit the code.
4. **Rebase onto `origin/main` once before your first push;** then merge main only on a GitHub conflict, or when the seal holds your PR on a red main has since fixed; BEHIND alone never. Locally, run only the tests beside your change; a stack runs only as `tooling/scripts/stack-rule.mjs` allows.
5. **CI review notes** (run summary): fix your defects; answer none.
6. **Open your PR ready, squash auto-merge armed** (project-state#4469); the only draft is a `tests: <journey>` PR for the next builder. A **design change** (new screens or a changed customer look) is labelled `design` and merges on its checks and the independent review of the look gate's before and after pictures (held by `tooling/ci/review-marker.mjs`). A step the title names that is not green on the exact head goes on a `Left-or-replaced: <journey> #<n>` line (held by `journey-seal.mjs`). One PR per concern, in pieces safe to undo.
7. **A PR merges on CI's jobs, its own journeys and no CI review FAIL** on the exact head, and nothing else; nothing run by hand overrides a red (held by the merge seal and the ruleset; project-state decision PR #4482).
8. **A red:** read it with `node tooling/ci/why-red.mjs <PR>`; fix your own. Intermittent: re-run the failed jobs once; passing then, it is flaky (`node tooling/ci/open-flaky.mjs`); failing again, real. A red outside what your PR touches or depends on: say so once on the PR, re-run once.

## Where a mistake costs more

Gate files (`tooling/scripts/gate-files.mjs`) need the `CI review` job's PASS on the exact head; a change carrying an owner decision cites "project-state decision PR #N" on a line it adds (held by the merge seal and `.github/workflows/ci-review.yml`). A new or changed check shows it passes on a known-good state and fails on a planted fault.

## GitHub and git

- **A 403 or 429 from GitHub** stops the refused action: honour resets and report the exact response; never bypass it, retry in a loop, switch accounts or create a token. Only `403 This workflow is already running` on a re-run means wait for that run, then re-run.
- **Never delete a branch** or force-push someone else's. Remove only your own worktree (`git worktree remove <path>`, never `--force`), and stop the services you started.

## Where things are

The factory's map: INTAFACED/project-state `AGENTS.md`, "Where things live"; this repo's: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Read a service's `README.md` before you edit it.
