# ADR: Launchpad raise economics - named params, refuse until set (D26-P0-13)

Later custody (OWNER 226), in part: ledger contribute/refund/settlement recipes and ledger-lock vesting over user balances apply when the custodial layer is on; the rest holds at launch. Accepted 2026-08-15. Magnitudes owner: Nitro (authority store). On-chain: Shehzad (`launch.launchpad`).

- Raise economics are refuse-closed until Nitro publishes the `launch.*` params (caps, window, contribution limits, settlement asset, tier allocation, vesting, fees, mode) in an authority store, never a git seed, Solidity constant or UI default. Partial tables refuse; a published `0` is explicit, empty is not zero.
- Also owner law, unset: oversubscription rule, success predicate, cancel, mid-raise stake re-check; unset refuses, never pick pro-rata/FIFO. Never infer allocation caps from the `svc-token` `minStake` ladder.
- Vesting is enforced by contract or ledger lock, never a UI countdown. Shehzad: no constructor constants for fee, cap, allocation or vest. Typed refuse `launch.raise_economics_unset`.
- The `svc-launch` shell is honest-empty only, with no contribution acceptance. Launch ledger recipes come after the params are set. Any value-moving fee is a named ledger recipe; add none that encode invented bps. `launch.house_fee_bps` is unset, so an empty value refuses the whole raise and is not zero.
- Public fundraising/securities/geo law is Class X (Nitro + counsel); dispute SLA is owner. Do not copy numbers from `spine-academy-launch`.
