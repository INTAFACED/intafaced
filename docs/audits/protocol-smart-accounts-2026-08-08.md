# Smart accounts — adversarial audit package (S-A1)

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

**Status:** internal package shipped, not externally audited. This is **not** permission to set `audited:true` or close `socket.contract-audit` (external firm / Nitro budget still required). Owner `@shehzad002`; the external firm is a **Nitro budget** decision. Scope: `SmartAccount.sol`, `AccountFactory.sol`, `SessionKeyLib.sol`, `PasskeyOwner.sol` / `P256.sol`. Opened 2026-08-08.

## 1 · Threat model

| Adversary                   | Goal                                | Architectural refusal                                                                                 |
| --------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Platform / operator         | Move funds without a user signature | No admin, pause, upgrade or guardian on `SmartAccount`; EIP-1167 clone of an immutable implementation |
| Malicious bundler / relayer | Swap callData after signature       | userOpHash binds callData; session keys cannot target the account or widen scope                      |
| Session key thief           | Drain beyond grant                  | Selectors, targets, spend limit enforced; epoch panic button                                          |
| Passkey assertion reuse     | Authorise a different userOp        | `PasskeyOwner` binds WebAuthn `challenge` to the digest                                               |
| Signature malleability      | Replay alternate (r,s)              | Half-n check in SmartAccount (secp256k1) and `P256.sol`                                               |
| Missing P-256 precompile    | Silent accept                       | `P256.verify` reverts / ERC-1271 fails, never invents success                                         |

Out of scope: social recovery (`socket.social-recovery` / S-K7), paymaster funding (S-A10), bundler policy and EntryPoint differential (S-A11 / `socket.userop-differential-test`), deployment registry (S-A13).

## 2 · Findings

None; no external audit yet. When one lands: add a row, link the fixing PR or residual owner, never delete history.

## 3 · Residuals before any `audited:true`

1. External review (or explicit Nitro deferral, keeping the socket).
2. Fuzz / invariant suite (`socket.contract-toolchain`).
3. Live EntryPoint hash differential.
4. Gas snapshot of `PasskeyOwner.isValidSignature` on the ruled P0 rail (S-D1).
5. Origin/rpId on-chain binding (today enrolment-time off-chain only).

Closing: findings empty or fixed/residual-owned, reviewed bytecode artefact hash recorded, signer/firm named. `socket.contract-audit` moves only with that evidence, never with "tests pass."
