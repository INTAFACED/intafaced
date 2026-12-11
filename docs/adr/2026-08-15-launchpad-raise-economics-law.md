# ADR: Launchpad raise economics - named params, refuse until set (D26-P0-13)

> Later: custody (OWNER 226), in part. Ledger contribute/refund/settlement recipes and ledger-lock vesting apply when the custodial layer is switched on; the rest holds at launch.

Accepted 2026-08-15. Magnitudes owner: Nitro (authority store). On-chain implement: Shehzad (`launch.launchpad`). Agents babysit only.

- Raise economics are refuse-closed until Nitro publishes the params below in an authority store (env or `token_params`-class store, never a git seed, Solidity constant or UI default). Empty, whitespace or partial tables refuse the whole raise. A published `0` is explicit; empty is not zero.
- Params, all unset: `launch.raise_soft_cap`, `launch.raise_hard_cap`, `launch.raise_window_start`, `launch.raise_window_end`, `launch.min_contribution`, `launch.max_contribution`, `launch.settlement_asset`, `launch.allocation_cap_by_tier`, `launch.allocation_mode`, `launch.vest_start`, `launch.vest_cliff`, `launch.vest_duration`, `launch.vest_curve`, `launch.team_vest_set`, `launch.house_fee_bps`, `launch.fee_on_failed_raise`, `launch.refund_dust_rule`, `launch.creator_fee_bps`, `launch.mode` (presale or fair_launch), `launch.fair_curve_terms`.
- Also owner law, unset: oversubscription rule, raise success predicate, open-raise cancel, mid-raise stake re-check. Unset means refuse (new joins, success transitions, cancel), never pick pro-rata/FIFO.
- `launchpadAllocationTier` and `token.stakeOf` are eligibility identity only: never infer allocation caps from the `svc-token` `minStake` ladder, no second tier table, fail closed if stake is down. Stake gates do not imply a live raise.
- Vesting must be enforced (contract or ledger lock), never a UI countdown over spendable balance. Any value-moving fee is a named ledger recipe (doctrine 0.6); add none that encode invented bps.
- Shehzad: no constructor or init constants for fee, cap, allocation or vest (no "temporary" 5%/30 days); a contract may take owner params only if the product refuses to build calldata until the store is populated.
- Sockets (not economics): launchpad contracts, token factory address/audit, `svc-launch` shell (honest-empty only, no contribution acceptance), launch ledger recipes (after params), LP lock badges, dispute SLA (owner), public fundraising/securities/geo offer law (Class X, Nitro + counsel). Typed refuse should name the residual, e.g. `launch.raise_economics_unset`.
- Do not copy numbers or the second stake ladder from `spine-academy-launch`. Do not mark `launch.launchpad` done because a UI countdown exists.
