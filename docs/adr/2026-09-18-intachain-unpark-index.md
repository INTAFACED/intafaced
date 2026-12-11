# INTACHAIN unpark index

> Custody (OWNER 226): INTAFACED holds no customer money at launch. "Fiat = ledger post" applies when the custodial layer is switched on.

Does not unpark P1. Nitro still writes GO on [`2026-09-03-protocol-rails-until-intachain.md`](2026-09-03-protocol-rails-until-intachain.md).

## Nitro only

- P1 GO on the rails ADR. Without it: no `svc-chain`, genesis, CometBFT, `chain.mainnet` Done.
- Every economic number: fees, bonds, slash, haircuts, mark staleness, disagreement bps, Predict windows/bonds, confirmation depth.
- Class X: mainnet keys, who may run validators, sanctions list content, go-live.
- A paid firm before `audited: true`.
- Which external venue (Connect). Agents must not invent `DEX_EXTERNAL_VENUES`.
- HIP-3 / HyperEVM-as-home / extra L3 as INTACHAIN: banned until a new GO.
- Whether Fiat and INTACORE market ids or liquidity ever merge (default: no), and whether `stakeOf` ever maps to validator bond (default: never, S-D3).

## Other owners

- Codex (Vue desk): drop-copy source `ui` is FRONTEND; completeness stays incomplete until it publishes. Backend must not synthesize it.
- Shehzad: IFC on-chain representation and attestation design (S-B3 / S-B5); agents do not invent them. `SovereignVenue` is a P0 toy, never `chain.mainnet`.

## Parked until GO (agents)

- `services/svc-chain`, genesis / CometBFT binary / mainnet stamp
- Enabling any cross-plane crossing
- Deploying a token named IFC on Base
- Copying TypeScript matching into a validator
- Relabeling Base / anvil / HyperEVM as INTAEVM
- Building `svc-connect` against an unnamed venue

## Unpark checklist (all, not a subset)

1. GO written on the rails ADR (or successor).
2. S-D2 exists (`2026-09-18-intacore-module-map.md`).
3. Testnet labelled not mainnet.
4. Shared matching rows imported by the new runtime.
5. S-D3 non-equivalence respected (no `stakeOf` as voting power).
6. Reconciler running before any crossing.
7. INTAEVM same-block tests (S-D5 section 6) before the name is used.
8. Mark port bound or levered markets refused.
9. `audited: true` stays false until a paid firm.
