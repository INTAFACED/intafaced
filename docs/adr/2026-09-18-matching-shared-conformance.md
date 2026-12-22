# ADR: matching conformance

**Status:** **Proposed (spec).**
**Decision owner:** Nitro. `crates/svc-matching/tests/ported_f_conformance.rs` reads this page.

`svc-matching` is the only engine, and the custodial layer it serves is off at launch (OWNER 226). A second engine, such as one inside a chain, holds these rows with a test for each. Do not copy the TypeScript engine, and do not pool two engines' books. When the engine and this page disagree, fix one in the same PR.

- Time in force: GTC/IOC/FOK/PO/GTD/GTT, from `packages/contracts/src/order-enums.ts`. A missing or unknown one is `tif_missing`, never GTC. FOK fills all or cancels (`fok_unfillable`); PO that would take is `post_only_would_cross`; GTD and GTT need `expireAt` (`missing_expire_at`). `take_profit` is mapped upstream to stop or stop-limit.
- `precision.price` is the tick and `precision.amount` the lot, as decimal strings; off-grid is refused, never rounded. A market with no published tick or lot cannot list; the engine never invents one.
- Self-trade is CANCEL_RESTING_CONTINUE: the resting maker expires with reason `self_trade_prevention` and the taker continues; a blank account id refuses. Any other mode is the owner's.
- Better price first, then earlier acceptance; the taker pays the book (the fill price is the resting price). No branch on house, tenant, vip or plane.
- Replay of the same commands yields a byte-identical book: no wall clock, randomness, float or unordered iteration.
- A match the ledger has not posted is pending, not filled.
