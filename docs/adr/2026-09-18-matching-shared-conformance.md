# ADR: shared matching conformance

> Later: custody (OWNER 226), in part. INTAFACED holds no customer money at launch. The fiat svc-matching pins apply when the custodial layer is switched on; the rest holds at launch.

**Status:** **Proposed (spec).** INTACORE stays parked until Nitro GOs P1.
**Decision owner:** Nitro.

The matching spec is shared by the fiat service and INTACORE. The runtime is forked. Finality is not in this spec: fiat final is the ledger post, protocol final is chain finality. A match is a proposal on both planes.

Do not copy the TypeScript engine into a validator. Do not add a third matching package. Do not pool fiat and INTACORE books; market ids stay different by default. INTACORE imports this document, not `book.ts`, and writes a test per row that goes red when the row is violated. If fiat and this file disagree, fix one of them in the same PR.

## Rows both runtimes must hold

- Tokens come from `packages/exchange-contract/src/schemas.ts`: side buy/sell, type market/limit/stop/stop_limit, TIF GTC/IOC/FOK/PO/GTD/GTT.
- `take_profit` is mapped to stop / stop_limit upstream of the engine. INTACORE maps or refuses it; it never adds a second trigger rule.
- Missing, blank or unknown TIF is `tif_missing`, never GTC.
- IOC cancels the unfilled remainder. FOK fills all or cancels all (`fok_unfillable`). PO that would take is `post_only_would_cross`. GTD and GTT need `expireAt`; missing refuses (`missing_expire_at`).
- `precision.price` is the tick and `precision.amount` is the lot. They are decimal strings, not decimal-place counts. Off-grid price or qty is refused, never rounded. A market with no published tick/lot cannot list.
- Self-trade v1 is CANCEL_RESTING_CONTINUE: the same account on both sides expires the resting maker with reason `self_trade_prevention` and the taker continues. A blank account id refuses the match. No "cancel both", "cancel newest" or "decrement" default.
- Better price first, then earlier acceptance. A partial fill keeps its queue place. The taker pays the book: the fill price is the resting price. No branch on house, tenant, vip or plane.
- Replay of the same commands yields a byte-identical book. No wall clock, no randomness, no float price or qty, no unordered iteration reaching output. Wire is decimal strings, memory is scaled bigint.
- Fiat-only: surveillance case on self-trade, COD, dual-control halt. Iceberg, OCO, AON, peg and combo are refused, never mapped to ordinary limits, until an ADR lists them.

## Cross-plane refuses

- A fiat market id used as an INTACORE market id is refused.
- Engine matched but ledger not posted is pending, not filled. A chain match below finality depth is pending and says which plane.
- A blotter that mixes planes labels the plane per fill.
- Do not add `services/svc-chain` to run tests on chain.

## Owner decides

- Whether INTACORE market ids ever equal fiat ids, or the planes share liquidity (default: no).
- Whether INTACORE v1 includes iceberg / OCO / AON / peg (default: refuse).
- A later STP mode other than CANCEL_RESTING_CONTINUE.
- Tick/lot values per INTACORE market, and chain finality depth.
