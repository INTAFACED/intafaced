# ADR: S-D5 INTACORE and INTAEVM, same block; desync is halt

Decision owner: Nitro. Spec only; implement of P1 / INTAEVM stays parked. Parent: [`2026-09-18-intacore-module-map.md`](2026-09-18-intacore-module-map.md). No Cosmos EVM module, precompile ABI, `svc-chain` or Base relabel.

INTAEVM is the EVM domain secured by the same validator set as INTACORE, in the same block. A contract must not observe a fill, position or book level the INTACORE module has not included in that block. If the EVM view and the module store disagree: refuse the EVM read and halt the node. No friendlier copy, no last-good, no producing blocks on a split brain.

Pointing `RPC_URL` at Base, HyperEVM or anvil is not INTAEVM (`services/svc-protocol/src/chain/client.ts` is a guest RPC; `SovereignVenue` / AMM on Base are P0, `audited: false`). The name INTAEVM is reserved for the shared-validator domain; its chain id must not be Base's (8453 / 84532).

## Rules

- Same set signs both domains for that block; EVM at height H reads INTACORE state as committed at H; one app hash covers both domains (or a pair checked as one). Advancing one domain without the other is desync.
- An EVM call sees only what INTACORE wrote as included at H (or a committed earlier height for a historical read, which must return that height's state or refuse). Never an uncommitted match, pending proposal, Fiat `svc-matching` journal or Base logs. A fill not finalized this block is absent, not "pending".
- Query path: on mismatch, revert (`intaevm_desync` or equivalent); never substitute last-good, AMM TWAP or Fiat mid; never return empty books (vacant and unreadable differ).
- Consensus path: if a node cannot commit a consistent pair, stop committing blocks; no degraded EVM still answering RPC. Recovery is an operator procedure (Class X); no fork-choice is chosen here.
- Read mechanism (precompile or shared store) is left to Shehzad at implement time; do not invent selectors. Bridge-attested reads are rejected as the in-block read (that is a crossing, D-S-12 / S-D7). HIP-3 / HyperEVM as INTAEVM is banned until a new Nitro GO.

## Tests a chain engineer writes

1. Fill F included in block H is visible to an EVM call in H, and not to a call in H-1 (or a call in H reading H-1).
2. A match only in memory / mempool is invisible to EVM.
3. Injected book hash differing from the clob module hash for H: the call reverts and the node does not commit H+1 until recovered.
4. A test that prefers the EVM copy on hash disagreement is a failed test.
5. Config setting the INTAEVM chain id to Base without the shared-validator binary is refused as a label.

## Needs the owner / Shehzad

Read mechanism, halt recovery procedure (Class X), INTAEVM chain id, P1 GO, paid audit (`audited: true`).
