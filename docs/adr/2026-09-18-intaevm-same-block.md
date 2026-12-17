# ADR: S-D5 INTACORE and INTAEVM, same block; desync is halt

Decision owner: Nitro. Spec only; implementation stays parked. Parent: [`2026-09-18-intacore-module-map.md`](2026-09-18-intacore-module-map.md).

INTAEVM is secured by the same validator set as INTACORE in the same block. An EVM call at height H sees only what INTACORE committed at H (or an earlier committed height); never an uncommitted match, Fiat journal or Base logs. If the EVM view and the module store disagree, the query reverts (`intaevm_desync` or equivalent) and the node stops committing blocks; never last-good, AMM TWAP, Fiat mid or empty books. Recovery is an operator procedure (Class X). One block app hash covers both domains; advancing one without the other is desync. A halted node serves no degraded RPC. An unfinalized fill reads as absent, not pending.

`RPC_URL` pointing at Base, HyperEVM or anvil is not INTAEVM; its chain id must not be Base's (8453 / 84532). The read mechanism is left to Shehzad; bridge-attested reads are rejected (D-S-12 / S-D7). HIP-3 / HyperEVM as INTAEVM is banned until a new Nitro GO.

Tests: a fill in block H is visible in H and not H-1; a mempool-only match is invisible; a differing book hash reverts the call and halts H+1; preferring the EVM copy on disagreement fails; INTAEVM chain id set to Base is refused.

Needs the owner / Shehzad: read mechanism, halt recovery (Class X), INTAEVM chain id, P1 GO, paid audit.
