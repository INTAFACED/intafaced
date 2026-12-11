# ADR: Trade order store is source of truth for fills

Later: custody (OWNER 226). Applies when the custodial layer is switched on, not at launch.

- svc-trade's order store is the source of truth for fill posting. The `order.filled` event carries match identity only (sequence, price, qty, ids); it is not a money document.
- svc-trade derives users, assets, notional, side and hold linkage from its own order and market state.
- `fillId` is derived from `(marketId, engineSequence)`, never from event payload fields.
- Fill ledger posts go only through approved recipes (`tradeFill` / hold release), with inputs assembled by trade.
- Do not post money from `order.filled` without the trade order store. New consumers of fill events call through trade's model or re-derive with the same rule.
