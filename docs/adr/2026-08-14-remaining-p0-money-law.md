# ADR: remaining P0 money-law seals (2026-08-14)

> Later: custody (OWNER 226), in part. PKT-C7 and PKT-C8 apply when the custodial layer is switched on; the rest holds at launch.

Decision owner: repo owner. Accepted 2026-08-14. Nitro holds go-live, secrets, licences and any unpublished magnitude; Shehzad holds on-chain implement.

- D26-P0-04: `token_params` (DB) is the only live authority; source constants are seeds and drift between them refuses. Buyback claims the revenue window first, then burns (`recordBuybackInner` -> `claimBuybackWindow`); never reverse that order. No user-facing emission/APY/buyback figures from seed files.
- PKT-C9: emission, buyback, burn and staking magnitudes stay unpublished until Nitro writes them into `token_params`. No agent-chosen split, cap or APY.
- D26-P0-12 (`blueprint.attestations`): on-chain implement is Shehzad. An attestation proves only a rank band for a named epoch. No PII or stable user-linking identifier in payload, logs, events or indexer projection; allowed: epoch, band, issuer key id, expiry, nullifier. The issuer signs (caller cannot choose the band); verifiers refuse stale epochs; key rotation with expiry. WebAuthn `attestationObject` (`svc-identity`) is a different product. Until a compliant verifier lands it stays a socket; no JSON badge in `svc-blueprint`.
- D26-P0-13: launchpad raise math is refuse-closed until Nitro publishes params in an authority store (see 2026-08-15-launchpad-raise-economics-law.md). Empty store gives a typed refuse, not a default curve.
- PKT-C7: a `closing` futures position may be settled by a human operator at an adjudicated price once the feed has been unusable past that market's `MarkPolicy.liquidationMaxAgeSeconds`. Never a job, never auto-settle. Price, author and reason are recorded on the row. Profit still cannot pay on an unusable mark.
- PKT-C8: do not mint `p2p:moderate` onto sessions. Moderation is `admin:compliance` or a natural-person id on `P2P_MODERATOR_USER_IDS`; empty allowlist gives `p2p.moderation_unreachable`; machine keys never moderate. Class X owns who is on the list.
- Not agents' to touch: `vendor/upstream-exchange/01_wallet_rpc/act/pom.xml`, Class X secrets/licences/sanctions content, GitHub admin, Shehzad chain code. Never name a DEX vendor in shipped defaults.
