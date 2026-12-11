# ADR: leverage, margin and liquidation defaults frozen (D26-P0-07)

Later: custody (OWNER 226), in part. INTAFACED holds no customer money at launch; isolated margin, partial-before-full liquidation and depth-referenced maintenance apply when the custodial layer is switched on.

- Owner decision (repo owner, 2026-08-13): DIRECTION §1 is the live table until the owner publishes a replacement. Max leverage is 10x (`DEFAULT_MAX_LEVERAGE = '10'`), isolated margin only, partial liquidation before full close, maintenance referenced to actual depth.
- Anything beyond that is owner law: a raise above 10x (needs liquidation-latency evidence), per-market caps, D3 ladder numbers, cross margin (its own ADR). Per-market overrides stay off.
- `maxLeverage(configured)` may take a caller cap only if it is at most 10x.
- Agents must not edit `DEFAULT_MAX_LEVERAGE`, add a `TRADE_MAX_LEVERAGE` env, invent D3 rungs, or add a second cap that disagrees with it.
