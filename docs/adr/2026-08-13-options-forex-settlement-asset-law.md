# ADR: options / forex settlement asset law

Later custody (OWNER 226). Decision owner: repo owner. Accepted freeze 2026-08-15 (D26-P0-05).

- The live options/forex instrument set is empty until an owner stamp names instruments; seeded rows stay unfundable. The settlement asset is unset: never write USDT, USDC, USD, IFC or "the quote asset" into source, env or compose; a euro stablecoin is not fiat rails.
- `TRADE_OPTIONS_SETTLEMENT_ASSET_LAW` and `TRADE_OPTIONS_SETTLEMENT_FIXING` (D7, owner) stay empty in committed defaults and opaque if set; this ADR is not permission to set them.
- Shape: v1 options European, cash-settled, full collateral; one book (D-S-06); `assertTradable` refuses options until an engine exists.
- Owner-open: live set, settlement asset, D7 fixing, fiat rails, options engine and recipe. Do not mark `trade.options` or `trade.forex` Done.
