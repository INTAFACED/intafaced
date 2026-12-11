# Local test stack

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

`pnpm local:stack` starts a private copy of the backend and the Customer app on your machine, without Docker, bound to `127.0.0.1`. Balances and prices are test funds and test prices; the Customer shows a banner saying so. Ports are in `tooling/scripts/local-test-facts.mjs`; state is in `~/.intafaced/local-test-stack/`. Needs PostgreSQL 16 and at least 14 GB free disk.

Open http://127.0.0.1:3210, except for passkeys: open http://localhost:3210, because a passkey is bound to a hostname and browsers refuse an IP as relying-party ID. Sessions and passkeys are per origin.

## Commands

- `pnpm local:stack` starts (safe to re-run; `--rebuild` forces a rebuild); `--only a,b` starts only those services; `pnpm local:stack:restart <names>` after a service's env or wiring changes (a running service keeps the old env until restarted); `pnpm local:stack:stop`; `pnpm local:stack:plan`.
- `pnpm local:fund <email-or-userId> <ASSET> <amount>` credits test funds (decimal strings).
- `pnpm local:stack verify <command>` is documented in `.claude/skills/verify-intafaced/SKILL.md`.
- `pnpm local:stack customer-dist <abs path>` serves another Customer build (`LOCAL_STACK_CUSTOMER_DIST` does the same); the folder must be absolute, hold `index.html` and sit under your home folder; the stack never builds or writes into it; `--clear` returns to this checkout's build.
- `LOCAL_STACK_S2S=dual` gives services S2S signing keys. Changing it needs a stopped stack; `keypair` is refused because `local:fund` and the seeds sign with the shared secret. With keys on, an operator's KYC review is refused (`auth.kyc_agent_refused`), so a fresh keyed stack cannot verify accounts and most journeys fail at step one.
- `LOCAL_STACK_STATE=<absolute path>` selects another state folder; use it for every later command. `plan --json` reports `stateDir`.
- Up to four stacks run at once, one per checkout: a start claims the first free slot in `~/.intafaced/slots/<slot>.json`, moves every port up by 1000 × n, uses `~/.intafaced/local-test-stack-<n>` and `/tmp/intafaced-real-app-<n>`. `LOCAL_STACK_SLOT=<0-3>` picks one. A cold start builds need about 5.5 GB and 4 cores each, so start them one after another.
- An existing state folder after an update: keep it and run `pnpm local:stack`. The first start trusts the stack's one TEST browser for accounts that never had a trusted device (`tooling/scripts/local-test-retrust.mjs`, #6419), once, and never on a public origin or durable Postgres.

## Check your own journey

A builder may run its own stack before pushing. The proof is still CI's Real-app journeys run on the PR's head; a local pass never counts.

```sh
export LOCAL_STACK_STATE="$PWD/.stack-state"   # this checkout's own stack (git-ignored)
node tooling/scripts/local-test-stack.mjs start --only edge,identity,trade,matching,ledger,customer,<your services>
pnpm exec playwright test --config apps/customer/tests/real-app/real-app.playwright.config.mjs --output "$PWD/.jr/results" <J-x>.pw.mjs
node tooling/scripts/local-test-stack.mjs stop
```

The first start takes 4 to 10 minutes. With `--only` the start lists the services you left out as DOWN and exits 1.

## Real vs test

Services are the repository's own, on a real Postgres and NATS. Funds move only through the ledger. `local:fund` posts a `deposit` on rail `local-test` and refuses unless the marker file exists and the database is `127.0.0.1` on the stack's port. No bank, card, chain or exchange feed is connected. Bank's background money jobs are off. `/ws` reaches the stack's svc-ws with owner limits blank, so streams refuse by `ws.*_unset`; `LOCAL_STACK_WS_UPSTREAM=off` leaves it blank.

### Custody off

`LOCAL_STACK_PROFILE=launch-desk` starts only the launch desk's processes (the beta runs it). `LOCAL_STACK_CUSTODY_LAYER=off` starts ledger, bank, pay, trade and matching with `LEDGER_CUSTODY_LAYER` off (the beta and the launch-desk CI shards run it off, #11019, #11077; the launch build runs it so, OWNER 226, OWNER 288, `docs/adr/2026-11-10-launch-money-model.md`). svc-ledger refuses to boot custody off on a book holding a customer balance (`ledger.custody_layer_open_balances`), so switch only onto a fresh database. `node tooling/scripts/local-test-stack.mjs custody` prints `on` or `off`; the tools follow that record. With custody off:

- `local:fund <person>` refuses (exit 3, `local_test.custody_layer_off`); `local:fund house` still posts.
- The living test market does not start and exits 0.
- `local-test-seed.mjs apply` leaves out earn pools and loan products; `fund-earn-pool` and `fund-loan-reserve` refuse.
- `pnpm local:world` and `local:world:seed` refuse.

Edge's kill-state file is written once as an explicit all-on list; without it Edge halts every module.

## Every Customer door is reachable

The stack starts every backend service the Customer app calls; `pnpm local:stack:test` fails if an Edge route or Customer module points at a service the stack neither starts nor lists with a reason in `EDGE_ABSENT`. These parts stay not connected on purpose, because they need an outside provider or an owner decision, and the service says so by name:

| Door               | Not connected             | Why                                                                                                                                                                                                                                                                                                                                         |
| ------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigator / Agents | Model provider            | `AGENTS_PROVIDER=mock`; metering is on at labelled TEST rates, so a run charges TEST USDT (OWNER 107).                                                                                                                                                                                                                                      |
| Blueprint          | Neural engine             | Engine aimed at a closed port; the card PNG renderer is unset.                                                                                                                                                                                                                                                                              |
| Academy            | Live classes, video       | No LiveKit and no video storage. Paper-trading market limit is owner-unpublished.                                                                                                                                                                                                                                                           |
| P2P                | Offer caps                | Caps are owner-unpublished and unset. `P2P_FEE_BPS=0` is a LOCAL TEST free cut. Instrument details are sealed with a local-test key (`LOCAL_TEST_KMS=1`, p2p only), not an owner KMS; unset it and restart p2p and a sealed row refuses `p2p.instrument_kms_required`.                                                                      |
| Notifications      | Email, push, SMS          | No gateway; the in-app inbox works.                                                                                                                                                                                                                                                                                                         |
| Market             | House commission          | Owner-unpublished, unset.                                                                                                                                                                                                                                                                                                                   |
| Quant              | Data lake, venue vault    | Not connected.                                                                                                                                                                                                                                                                                                                              |
| Execution          | Outside venues            | `EXECUTION_VENUE_IDS` is empty.                                                                                                                                                                                                                                                                                                             |
| Token              | Emissions, yield, buyback | Background jobs off, like Bank's.                                                                                                                                                                                                                                                                                                           |
| Mining             | Pool fee, window, payouts | Pool fee and window are owner-unpublished and unset; no epoch job pays. Other values are LOCAL TEST from `tooling/profiles/test-owner-values/mining-pool.json`; `LOCAL_STACK_MINING_POOL_PUBLISHED=off` and `LOCAL_STACK_MINING_POOL_POW=off` blank them. `local-test-stack.mjs mining-share <email> --share <label>` sends one TEST share. |
| Protocol           | Chain node                | `PROTOCOL_RPC_URL` is a closed port, so every chain read refuses as unreachable (`rail.crypto`).                                                                                                                                                                                                                                            |

Not started: DEX and the data-lake door. The Indexer follows the stack's TEST chain when an anvil binary is found; without one the stack does not start it and its health row reads `absent (no TEST chain)`. Each start that brings up a new TEST chain empties the Indexer's stored rows first (`CHAIN_DERIVED` in `local-test-stack.mjs`), because a new chain begins at block 0 and old rows would halt it (`indexer.halted`).

## A fresh stack, or a cloud container (root)

A wiped state folder trades only after these steps, in this order, and shows Earn, Loans and P2P after the last (the journeys workflow runs the same):

```sh
pnpm local:stack
node tooling/scripts/local-test-stack.mjs restart matching   # matching reads its operator seats at start
node tooling/scripts/local-test-gates.mjs apply              # lifecycle publication, then the markets open
pnpm local:market                                            # refuses closed markets; creates its two TEST accounts
node tooling/scripts/local-test-gates.mjs verify             # verifies those accounts, so their quotes are accepted
LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs apply --state "$LOCAL_STACK_STATE"
```

Without the last step Earn and Loans show their empty states. On Windows run inside WSL 2 with the repository in the Linux home folder, Node `^20.19.0` or `>=22.12.0` (rolldown's range), and `LOCAL_STACK_NATS_BIN` pointing at a Linux `nats-server` 2.10.24. As root, the stack runs Postgres as OS user `postgres` (`LOCAL_STACK_PG_USER`); that user cannot enter `/root`, so set `LOCAL_STACK_STATE` outside it, and provide `nats-server` and the screening variables.

### Chart history

A wiped stack has no past trades. To give charts history, stop the maker before `verify`:

```sh
pnpm local:market stop
node tooling/scripts/local-test-gates.mjs verify
node tooling/scripts/local-test-market.mjs history   # 210 bars of TEST trades per market, moved into the past
pnpm local:market
```

`history` skips every market that already has a non-tape trade, so on a long-lived stack wipe the state folder instead. svc-trade's retime route needs `TRADE_LOCAL_TEST_TAPE_RETIME=on`, which the stack sets and which refuses to start outside `APP_ENV` dev or test.

## Founder console

`pnpm local:stack` also serves the founder console (`apps/admin`) on http://127.0.0.1:3100, the invitation site on :3220 and a TEST HTTPS front on :3143 (the Customer build links to the Team console only over HTTPS; the front 308s to the console's own origin, which is the only one the console accepts). Founders sign in with their entries in `founders.json`. Identity's new-device check is on here: a new browser asks for a code that is "mailed" to `email-outbox.log` in the state folder (`purpose=new-device-code`).

Signing in as a tester (J-home-ia-11 #2), with no cookie or device put in by hand:

1. `node tooling/scripts/local-test-entry.mjs code a` (or `b`), just before signing in: the one-time code lasts about 30 seconds, and a code refused as used means run it again.
2. At http://127.0.0.1:3100/login enter the founder's handle and password from `founders.json` and that code.
3. On "Authorise this browser", run `node tooling/scripts/local-test-entry.mjs device a` and enter the device code.

The console's treasury doors need `ADMIN_TREASURY_TOKEN`, which the stack mints for founder a for 24 hours when it starts the console (`consoleTreasuryToken` in `local-test-gates.mjs`), valid on this stack only. After founder a's session is revoked or the pair is enrolled again, `restart admin`.

`LOCAL_STACK_HOSTS=off` on a start or restart skips the LOCAL TEST host check (`apps/customer/deployment/host-dispatch.mjs --local-test`); the real apex is deployed outside this repo and its descriptor is still unpublished.

## Screening

Edge refuses every `/api/*` call with `edge.screening_unset` (503) until a sanctions list is set. The stack never invents one. It passes `INTAFACED_SANCTIONS_REGIONS` and `INTAFACED_SANCTIONS_LIST_SOURCE` from the shell, or from the uncommitted `~/.intafaced/local-test-stack/screening.local.json` (`{"regions": "...", "source": "..."}`). On Nitro's Mac (approved by Nitro, 13 Oct 2026) that file holds a labelled local test fixture; it is not counsel's list and must never be copied to staging or production. Commas separate entries, so keep explanation in `source`.

## Living test market (prices, book, fills)

`pnpm local:market` / `pnpm local:market:stop` / `local-test-market.mjs status`: a labelled `test_market_maker` quotes a ladder around a synthetic TEST PRICE and `test_taker` occasionally crosses it, through Edge into svc-trade and svc-matching; nothing writes a balance or price into a database. Prices are invented. Log: `~/.intafaced/local-test-stack/logs/market.log`.

- `status` says `ok`, `STALE` (no log line for 2 minutes) or `DOWN` (exit 1). `pnpm local:market ensure` restarts it only if it was started before; `pnpm local:stack` calls it. `pnpm local:market stop` is the one way to leave it off.
- It refuses unless the state directory and `LOCAL-TEST-STACK.json` exist and every target is `http://127.0.0.1:<a port the marker lists>`. Test: `pnpm local:market:test`.
- `local-test-market.mjs still` stops every walk and crossing so prices change only when someone trades; `live` resumes. The journeys ask for `still` before every file without a `// Market: live` line (`apps/customer/tests/real-app/world-restore.mjs`); a still lapses after an hour. A file that waits for the market's own trades carries `// Market: live`. Why: 19 of 51 `flaky` issues of 4 to 11 Nov were the walk moving a price between two reads (project-state #2065).

## Living test world (local only)

`pnpm local:world` gives every new account labelled test funds through the real ledger (`WELCOME_AMOUNTS` in `tooling/scripts/local-test-world.mjs`); `pnpm local:world:seed` creates `test_friend` and has it send the newest user 3 small transfers (run `local-test-gates.mjs apply` first, which publishes the transfer limits). Bank transfers have no memo field; the recipient needs a primary space for the asset (`bank.dest_user_missing`).

## Local test stand-ins (option B, approved by Nitro on 2026-10-13)

On this stack only, the stack stands in for people who do not exist locally. Every record carries "LOCAL TEST — not a real approval" and a `local-test:` marker, and no service code is bypassed. `node tooling/scripts/local-test-gates.mjs apply` (also `operators | futures | lifecycle | open | terms | assets | deposit-terms | verify | status`) does:

- Lists a TEST perpetual and publishes TEST futures terms through two founders. No agreement or quiz gates a futures open (owner decision 2026-10-27). `TEST_FUTURES_OI_LIMITS` in `local-test-gates.mjs` sets open-interest limits, since an open on a market with none refuses.
- Publishes the market lifecycle for each orderable 24/7 crypto spot market through svc-trade's signed `/internal/market-lifecycle`, renewed under a week left.
- Opens the matching book through two labelled operators (`local_test_operator_a`, `_b`; `operators.json`) with a two-person approval from identity.
- Verifies test accounts: an account submits its own `full` request and operator A approves with a consumed approval from operator B; the world watcher does this for any pending request.
- Publishes TEST personal transfer limits (`terms`), supported assets and networks (`assets`), and crypto deposit terms (`deposit-terms`), each as a two-founder change. Without them Pay sends refuse `bank.personal_transfer_terms_unset` and the address book `bank.withdraw_network_unsupported`.
- `INTAFACED_SCREENING_FAIL_CLOSED=off` lets the TEST screening fixture count as "a list exists"; it is not counsel's list.

Chain and wallet helpers: `local-test-stack.mjs chain-deposit <address> <ASSET> <amount> <confirmations> --tx <label>`, `chain-reorg <address> --tx <label>`, `expire-deposit-addresses <email>`, `seed-withdrawal <email> <ASSET> <amount> --state requested|held|dispatching|broadcast --ref <label>`, `expire-staff-holds <email>`; the same label is the same transfer.

**Local test founders.** On start the stack seeds `local_test_founder_a` and `_b` on this identity only; password and TOTP are in `~/.intafaced/local-test-stack/founders.json` (mode 600). They are not the Docker stack founders (`pnpm local:founder`) or the test operators. A founder session here carries extra scopes (`IDENTITY_FOUNDER_SESSION_SCOPES`; `admin:write` is platform wide, `admin:treasury` and `pay:` stay off). This is a LOCAL TEST grant; which founder holds which scope is the lead's call on a real stack.

What production refuses today: #4606/#4607/#4611 refuse `local-test:` lifecycle records in svc-trade and refuse to boot any service or `apps/admin` with a test sanctions list, `INTAFACED_SCREENING_FAIL_CLOSED=off`, `LOCAL_TEST_KMS` or `INTAFACED_TEST_BUSINESS_BLOCKS` outside `APP_ENV` dev or test. Nothing yet refuses the other stand-ins (`local-test:` fee-schedule version, `local-test:v1` approvals, test operators, unlabelled number stand-ins; #4612). Containment: every command refuses unless `LOCAL-TEST-STACK.json` exists and every target is `http://127.0.0.1:<a port the marker lists>`. Test: `node tooling/scripts/local-test-gates.test.mjs`.

The stack's LOCAL TEST trade values (`TRADE_MAX_*`, `TRADE_FEE_SCHEDULE`, slippage, spread, convert and cancel-all values) are not owner decisions. Without them svc-trade refuses by named code. Convert settles against house inventory, so stock both sides: `pnpm local:fund house BTC 100` and `pnpm local:fund house USDT 5000000`; the market runner's taker spends its USDT, so top it up before a manual trade session.

## Local test content

`LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs apply|status|unseed [--state <dir>]` (`pnpm local:seed`) writes labelled TEST earn pools, loan products, Convert house inventory and the P2P method `local_test_bank`, for this stack only. It refuses unless `LOCAL_TEST=1`, `NODE_ENV` is not `production`, `APP_ENV` (if set) is `dev` or `test`, and the state folder holds the marker. `unseed` closes pools and products and disables the P2P method; it deletes no rows and reverses no ledger credits. Figures live in `tooling/scripts/local-test-seed.mjs`. Opening a loan still refuses where the stack has no price marks.

`home` (`local-test-seed.mjs home`) gives founder a's Home TEST content when `founders.json` holds an enrolled pair; `apply` does not, because the TEST announcement sits on the public board until it ends (figures in `tooling/scripts/local-test-home.mjs`). J-home-ia-11 passes `--notice-minutes 5` so its notice ends inside the 7 minutes J-home-ia-06 waits. It needs the stack's TEST chain, TEST venue (user-venue switch on) and TEST partner bank.

The `seed` service in `docker-compose.apps.yml` (`docker compose --profile tester up seed`) runs `tooling/scripts/local-tester-seed.mjs`, which exits 2 unless `APP_ENV` is `dev` or `test`. Compose refuses blank `${VAR:?}` values, so first generate `.env.tester.local` (mode 600, git-ignored, never committed; `.env.example` stays blank):

```
LOCAL_STACK_STATE=/path/to/state node tooling/scripts/local-test-compose-env.mjs
docker compose --env-file .env.example --env-file .env.tester.local -f docker-compose.yml -f docker-compose.apps.yml --profile tester up seed
```
