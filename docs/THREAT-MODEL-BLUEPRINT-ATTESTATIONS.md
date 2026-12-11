# Threat model — Blueprint rank attestations (zero PII)

> Tooling reads this path (`services/svc-blueprint/src/attestations/zero-pii.ts` requires the five headings below). `AGENTS.md` and the code win.

Board D26-P0-12 and D26-P1-I4; tracker `blueprint.attestations`. On-chain issuance belongs to Shehzad.

## Assets

Fiat identity / KYC store (never reaches an attestation); the share card (zero-PII); rank standing (only a commitment or coarse token); cross-plane chain addresses; the issuer mapping from commitment to custodial principal (never published). The on-chain contract is unbuilt and Shehzad's; an agent-invented verifier is security theater.

## Adversaries

A verifier or indexer reconstructing rank holders; a Fiat caller smuggling `userId`, KYC or email; an agent flipping `blueprint.attestations` to done without the seal or a live chain; a correlator joining a KYC user to an address.

## Trust boundaries

Only a commitment crosses from the Fiat plane to the Protocol plane. The rasterizer gets an already zero-PII SVG. A verifier never calls KYC APIs. WebAuthn attestation in `svc-identity` is a different product.

## Zero-PII bar

No optional PII fields; no "hash and hope". IP, geo, device id, user-agent and unique perk/crew combinations are identifiers. A nullifier or serial must not be the custodial id or a public hash of one. An attestation proves only rank for a named epoch under an issuer key, with expiry; the caller cannot choose the band. Refuse if issuance would read the §10 PII store, the verifier would need a KYC API, or `protocol.smart-accounts` is unconfigured. Fiat erasure cannot unsay a public payload, so §10 store contents never go on-chain; until a deployed verifier meets this bar surfaces stay a socket, with no invented badge in `svc-blueprint`.

## Product Done

Refused until this file holds the helper's P0-12 seal line and the headings above, and then needs live issuance on a real chain, not anvil-only. The on-chain part is Shehzad's (tracker owner `shehzad002`).
