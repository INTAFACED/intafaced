# ADR: the house desk and market-making fairness

Late layer (OWNER 226), in part: internal market-maker seeding of our book applies when the custodial layer is on. Decision owner: repo owner (D26-P0-01, sealed 2026-08-12).

Settled:

1. Internal quotes may seed liquidity but never become a mark. They are excluded from mark derivation inputs entirely (owner ruling Q3); no percentage cap is invented. If internal quotes are the only resting size, the mark refuses.
2. No structural queue advantage: matching treats the house tenant as an ordinary participant. No earlier visibility, sequence priority, extra cancel rights or lower-latency path, and no branch on tenant identity in the matching path.
3. D-S-06: one book. The 5 bps internal tie-break in `packages/venue-adapter/src/router.ts` is the whole permitted preference; no second ranking.
4. Sealed strategy is not unaudited: house fills are ledger movements through `packages/ledger-client` recipes and must reconcile.
5. The house tenant is not exempt from the kill-switch; the admin console must be able to halt it.

Owner rulings:

- Q1: house desk v1 trades external venues only. Internal trading (house tenant on our own book, internal market-making) stays blocked until a later owner ruling. Tenancy as a mechanism (keys, namespace, audit) may be built; pointing it at our book may not.
- Q2: existence-disclosure is deferred; any ruling that permits internal trading must answer it first.
- Q3: hard exclusion of internal quotes from marks (above).

Tests required: the SOR loses to a better external price with no internal preference beyond 5 bps; an internal-quote-only book refuses the mark; house fills pass `reconcile()`; the kill-switch halts the tenant; a test, not a comment, asserts no tenant-identity branch in matching.
