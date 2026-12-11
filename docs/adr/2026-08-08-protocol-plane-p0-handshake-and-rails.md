# ADR: Protocol Plane P0 handshake and EVM rails (S-D0 / S-D1)

- Nitro ruled 2026-08-08: P0 testnet is Base Sepolia, mainnet preference is Base; anvil is CI. HyperEVM is later and not home.
- Mainnet deploy, funded deployer, production RPC, audit budget and gas-sponsorship funding are Nitro Class X (§0.5). If one blocks a PR, say so and move on.
- The platform is never a guardian or recovery party (§34 guardian M-of-N stays unresolved until the S-K7 ADR, before any S-L2 code).
- Do not rebuild merged work: S-A2 AMM, S-A7 token factory, toolchain, S-A1 smart-account contracts. Check this in every Protocol PR body.
- Order: S-A12 oracle before S-A4 lending. Execution (S-I4) stays loud-refuse until Venue Vault (S-L6) and `svc-execution` exist; do not fake an OMS.
- Until S-A13 (deployment registry) exists, addresses in docs and PRs are dev-chain or labelled testnet. No UI or tracker row may imply a verified mainnet deployment. `audited` stays false without the S-J1 package and Nitro audit budget.
- Doctrine §17 sequence: P0 contracts on proven EVM rails, then own chain (P1), Rust CLOB (P2), progressive decentralisation (P3). P1 is parked: `2026-09-03-protocol-rails-until-intachain.md`.
