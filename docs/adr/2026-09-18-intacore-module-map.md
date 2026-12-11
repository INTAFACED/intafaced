# ADR: S-D2 INTACORE module map

> Custody (OWNER 226): the row mapping custodial balances, bank, pay and cards to the ledger applies when the custodial layer is switched on.

Decision owner: Nitro. Accepted as spec; P1 implementation stays parked ([`2026-09-03-protocol-rails-until-intachain.md`](2026-09-03-protocol-rails-until-intachain.md)).

- INTACORE is the native in-validator engine (clob, margin, liquidation, predict-resolution, staking, evm), not `svc-matching`, ledger recipes, `SovereignVenue.sol` or an AMM. INTAEVM is the EVM secured by the same validators, not Base, HyperEVM or an extra L2 ([`2026-09-18-intaevm-same-block.md`](2026-09-18-intaevm-same-block.md)); the evm module is not a second matching engine.
- Not INTACORE: house matching/OMS/FIX/WS, custodial balances, bank, pay, cards, canonical IFC supply (`bridge.canonical` + `svc-bridge`, S-D7), P0 AMM/lending/escrow, `SovereignVenue`. House ADL/insurance stay Fiat. Margin is chain state, not `packages/ledger-client`; Protocol never holds custody.
- Shared with Fiat: order-semantics spec and determinism ([`2026-09-18-matching-shared-conformance.md`](2026-09-18-matching-shared-conformance.md)); INTACORE imports the spec, not `book.ts`. Forked: engine, storage, finality, custody. Market ids and liquidity are not shared until an owner ADR; a market id from one plane is refused on the other. A match is a proposal on both planes (pending until ledger post or chain finality depth); a blotter mixing planes labels the plane per fill.
- IFC gas and stake magnitudes are owner-only (D-S-14); ledger IFC and chain IFC are one supply only via the canonical bridge plus attestations. Navigator: no ledger write from Protocol agents (`custody-scan`).
- SLO targets, not measured: 10k orders/s P1, 100k+/s P2 (`chain.rust-core`, parked); nobody calls them achieved before measurement on a binary labelled not mainnet.
- P1 code starts only when Nitro writes GO on the rails ADR; any chain binary or public RPC stays labelled not mainnet until Stage 3 of `docs/ops/trk/chain.mainnet.md`.
- Refuse: `services/svc-chain` without GO; Base / anvil / `SovereignVenue` as INTACHAIN; a Fiat fill shown as chain-final or the reverse; invented slash, bond, fee, haircut or throughput; Predict listed with no resolution source.
- Needs the owner: P1 GO; merging INTACORE ids or liquidity with Fiat (default: no); every economic number (D-S-14); paid audit; validator genesis set, operator geo, keys (Class X / S-D3).
