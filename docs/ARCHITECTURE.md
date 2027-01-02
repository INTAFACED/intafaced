# Architecture

## Apps

| App               | What it is                                                   |
| ----------------- | ------------------------------------------------------------ |
| `apps/customer`   | Customer site (React, Vite); compose service `vendor-shell`. |
| `apps/admin`      | Operator console (Next.js).                                  |
| `apps/invitation` | Public join questionnaire.                                   |
| `apps/mobile`     | Capacitor wrapper around the customer site.                  |
| `apps/raycast`    | Raycast extension: asks about a public account, reads only.  |

## Where an order and the money go

INTAFACED holds no customer money ([`adr/2026-11-10-launch-money-model.md`](adr/2026-11-10-launch-money-model.md)). A customer's order goes from `svc-edge` to `svc-trade`'s user-venue door, and from there to their own account on an outside venue (`packages/venue-contracts`, `packages/venue-hyperliquid`). Their wallet signs it, and our ledger records only INTAFACED's own money, such as our fee.

We have no order book of our own: its server left the code on 23 December 2026 (project-state decision PR #5488).

## Services

One Postgres schema and role per service. Three are Rust under `crates/`: `svc-bank`, `svc-ledger` (the only balance store), `svc-tax`. The others are TypeScript under `services/`. The beta starts the `launch-desk` profile of `tooling/scripts/local-stack-profile.mjs`, and beside it the rooms of `tooling/beta/beta-rooms-list.mjs`. A folder that holds only `drizzle/` or `migrations/` is a retired service: its tables' history stays, and its code waits in git (`git tag -l 'before-purge-*'`).

| Service             | Owns (extend, do not copy)                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `svc-identity`      | Accounts, sessions, passkeys, API keys, KYC, rank.                                                                                                       |
| `svc-edge`          | Turns a bearer token into the signed principal every service requires.                                                                                   |
| `svc-trade`         | Listings, the order lifecycle, the door to outside venues, and fees; matches nothing.                                                                    |
| `svc-ws`            | Public depth and trade stream, plus the authenticated private channels.                                                                                  |
| `svc-get-paid`      | Somebody asks for money with a link, an invoice or a subscription. Holds no money: whoever pays signs each payment.                                      |
| `svc-personal-pay`  | People pay each other from their own wallet: by name, by asking, by splitting, every week, by a link. No money, no key; test networks only.              |
| `svc-strategy-lab`  | Reads a trading idea in words, Pine or JavaScript and plays it over past prices with every cost. Trades nothing.                                         |
| `svc-notify`        | Bus events to inbox rows and channels; price alerts.                                                                                                     |
| `svc-support`       | Tickets and knowledge base.                                                                                                                              |
| `svc-payout-desk`   | A firm pays a list of people from its own wallet, each exactly once. Holds no money; Base's test network only.                                           |
| `svc-money`         | What is promised out of a person's own wallet, once for every part of the app that pays from it. Holds no money and no key; Base's test network only.    |
| `svc-savings`       | Lets dollars in a person's own wallet earn, and brings them back before a payment. One contract, no way out but the wallet; test network only.           |
| `svc-onchain-desk`  | Swaps, limit orders, repeated buys and stops from a person's own wallet, filled by CoW Protocol. No money, no key; test network only.                    |
| `svc-partner-desk`  | Leaders share a link and get a part of the app fee their members pay at the exchange. Holds no money and no key; Hyperliquid's test network only.        |
| `svc-trader-record` | A signed record of a public trading account. Reads only; one instance.                                                                                   |
| `svc-follow`        | What following a public trader would have left somebody after every cost. Reads only, sends no order; one instance.                                      |
| `svc-ops`           | Invitation enquiries, Home's owner values, valuation prices, and the staff desks for holds, reversals, restore, alerts and compliance; not a money book. |
| `svc-protocol`      | Non-custodial smart accounts and Solidity; the venue contract stays `audited: false`.                                                                    |
| `svc-indexer`       | Chain read models; posts no ledger transaction.                                                                                                          |

Money: services reach balances only through `packages/ledger-client` (`ReadOnlyLedgerClient` has no write method) with a business key. Every post takes `FOR UPDATE` on the single `chain_tip` row, so posting is one serial line; a failed scheduled reconciliation writes the platform-wide posting freeze. Only a proven mismatch, or N consecutive incomplete proofs (`reconcile_unproven`, default 3), freezes posting.
