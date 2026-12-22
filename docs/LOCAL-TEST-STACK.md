# Local test stack

> **Not current rules (2026-10-17).** AGENTS.md and the code win.

Open http://localhost:3210 for passkeys (bound to a hostname); http://127.0.0.1:3210 otherwise. Needs PostgreSQL 16 and 14 GB free disk. Ports: `tooling/scripts/local-test-facts.mjs`.

## Commands

- `LOCAL_STACK_S2S=dual` needs a stopped stack; `keypair` is refused because `local:fund` and the seeds sign with the shared secret. With keys on, an operator's KYC review is refused (`auth.kyc_agent_refused`), so most journeys fail at step one.
- `LOCAL_STACK_STATE=<absolute path>` selects another state folder; use it for every later command.
- Up to four stacks, one per checkout (`LOCAL_STACK_SLOT=<0-3>`); a cold start needs about 5.5 GB and 4 cores, so start them one after another.
- `LOCAL_STACK_CUSTODY_LAYER=off` starts with `LEDGER_CUSTODY_LAYER` off (beta and launch-desk CI shards, #11019, #11077; the launch build, OWNER 226, OWNER 288, `docs/adr/2026-11-10-launch-money-model.md`). svc-ledger refuses to boot it off on a book holding a customer balance (`ledger.custody_layer_open_balances`): switch only onto a fresh database. Then `local:fund <person>` refuses (exit 3, `local_test.custody_layer_off`; the tools follow the switch recorded in `run/processes.json` (`local-test-stack.mjs custody`), not their own environment), the living test market does not start, the seed leaves out earn pools and loan products, `pnpm local:world` refuses, and Edge's kill-state file is written once as an explicit all-on list (without it Edge halts every module).
- `/ws` has the owner's limits blank, so streams refuse by `ws.*_unset`.

## Check your own journey

A builder may run its own stack before pushing; the proof is CI's Real-app journeys run on the PR's head, never a local pass. With `--only` the start lists the services left out as DOWN and exits 1.

## Every Customer door is reachable

`pnpm local:stack:test` fails if an Edge route or Customer module points at a service the stack neither starts nor lists with a reason in `EDGE_ABSENT`. Not connected on purpose:

| Door               | Not connected             | Why                                                                                                                                                                         |
| ------------------ | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigator / Agents | Model provider            | `AGENTS_PROVIDER=mock`; metering at labelled TEST rates charges TEST USDT (OWNER 107).                                                                                      |
| Blueprint          | Neural engine             | Closed port; card PNG renderer unset.                                                                                                                                       |
| Academy            | Live classes, video       | No LiveKit or video storage. Paper-trading market limit owner-unpublished.                                                                                                  |
| P2P                | Offer caps                | Owner-unpublished, unset. `P2P_FEE_BPS=0` is a LOCAL TEST free cut. `LOCAL_TEST_KMS=1` seals instrument details; unset, a sealed row refuses `p2p.instrument_kms_required`. |
| Notifications      | Email, push, SMS          | No gateway; the in-app inbox works.                                                                                                                                         |
| Market             | House commission          | Owner-unpublished, unset.                                                                                                                                                   |
| Quant              | Data lake, venue vault    | Not connected.                                                                                                                                                              |
| Execution          | Outside venues            | `EXECUTION_VENUE_IDS` empty.                                                                                                                                                |
| Token              | Emissions, yield, buyback | Background jobs off.                                                                                                                                                        |
| Mining             | Pool fee, window, payouts | Fee and window owner-unpublished, unset; no epoch job pays. Rest is LOCAL TEST from `tooling/profiles/test-owner-values/mining-pool.json`.                                  |
| Protocol           | Chain node                | `PROTOCOL_RPC_URL` closed port; reads refuse (`rail.crypto`).                                                                                                               |

Not started: DEX and the data-lake door. A start with a new TEST chain empties the Indexer's rows first (a new chain begins at block 0; old rows halt it, `indexer.halted`).

## A fresh stack, or a cloud container (root)

A wiped state folder trades only after these steps, in order (the journeys workflow runs the same); without the last, Earn and Loans show empty states:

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

`pnpm local:market stop` before `verify`, then `local-test-market.mjs history`, then `pnpm local:market`. `history` skips markets with a non-tape trade; on a long-lived stack wipe the state folder instead.

## Founder console

A new browser asks for a code "mailed" to `email-outbox.log` in the state folder: `local-test-entry.mjs code a|b`, valid about 30 seconds. `ADMIN_TREASURY_TOKEN` (treasury doors) is minted for founder a for 24 hours at console start; after founder a's session is revoked or the pair is enrolled again, `restart admin`.

## Living test market

`pnpm local:market`: a labelled `test_market_maker` and `test_taker` trade through Edge; no balance or price is written into a database. `pnpm local:market stop` is the one way to leave it off. Journeys ask for `still` before every file without a `// Market: live` line (`apps/customer/tests/real-app/world-restore.mjs`); a file that waits for the market's own trades carries it.

## Local test stand-ins (option B, approved by Nitro on 2026-10-13)

No agreement or quiz gates a futures open (owner decision 2026-10-27); `TEST_FUTURES_OI_LIMITS` in `local-test-gates.mjs` sets open-interest limits, and an open on a market with none refuses. Without the `terms`, `assets` and `deposit-terms` gates, Pay sends refuse `bank.personal_transfer_terms_unset` and the address book `bank.withdraw_network_unsupported`. `INTAFACED_SCREENING_FAIL_CLOSED=off` lets the TEST screening fixture count as "a list exists".

Screening: Edge refuses every `/api/*` call with `edge.screening_unset` (503) until a sanctions list is set; the stack never invents one. On Nitro's Mac (approved by Nitro, 13 Oct 2026) `~/.intafaced/local-test-stack/screening.local.json` is a labelled local test fixture: not counsel's list, never copied to staging or production.

**Local test founders:** `local_test_founder_a` and `_b`, credentials in `~/.intafaced/local-test-stack/founders.json`; not the Docker stack founders. A founder session carries extra scopes (`IDENTITY_FOUNDER_SESSION_SCOPES`), a LOCAL TEST grant; which founder holds which scope on a real stack is the lead's call.

Production refuses `local-test:` lifecycle records, any test sanctions list, `INTAFACED_SCREENING_FAIL_CLOSED=off`, `LOCAL_TEST_KMS` and `INTAFACED_TEST_BUSINESS_BLOCKS` outside `APP_ENV` dev or test (#4606/#4607/#4611); nothing yet refuses the other stand-ins (#4612). The LOCAL TEST trade values (`TRADE_MAX_*`, `TRADE_FEE_SCHEDULE`, slippage, spread, convert, cancel-all) are not owner decisions. Convert settles against house inventory: `pnpm local:fund house BTC 100`, `pnpm local:fund house USDT 5000000`.

## Local test content

`local-test-seed.mjs apply|status|unseed` needs `LOCAL_TEST=1` and `APP_ENV` (if set) `dev` or `test`. `unseed` deletes no rows and reverses no ledger credits. Home content comes from `local-test-seed.mjs home`, not `apply`. The `seed` compose service exits 2 unless `APP_ENV` is `dev` or `test`; first generate `.env.tester.local` with `local-test-compose-env.mjs` (mode 600, git-ignored).
