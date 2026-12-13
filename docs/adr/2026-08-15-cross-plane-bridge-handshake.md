# D26-P4-02 - Cross-plane bridge handshake (ledger <-> chain, who signs)

Later custody (OWNER 226), in part; self-custody rules hold at launch. Accounting law: `2026-08-04-cross-plane-bridge-accounting.md` (D-S-12); guardian law: `2026-08-08-inheritance-never-platform-guardian.md`. Chain side is Shehzad (S-B5, S-D7, S-B3).

- Ledger cannot see the chain: no crossing is enabled until the D-S-12 reconciler and Shehzad's on-chain figure exist. The protocol leg consumes only `svc-indexer`'s reorg-safe source.
- The user signs; the platform is bookkeeper, never chain signer or guardian. Window exposure is the platform's, not the user's.
- Open, not for agents: mint vs lock (S-B3); attestation and signers (S-B5); confirmation depth; EVM rail (Nitro); `bridge: OPEN_FULL` KYC tier (owner); registering the bridge as a Class X blocker (Nitro); the reconciler. Until attestation lands a crossing is operator-gated or does not run.
- Agents do not touch `svc-protocol`, Solidity or `svc-bridge`.
