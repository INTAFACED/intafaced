# ADR: mark dust floor (D26-P0-14)

Later custody (OWNER 226).

- Owner decision (repo owner, 2026-08-13): keep both floors (`DEFAULT_MIN_BEST_LEVEL_NOTIONAL = '100'`, `DEFAULT_MIN_BEST_LEVEL_BPS_OF_NOTIONAL = 100`) together until a real market lists with observed depth; below either, the side is absent. Internal, house or seeded quotes never count (P0-01 Q3). An absolute floor alone let ~120 quote units price a 1,000,000 notional close, so raising it does not fix that; dust is never relabelled `last`.
- Retuning is owner-only; agents never change the constants or add a third number.
