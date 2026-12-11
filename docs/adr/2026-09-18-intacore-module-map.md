# ADR: S-D2 INTACORE module map

> Custody (OWNER 226): INTAFACED holds no customer money at launch. The row mapping custodial balances, bank, pay and cards to the ledger applies when the custodial layer is switched on.

Decision owner: Nitro. Accepted as spec; implement of P1 stays parked. Timing: [`2026-09-03-protocol-rails-until-intachain.md`](2026-09-03-protocol-rails-until-intachain.md); dual target: [`2026-08-04-matching-dual-target.md`](2026-08-04-matching-dual-target.md) (D-S-06).

INTACHAIN, when Nitro GOs P1, is one chain with two execution domains. Fiat Plane stays the house book until then.

- INTACORE: native in-validator engine: price-time CLOB, protocol margin, on-chain liquidations, Predict as a market type. It is not `svc-matching`, ledger recipes, `SovereignVenue.sol` or an AMM.
- INTAEVM: EVM secured by the same validators, reading INTACORE state in the same block. It is not Base, HyperEVM, an extra L2 or "RPC points somewhere". Halt contract: [`2026-09-18-intaevm-same-block.md`](2026-09-18-intaevm-same-block.md).

## Modules

clob, margin, liquidation, predict-resolution, staking, evm. Final means chain finality, never `packages/ledger-client`. House ADL/insurance stay Fiat. Staking magnitudes only when owner-published; S-D3 owns validator architecture. The evm module must not be a second matching engine.

Not INTACORE modules: house matching/OMS/FIX/WS (`svc-matching`, `svc-trade`, `svc-execution`, `svc-fix`, `svc-ws`); custodial balances, bank, pay, cards (ledger); canonical IFC supply join (`bridge.canonical` + `svc-bridge`, S-D7); P0 AMM/lending/escrow (`svc-protocol` on Base/anvil); `SovereignVenue` (P0 toy, `audited: false`, never `chain.mainnet`).

## Versus Fiat

- Shared: one order-semantics spec (types, TIF, tick/lot, STP), price-time algebra, determinism ([`2026-09-18-matching-shared-conformance.md`](2026-09-18-matching-shared-conformance.md)). INTACORE imports the spec, not `book.ts`; no third matching package or second TypeScript engine.
- Forked: engine process, storage, finality (ledger post vs chain finality), custody (platform holds Fiat; Protocol never holds).
- Market ids differ by default (`BTC/USD` Fiat is not `BTC/USD` INTACORE) and liquidity is not shared until an owner ADR says so; a market id from one plane is refused on the other.
- A match is a proposal on both planes; a blotter mixing planes labels the plane per fill.

## IFC, bridge, card, agents

- IFC gas and stake: magnitudes owner-only (D-S-14); do not invent slash or bond.
- Ledger IFC and chain IFC are one supply only via the canonical bridge plus attestations; until `svc-bridge` exists they are not the same balance.
- Sovereign card: smart-account JIT on Protocol; the same wallet may trade INTACORE but books do not merge.
- Navigator: session keys on INTACORE; no ledger write from Protocol agents (`custody-scan`).

## SLO targets (not measured)

10k orders/s P1 (CometBFT class), 100k+/s P2 (Rust core, `chain.rust-core`, parked); finality at most 1 block. Fiat match target (<5ms p99) is not an INTACORE claim. No one may call these achieved until measured on a binary labelled not mainnet.

## Unpark

P1 code starts only when Nitro writes GO on the rails ADR, this file exists, and any chain binary / public RPC is labelled not mainnet. This spec does not start `services/svc-chain`, genesis or a CometBFT binary, so svc-chain cannot be added today. Any chain binary or public RPC stays labelled not mainnet until Stage 3 of `docs/ops/trk/chain.mainnet.md`. First PR after GO: `svc-chain` skeleton + testnet genesis with that label (S-D4).

## Refuse

`services/svc-chain` without GO; Base / anvil / `SovereignVenue` as INTACHAIN; a Fiat fill shown as chain-final or the reverse; invented slash, bond, fee, haircut or throughput; HIP-3 / HyperEVM / extra L3 as INTACHAIN (banned until a new Nitro GO); Predict listed with no resolution source.

## Needs the owner

P1 GO; whether INTACORE ids or liquidity ever merge with Fiat (default: no); every economic number (D-S-14); paid audit (`audited: true`); validator genesis set, operator geo, keys (Class X / S-D3).
