# ADR: Trade order store is source of truth for fills

Later: custody (OWNER 226); applies when the custodial layer is on.

- svc-trade's order store is the source of truth for fill posting; `order.filled` carries match identity only, and `fillId` derives from `(marketId, engineSequence)`.
- Fill posts go only through approved recipes (`tradeFill` / hold release) assembled by trade; never post money from `order.filled` without the trade order store.
