# ADR: futures risk and mark law

The custodial layer and our own futures left the code on 23 December 2026 and wait in git at the tag `before-purge-2026-12-22` (project-state decision PR #5488); the names below are of that code. Decision owner: repo owner. How matched futures settle: [`2026-10-20-futures-matched-traders.md`](2026-10-20-futures-matched-traders.md).

- A price that moves money never comes from the party it pays: entry, exit and mark come from a source the caller cannot choose; a request carrying one is refused. A missing mark is never zero; `last` is not a liquidation basis; warnings tolerate a stale mark, liquidation does not.
- Internal, house or seeded quotes never become a mark (owner ruling, 2026-08-12). If they are the only resting size, the mark refuses.
- Both dust floors in `mark-from-depth.ts` (100 notional, 100 bps) stay as shipped until a market lists with real depth; then the owner sets them from observed book data. No third number (owner decision, 2026-08-13).
- Leverage stays at 10x or less until the liquidation proof exists; the raise, per-market caps, the ladder and cross margin are the owner's (owner decision, 2026-08-13 and 2026-08-15). A blank `TRADE_FUTURES_MAX_LEVERAGE` refuses `trade.leverage_cap_unset`, but no code refuses a value above 10.
- Funding: a missing rate is a skipped period, never zero; settlement keys derive from market and period, never a clock. Turning funding on for a market is the owner's.
- Liquidation: isolated margin only, no cross-margin path; partial before full; maintenance referenced to depth. The margin-call grace clock does not start without a delivery transport.
- Never book a shortfall to the insurance fund while the trader can still withdraw, reduce leverage or close into the same rung. Never charge a trader's other balances, and never use house fees as insurance. Funding is never blocked.
