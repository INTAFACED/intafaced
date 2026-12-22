# What still needs a lawyer before launch

An engineering record, not legal advice. What we ship and under which licence is in [`NOTICE`](../NOTICE); the full audit of 2026-07-29 is that file at commit `9c45e429f1`. Agents close none of these.

## The chart

- **What runs today:** Lightweight Charts 5.2.1 (Apache-2.0), committed in `apps/customer/src/features/trade/vendor/`, with its attribution shown.
- **What the owner wants (2026-08-31):** TradingView Advanced Charts, waiting for TradingView's approval. INTAFACED itself applies at <https://www.tradingview.com/advanced-charts/>. It is proprietary, stated to be free only while the attribution stays visible and the page is public, and it may not be redistributed: never commit it here, clone it before approval or take a copy from npm. After approval it runs on our own data feed.
- **Not chosen:** Trading Platform (paid: several charts, trading from the chart) and TradingView's iframe widgets (their data, not ours). Name the gap if a step needs them.
- **Never restore the 2017 Charting Library copy** that git history holds. It came with no licence.
- **Counsel:** does a desk behind a login pass the "public, not behind a paywall" test?

## Only in git history: the third-party exchange

Nothing of it is in the tree. If that history is ever shared or published, counsel answers:

- **Jars with no licence we could establish:** `com.cdeer:apns-http2-core:1.3`; `com.aqmd:aqmd-netty`, `-api`, `-core:2.0.1`; `com.sparkframework:spark-core:2.6.0`; `com.spark.bc:bitcoin-rpc:1.2.0`, which touched key material. Who owns each, and is any grant held?
- **Geetest** (`gt.js` 0.4.6 with no grant, `GeetestLib.java` with its header removed) and a TCaptcha script: what is our exposure, and can the upstream Apache-2.0 licence be trusted for the rest of that tree?
- **Fonts and icons with no terms in the file** (Ionicons, `iconfont.*`, `mui.ttf`, Font Awesome inside the charting library). One glyph is a messaging company's mark.
- MySQL Connector/J 8.0.11 (GPLv2) would need Oracle's commercial licence if it ever came back.

## In use

- **sharp** (`@img/sharp-*`, Apache-2.0 and LGPL-3.0-or-later) is an optional dependency of Next.js image optimisation in the staff console. Shipping its binary carries LGPL duties. No check fails a GPL, AGPL or SSPL package.
- **Grafana and Tempo** (AGPL-3.0) run unmodified for local development only. Look again if either is patched or shown to customers.
