# ADR D26-P0-07: leverage stays at 10x until the liquidation proof

Owner decision (repo owner, 2026-08-15, D26-P0-07): 10x is the ceiling until DIRECTION section 1's liquidation proof exists; no new margin or liquidation constant without an owner table naming param, value and market. `TRADE_FUTURES_MAX_LEVERAGE` may only tighten. Dust floors are D26-P0-14. Landing futures slices does not thaw this, nor mark `trade.futures` Done. Later custody (OWNER 226), in part: the in-house futures liquidation proof as the thaw condition applies when the custodial layer is on; the rest holds at launch.
