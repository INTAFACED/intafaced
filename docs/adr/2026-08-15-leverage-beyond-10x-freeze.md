# ADR D26-P0-07: leverage stays at 10x until the liquidation proof

Owner decision (repo owner, 2026-08-15, D26-P0-07): 10x is the ceiling until DIRECTION section 1's liquidation proof exists. No raise above 10x, and no new margin or liquidation constant without an owner table naming the param, value and market.

- `TRADE_FUTURES_MAX_LEVERAGE` may only tighten (at most 10).
- Dust floors belong to D26-P0-14, not this row.
- Do not add a second cap that disagrees with `DEFAULT_MAX_LEVERAGE`.
- Do not invent maintenance-margin bps, insurance-fund size, ADL rates or per-market leverage maps.
- Landing futures slices does not thaw this. Thaw needs the proof and an owner table. A freeze document does not make `trade.futures` Done.
