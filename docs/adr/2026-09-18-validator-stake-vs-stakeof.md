# ADR: validator security stake is not `token.stakeOf`

> Later: custody (OWNER 226), in part. INTAFACED holds no customer money at launch. The parts about platform-custodied tokens and ledger unstaking apply when the custodial layer is switched on.

**Status:** **Proposed (spec).** **Decision owner:** Nitro. `svc-chain` stays parked until Nitro GOs P1.

`token.stakeOf(userId)` is a fiat product gate: custodial IFC in `token.stakes`, used for access tiers, lock tiers, fee discount and the product ballot in `svc-token`. Validator security stake is an INTACORE consensus bond held in chain state. They are different numbers and must not become one silently.

- `svc-chain` must not read `stakeOf` or `accessTierFor` for admission or voting power. A later PR that does so without a successor ADR is a spec violation.
- Do not copy `ACCESS_TIERS` minimums into genesis as a min bond or `min_self_delegation`.
- Product stake does not secure the chain; do not label it so in the UI. A product ballot is not set membership.
- A later mapping needs an owner ADR naming the source of truth for security (the chain bond) and for product gates (`stakeOf`), how a move on one side is refused or mirrored (never a cache), and that `totalsByAsset` cannot prove the chain bond. Default: never.
- Do not add "validator" to the consumers listed in the `staking.ts` header.
- Unset-refuse: do not invent a slash %, min bond or schedule. Do not claim a permissionless set before the owner publishes dates; T0 operators are labelled permissioned.

## Owner decides

- Every bond, slash, downtime, jailed-until, max validators and commission bound (D-S-14, Class X).
- T0 operator set and operator geo/sanctions (Class X).
- Schedule dates (T+N, T+M).
- Whether a later ADR maps the two bags.
- P1 GO.
