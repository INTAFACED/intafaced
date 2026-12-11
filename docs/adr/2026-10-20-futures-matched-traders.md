# ADR: futures match trader against trader, and settle through one clearing pot on the ledger

Custody (OWNER 226): this applies when the custodial layer is switched on, not to the launch build.

Decided on evidence by an agent under Nino's 2026-10-20 05:01 rule (decide without waiting on Phantom; Phantom may overrule) and the closing decision on #5089. This supersedes the risk ADR's owner reservation of the account that pays realised profit. `TRADE_FUTURES_PROFIT_SOURCE` still has no default, and live stays blank until the real-funds day.

Not decided here, each stays blank and refuses on live (the TEST profile may set a value labelled TEST): the liquidation fee, ADL ranking numbers, the insurance target size, the price band width.

## 1. One order book

Futures markets are markets in `svc-matching`; no second matcher, no open at mark, the house is never the default counterparty.

- A futures order outside the band around the mark is refused; blank band refuses `trade.futures_price_band_unset`.
- A reducing or closing order never has a limit beyond the bankruptcy price; only a liquidation order may go past it, by what the insurance fund covers.
- An order that opens or grows a position locks initial margin plus the adverse distance between its limit and the mark.
- The mark stays the only price for margin, liquidation triggers and payout grade.

## 2. The margin book holds positions, never balances

A row holds only a position, a mirror of a ledger pot, or an intent to post (written before the first ledger call, posted once). No row is spendable. Every check that lets money leave reads the ledger.

## 3. One clearing pot per asset

`futuresLossSink(asset)` is the clearing pot. Losses go in through `futuresRealizeLoss`; profits come out through `futuresRealizeProfit`. Insurance pays in only through the bankruptcy leg and never pays a winner directly. Fees are not in the pot.

## 4. Settling a winner

The payout bound reads the clearing pot inside the position row lock. If the pot is short, the position still closes and the profit becomes an intent row `payout_pending` (`trade.clearing_pot_short`), retried on the same key and paid once. Nothing is minted, scaled down or paid from house money (#5089 point 3). A ledger insufficient-funds answer on the profit leg becomes `payout_pending`, never an error after margin has moved. The total owed is shown beside the pot.

## 5. Liquidation

A position under maintenance is reduced by a reduce-only IOC order in the book, its limit widened only by what the insurance fund covers. What the book cannot fill is bankrupt and goes to ADL. No liquidation fee unless the owner sets one.

## 6. ADL

ADL closes the bankrupt remainder against opposite-side positions at the bankruptcy price, zero-sum, so insurance pays nothing.

- Both sides shrink under both row locks, taken in position-id order; the bankrupt side posts `futuresRealizeLoss` first.
- The candidate's profit goes through the section 4 payout bound and may be `payout_pending`; ADL never fails because a payout is short.
- Candidates: opposite side, same market, a different user, in profit, ADL disclosure acknowledged. Ranked by the owner formula (engine spec LQ-3); blank refuses `trade.adl_unconfigured`. The TEST ranking (profit percentage times leverage) is labelled TEST.
- Keys: `futures.adl:<bankruptPositionId>:<rungId>:<candidatePositionId>` with `:loss` and `:profit` legs.

## Before real funds

Variation settlement in batches (phase 2) must be built first: each open loser's unrealised loss is realised into the clearing pot, and net results are posted per account per window held as intents, with the total shown beside the pot, after its own review against Money rule 3. Positions opened at the mark are test money only and are closed out before matching turns on for a market.
