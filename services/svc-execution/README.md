# svc-execution

The operator OMS: sealed house-tenancy controls plus partial OMS/SOR/EMS, external arbitrage and external market-making doors. A desk order goes svc-edge to svc-trade (venue door) to the venue; svc-execution carries no customer order.

Internal house execution remains blocked by the accepted owner ruling (2026-08-12): the house desk trades outside venues only, never our own book, until he rules again.

## API

- OMS mutations, `execution.arb.*`, `execution.mm.*`, `execution.tenant.kill` and HTTP OMS POSTs need service HMAC as `svc-execution`; session `admin:write` is not a writer.
- A blank `EXECUTION_EMS_STORE_PATH` refuses boot (`execution.algo_store_path_unset`); never run with in-memory parents, pauses or fills.
- Venue observations are external evidence, never internal order, balance, position or finality truth. A lost acknowledgement keeps the reservation; a partially filled cancel stays unknown until the venue reports terminal status. `execution.arb.executeLegs` is not atomic. The journals assume one service process owns their paths, with no atomic update across files and no exactly-once venue guarantee.

## Events

Publishes no bus events.

## Ledger

Holds no balances and posts no ledger recipes.

A key-signed service call that fails is never retried against the shared secret (`crates/svc-ledger/CALLER-BINDING.md`).
