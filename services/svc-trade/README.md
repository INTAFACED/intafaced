# svc-trade

Listings, the order lifecycle and fees; no matching, no balances.

## Where an order goes

At launch every customer order goes through the user-venue door (below) to the person's own account on an outside venue, with no hold in our ledger. The rest of this section, the matching events and the hold recipes are for our own book, which runs only with `LEDGER_CUSTODY_LAYER=on`.

Every order reaching svc-matching must already be funded: the `orderHold` recipe is posted before engine submission. Crash order, do not reorder: intent row before the hold; a submit transport failure keeps the hold and recovery is a cancel; fill row before the `tradeFill` post; release posts before the terminal status.

## API

Amounts are decimal strings.

- `trade:withdraw` is an `INTERACTIVE_ONLY_SCOPE` no API key may hold. Cancelling is never gated on market status or any kill-switch. `listMarket()`/`setMarketStatus()` have no user route.
- Blank `TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC` refuses `trade.cancel_all_after_unset`. Batch cancel is per item, never atomic.
- Futures: `linear` only; `admin.*` writes need `admin:write` and a second operator's `approvalId`.
- Derivatives access (D-account-07): no agreement, quiz or ADL gate an open or copy (owner decision 2026-10-27, until launch prep).
- Charts owner values (C-ops-04, LD-14): blank is `null`; `staleAgeSeconds` is the owner's (row d115).
- Fee versions (`admin.fees.set`, two-person): an order keeps the version in force when placed.

### User-venue door (B1)

Off unless `TRADE_USER_VENUE_URL` is set; no ledger post, no event. Owner values, never defaulted, blank refuses: `TRADE_USER_VENUE_BUILDER_ADDRESS`/`_FEE_BPS`, `TRADE_MARKET_SLIPPAGE_CAP_BPS`, `TRADE_MARKET_SPREAD_LIMIT_BPS`, `TRADE_CLOSE_SLIPPAGE_BPS`, `TRADE_USER_VENUE_ELIGIBILITY_LEVEL`, `TRADE_CONVERT_ACCEPT_WINDOW_MS`, `TRADE_QUANT_LIVE_HEARTBEAT_MS`. Cancel and withdrawal stay open below level `basic`. `algo:`/`convert:` client-id prefixes are reserved. An agent account's limit is lowered at once; raising one needs a step-up bound to the value that stands and the new one, and a limit not set yet counts as the loosest. Self-freeze (J-wallet-13): a new permission is signed after the lift. Venue markets (J-cex-spot-16) need two operators' approvals.

### Our builder fee in the ledger (D-venue-07, J-derivatives-17)

Post `builderFeeEarn` once per fill on an order our door signed; both sides of one trade post twice (OWNER 288). Other fills are `not_our_order`, never posted. `admin.builderFees.recon` is read only and the venue's totals decide (OWNER 288 change 1e); unknown totals read `totals_unknown`. Collect posts one `builderFeeReceive` per claim (docs/adr/2026-11-10-launch-money-model.md, rule 5).

## Events

Publishes `intafaced.identity.xp.earned`. Consumes `intafaced.matching.order.filled` (`trade-fills`) and `intafaced.matching.order.cancelled` (`trade-cancels`), both idempotent. A cancel arriving before its fill refuses `trade.cancel_ahead_of_fill` and is redelivered, and if the fill never settles the cancel is abandoned with the hold kept, never released while a fill is owed; after `POST_IN_FLIGHT_BOUND_SECONDS` a person's cancel moves the order to `recovery_required` with its hold.

## Ledger

The ledger lets this service post our own money only: `builderFeeEarn`, `builderFeeReceive`, `ownFundsMove`, `feeShareBudgetFund` and `feeShareOwe`. The recipes of our own book, below, have lost their rights there and are refused as `ledger.caller_forbidden`; their code leaves the service next (project-state decision PR #5488).

Recipes `orderHold`, `tradeFill`, `orderHoldRelease`, keyed `order.hold:<orderId>`, `trade.fill:<fillId>`, `order.release:<orderId>:0`. Reuse one `clientOrderId` per intent on retries, or a retry can double-hold. Buy hold rounds up, fills and fee discounts round down. Market buy: blank cap refuses `trade.slippage_cap_unset`, never invent 200. Fee discount is snapshotted at placement and refused if the perk table is unreadable; the fill path never calls identity, so a fill settles while it is down; `tierProgram` is the owner's, and unappliable rules must be `null`. `TRADE_VIP_PROOF_KEY` blank refuses `vip.proof_key_unset`.

## Operations

- Reconcile, candle, mark pump and futures jobs and `TRADE_OPERATOR_SWEEP_ENABLED` are OFF by default; enable on one process. `admin.orders.bust` spends its approval then refuses `trade_bust_recipe_missing`.
- A market without a row in `trade.funding_params` refuses `trade.funding_rate_unset`.
- `TRADE_SPOT_ENABLED=false` refuses new orders only; unset is on only with `LEDGER_CUSTODY_LAYER=on` (OWNER 288). Futures (`TRADE_FUTURES_ENABLED`) is separate; leverage and margin defaults are owner-only; funding is the owner's (docs/adr/2026-08-05-futures-risk-and-mark-law.md); `TRADE_FUTURES_PROFIT_SOURCE` has no default (docs/adr/2026-10-20-futures-matched-traders.md).
- `trade.markets` is the only authority on what we list, and which markets list or delist is the owner's decision. A delisting or halt stops new risk; it never confiscates a hold.
- An algo parent is a schedule: it never holds a balance, hold or fill. Its children are ordinary orders. An algo fee or a default participation rate is the owner's.
- On our own book, stop and take-profit orders refuse `trade.order_type_unsupported`.
- Copy: `TRADE_COPY_FEE_SHARE_LAW` is 1000 bps (D26-P0-02); blank `TRADE_COPY_JURISDICTION_LAW` refuses, never seed region codes (D26-P0-15). The list comes from the owner and counsel; never infer one from KYC tier, IP, `INTAFACED_SANCTIONS_REGIONS` or the jurisdiction matrix.
- `IDENTITY_ADMISSION_SECRET` must match identity's `IDENTITY_TRADE_ADMISSION_SECRET` and differ from every other key.
- Standing-instruction convert stays OFF until svc-identity decides the `standing_instruction` authority.
- Notices from a person's own accounts: the venue balance watch publishes `intafaced.trade.venue_order.filled` once per fill of their own venue order (spot or perpetual; not for fills already there at its first read), and the wallet watch publishes `intafaced.trade.wallet_arrival.confirmed` once per token transfer into the wallet that signs for their venue account. The wallet watch needs all four `TRADE_WALLET_WATCH_*` owner values (RPC URL, chain id, `ASSET:0xtoken:decimals` list, confirmations); all blank logs `trade.wallet_watch_unset` and watches nothing, some blank refuses boot. It starts at the chain head it first reads, so a transfer from before then, or while the service was down, sends no notice. It reads only; it holds no funds and posts nothing.
- Posting freeze: 400 `posting_frozen` before the engine, 503 `trade.settlement_pending` after (read the order before resending).
- A parked position or margin drift after a liquidation on our own book: [the runbook](../../docs/runbooks/liquidation-rung-ops.md).
- `TRADE_LOCAL_TEST_TAPE_RETIME=on` outside `APP_ENV` `dev`/`test` stops startup.
- A key-signed call that fails is never retried against the shared secret (`crates/svc-ledger/CALLER-BINDING.md`).

### Pre-trade limits

`TRADE_MAX_ORDER`, `TRADE_MAX_POSITION` and `TRADE_MAX_LOSS` are the owner's. Never invent one to get trading back, and never raise one to unblock one user: they are firm-wide.

- Many users hit `trade.max_*_unset`: one of the three is blank, decimal or mistyped; publish the owner's value and restart svc-trade.
- Units are whole QUOTE-asset integers; check units before suspecting the limit. Retries and recoveries of an already-admitted order, open or bound convert quote are never newly refused, so a lowered limit cannot strand a hold.
- Realised loss is not counted: svc-trade stores no realised PnL, and the owner has named no window for one. `TRADE_MAX_POSITION` covers futures opens only; positions are not netted, so gross exposure can reach about 3x the cap.
- OTC / RFQ is not gated: owner decision, OTC exists for size above the exchange caps. A spot SELL counts against `TRADE_MAX_ORDER` unless flagged reduce-only; a user over the cap exits by splitting the sale. Whether spot sells should be exempt is the owner's call.
