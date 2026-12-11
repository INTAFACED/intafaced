# ADR: futures risk and mark law

Late layer (OWNER 226): applies when the custodial layer is on, not to the launch build. Decision owner: repo owner.

- A price that moves money is never supplied by the party it pays. Entry, exit and mark prices come from a source the caller cannot choose; never from a request body, never defaulted, never inferred from the order being settled. A request carrying one is refused, not ignored.
- Marks use the `services/svc-bank/src/loans/prices.ts` vocabulary (`MarkQuality`, `MarkPolicy`, `acceptableForMarking`, `acceptableForLiquidation`), with futures-namespaced error codes of the same shape.
- Warnings tolerate a stale mark; liquidation does not.
- `last` is not a liquidation basis (`liquidationQualities: ['index', 'mid']`). With no two-sided quote the position sits and an operator looks.
- A missing mark is never a zero mark: refuse to value, never last-known-forever.
- The deviation breaker is integer-only and rounds up. No floats.
- Funding: a missing rate is a skipped period, recorded as skipped, never a zero-rate period. Settlement keys derive from market and period, never a clock. A period that cannot settle blocks the next.
- Liquidation: isolated margin only, no cross-margin path even disabled. Partial liquidation, selling only enough to restore target. A margin call precedes liquidation with grace; a margin call with no delivery transport does not start the grace clock.
- Realised profit is paid from a named account whose balance is the bound; a payout above it refuses rather than overdraws. `TRADE_FUTURES_PROFIT_SOURCE` has no default; `futuresRealizeProfit` stays refuse-closed until the owner names the account. Never invent an account id or fall back to `houseFees` (PKT-B5, 2026-08-15).
- Needs the owner: which account funds realised profit and how it is capitalised; any leverage or margin parameter beyond the stated defaults; cross-margin (its own spec); turning funding on for a market.
