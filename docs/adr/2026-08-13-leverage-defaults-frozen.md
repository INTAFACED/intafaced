# ADR: leverage, margin and liquidation defaults frozen (D26-P0-07)

Later custody (OWNER 226), in part: isolated margin, partial-before-full liquidation and depth-referenced maintenance in our engine apply when the custodial layer is on; the rest holds at launch.

- Owner decision (repo owner, 2026-08-13): DIRECTION §1 is the live table: max 10x, isolated margin, partial liquidation first, maintenance referenced to depth. Beyond it is owner law: a raise above 10x, per-market caps, D3 ladder, cross margin.
- `maxLeverage(configured)` may take a caller cap only if it is at most 10x.
- Agents never edit `DEFAULT_MAX_LEVERAGE`, add `TRADE_MAX_LEVERAGE`, or invent D3 rungs.
