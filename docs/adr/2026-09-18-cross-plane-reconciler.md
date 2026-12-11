# ADR: cross-plane reconciler comes before any crossing

> **Later: custody (OWNER 226).** Applies when the custodial layer is switched on, not to the launch build.

Decision owner: Nitro. Status: proposed spec; `svc-bridge` does not exist.

- No crossing before the reconciler runs. Per (chainId, assetId): pass only if both sides are readable and `-balance(bridgeBoundary(chainId, assetId))` equals the chain figure exactly. Unreadable (including no IFC contract) is not zero; unreadable or unequal halts and freezes that seam.
- A chain figure below the confirmation depth is pending, not a pass. Depth is an owner hole: unset means unreadable. `totalsByAsset() === 0` is not cross-plane proof.
- Only the reconciler reads both a ledger seam and a chain figure; its chain input is `svc-indexer`'s reorg-safe source, never `svc-protocol` first-seen bus events. `svc-ledger` gets no chain client; `svc-protocol` and `svc-indexer` get no ledger seam (`svc-indexer` imports only `ledger-client` money helpers).
- Add no `bridge.<direction>.hold|settle|reverse:<crossingId>` recipes, no token named IFC on Base, no `svc-bridge` yet. Crossings are operator-gated until attestation exists; enablement refuses while the last result is freeze or unreadable. A future crossing is two keyed postings exposing the platform treasury, never the user; reversal is defined before forward.
- Owner or Shehzad holes: mint vs lock (Q1, S-B3), attestation set and quorum (Q2, S-B5), confirmation depth (Q3), KYC tier (Q5), Class X go-live (Q6), P1 GO.
