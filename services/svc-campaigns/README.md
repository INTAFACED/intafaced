# svc-campaigns

Campaigns, task steps and their rewards, seasons, limited drops and the TGE claim. **Not** a money book: it holds no balance. A task reward is paid by svc-ledger's `rewardPay` recipe, and the pot is funded by `sweepFeesToRewards` from earned trade fees (through `@intafaced/ledger-client`); this service keeps only the intent, its answer and the redemption log. It never builds a post: it names each recipe and its inputs on svc-ledger's `postRecipe` door (`src/ledger-client.ts`), and the ledger builds the post.

Not built: reclaiming a bonus with its exact shortfall (J-campaigns-03's Later money line, OWNER 226).

## API

Procedures are in `src/routes/<feature>.ts`, composed by `src/router.ts`. `ops.*` need `campaigns:ops` and a second factor. One operator creates, requests or drafts; a different one publishes or approves (`campaigns.second_person_required`, also a CHECK).

## Rules

- **Owner question, points (OWNER 87).** Whether INTAFACED runs a points programme whose points have value or convert to cash is open. Until answered no point is stored: `points.programme` returns a blank layout, `points.convert`, `points.redeem`, a `points` campaign and a points earning rule refuse or give nothing with `owner.decision`.
- **Launch money model (OWNER 288).** A USDC reward is never credited to a customer balance: the saga sets money aside (`campaignBudgetFund`) and owes it (`rewardOwe`), and the payer sends it to the customer's connected wallet. Every other asset keeps the custodial recipes. Unlocking a locked reward credits a balance, so it is refused while `LEDGER_CUSTODY_LAYER` is off.
- **Owner settings.** Limits, windows, ceilings, thresholds, the reward-pay wallet and interval, and `CAMPAIGNS_TGE_SCHEDULE_JSON` (`{"claimOpensAt":"<ISO>"}`) are blank until the owner publishes them. Blank refuses with a named code, never a default. Rewards pay only on the LOCAL TEST chain today.
- **Reward saga.** The intent is written first, then posted with no transaction open, then the answer recorded. The reconciler re-posts the same key and body, so the ledger books once. A payment is written before it is sent and looked up on chain after a send with no answer, so it is never sent twice; one not found is never given up.
- **Pot funding.** A refused sweep is final.
- **Risk review.** A reward paid to the customer's own wallet is never pulled back.
- **TGE claim.** Mainnet refuses `audit.external`. The testnet path is labelled Testnet. Nothing here says audited.

## Events

Publishes none. Consumes `trade.fill.settled` (`fillSettled`) with the durable consumer `campaigns-task-fill-settled`, idempotent by fill id.

## Ledger

`rewardPay`, `sweepFeesToRewards`, and for a USDC reward `campaignBudgetFund` and `rewardOwe`, through `@intafaced/ledger-client`, signed as svc-campaigns with a module token. svc-ledger must list svc-campaigns for both recipes in its caller allowlist. It reads only its own keys back.
