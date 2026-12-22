# svc-campaigns

Campaigns, task steps and their rewards, seasons, limited drops and the TGE claim; not a money book, it holds no balance and names each recipe on svc-ledger's `postRecipe` door (`src/ledger-client.ts`).
Not built: reclaiming a bonus with its exact shortfall (J-campaigns-03's Later money line, OWNER 226).

## API

`ops.*` need `campaigns:ops` and a second factor; a different operator publishes or approves than created it (`campaigns.second_person_required`).
The staff calls that watch or export a campaign, make voucher code batches, preview an earning rule, show the calendar and save rules left this service (project-state decision PR #5314). They wait in git at the tag `before-purge-2026-12-22`; their tables and rows stay.

## Rules

- **OWNER 87:** whether points have value or convert to cash is open; until answered no point is stored and points procedures refuse or give nothing with `owner.decision`.
- **OWNER 288:** a USDC reward is never credited to a customer balance: the saga sets money aside (`campaignBudgetFund`) and owes it (`rewardOwe`), and the payer sends it to the connected wallet. Unlocking a locked reward is refused while `LEDGER_CUSTODY_LAYER` is off. A payment's network fee is paid by INTAFACED, never taken from the reward.
- The reward saga writes the intent first and posts with no transaction open; the reconciler (`CAMPAIGNS_RECONCILE_AFTER_SECONDS`; unset, nothing retries) reposts the same key and body so the ledger books once; only a named refusal (a first single attempt, or a recipe-input refusal) ends `failed`.
- Anything about a voucher code the caller may not claim is one generic `campaigns.voucher_invalid`. An airdrop or pool entrant whose venue equity is unread is held back, never counted as zero.
- Owner settings (limits, windows, thresholds, reward-pay wallet, `CAMPAIGNS_TGE_SCHEDULE_JSON`) are blank until the owner publishes them; blank refuses, never a default.
- A refused pot sweep is final; a reward paid to the customer's own wallet is never pulled back. Mainnet TGE claim refuses `audit.external`; nothing says audited.

## Events

Consumes `trade.fill.settled` (`fillSettled`), durable consumer `campaigns-task-fill-settled`; publishes none.

## Ledger

`rewardPay`, `sweepFeesToRewards`, `campaignBudgetFund`, `rewardOwe`; svc-ledger must list svc-campaigns for both in its caller allowlist.
