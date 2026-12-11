# svc-campaigns

Campaigns, task steps and their rewards, seasons, limited drops and the TGE claim; not a money book, it holds no balance and names each recipe on svc-ledger's `postRecipe` door (`src/ledger-client.ts`).
Not built: reclaiming a bonus with its exact shortfall (J-campaigns-03's Later money line, OWNER 226).

## API

`ops.*` need `campaigns:ops` and a second factor; a different operator publishes or approves than created it (`campaigns.second_person_required`).

## Rules

- **OWNER 87:** whether points have value or convert to cash is open; until answered no point is stored and points procedures refuse or give nothing with `owner.decision`.
- **OWNER 288:** a USDC reward is never credited to a customer balance: the saga sets money aside (`campaignBudgetFund`) and owes it (`rewardOwe`), and the payer sends it to the connected wallet. Unlocking a locked reward is refused while `LEDGER_CUSTODY_LAYER` is off.
- Owner settings (limits, windows, thresholds, reward-pay wallet, `CAMPAIGNS_TGE_SCHEDULE_JSON`) are blank until the owner publishes them; blank refuses, never a default.
- A refused pot sweep is final; a reward paid to the customer's own wallet is never pulled back. Mainnet TGE claim refuses `audit.external`; nothing says audited.

## Events

Consumes `trade.fill.settled` (`fillSettled`), durable consumer `campaigns-task-fill-settled`; publishes none.

## Ledger

`rewardPay`, `sweepFeesToRewards`, `campaignBudgetFund`, `rewardOwe`; svc-ledger must list svc-campaigns for both in its caller allowlist.
