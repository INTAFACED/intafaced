# ADR: remaining P0 money-law seals (2026-08-14)

Later custody (OWNER 226), in part: PKT-C7 and C8 apply when the custodial layer is on. Decision owner: repo owner. Nitro holds go-live, secrets, licences and unpublished magnitudes; Shehzad holds on-chain implement.

- D26-P0-04 and PKT-C9: `token_params` is the only live authority; emission, buyback, burn and staking magnitudes stay unpublished until Nitro writes them; no agent-chosen split, cap or APY.
- D26-P0-12 (`blueprint.attestations`): an attestation proves only a rank band for an epoch; no PII or stable user-linking id; issuer signs; stays a socket until a compliant verifier lands.
- D26-P0-13: launchpad raise math is refuse-closed until Nitro publishes params (`2026-08-15-launchpad-raise-economics-law.md`).
- PKT-C7: a `closing` futures position may be settled only by a human operator at an adjudicated price after the feed passes `liquidationMaxAgeSeconds`; recorded on the row; never a job or bot, no second clock, and profit still cannot pay on an unusable mark.
- PKT-C8: never mint `p2p:moderate` onto sessions; moderation is `admin:compliance` or `P2P_MODERATOR_USER_IDS` (`p2p.moderation_unreachable` when empty); Class X owns the list.
- Not agents' to touch: `vendor/upstream-exchange/01_wallet_rpc/act/pom.xml`, Class X secrets/licences/sanctions, GitHub admin, Shehzad chain code. Never name a DEX vendor in defaults.
