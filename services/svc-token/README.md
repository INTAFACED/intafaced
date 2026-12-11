# svc-token

The native economy, IFC (§4.3): emission schedule and staking ladder. It holds no balances and prices nothing; value lives in the ledger's `stake` accounts and pricing is svc-trade's.

## What is automatic, and what is a person

Read before quoting §4.3 at a user.

- `distributeRevenue` and `recordBuyback` are operator actions with no scheduled caller. The operator types `sources[].amount` and `tokensBought`. Nothing is bought, no ledger post books a buy, and `recordBuyback` refuses `token.buyback_tokens_unmoved`.
- Governance close writes `passed` / `rejected` from owner env bps; grant and listing close does not execute (`token.governance_execute_unwired`).
- IFC is a ledger asset, not a coin: no contract, no chain, no deposit or withdrawal. The burn address `house/burn` is an ordinary operator-owned account; "never moves again" is a convention, not enforced.

## API

Routes and procedures are in `src/`.

- `GET /internal/stake/:userId` is the hot path other services call to gate launchpad, OTC, lobbies and vendor slots.
- Owner values, blank by default and never defaulted in code: reward per epoch, supply cap and halving interval (owner-only in `token_params`), `TOKEN_GOVERNANCE_QUORUM_BPS`, `TOKEN_GOVERNANCE_THRESHOLD_BPS`, `TOKEN_PROPOSER_RULE`, `TOKEN_VOTE_RULE`, `TOKEN_LAUNCH_MIN_KYC_TIER` and `TOKEN_LAUNCH_RESTRICTED_REGIONS` (NO DEFAULT).
- The fee-discount ladder is the owner's door until governance executes `fee_param` proposals.
- Voting power is fixed when a proposal is created; stake moved later changes no ballot.
- Launch events move no money (`launch.allocation_unwired` past `closed`).
- Emissions: `EMISSIONS_ENABLED=false` halts minting on every path. This is the only thing between a mis-tuned curve and permanent supply inflation, and inflation cannot be un-minted. `EMISSIONS_AUTO_TICK` defaults off so a redeploy never silently opens the faucet.
- One epoch is 1 day (`EMISSIONS_EPOCH_MS`, Nitro's pick 2026-10-14). The gap is measured on the database clock under the per-asset advisory lock, from the newest `created_at` (claim time). The first epoch and a resume of a claimed, unclosed epoch are not gated. Refusal order: kill switch, closed or exhausted, time gate.
- Cron cadence trap: a cron firing exactly every 24 h is refused every other day (`429 token.epoch_too_early`), silently halving emission. Run the cron more often than the epoch (hourly is fine) and alert if the newest epoch is older than 26 h. Never set `EMISSIONS_TICK_MS` equal to the epoch length. Prefer external cron to `/internal/emissions/mint-next` so the job is pauseable.

## Events

Publishes `intafaced.token.stake.created`. `intafaced.token.buyback.completed` (`buybackExecuted`) is declared and not published, because `recordBuyback` posts nothing and emitting it would lie that tokens moved. Consumes nothing.

## Ledger

| Recipe               | Reason code               | Accounts                             |
| -------------------- | ------------------------- | ------------------------------------ |
| `stake`              | `token.stake`             | user available → user stake          |
| `unstake`            | `token.unstake`           | user stake → user available          |
| `sweepFeesToRewards` | `token.fee.swept`         | `houseFees(module)` → rewards engine |
| `rewardPay`          | `token.yield.distributed` | rewards engine → user available      |
| `burn`               | `token.burn`              | rewards engine → burn account        |
| `mintEmission`       | `token.emission`          | mint boundary → rewards engine       |

Every post goes through svc-ledger's `postRecipe`; there is no raw `post`. Summing `token.stakes` and reading the ledger's `stake` accounts must agree. `stakes.amount` never changes after insert; yield goes to `available`.

## Ordering decisions that matter

- Stake: claim `pending` → ledger post → `active`. A pending row is not yield-eligible. Delete the pending row only when the ledger confirms insufficient funds; an ambiguous failure keeps it so the same `stakeId` resumes.
- Unstake: claim `unstaking` under row lock, then post, then close. The ledger post is never held inside the Postgres lock.
- Yield: one ledger transaction per recipient keyed on `(window, user)`. Claim `(window_id, total)` before the fee sweep and write the plan once into `token.yield_payouts`: a window pays the stakers it had, not the stakers it has. A re-run with a different total refuses `token.yield_window_mismatch`. An empty pool is still a settled window (`token.yield_windows`).
- Buyback: claim the revenue window `pending` before the burn posts (exclusion constraint, migration 0002).

## Database constraints

`emission_epochs_within_schedule_ck` bounds one epoch only, not the supply ceiling; that is the emitted-total check in `mintEpoch`.

## Running it

```bash
docker compose up -d
pnpm --filter @intafaced/svc-token db:migrate
pnpm --filter @intafaced/svc-token test
```

## Service keys

Ledger calls and inbound doors sign and name callers by service key when `S2S_AUTH_MODE` and the signing pair (and `S2S_KEYRING` inbound) are set; unset, the shared secret works as before. A key-signed call that fails is never retried against the shared secret. Setup and rotation: `crates/svc-ledger/CALLER-BINDING.md`.
