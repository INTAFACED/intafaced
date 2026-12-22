# ADR: our own chain, and what may cross to it

Decision owner: Nitro. Decided 2026-09-03, amended 2026-10-13. None of this is built: there is no `svc-chain`, `svc-bridge` or Predict service. P1 got its GO on 2026-10-13 and was parked on 2026-11-06 until the core journeys pass (OWNER 183, [`../ROADMAP.md`](../ROADMAP.md)).

- The house book does not move onto Base, HyperEVM, HIP-3 or a new L1, L2 or L3. Banned until Nitro names them: HIP-3, HyperEVM as our protocol's home, an extra L3.
- A testnet is labelled not mainnet, and Base is never called our chain.
- `svc-matching` and the ledger stay Fiat-only. No chain or Predict balance goes through `packages/ledger-client`. Market ids and liquidity are not shared between the house book and a chain unless the owner says so.
- **No money crosses between the ledger and a chain until a reconciler runs.** For each chain and asset, `-balance(bridgeBoundary(chainId, assetId))` must equal the chain's figure exactly. Unreadable is not zero; unreadable or unequal halts and freezes crossings. `totalsByAsset` netting to zero proves nothing about the chain.
- A crossing is two keyed postings, a hold and then a settle or a reverse, with the reversal defined first. The user signs; the platform is never the chain signer. The exposure in between is the platform's, never the user's. Chain state decides, read from `svc-indexer`, never from `svc-protocol` events; below the confirmation depth it is pending. Missing attestation refuses the crossing.
- `token.stakeOf` is a product gate. It is never validator stake, voting power or admission.
- A Predict market of ours lists only with a named, frozen resolution source and an owner-published challenge window and bond. The book is never the oracle.
- The DEX quotes INTAFACED's own pools on Base first. Outside venues are the owner's to publish.
- Nitro's alone: every economic number (fees, bonds, slashing, windows, confirmation depth), mint or lock, the attestation signers, mainnet keys, validator operators, sanctions-list content, go-live, the audit budget, RPC and gas float, and seed liquidity.
