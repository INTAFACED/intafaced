# ADR: Fee + revenue recipe map - closed matrix, no invent (D26-P0-09)

Later custody (OWNER 226), in part: these fee paths move a customer balance, so they apply when the custodial layer is on (at launch see `2026-11-10-launch-money-model.md`); the new-recipe carve-out rule holds at launch. Decision owner: repo owner. Accepted 2026-08-15.

- Every fee path is a named `packages/ledger-client` recipe or a socket (`live-path-inventory.ts`; the registry wins over `RECIPES.md`). Agents add no recipes: a new one needs an owner carve-out on `D26-P0-09`. No inline `entries:`, second fee book, or inventing a caller; magnitudes stay owner (P0-02, P0-10).
- `TRADE_FUTURES_PROFIT_SOURCE` has no default (PKT-B5); never add a house default in compose.
