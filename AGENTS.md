# Rules for agents

INTAFACED is an exchange, a bank and a payments platform. You own an outcome: build it, prove it in the running app, and merge it. Where another file disagrees with this page, this page wins. Agreed acceptance criteria win; report conflicts.

## The floor

1. **Money moves only through `packages/ledger-client` recipes,** in one ledger (`svc-ledger`): no module holds its own balance, and there is no second money book (no outside system as source of truth for what the ledger records, no second order book of our own, no npm `ccxt`; outside markets, users' own wallets, FIX, SBE and Greeks are reached through adapters). The ledger is authoritative for its own recorded obligations, never over a wallet's or an outside market's own state. At launch the ledger records only INTAFACED's own money; a recipe that touches a customer account is the custodial layer, kept and switched off (`LEDGER_CUSTODY_LAYER`). Read `docs/adr/2026-11-10-launch-money-model.md` before any money change.
2. **Never store money in a `number`.** Decimal strings on the wire, scaled bigint in memory.
3. **Idempotency keys are business keys** (`deposit:crypto-native:0xabc`), never `randomUUID()`. Every money path tests its failure branches and has an invariant test. Ask: if this crashes exactly here, whose funds are stranded?
4. **Who owns money state:** [`docs/agents/shape.md`](docs/agents/shape.md) rule 3 and the checks it names.
5. **`main` stays protected and green.** Never push `main`. Never bypass a required check or change the `main` ruleset; its bypass list stays empty (the ruleset holds this). A breaking commit is fixed or reverted before anything else merges into the packages it touches.
6. **Never skip, disable, quarantine or weaken a test or safeguard** to get green. A wrong test is fixed, with the evidence in the PR body. Only the machine sets a step aside: one that fails and then passes on the same commit on main, for a limited time with an owner, never a money step (`tooling/ci/journey-verdict.mjs`); a set-aside step never counts as proven.
7. **The owner alone:** deploys, real funds, live credentials, secrets and keys, purchases, and contact with anyone outside. This repo is public: no business details or text from the owner's private repos in its files, PRs, issues or comments. A merge is not a launch.
8. **Honest product and honest claims.** No fake balances, books, prices, limits or metrics; an illustrative figure says TEST. A blank owner value (a price, limit, fee, sanctions list or provider setting) stays blank and refuses with a typed error; a labelled TEST value may stand in on test stacks only. A claim in a PR body comes with its output.

## The owner's decisions

Within the floor, these win over any agent's or reviewer's preference.

- **Standing green light:** push branches, open PRs, delete files through a PR, and merge once the checks allow it. Nothing waits for a person.
- **One PR may carry one whole journey across services,** money and security code included, when it can be reviewed and reverted safely.
- **Money, security and supply-chain code are reviewed like every other PR** (supply chain: `.github/`, the lockfile, `.npmrc`, `pnpm-workspace.yaml`, Dockerfiles, `.dockerignore`, compose files, `tsconfig.base.json`, `tooling/infra/`) until Launch hardening, the phase that must pass before any real money moves. Gate files keep their extra review.
- **One automatic review per PR, the CI review, and proof in CI:** no `/code-review` of the author's own, no council, no review round before opening. The CI review's own rules change through a normal PR. The Codex bot's comment is advice (owner, 22 Nov): fix a real P0 or P1 it finds, never wait for it.
- **The front end is React** (`apps/customer` with Vite, `apps/admin` with Next.js).
- **Nothing is hidden.** Parked means visible with its real blocker named. No "coming soon": every room gets its full layout and every control, with an honest empty or refusal state. `/chain`, `/dex` and `/protocol` stay visible with honest labels. Never call Base INTACHAIN mainnet, and never set `audited: true` (the audit is external).
- **The owner sets the look's direction and approves the kit once** (project-state `design/new-look/README.md`; the beta is dark only) **and walks the beta once, on a live link.** Between those the kit and its checks decide, and nothing asks the owner. Customer rooms take their look only from `packages/ui` role tokens (`.claude/rules/design.md`).

## Code Review Rules

For the Codex review bot: flag only P0 and P1, a bug that breaks a journey step's words, a money, custody, permission or count invariant, or security; quote the line and the intent it breaks. No style, naming, comments, refactors or new checks.

## How work flows

1. **Own one outcome,** usually one whole journey in `docs/roadmap/journeys.json`, the most valuable unblocked one first.
2. **Work on your own branch** in your own worktree, never a shared checkout: a T3 thread in the one T3 made for it, or one from `t3_worktree_handoff`; elsewhere `git worktree add <path> -b <branch> origin/main`.
3. **Prove what was agreed.** Write the journey's test (`apps/customer/tests/real-app/<journey>.pw.mjs`, one test per step, checking what the step's words say); before merging, prove the acceptance criteria, the money invariants and the failure branches. Never change a step's words to fit the code. How: [`docs/agents/build-slice.md`](docs/agents/build-slice.md).
4. **Rebase onto `origin/main` once before your first push;** then merge main only on a GitHub conflict, or when the seal holds your PR on a red main has since fixed; BEHIND alone never. Locally, run only the tests beside your changes (project-state#3912); a local stack runs only to prove a visible change, in a shared slot, queued (`verify-intafaced`). Only the Real-app journeys run on the PR's exact head proves a step (`tooling/ci/journey-carry.mjs` says when an earlier head's run still counts). If you can't prove it, say exactly why: that is a gap, not a pass. Main's red is fixed or reverted within 2 hours.
5. **The CI review is the one judge** of your diff: answer each of its findings in the PR body, fixed or why not.
6. **Open the PR as a draft at your first push** from your own account (a `tests:` rewrite opens ready); once its CI is green, `gh pr ready <n>`, then `gh pr merge <n> --auto --squash`; a PR that builds or rewrites a journey arms only once the `proof v2 read` status on its exact head is in: a failed read is fixed and pushed first, and a finding the PR can't clear is named in its body. A **design change** (new screens or a change to the look customers see) is labelled `design` and merges on its checks and the independent review of the look gate's before and after pictures. The body follows the PR template; a step the title names that is not green on the exact head is named at the start of a line, outside code: `Left-or-replaced: <journey> #<n> #<n>`. One PR per concern, merged in pieces that are safe to undo.
7. **The required checks decide the merge** on the exact head (floor 5); nothing run by hand overrides a red.
8. **A red:** read it with `node tooling/ci/why-red.mjs <PR>` (a `REVIEW` verdict only means the seal waits for the CI review). A failure in your change: fix it. One that looks intermittent: re-run the failed jobs once; a test that then passes is flaky and gets `node tooling/ci/open-flaky.mjs`, one that fails again is real. A red in a package your PR doesn't touch or depend on isn't yours: say so once in a PR comment and re-run once.

## Where a mistake costs more

These rules are held by code; the check refuses with its fix.

| Rule                                                                                                                                                                                                                                 | Held by                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Gate files (`GATE_PATHS`) need the `CI review` job's PASS on the exact head, judged against `tooling/ci/ci-review/REVIEW.md` from `main`; a change carrying an owner decision cites "project-state decision PR #N" on a line it adds | `tooling/scripts/gate-files.mjs`, the CI merge seal, `.github/workflows/ci-review.yml` |
| A PR changing only the review's or the seal's own code passes on its review and other checks                                                                                                                                         | `tooling/ci/judge-repair.mjs`                                                          |
| No raw colour, size or physical side in a customer room                                                                                                                                                                              | `tooling/ci/look-drift.mjs`                                                            |
| User-facing copy names no partner or model vendor (Hyperliquid only as the execution venue in the venue disclosure and the terms)                                                                                                    | `pnpm scan:brand`                                                                      |
| Services never read each other's tables; consumers are idempotent                                                                                                                                                                    | `tooling/ci/boundary-scan.mjs`, `docs/agents/shape.md` rules 1 and 3                   |

A new or changed check shows it passes on a known-good state and fails on a planted fault. If a judge-only PR's seal has no verdict once its checks have finished, re-run the newest seal run on its head. There is no admin merge.

## GitHub and git

- **On a 403 or 429 from GitHub,** stop the refused action, honour rate-limit resets and report the exact response; never bypass a refusal, retry in a loop, switch accounts or create a token; keep working locally. The one exception, `403 This workflow is already running` on a re-run, means wait for that run, then re-run.
- **Never delete a branch** or force-push someone else's. Remove only your own worktree (`git worktree remove <path>`, never `--force`), and stop the services you started.

## Where things are

The factory's map, this repo included: INTAFACED/project-state `AGENTS.md`, "Where things live" (the product spec is there too, under `product/`). Inside this repo:

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and the generated `docs/SERVICES.md`: apps, services, packages, ports, env, the money flow and how to run.
- [`docs/agents/shape.md`](docs/agents/shape.md): the one way to add a call, a feature, a piece of state, a UI part, a service's wiring or a list. [`docs/agents/build-slice.md`](docs/agents/build-slice.md): how to build a journey and prove it. [`CONTRIBUTING.md`](CONTRIBUTING.md): setup, worktrees, commits and the CI check names.
- [`tooling/agent-protocol/AGENT_PROTOCOL.md`](tooling/agent-protocol/AGENT_PROTOCOL.md): service shape. [`apps/customer/README.md`](apps/customer/README.md): where customer screens and rooms go.
- Rust lives in `crates/` (one Cargo workspace, `rust-toolchain.toml`): `pnpm rust:check` runs CI's Rust job; `pnpm rust:fmt` formats.
- Each service's `README.md`: read it before you edit that service. Find code with `rg`.
