# ADR: validator security stake is not `token.stakeOf`

> Later: custody (OWNER 226), in part. Parts about platform-custodied tokens and ledger unstaking apply when the custodial layer is switched on.

**Status:** Proposed (spec). **Decision owner:** Nitro. `svc-chain` stays parked until Nitro GOs P1.

`token.stakeOf(userId)` (fiat product gate) and validator security stake (chain bond) are different numbers and must not become one silently.

- `svc-chain` must not read `stakeOf` or `accessTierFor` for admission or voting power; no `ACCESS_TIERS` minimums in genesis; product stake is not labelled as securing the chain. Governance ballot weight (`stakeOf`) is a product ballot, not validator admission.
- A mapping needs an owner ADR naming the source of truth for each side and how a move is refused or mirrored (never a cache). Default: never. Do not add "validator" to the `staking.ts` consumers.
- Invent no slash %, min bond or schedule; T0 operators are labelled permissioned until the owner publishes dates.

Owner decides: every bond, slash, downtime, jailed-until, max validators and commission bound (D-S-14, Class X); T0 operator set and geo/sanctions (Class X); schedule dates; any later mapping ADR; P1 GO.
