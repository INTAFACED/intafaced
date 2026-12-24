# INTAFACED

An exchange, a bank and a payments platform for millions of people. This repository holds the app, its journeys, its tests and its checks. **It is public.** Everything private goes in INTAFACED/project-state, whose `AGENTS.md` says how the work is organised.

## The floor

Only the owner changes these eight. Lint, hooks and CI hold parts of them, and say so when they refuse.

1. **Money moves only through the recipes in `packages/ledger-client`, in one ledger (`svc-ledger`).** No balance kept elsewhere, no second money book, no order book of our own (ours left the code, project-state decision PR #5488), no npm `ccxt`. Outside markets and people's wallets are reached through adapters, and the ledger never overrules what they say about themselves. At launch it records only INTAFACED's own money; the custodial layer stays switched off (`LEDGER_CUSTODY_LAYER`). Read `docs/adr/2026-11-10-launch-money-model.md` before a money change.
2. **Money is never a `number`:** decimal strings between services, scaled bigint in memory, and every rounding says which way.
3. **An idempotency key is a business key** (`deposit:crypto-native:0xabc`), never random. A money path tests its failures and has an invariant test. Ask: if this crashes exactly here, whose money is stranded?
4. **Each piece of money state has one owner:** [`docs/agents/shape.md`](docs/agents/shape.md), part 3.
5. **`main` stays protected and green.** Nobody pushes to it, bypasses a check or touches its ruleset. Whoever breaks it repairs it at once, and the beta takes a version once its fast checks and the short walk (sign in, buy, close) passed; from the launch, only one that passed everything (project-state decision PR #5549).
6. **Never skip, disable, quarantine or weaken a test or a safeguard, and never delete one to get a green light.** Fix a test that is wrong, and put the evidence in the pull request. A step about money that failed and then passed still counts as failed.
7. **The owner alone decides** on deploys, real funds, live credentials, secrets and keys (test ones too), purchases and contact with anyone outside. Test money needs no question until the launch (project-state decision PR #5549). A merge is not a launch, and launch hardening has to pass before real money moves. This repository is public: no private or business detail and no security hole goes into a file, pull request, issue or comment here.
8. **The product and our claims are honest.** No invented balance, book, price, limit or metric. What we don't know says so and is never shown as zero. A setting the owner hasn't filled in (a price, limit, fee, sanctions list or provider) stays blank, and the app refuses with a typed error. Only a test stack or the design kit's page may use a made-up value, marked TEST in the settings; a customer never sees one, nor the word TEST. A test stack holds only test data, never a real account or a real person's data. A claim in a pull request comes with the output that shows it.

## What the owner decided

- **The app holds only what people can use.** Hidden features wait in git at the tag `before-purge-2026-12-22`. A room that is in the app shows its real blocker and its full layout. Never "coming soon", never `audited: true`, and Base is not "INTACHAIN mainnet".
- **Three products, one core.** The desk, the rest of the desktop and the phone each get their own design system and layout. They share actions, money paths, addresses, data and the ⌘K box. On desktop every action also works from ⌘K, through the same code as its button; until the launch that may follow in a change of its own and holds nothing up (project-state decision PR #5554).
- **One review before money moves,** the same from every entry point. The one exception: holding Close or Half on a position's row sends that close without it, and can only make the position smaller (project-state decision PR #5527).
- **For everyone:** nothing is said by colour alone; it works with a screen reader, reduced motion, long text and huge numbers.
- **The look is his, and it is open.** No older look, note or picture counts for a new screen. Before any work on a screen, read [design.md](.claude/rules/design.md): a new one is built in `apps/customer/src/next/`. Nothing of a competitor's is copied here.
- **A test stays only if it guards** money, sign-in, permissions, a launch journey or a fault a real person met ([testing.md](docs/agents/testing.md)).

## How a change goes in

One pull request may carry a whole journey across services if it can be undone safely.

- Copy the examples in [shape.md](docs/agents/shape.md), not the nearest file. Before you edit a service, read its `README.md`. A new journey step: [build-slice.md](docs/agents/build-slice.md).
- **`pnpm where <issue number, or words>` comes first:** it prints the issue, the code it is about, who calls that code and its tests. Go on from there; don't search for what it already shows.
- **`pnpm check` is the one check before a push:** it formats what you changed, then lints, typechecks and tests exactly that, side by side. While you work, run a single test file by name and nothing wider, in its package and straight from the folder: `node_modules/.bin/vitest run <file>`. prettier, tsc and oxlint start the same way from the root: `npx` and `pnpm exec` add about nine seconds to every start on a busy machine. Then push: CI runs the fast checks your change touches in about 3 minutes. Rebase once before the first push; after that merge main only for a conflict or a repair you need.
- **Until the launch** the browser walks and the desk's browser checks run on main, right after the merge (project-state decision PR #5549). `tooling/ci/phase.mjs` is the one switch: its word `launch` brings the strict set back. A new walk you run yourself first: `gh workflow run real-app-journeys.yml --ref <branch> -f journeys=<file>`.
- **Look once, on the real beta, not on a stack of your own:** push, and `node tooling/beta/beta-try.mjs <branch>` on the Linux box opens your change there in about a minute (project-state's `product/BETA.md`). Its services are the beta's own, so only a change to a service needs a stack. The pull request doesn't wait for the look, and nobody makes rows of pictures at several sizes before it (project-state decision PR #5554).
- Open the pull request ready, with squash auto-merge on. It lands by itself when CI and the CI review pass. That review is the one fresh reviewer: ask for no other. Until the launch it stops only a fault a person would notice, a wrong amount, an order sent twice, a leaked secret, somebody else's data, or tampering with the guards ([its brief](tooling/ci/ci-review/REVIEW.md)); its notes stop nothing. A changed customer screen gets the label `design`, and somebody other than you looks at its pictures for faults (text you can't read, something cut off, a state that isn't honest), never against an older look, and until the launch only after the merge (project-state decision PR #5549).
- A red check: `node tooling/ci/why-red.mjs <PR>`. If it looks random, re-run it once; if it then passes, `node tooling/ci/open-flaky.mjs`. A step that moves a balance, sends a payment or handles an order is never waved through like that: find its cause first.
- A fault you find and don't repair yourself gets an issue **with a label**, because without one no builder ever sees it: `bug` if a tester can meet it today, `old-screens` if only today's screens have it. One with money or sign-in is told in neutral words, and a security hole goes to project-state, never here.
- A GitHub 403 or 429: stop until the reset it names. No other account or token.
- A change that carries out a decision cites `project-state decision PR #N` on a line it adds.
