# ADR: protocol rails until INTACHAIN

Decision owner: Nitro. Decided 2026-09-03; amended 2026-10-13.

- 2026-09-03 (Nitro): INTACHAIN P1 parked. The house book (`svc-matching` to ledger post) is the Fiat exchange; matching does not move onto Base, HyperEVM, HIP-3 or a new L1/L2/L3. Protocol Plane P0 is contracts on Base (CI: anvil).
- 2026-10-13 (Nitro, supersedes the NO-GO the same day): P1 is GO. Shehzad may start INTACHAIN P1 whenever he chooses (`svc-chain`, Cosmos/CometBFT, native CLOB, INTAEVM, IFC gas/stake, INTACORE, Predict as an INTACORE market type). The Predict resolution ADR decides the lifecycle before code.
- Still banned until Nitro names them: HIP-3, HyperEVM as protocol home, extra L3.
- Honesty rules: a testnet is labelled not mainnet; Base is never called "our chain"; `audited: false` until a paid firm; `svc-matching` and the ledger stay Fiat-only, with no second ledger and no Predict balances through `packages/ledger-client`.
- Nitro's alone (money or keys): every economic number (fees, bonds, slash, Predict windows), Class X (mainnet keys, validator operators, sanctions-list content, go-live), audit budget, RPC/gas float, pool seed liquidity.
- Venue (`socket.dex-venue-set`, #935): the DEX quotes INTAFACED's own pools on Base first; external Base liquidity comes later. Seed liquidity is Nitro's spending decision.
- One PR owner per path. Nitro's lane keeps the customer shell, so Predict routes and nav are mounted by Nitro's lane from a contract Shehzad supplies.
- Phantom's "GO INTACHAIN P1" chat line is not a GO under this ADR.
- A ledger-to-Base bridge, if ever, is a separate bounded-window posting (2026-08-04-cross-plane-bridge-accounting.md).
