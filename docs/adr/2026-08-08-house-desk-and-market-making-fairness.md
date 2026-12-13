# ADR: the house desk and market-making fairness

Later: custody (OWNER 226), in part: the internal market maker seeding our house book, and queue-advantage rules on the venue we settle customer trades against, apply when the custodial layer is on; the rest holds at launch. Decision owner: repo owner (D26-P0-01, sealed 2026-08-12).

- Internal quotes never become a mark (owner ruling Q3); if they are the only resting size, the mark refuses. No percentage cap invented.
- No structural queue advantage for the house tenant and no branch on tenant identity in matching (a test asserts it). One book (D-S-06): the 5 bps internal tie-break in `packages/venue-adapter/src/router.ts` is the whole preference.
- House fills are ledger movements through `packages/ledger-client` recipes and reconcile; the house tenant is not exempt from the kill-switch.
- Q1: house desk v1 trades external venues only; internal trading stays blocked until a later owner ruling. Q2: existence-disclosure is deferred and must be answered first.
