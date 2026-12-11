# ADR: Fee + revenue recipe map - closed matrix, no invent (D26-P0-09)

> Later: custody (OWNER 226), in part. The fee paths apply when the custodial layer is switched on; at launch see 2026-11-10-launch-money-model.md. The rule that a new recipe needs an owner carve-out holds at launch.

Decision owner: repo owner. Accepted 2026-08-15.

- Every fee and revenue path is a named `packages/ledger-client` recipe or a documented socket. The matrix is `export const recipes` plus `RECIPE_SOCKETS` in `packages/ledger-client/src/recipes/live-path-inventory.ts` (human table `packages/ledger-client/RECIPES.md`); if they disagree the registry wins.
- Agents add no recipes. A new `recipes.<name>` needs an owner carve-out on `D26-P0-09` naming the path, module and why no existing recipe or socket suffices. Reject: a new recipe because a fee path needs one, inline `entries:` in a service, a second fee book, classifying a path live by inventing a caller.
- A fee path with no recipe is not shipped; open a socket. A recipe with no caller stays `kind: 'socket'`. Live recipes are called as `ledger.post(recipes.<name>(...))` only; magnitudes stay owner (P0-02, P0-10).
- `TRADE_FUTURES_PROFIT_SOURCE` has no default (PKT-B5): compose passes `${TRADE_FUTURES_PROFIT_SOURCE:-}` and an empty host refuses futures profit. Never add a house default in compose; `.env.example` is not a runtime default.
- Do not dual-edit `live-path-inventory.ts` or `fee-revenue-map.ts`.
