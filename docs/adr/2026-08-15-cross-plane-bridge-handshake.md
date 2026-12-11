# D26-P4-02 - Cross-plane bridge handshake (ledger <-> chain, who signs)

> Later: custody (OWNER 226), in part. Bridge accounting on our ledger applies when the custodial layer is switched on. The self-custody rules hold at launch, among them that the platform is never a guardian able to move a user's funds.

Accounting law: 2026-08-04-cross-plane-bridge-accounting.md (D-S-12). Guardian law: 2026-08-08-inheritance-never-platform-guardian.md. Chain side is Shehzad (S-B5, S-D7, S-B3; tracker `bridge.canonical` owner `shehzad002`).

- Ledger IFC and chain IFC are one supply (doctrine 17.3), but `totalsByAsset === 0` on the Fiat book is not proof of it. The ledger cannot see the chain. No crossing is enabled until the D-S-12 reconciler and Shehzad's on-chain figure exist.
- Custodial leg is ledger-client recipes (`bridge.<direction>.hold|settle|reverse:<crossingId>` on `bridgeBoundary(chain, asset)`); none exist yet and agents do not invent one here. Protocol leg consumes only `svc-indexer`'s reorg-safe source; `svc-protocol` first-seen observation is forbidden as a bridge input.
- The user signs for self-custody; the platform holds no key the account recognises. The platform posts the custodial book as bookkeeper, not as chain signer or attestation vote. The platform is never a guardian; a design needing that stays a socket (`socket.social-recovery`).
- Window exposure is the platform's, never the user's: between legs, user spendable must not show value that has left.
- Open, not to be picked by agents: mint vs lock (Shehzad S-B3); attestation design and signers (S-B5); confirmation depth; EVM rail (Nitro); confirming `jurisdiction.ts` `bridge: OPEN_FULL` KYC tier (owner); registering the bridge as a Class X blocker (Nitro); the cross-plane reconciler (ledger plane, halt on divergence).
- Until attestation lands a crossing is operator-gated or does not run. No multisig/optimistic/light-client theatre.
- Agents do not touch `svc-protocol`, Solidity or `svc-bridge`.
