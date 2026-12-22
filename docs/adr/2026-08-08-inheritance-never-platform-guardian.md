# ADR: inheritance vs never-a-guardian

- The platform is never a guardian (§34): recovery and inheritance use only user-set, revocable keys. No platform EOA, multisig or quorum that can move funds; no staff vote. `LegacyVault.sol` and `UserElectedRecovery.sol` follow this. A design that needs the platform is not built.
- No copy promises platform-assisted inheritance or recovery.
