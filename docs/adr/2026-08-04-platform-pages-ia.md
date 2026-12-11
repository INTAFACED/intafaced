# ADR: platform pages information architecture (D-S-15)

Accepted 2026-08-04, owner decision. The product is the Vue shell at `vendor/upstream-exchange/05_Web_Front`; there is no third surface (`adr/2026-08-03-retire-apps-web-port-to-vue-shell.md`).

- A module page that renders only reads over a service that exposes writes is unfinished, not a socket, not an honest empty, not Done. Each module surface's tracker row states which of its service's procedures it exposes and which it does not.
- States: works, honest empty (`IxState`), socket (`IxSocketPage` / `IxNoSurface`, with `missing` and `needs` from the registry), unfinished (declared on the tracker row).
- Unreachable is stated, never a zero, dash or 0% bar.
- No form may post to an endpoint that does not exist. Dead-Java POST sites: `components/uc/Account.vue` (bind forms), `App.vue` (logout, session check), `Index.vue`; plus the dead paths left in `config/api.js`.
- The Positions tab prose ("Spot has no perps positions") is false; correct it.
- `/otc` is the real P2P desk but hidden from the header; the Platform dropdown points at the weaker `/p2p`.
- One responsive app, no mobile build. Define one breakpoint scale. `.ix-table` is `white-space: nowrap` and only safe inside `.ix-scroll`; money blotters must scroll, not overflow.
- At every width: read positions, read balances, cancel an order, close a position.
- `IxState` is the only honesty idiom on new surfaces; do not extend `IxHonestState`.
- Surfaces owned by another lane (svc-dex, svc-protocol): consume only, never add a procedure.
- Not a redesign: the `.ix-*` system stays. Craft is Nitro's.
- Custodial verbs (transfer, deposit, borrow) apply when the custodial layer is on (OWNER 226).

## Needs the owner

- Whether `/otc` is promoted or `/p2p` is rebuilt as the real desk.
- Anything with no service yet (alerts, PnL, statements, tax export, user-to-user transfer, deposit addresses).
- `dex.quote-router`: which venue this platform quotes.
- `web.shell` is `done` with `requires: ['apps/web']`, an app the retire ADR removes; move it before the deletion lands.
