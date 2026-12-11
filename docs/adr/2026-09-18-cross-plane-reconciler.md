# ADR: cross-plane reconciler comes before any crossing

> **Later: custody (OWNER 226).** This decision is for the custodial layer: INTAFACED holds no customer money at launch, so it applies when that layer is switched on, not to the launch build. It stays as written.

Decision owner: Nitro. Status: proposed spec; no crossing is enabled and `svc-bridge` does not exist.

- No crossing may be enabled before the reconciler runs. Crossings are two keyed postings with platform exposure, never the user.
- For each configured (chainId, assetId): pass only if both sides are readable and `-balance(bridgeBoundary(chainId, assetId))` equals the chain figure exactly. Unreadable (including no IFC contract) is not zero. Unreadable or unequal means halt and freeze that seam, never continue-and-alert.
- `totalsByAsset() === 0` is not cross-plane proof. Chain ids are owner-published strings; each is its own seam.
- A chain figure below the confirmation depth is pending, which is not a pass. Depth is an owner hole: unset means unreadable, so freeze. Do not default it.
- Only the reconciler reads both a ledger treasury seam and a chain figure. `svc-ledger` gets no chain client; `svc-protocol` and `svc-indexer` get no ledger dependency. Its chain input is `svc-indexer`'s reorg-safe source; `svc-protocol` first-seen bus events are forbidden input. `svc-pay`'s crypto rail is not this conservation.
- Do not add `bridge.<direction>.hold|settle|reverse:<crossingId>` recipes before the reconciler. Do not deploy a token named IFC on Base this wave. Do not create `svc-bridge` here.
- A crossing is operator-gated until attestation exists; the reconciler invents no quorum. Enablement must refuse while the last reconciler result is freeze or unreadable.
- Owner or Shehzad holes: mint vs lock (Q1, S-B3), attestation set and quorum (Q2, S-B5), confirmation depth (Q3), KYC tier for a crossing (Q5), Class X go-live (Q6), P1 GO.
