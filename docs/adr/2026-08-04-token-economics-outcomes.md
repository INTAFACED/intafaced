# ADR: token economics (D-S-14)

Accepted 2026-08-04, owner decision. Decides no economic number.

- `token_params` is the single authority; source constants are seeds, proven to agree by test. A missing row fails; never fall back to the constant. New or changed code-vs-live drift fails the build; the existing ones (emission reward, supply cap, `buybackBps`, `burnSplitBps`) are pinned by a hand-written inventory.
- No economic figure is published until the owner sets it; say it is not set. An agent needing one stops and asks.
- Buyback: claim the window before the burn, half-open `[from, to)`, no overlap (`services/svc-token/drizzle/0002_buyback_window_claim.sql`). A burn funded by mint is not a buyback; the tracker row stays `socket` until funding is provably fee revenue.
- Governance: no path flips a proposal status without an executor; the tally is a report. `ACCESS_TIERS` is code, outside governance, yet sets `PROPOSAL_MIN_STAKE`. `EMISSIONS_ENABLED` is a gate, not a scheduler. A `grant` proposal moves value: it needs a ledger recipe and is a `DIRECTION` §3 carve-out.
- Owner's numbers: emission reward, cap, halving, split; `buyback_bps`, `burn_split_bps`, window length and cadence, published fee-to-buyback percent (2000 live, 5000 source); `ACCESS_TIERS`, lock multipliers, discount steps and basis (balance vs staked); quorum, threshold, voting period, bond; whether `ACCESS_TIERS` becomes governable (`DIRECTION` §8 item 9).
