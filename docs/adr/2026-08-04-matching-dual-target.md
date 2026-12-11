# ADR: matching dual-target — one spec, two runtimes, two meanings of "final"

Accepted 2026-08-04, owner decision (D-S-06). Later: custody (OWNER 226), in part: the Fiat-plane finality rule applies when the custodial layer is on. INTACORE does not exist (P1 parked, `2026-09-03-protocol-rails-until-intachain.md`); this binds it when built.

- Fiat Plane: a fill is final when the ledger posted it; Protocol Plane: at chain finality; never presented as the same guarantee. Matched-not-posted is pending on every surface; if the post fails the fill did not happen; on disagreement the ledger wins and a reconciliation event is raised.
- Shared as one spec with conformance tests (`2026-09-18-matching-shared-conformance.md`, `services/svc-matching/src/engine/shared-conformance.pin.test.ts`): order semantics, price-time priority, determinism. Engine, storage, finality, custody are forked.
- An INTACORE market has a different id from a Fiat market of the same symbol; cross-plane ids refuse; mixed blotters label each fill's plane. Market existence comes from the registry, not the engine journal.
- Owner only: whether INTACORE ids are Fiat ids (default no); whether planes share liquidity or a blotter. The INTACORE engine is Shehzad's board.
