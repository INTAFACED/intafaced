# ADR: options / forex settlement asset law

> Later: custody (OWNER 226). Applies when the custodial layer is switched on, not to the launch build.

Decision owner: repo owner. Accepted freeze 2026-08-15 (D26-P0-05).

- The live options/forex instrument set is empty until a later owner stamp names instruments. Seeded or modelled rows (including the seed FX majors) are not that set and stay unfundable on the place path.
- The options cash-payoff and FX PnL settlement asset is unset. Never write USDT, USDC, USD, IFC or "the quote asset" into source, env defaults or compose to close a tracker row. A euro stablecoin (`PAY_CRYPTO_ASSETS`) is not fiat rails and does not close `socket.forex-settlement`.
- `TRADE_OPTIONS_SETTLEMENT_ASSET_LAW` stays empty in committed defaults. If an operator later sets it, it is an opaque id: never parse it for assets, pairs or matrix rows. This ADR landing is not permission to set it on a host. `TRADE_OPTIONS_SETTLEMENT_FIXING` is likewise opaque (D7, owner) and is not a live set or asset.
- Empty or unset must hit a named refuse, never a silent list or default asset: `trade.options_settlement_law_unset`, `trade.options_fixing_unconfigured`, `trade.options_terms_incomplete`, `trade.market_kind_unsupported`, `trade.unsettled_asset_class_listing`.
- Shape: v1 options are European, cash-settled, full collateral; no IV surface, no American exercise. One matching book (D-S-06). Listing is not trading: `assertTradable` refuses options orders until a real options engine exists. Forex production waits on true fiat rails.
- Owner-open: non-empty live set, named settlement asset, D7 fixing, fiat rail vendor and currencies, options engine and any option premium/payoff ledger recipe.
- Do not mark `trade.options` or `trade.forex` Done because this ADR or the refuse-close landed.
