# ADR: Protocol Plane P0 handshake and EVM rails (S-D0 / S-D1)

- Nitro ruled 2026-08-08: P0 testnet Base Sepolia, mainnet preference Base, anvil is CI; HyperEVM later.
- Mainnet deploy, funded deployer, production RPC, audit budget and gas-sponsorship funding are Nitro Class X (§0.5).
- Platform is never a guardian (§34). Do not rebuild merged S-A2, S-A7, S-A1; S-A12 before S-A4; execution (S-I4) loud-refuses until S-L6 and `svc-execution`.
- No row implies a verified mainnet deployment; `audited` stays false without S-J1 and Nitro audit budget. P1 parked: `2026-09-03-protocol-rails-until-intachain.md`.
