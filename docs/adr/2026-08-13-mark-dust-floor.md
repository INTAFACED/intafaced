# ADR: mark dust floor (D26-P0-14)

Later: custody (OWNER 226). INTAFACED holds no customer money at launch; this applies when the custodial layer is switched on.

- Owner decision (repo owner, 2026-08-13): keep both shipped floors until a real market lists with observed depth: `DEFAULT_MIN_BEST_LEVEL_NOTIONAL = '100'` and `DEFAULT_MIN_BEST_LEVEL_BPS_OF_NOTIONAL = 100`. They apply together; either alone is unsafe (an absolute floor alone let about 120 quote units price a 1,000,000 close).
- A side below either floor is absent (null), not relabelled as `last` and not book-walked. Internal, house or seeded quotes never count toward quotability or the mark (P0-01 Q3, `2026-08-08-house-desk-and-market-making-fairness.md`).
- Retuning is owner-only, from observed depth on a listed market. Agents must not change the constants, add a third number such as `DEFAULT_MIN_BEST_LEVEL_INTERNAL_BPS`, or mark `trade.futures` Done.
