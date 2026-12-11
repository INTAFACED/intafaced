# ADR: token economics (D-S-14)

Accepted 2026-08-04, owner decision. This ADR decides no economic number.

- `token_params` is the single authority for every economic parameter. A source constant is a seed, never a commitment, and must be proven to agree with the live row by test.
- No economic figure (supply, burn total, fee-to-buyback percent, APY) is published to a user until the owner has set it; otherwise say it is not set, never a zero or plausible figure. An agent that needs an economic number stops and asks.
- If the `token_params` row is missing, fail; never fall back to the source constant.
- Drift guard: a new code-vs-live disagreement, or a change to an existing one, fails the build. The existing disagreements (emission reward, supply cap, `buybackBps`, `burnSplitBps`) are pinned by a hand-written inventory; fixing drift by copying one value over the other must force a human to edit that expectation.
- Buyback: claim the window before posting the burn (as `stake` does). Windows must not overlap and bounds are half-open `[from, to)`; refuse before burning. Window length, cadence and contiguity are owner numbers. See `services/svc-token/drizzle/0002_buyback_window_claim.sql`.
- A burn funded by mint is not a buyback and is never described as one. Until the funding source is provably fee revenue, the tracker row stays `socket` and no surface reports a burn total as a buyback outcome.
- Governance: no path flips a proposal status without an executor. The tally is a report, not an outcome; surfaces must say so.
- `ACCESS_TIERS` is code, not `token_params`, so governance cannot reach it, yet it sets `PROPOSAL_MIN_STAKE`.
- Emissions: `EMISSIONS_ENABLED` is a gate, not a scheduler; safety rests on there being no cron. The mint destination is hardcoded `rewardsEngine('IFC')` though `TOKEN_ASSET_ID` is configurable.
- `token.emissions` is `done` while its live parameters are undecided seeds; re-examine.

## Owner's numbers (bring the shape, do not invent)

- Emission: initial epoch reward, supply cap, halving interval, mining-vs-governance split.
- Buyback: `buyback_bps`, `burn_split_bps`, window length, cadence and contiguity, the published fee-to-buyback percentage (2000 bps live, 5000 bps in source, "dominant share" in doctrine).
- Staking: `ACCESS_TIERS` ladder, lock multipliers, fee-discount steps, and whether the discount keys on balance (§4.3) or staked amount (code and seed).
- Governance: quorum, pass threshold, voting period, proposal bond, how each proposal kind executes.
- Whether `ACCESS_TIERS` becomes governable.
- Any published economic figure (`DIRECTION` §8 item 9).
