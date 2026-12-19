# ADR: futures risk and mark law

Late layer (OWNER 226). Decision owner: repo owner.

- A price that moves money never comes from the party it pays: entry, exit and mark come from a source the caller cannot choose; a request carrying one is refused. A missing mark is never zero; `last` is not a liquidation basis; warnings tolerate a stale mark, liquidation does not.
- Funding: a missing rate is a skipped period, never zero; settlement keys derive from market and period, never a clock.
- Liquidation: isolated margin only, no cross-margin path; partial; margin-call grace clock does not start without a delivery transport.
- Realised profit is paid from a named account; `TRADE_FUTURES_PROFIT_SOURCE` has no default and `futuresRealizeProfit` stays refuse-closed until the owner names it; never `houseFees` (PKT-B5, 2026-08-15).
- Needs the owner: the profit account and capitalisation; leverage or margin beyond defaults; cross-margin; funding on for a market.
