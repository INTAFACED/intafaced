# svc-token

The native economy, IFC (§4.3): emission schedule and staking ladder; no balances, no pricing.

## What is automatic, and what is a person

- `distributeRevenue` and `recordBuyback` are operator actions with no scheduled caller; nothing is bought and `recordBuyback` refuses `token.buyback_tokens_unmoved`.
- A burn funded by a mint is not a buyback. No economic figure is published until the owner sets it.
- Governance close writes `passed`/`rejected` from owner env bps; grant and listing close does not execute (`token.governance_execute_unwired`).
- IFC is a ledger asset, not a coin; `house/burn` is an ordinary operator account.

## API

- Owner values, blank and never defaulted: reward per epoch, supply cap, halving interval (owner-only in `token_params`), `TOKEN_GOVERNANCE_QUORUM_BPS`, `TOKEN_GOVERNANCE_THRESHOLD_BPS`, `TOKEN_PROPOSER_RULE`, `TOKEN_VOTE_RULE`, `TOKEN_LAUNCH_MIN_KYC_TIER`, `TOKEN_LAUNCH_RESTRICTED_REGIONS`. The fee-discount ladder is the owner's door until governance executes `fee_param` proposals.
- `EMISSIONS_ENABLED=false` halts minting on every path; inflation cannot be un-minted. `EMISSIONS_AUTO_TICK` defaults off.
- One epoch is 1 day (Nitro's pick 2026-10-14), gated on the database clock. A cron firing exactly every 24 h is refused every other day (`429 token.epoch_too_early`): run it hourly, alert if the newest epoch is older than 26 h, never set `EMISSIONS_TICK_MS` equal to the epoch.

## Events

Publishes `intafaced.token.stake.created`. `intafaced.token.buyback.completed` is declared and not published, because `recordBuyback` posts nothing. Consumes nothing.

## Ledger

Recipes: `stake`, `unstake`, `sweepFeesToRewards`, `rewardPay`, `burn`, `mintEmission` (see `src/`), all via svc-ledger's `postRecipe`. `stakes.amount` never changes after insert; yield goes to `available`.

## Ordering decisions that matter

- Stake: claim `pending` before the ledger post; delete the pending row only when the ledger confirms insufficient funds. Unstake: claim `unstaking` under row lock, post outside it.
- Yield: claim `(window_id, total)` before the fee sweep and write the plan once: a window pays the stakers it had. A different total refuses `token.yield_window_mismatch`. One ledger transaction per recipient keyed `(window, user)` makes a crash resumable; an empty pool still claims its window, so a late staker cannot reuse the id.
- Buyback: claim the revenue window `pending` before the burn posts.

## Database constraints

`emission_epochs_within_schedule_ck` bounds one epoch, not the supply ceiling (the check in `mintEpoch`).

## Service keys

A key-signed call that fails is never retried against the shared secret (`crates/svc-ledger/CALLER-BINDING.md`).
