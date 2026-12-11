# ADR D26-P0-14: mark dust floors stay as shipped

Owner decision (repo owner, 2026-08-15, D26-P0-14): keep `DEFAULT_MIN_BEST_LEVEL_NOTIONAL` and `DEFAULT_MIN_BEST_LEVEL_BPS_OF_NOTIONAL` at the shipped values until a market is listed with real depth. Then set them from observed book data, not judgement.

- Do not change them in `mark-from-depth.ts` or copies to look safer.
- Do not add a second percentage cap (P0-01 Q3: internal quotes are never counted in the mark).
- A dust-floor document does not make `trade.futures` Done.
