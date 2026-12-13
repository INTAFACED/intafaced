# ADR: protocol rails until INTACHAIN

Decision owner: Nitro. Decided 2026-09-03; amended 2026-10-13. Later custody (OWNER 226), in part: the house book (`svc-matching` to ledger post) as the Fiat exchange applies when the custodial layer is on; the rest holds at launch.

- 2026-09-03 (Nitro): INTACHAIN P1 parked; the house book (`svc-matching` to ledger post) is the Fiat exchange and does not move onto Base, HyperEVM, HIP-3 or a new L1/L2/L3. Ledger-to-Base IFC, if ever, is a separate bounded-window posting (`2026-08-04-cross-plane-bridge-accounting.md`), not a substitute P1.
- 2026-10-13 (Nitro, supersedes the NO-GO the same day): P1 is GO; Shehzad may start it whenever he chooses. The Predict resolution ADR decides the lifecycle before code.
- Banned until Nitro names them: HIP-3, HyperEVM as protocol home, extra L3.
- A testnet is labelled not mainnet; Base is never called "our chain"; `audited: false` until a paid firm; `svc-matching` and the ledger stay Fiat-only, with no Predict balances through `packages/ledger-client`.
- Nitro's alone: every economic number (fees, bonds, slash, Predict windows), Class X (mainnet keys, validator operators, sanctions-list content, go-live), audit budget, RPC/gas float, pool seed liquidity.
- Venue (`socket.dex-venue-set`, #935): the DEX quotes INTAFACED's own pools on Base first.
- Nitro's lane mounts Predict routes and nav from a contract Shehzad supplies. Phantom's "GO INTACHAIN P1" chat line is not a GO under this ADR.
