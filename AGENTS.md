# Rules for agents

INTAFACED is an exchange, a bank and a payments platform. This repository holds the app, its journeys, its tests and its checks. It is public.

- When two files here disagree, this page wins. After the floor, a journey's agreed acceptance criteria come first. Report any conflict you find.
- "Held by" names the code that refuses a breach. Where nothing is named, only you keep the rule.
- Agent knowledge (our system, trading rules, product evidence) lives on the branch `knowledge/main` of the private INTAFACED/project-state repo; start at kb/README.md there.

## The floor

Nothing overrides these eight.

1. **Money moves only through the recipes in `packages/ledger-client`, in one ledger (`svc-ledger`).**
   - No module keeps a balance of its own, and there is no second money book: no outside system that decides what our ledger records, no order book of our own beside it, no npm `ccxt`. Outside markets, users' own wallets, FIX, SBE and Greeks are reached through adapters.
   - The ledger decides what INTAFACED owes. It never overrules what a wallet or an outside market says about itself.
   - At launch it records only INTAFACED's own money. Recipes that touch a customer's account belong to the custodial layer, which is kept and switched off (`LEDGER_CUSTODY_LAYER`).
   - Read `docs/adr/2026-11-10-launch-money-model.md` before any money change. Held in part by `garden/no-raw-ledger-post`.
2. **Never keep money in a `number`.** Use decimal strings between services and scaled bigint in memory. Held in part by `garden/no-number-money`.
3. **An idempotency key is a business key** such as `deposit:crypto-native:0xabc`, never `randomUUID()` (held by `garden/no-random-request-key`). Every money path tests its failure branches and has an invariant test. Ask yourself: if this crashes exactly here, whose money is stranded?
4. **Each piece of money state has one owner:** [`docs/agents/shape.md`](docs/agents/shape.md), part 3, and the checks it names.
5. **`main` stays protected and green.** Never push to `main` (held by `.githooks/pre-push`). Never bypass a required check or change the `main` ruleset, whose bypass list stays empty. Whoever merges a change that breaks main fixes it or takes it back at once: `main-trust.yml` tells them which walk fails, and the beta takes only a version that passed everything (project-state decision PR #5343; held by `tooling/beta/beta-host.mjs`). While main is broken, a pull request that adds no new failure of its own can still go in, money steps too (project-state decision PR #4578; held by the merge seal).
6. **Never skip, disable, quarantine or weaken a test or a safeguard.** Fix a test that is wrong, and put the evidence in the pull request. On main a step that fails and then passes is named, and one about money stays failed on that commit however often it runs. Only a launch step that waits on someone outside may fail, and `docs/roadmap/journeys.json` names what it waits for (project-state decision PR #5345; both held by `tooling/ci/journey-verdict.mjs`).
7. **The owner alone decides on** deploys, real funds, live credentials, secrets and keys, purchases, and contact with anyone outside. This repository is public, so no private detail goes in its files, pull requests, issues or comments. A merge is not a launch.
8. **The product and our claims are honest.** No fake balances, books, prices, limits or metrics (held in part by `tooling/ci/fabricated-money-scan.mjs`). A setting the owner hasn't filled in (a price, limit, fee, sanctions list or provider) stays blank, and the app refuses with a typed error. A made-up value is marked TEST in the settings and hidden in the page, and only a test stack or the design kit's page may use one. A customer never sees the word TEST (project-state#4936). A claim in a pull request comes with the output that shows it.

## The owner's decisions

Within the floor, these win over what an agent or a reviewer would prefer.

- **You have a standing yes** to push branches, open pull requests and delete files through one. Nothing waits for a person.
- **One pull request may carry one whole journey** across services, money and security code included, when it can be reviewed and undone safely.
- **The front end is React** (held by `tooling/ci/boundary-scan.mjs`).
- **The app holds only what people can use** (project-state decision PR #5314). A feature the beta hides waits in git, at the tag `before-purge-2026-12-22`, until its turn comes. A room that is in the app is visible, with its real blocker named and its full layout, and it refuses honestly. Never write "coming soon" (held by `garden/no-promise-copy`). Never call Base "INTACHAIN mainnet" and never set `audited: true`, because the audit is done outside (held by `garden/no-unsealed-claim`).

## What INTAFACED must always be

Each line is what the owner wants (project-state decision PR #5070). An old page or look that stands in the way of one is out of date.

- **Three products, one core.** The trading desk, the desktop app and the phone each have their own design system and layout. They share only the actions, the money paths, addresses, data and the ⌘K box.
- **Desktop is dense and deep:** small controls and much more on each screen. It never looks like an enlarged phone.
- **Keyboard first on desktop.** Every action works from the keyboard and from ⌘K, through the same code as its button.
- **One review before money moves,** the same one from every entry point.
- **Nothing is said by colour alone.** A sign, word or shape says it too.
- **Honest numbers** (floor 8). A value we don't know says so. It is never shown as zero.
- **Built for millions of people:** fast, readable with a screen reader and by colour-blind people, calm when reduced motion is on, and whole with long text and huge numbers.
- **Taste is the owner's.** What he decided, rejected and left open is in project-state's `design/new-look/README.md`. He locks each product's look himself; until then nothing old is "the look".
- **What competitors do comes from that private library (kb/screens on `knowledge/main`),** one entry per screen. Nothing from it is copied into this repository.

## How a change goes in

1. **Own one outcome,** before the launch usually one whole journey in `docs/roadmap/journeys.json`, on your own branch in your own worktree. Build it by [`docs/agents/build-slice.md`](docs/agents/build-slice.md). Never change a step's words to fit the code.
2. **Choose its tests** by [`docs/agents/testing.md`](docs/agents/testing.md). Proof is not the same as a permanent test.
3. **Before your first push, rebase once onto `origin/main`.** After that, merge main only when GitHub reports a conflict, or when main has fixed the failure that holds you. Locally, run only the tests beside your change. CI runs the rest.
4. **Open the pull request ready, with squash auto-merge on.** One concern each, in pieces that are safe to undo. Label new screens or a changed customer look `design`. If your title names a journey step that isn't green, write `Left-or-replaced: <journey> #<n>` on a line of its own (held by `tooling/ci/journey-pick.mjs`).
5. **It goes in by itself** when CI, the journeys of the critical flows it touches (sign-in, deposit, withdraw, placing, cancelling and flattening orders, balances: tooling/ci/critical-flows.mjs) and the CI review allow it, all on its newest commit. After the merge main runs every launch journey, and tells the pull request that broke one (project-state decision PR #5343; `PR_JOURNEYS=all` brings them all back on pull requests). Nothing you run by hand overrides a red check (project-state decision PR #4482; held by the merge seal and the ruleset).
6. **When a check is red,** run `node tooling/ci/why-red.mjs <PR>` and fix what is yours. If it looks random, re-run the failed jobs once. If they then pass, it is flaky: report it with `node tooling/ci/open-flaky.mjs`. If they fail again, it is real. Never start a journey run yourself.

A merge is not the end. A request is done when the beta has shown it working.

## Where a mistake costs more

- **Every pull request gets one independent review,** the `CI review` job, on its newest commit ([`REVIEW.md`](tooling/ci/ci-review/REVIEW.md)). It may not say FAIL. For the files that judge other work (`tooling/scripts/gate-files.mjs`), for customer screens and for journey tests it must say PASS.
- **Ask for no other review and wait for none,** with one exception: someone other than its author looks at the pictures of a design change before it is pushed. Fix what the review finds. You don't have to answer its notes.
- **Money, security and supply-chain code is reviewed like any other code** until launch hardening, which has to pass before real money moves.
- **When you add or change a check,** show that it passes on a good state and fails on a planted fault.
- **When a change carries out a decision of the owner's,** cite it as `project-state decision PR #N` on a line the change adds.

## GitHub and git

- **A 403 or 429 from GitHub stops that action.** Wait for the reset it names and report its exact words. Never bypass it, retry in a loop, switch accounts or make a token. The one exception is `403 This workflow is already running` on a re-run: wait for that run, then re-run.
- **Never delete a branch, and never force-push someone else's.** Remove only your own worktree, with `git worktree remove <path>` and never with `--force`. Stop the services you started.

## Where things are

- How the system that builds this works, and where everything else lives: `AGENTS.md` in the private INTAFACED/project-state.
- How this repository is laid out: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
- How to add each kind of thing: [`docs/agents/shape.md`](docs/agents/shape.md).
- Before you edit a service, read its `README.md`.
