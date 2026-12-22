# Architecture

## Apps

| App               | What it is                                                   |
| ----------------- | ------------------------------------------------------------ |
| `apps/customer`   | Customer site (React, Vite); compose service `vendor-shell`. |
| `apps/admin`      | Operator console (Next.js).                                  |
| `apps/invitation` | Public join questionnaire.                                   |
| `apps/mobile`     | Capacitor wrapper around the customer site.                  |

## Where an order and the money go

At launch the custody layer is off (`LEDGER_CUSTODY_LAYER`, [`adr/2026-11-10-launch-money-model.md`](adr/2026-11-10-launch-money-model.md)). A customer's order goes from `svc-edge` to `svc-trade`'s user-venue door, and from there to their own account on an outside venue (`packages/venue-adapter`, `packages/venue-hyperliquid`). Their wallet signs it, and our ledger records only INTAFACED's own money, such as our fee.

Our own order book (`crates/svc-matching`), with its order holds and fills in the ledger, runs only with the custody layer on. The beta doesn't start it.

## Services

One Postgres schema and role per service. Seven are Rust under `crates/`: `svc-matching`, `svc-dex`, `svc-bank`, `svc-agents`, `svc-ledger` (the only balance store), `svc-tax`, `svc-academy`. The others are TypeScript under `services/`. The beta starts only the `launch-desk` profile of `tooling/scripts/local-stack-profile.mjs`.

| Service           | Owns (extend, do not copy)                                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `svc-identity`    | Accounts, sessions, passkeys, API keys, KYC, rank.                                                                                      |
| `svc-edge`        | Turns a bearer token into the signed principal every service requires.                                                                  |
| `svc-token`       | IFC emission schedule and staking ladder; the stake value lives in the ledger.                                                          |
| `svc-trade`       | Listings, the order lifecycle, the door to outside venues, and fees; matches nothing.                                                   |
| `svc-ws`          | Public depth and trade stream, plus the authenticated private channels.                                                                 |
| `svc-execution`   | Partial execution management and external arbitrage and market-making doors; no whole-order lifecycle (the order store is `svc-trade`). |
| `svc-pay`         | Merchant payments and settlement into the ledger.                                                                                       |
| `svc-p2p`         | Peer-to-peer trades with ledger-backed escrow; holds no balance.                                                                        |
| `svc-campaigns`   | Campaigns, tasks, seasons, drops, the TGE claim; holds no balance: rewards post through `rewardPay` in `packages/ledger-client`.        |
| `svc-blueprint`   | Identity Blueprint profile and crew pairing. Not the order engine.                                                                      |
| `svc-notify`      | Bus events to inbox rows and channels; price alerts.                                                                                    |
| `svc-support`     | Tickets and knowledge base.                                                                                                             |
| `svc-market`      | Vendor listings and purchases. Not the price feed.                                                                                      |
| `svc-quant`       | Paper strategy sandbox; its fills never post to the ledger and its marks are fixtures.                                                  |
| `svc-ops`         | Operator CRM, team directory, warehouse revenue; not a money book.                                                                      |
| `svc-mining-pool` | Mining shares and epoch payouts.                                                                                                        |
| `svc-protocol`    | Non-custodial smart accounts and Solidity; the venue contract stays `audited: false`.                                                   |
| `svc-indexer`     | Chain read models; posts no ledger transaction.                                                                                         |

Money: services reach balances only through `packages/ledger-client` (`ReadOnlyLedgerClient` has no write method) with a business key. Every post takes `FOR UPDATE` on the single `chain_tip` row, so posting is one serial line; a failed scheduled reconciliation writes the platform-wide posting freeze. Only a proven mismatch, or N consecutive incomplete proofs (`reconcile_unproven`, default 3), freezes posting.
