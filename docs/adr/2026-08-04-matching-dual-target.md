# ADR: matching dual-target — one spec, two runtimes, two meanings of "final"

> Later: custody (OWNER 226), in part. The fiat-plane rule that a fill is final when our ledger posts it applies when the custodial layer is on; the rest holds at launch.

Accepted 2026-08-04 (owner decision, D-S-06). INTACORE does not exist; P1 implement is parked (`2026-09-03-protocol-rails-until-intachain.md`). This binds the second runtime when built.

- Fiat Plane: a fill is final when the ledger has posted it, not when the engine matched or journaled it. Protocol Plane: final at chain finality. The two are never presented as the same guarantee.
- Matched but not posted is pending on every surface (never "filled", never a balance change). If the ledger post fails, the fill did not happen. If engine and ledger disagree, the ledger wins and a reconciliation event is raised.
- Shared across runtimes: order semantics, price-time priority and matching algebra, determinism. Express them once as a spec with conformance tests (`2026-09-18-matching-shared-conformance.md`, `services/svc-matching/src/engine/shared-conformance.pin.test.ts`). Engine, storage, finality and custody are forked.
- An INTACORE market is a different market, with a different id, from a Fiat market with the same symbol. Ids from one plane are refused on the other. A blotter mixing planes labels each fill's plane.
- Market existence is read from the registry, never from the engine journal.

## Owner

- Owner only: whether INTACORE market ids are Fiat market ids (default: they are not).
- Owner only: whether the planes ever share liquidity or a blotter.
- The INTACORE engine is Shehzad's board.
