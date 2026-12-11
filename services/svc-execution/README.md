# svc-execution

The operator OMS: sealed house-tenancy controls plus partial OMS/SOR/EMS, external arbitrage and external market-making doors. A desk order goes svc-edge to svc-trade (venue door) to the venue; svc-execution carries no customer order.

Internal house execution remains blocked by the accepted owner ruling. This is not a complete execution product: no durable whole-order lifecycle, care/staged orders, desk handoff, allocations, independent drop copy or full best-execution reconstruction.

## API

- Protected procedures use the edge HMAC principal under `/trpc` (edge mount `/api/execution`). The policy catalog is public; protected reads need `admin:read`.
- OMS mutations, `execution.arb.*`, `execution.mm.*`, `execution.tenant.kill` and the HTTP OMS POSTs need service HMAC as `svc-execution`. Session `admin:write` is not a writer.
- `EXECUTION_EMS_STORE_PATH` selects the append-only JSONL EMS journal; parent, pause and fill journals sit beside it. A blank path refuses boot (`execution.algo_store_path_unset`); never run with in-memory parents, pauses or fills.
- Venue observations (`openOrders`, `balances`, `positions` and the rest) are external evidence, never internal order, balance, position or finality truth.
- Live slices journal parent, operator, venue, symbol, side, quantity, limit and child identity before submit. A lost acknowledgement keeps the reservation and refuses another unresolved child; reconcile with fetch/cancel. A partially filled cancel stays unknown until the venue reports terminal status. The journals assume one process owns their paths: no cross-file atomicity, no exactly-once venue guarantee.
- `execution.arb.executeLegs` submits legs sequentially and may partially succeed; it is not atomic.
- `retryHedge` never invents a venue or fill and never submits a replacement hedge. TCA is read-only; an unavailable benchmark is `UNAVAILABLE`, never a fabricated mark.

## Events

Publishes no bus events. The EMS journal does not replace canonical order/fill events or customer drop copy.

## Ledger

Holds no balances and posts no ledger recipes. All value movement stays in `packages/ledger-client` recipes and the canonical ledger.

## Service keys

With `S2S_AUTH_MODE`, `S2S_KEYRING` and the signing pair set, inbound doors name the caller from its service key (`dual`: key or shared secret; `keypair`: key only), and outgoing calls (to svc-matching and the approval consume to svc-identity) are signed with svc-execution's own key. A key-signed call that fails is never retried against the shared secret. Setup and rotation: `crates/svc-ledger/CALLER-BINDING.md`.
