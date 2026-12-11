# Local test stack

> **Not current rules (2026-10-17).** AGENTS.md and the code win.

Open http://localhost:3210 for passkeys (a passkey is bound to a hostname, not an IP); http://127.0.0.1:3210 otherwise. Needs PostgreSQL 16 and 14 GB free disk. Ports: `tooling/scripts/local-test-facts.mjs`.

## Commands

- `LOCAL_STACK_S2S=dual` needs a stopped stack; `keypair` is refused because `local:fund` and the seeds sign with the shared secret. With keys on, an operator's KYC review is refused (`auth.kyc_agent_refused`), so most journeys fail at step one.
- `LOCAL_STACK_STATE=<absolute path>` selects another state folder; use it for every later command.
- Up to four stacks, one per checkout, one slot each (`LOCAL_STACK_SLOT=<0-3>`); a cold start needs about 5.5 GB and 4 cores, so start them one after another.
- `pnpm local:stack customer-dist <abs path>`: the folder must be absolute, hold `index.html` and sit under your home folder.
- An existing state folder after an update: keep it and run `pnpm local:stack`.

## Check your own journey

A builder may run its own stack before pushing. The proof is still CI's Real-app journeys run on the PR's head; a local pass never counts. With `--only` the start lists the services you left out as DOWN and exits 1.

## Real vs test

Funds move only through the ledger. `local:fund` posts a `deposit` on rail `local-test` and refuses unless the marker file exists and the database is `127.0.0.1` on the stack's port. `/ws` has owner limits blank, so streams refuse by `ws.*_unset`.

### Custody off

`LOCAL_STACK_CUSTODY_LAYER=off` starts with `LEDGER_CUSTODY_LAYER` off (the beta and the launch-desk CI shards run it off, #11019, #11077; the launch build runs it so, OWNER 226, OWNER 288, `docs/adr/2026-11-10-launch-money-model.md`). svc-ledger refuses to boot custody off on a book holding a customer balance (`ledger.custody_layer_open_balances`), so switch only onto a fresh database. With custody off: `local:fund <person>` refuses (exit 3, `local_test.custody_layer_off`); the living test market does not start; the seed leaves out earn pools and loan products; `pnpm local:world` refuses. Edge's kill-state file is written once as an explicit all-on list; without it Edge halts every module.

## Every Customer door is reachable

`pnpm local:stack:test` fails if an Edge route or Customer module points at a service the stack neither starts nor lists with a reason in `EDGE_ABSENT`. These parts stay not connected on purpose:

| Door               | Not connected             | Why                                                                                                                                                                                                     |
| ------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigator / Agents | Model provider            | `AGENTS_PROVIDER=mock`; metering is on at labelled TEST rates, so a run charges TEST USDT (OWNER 107).                                                                                                  |
| Blueprint          | Neural engine             | Engine aimed at a closed port; the card PNG renderer is unset.                                                                                                                                          |
| Academy            | Live classes, video       | No LiveKit and no video storage. Paper-trading market limit is owner-unpublished.                                                                                                                       |
| P2P                | Offer caps                | Caps are owner-unpublished and unset. `P2P_FEE_BPS=0` is a LOCAL TEST free cut. Instrument details are sealed with `LOCAL_TEST_KMS=1`; unset it and a sealed row refuses `p2p.instrument_kms_required`. |
| Notifications      | Email, push, SMS          | No gateway; the in-app inbox works.                                                                                                                                                                     |
| Market             | House commission          | Owner-unpublished, unset.                                                                                                                                                                               |
| Quant              | Data lake, venue vault    | Not connected.                                                                                                                                                                                          |
| Execution          | Outside venues            | `EXECUTION_VENUE_IDS` is empty.                                                                                                                                                                         |
| Token              | Emissions, yield, buyback | Background jobs off, like Bank's.                                                                                                                                                                       |
| Mining             | Pool fee, window, payouts | Pool fee and window are owner-unpublished and unset; no epoch job pays. Other values are LOCAL TEST from `tooling/profiles/test-owner-values/mining-pool.json`.                                         |
| Protocol           | Chain node                | `PROTOCOL_RPC_URL` is a closed port, so chain reads refuse as unreachable (`rail.crypto`).                                                                                                              |

Not started: DEX and the data-lake door. Each start that brings up a new TEST chain empties the Indexer's stored rows first, because a new chain begins at block 0 and old rows would halt it (`indexer.halted`).

## A fresh stack, or a cloud container (root)

A wiped state folder trades only after these steps, in this order (the journeys workflow runs the same); without the last, Earn and Loans show empty states:

```sh
pnpm local:stack
node tooling/scripts/local-test-stack.mjs restart matching   # matching reads its operator seats at start
node tooling/scripts/local-test-gates.mjs apply
pnpm local:market
node tooling/scripts/local-test-gates.mjs verify
LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs apply --state "$LOCAL_STACK_STATE"
```

As root, Postgres runs as OS user `postgres`, which cannot enter `/root`: set `LOCAL_STACK_STATE` outside it.

### Chart history

Stop the maker before `verify` (`pnpm local:market stop`), then run `local-test-market.mjs history`, then `pnpm local:market`. `history` skips every market that already has a non-tape trade, so on a long-lived stack wipe the state folder instead.

## Founder console

Identity's new-device check is on here: a new browser asks for a code "mailed" to `email-outbox.log` in the state folder. The one-time code (`local-test-entry.mjs code a|b`) lasts about 30 seconds; run it just before signing in. The console's treasury doors need `ADMIN_TREASURY_TOKEN`, minted for founder a for 24 hours at console start; after founder a's session is revoked or the pair is enrolled again, `restart admin`.

## Screening

Edge refuses every `/api/*` call with `edge.screening_unset` (503) until a sanctions list is set. The stack never invents one. On Nitro's Mac (approved by Nitro, 13 Oct 2026) `~/.intafaced/local-test-stack/screening.local.json` holds a labelled local test fixture; it is not counsel's list and must never be copied to staging or production.

## Living test market (prices, book, fills)

`pnpm local:market`: a labelled `test_market_maker` and `test_taker` trade through Edge; nothing writes a balance or price into a database. `pnpm local:market stop` is the one way to leave it off. The journeys ask for `still` before every file without a `// Market: live` line (`apps/customer/tests/real-app/world-restore.mjs`); a file that waits for the market's own trades carries `// Market: live`.

## Local test stand-ins (option B, approved by Nitro on 2026-10-13)

The stack stands in for people who do not exist locally; every record carries "LOCAL TEST — not a real approval" and a `local-test:` marker, and no service code is bypassed. No agreement or quiz gates a futures open (owner decision 2026-10-27). `TEST_FUTURES_OI_LIMITS` in `local-test-gates.mjs` sets open-interest limits, since an open on a market with none refuses. Without the `terms`, `assets` and `deposit-terms` gates, Pay sends refuse `bank.personal_transfer_terms_unset` and the address book `bank.withdraw_network_unsupported`. `INTAFACED_SCREENING_FAIL_CLOSED=off` lets the TEST screening fixture count as "a list exists".

**Local test founders:** `local_test_founder_a` and `_b`, credentials in `~/.intafaced/local-test-stack/founders.json`; not the Docker stack founders. A founder session carries extra scopes (`IDENTITY_FOUNDER_SESSION_SCOPES`), a LOCAL TEST grant; which founder holds which scope on a real stack is the lead's call.

Production refuses `local-test:` lifecycle records and any test sanctions list, `INTAFACED_SCREENING_FAIL_CLOSED=off`, `LOCAL_TEST_KMS` or `INTAFACED_TEST_BUSINESS_BLOCKS` outside `APP_ENV` dev or test (#4606/#4607/#4611). Nothing yet refuses the other stand-ins (#4612).

The stack's LOCAL TEST trade values (`TRADE_MAX_*`, `TRADE_FEE_SCHEDULE`, slippage, spread, convert, cancel-all) are not owner decisions. Convert settles against house inventory: `pnpm local:fund house BTC 100` and `pnpm local:fund house USDT 5000000`.

## Local test content

`local-test-seed.mjs apply|status|unseed` refuses unless `LOCAL_TEST=1`, `NODE_ENV` is not `production`, `APP_ENV` (if set) is `dev` or `test`, and the state folder holds the marker. `unseed` deletes no rows and reverses no ledger credits. `apply` does not give Home content: `local-test-seed.mjs home` does. The `seed` compose service exits 2 unless `APP_ENV` is `dev` or `test`; first generate `.env.tester.local` with `local-test-compose-env.mjs` (mode 600, git-ignored, never committed).
