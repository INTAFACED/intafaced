# Threat model — Blueprint rank attestations (zero PII)

> Not current rules (2026-10-17). This file stays only because tooling reads its path (`services/svc-blueprint/src/attestations/zero-pii.ts` requires the five headings below). Where it disagrees with [`AGENTS.md`](../AGENTS.md) or the code, they win.

Board D26-P0-12 (packet law) and D26-P1-I4 (Fiat refuse surface); tracker `blueprint.attestations`. On-chain issuance belongs to Shehzad.

## Assets

- The Fiat identity / KYC store: nothing from it may reach a public attestation, because disclosure is irreversible.
- The share card: it leaves the service, so it must stay zero-PII.
- Rank / Blueprint standing: safe only as a commitment or coarse rank token, never as a person.
- Cross-plane chain addresses: joining a custodial user to a public address deanonymizes them.
- The issuer mapping from subject commitment to custodial principal: never published or copied on-chain.
- The on-chain attestation contract is unbuilt and is Shehzad's; an agent-invented verifier is security theater.

## Adversaries

- A curious verifier or indexer reconstructing who holds which rank.
- A compromised Fiat caller smuggling `userId`, KYC or email onto the card or attestation.
- An agent flipping `blueprint.attestations` to done without the seal or a live chain.
- A cross-plane correlator joining a KYC user to an INTACHAIN / EVM address.

## Trust boundaries

- Nothing that identifies a natural person crosses from the Fiat plane to the Protocol plane; only a commitment does, once Shehzad builds it.
- The share-card rasterizer receives an SVG that must already be zero-PII.
- A verifier never calls KYC APIs.
- WebAuthn authenticator attestation in `svc-identity` is a different product; do not conflate.

## Zero-PII bar

No optional PII fields: optional is how a convenience field becomes permanence. Refuse rather than "hash and hope": hashing PII or putting a hash on-chain is still PII when the preimage space is small or the issuer mapping is public. IP, geo, device id, user-agent and unique perk/crew combinations count as identifiers. KYC status flags may gate Fiat-plane services but never enter an attestation. A nullifier or serial must not be the custodial id or a public hash of one. Stealth receive (§26) is the unlinkable receive half; attestation fields must not redo the join.

An attestation proves only discrete rank / standing for a named epoch under an issuer key, with an expiry; the caller cannot choose the rank band. It must not carry identity, KYC or addresses that link the planes. Refuse (typed residual, not a default payload) if issuance would read the §10 PII store, if the verifier would need a KYC API, or if `protocol.smart-accounts` is unconfigured.

## Product Done

Refused until this file holds the helper's P0-12 seal line (added by Denon after the on-chain half is specified with Shehzad) and the headings above. Even then Done needs live issuance on a real chain decision, not anvil-only. Agents do not mark the mountain done from D26-P1-I4; the on-chain part (`protocol.smart-accounts` plus issuance) is Shehzad's, tracker owner `shehzad002`.
