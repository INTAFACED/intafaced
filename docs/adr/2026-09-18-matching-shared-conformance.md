# ADR: shared matching conformance

> Later: custody (OWNER 226), in part. The fiat svc-matching pins apply when the custodial layer is switched on; the rest holds at launch.

**Status:** **Proposed (spec).** INTACORE stays parked until Nitro GOs P1.
**Decision owner:** Nitro.

Do not copy the TypeScript engine into a validator; add no third matching package; do not pool fiat and INTACORE books. INTACORE imports this document, not `book.ts`, with a test per row. If fiat and this file disagree, fix one in the same PR.

## Rows both runtimes must hold

- Tokens come from `packages/exchange-contract/src/schemas.ts`: TIF GTC/IOC/FOK/PO/GTD/GTT. `take_profit` is mapped upstream to stop / stop_limit; INTACORE maps or refuses it.
- Missing or unknown TIF is `tif_missing`, never GTC. FOK fills all or cancels (`fok_unfillable`); PO that would take is `post_only_would_cross`; GTD and GTT need `expireAt` (`missing_expire_at`).
- `precision.price` is the tick and `precision.amount` the lot, as decimal strings; off-grid is refused, never rounded. A market with unpublished tick/lot cannot list; the engine never invents a tick.
- Self-trade v1 is CANCEL_RESTING_CONTINUE: the resting maker expires with reason `self_trade_prevention` and the taker continues; blank account id refuses. INTACORE may omit Fiat's `self_trade` evidence case but never replaces it with a self-fill; no cancel-both, cancel-newest or decrement default.
- Better price first, then earlier acceptance; the taker pays the book (the fill price is the resting price); no branch on house, tenant, vip or plane.
- Replay of the same commands yields a byte-identical book: no wall clock, randomness, float or unordered iteration.
- Iceberg, OCO, AON, peg and combo are refused until an ADR lists them. Never map them to ordinary limits.
- A fiat market id used as an INTACORE id is refused; engine matched but ledger not posted is pending, not filled.

## Owner decides

INTACORE ids or shared liquidity with fiat (default: no); iceberg / OCO / AON / peg in INTACORE v1 (default: refuse); any STP mode other than CANCEL_RESTING_CONTINUE; tick/lot per INTACORE market and chain finality depth.
