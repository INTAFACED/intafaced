# svc-trade

The door to a person's own venue account, market data, bots and our builder fee; no order book, no matching, no balances.

The retired statement and dataset exports, developer portal, headlines, venue comparisons, reports, sell quotes, ADL acknowledgements and separate review API are preserved at `before-purge-2026-12-25` (project-state decision PR #5314). Order review, venue submission and ordinary history reads remain available.

## Where an order goes

Every customer order goes through the user-venue door (below) to the person's own account on an outside venue, with no hold in our ledger. We run no order book of our own (project-state decision PR #5488), so the staff's reconcile sweep and trade bust left with it (project-state decision PR #5507), and the unused options, paper-options, desk, greeks, signals, outcomes, and key-rotation doors left with it too (project-state decision PR #5314). The doors that only an own book could serve refuse with a typed error (`src/own-book-doors.ts`, and `POST /api/v1/orders` answers `trade.spot_disabled`); the tables and rows it wrote stay and are still read.

## API

Amounts are decimal strings.

- `trade:withdraw` is an `INTERACTIVE_ONLY_SCOPE` no API key may hold. Cancelling is never gated on market status or any kill-switch.
- Blank `TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC` refuses `trade.cancel_all_after_unset`. Batch cancel is per item, never atomic.
- `admin.*` writes need `admin:write` and a second operator's `approvalId`.
- Derivatives access (D-account-07): no agreement, quiz or ADL gate an open (owner decision 2026-10-27, until launch prep).
- Charts owner values (C-ops-04, LD-14): blank is `null`; `staleAgeSeconds` is the owner's (row d115).
- Fee versions (`admin.fees.set`) take two people.

- `notes.*` keeps why a person took a trade and the name of its setup, one row for each trade (`src/venue/trade-notes.ts`). One written before its trade (`next:`) waits from the moment it is saved, by this service's clock. It is a record beside the trades and no setting. A write says which note it saw, and one that was changed elsewhere meanwhile is refused, never replaced.
- `checks.*` keeps what of their own checklist somebody had ticked when they sent an order, one row for each press (`src/venue/trade-checks.ts`). It is told after the exchange took the order, holds nothing up, and is never changed.
- `venueFreeze.left` says what a freeze leaves standing (`src/venue/freeze-left.ts`): trades and coins whose stop it ended, as long as they are held and have no other one, and orders at the exchange that could still open something. An account nobody could read is named in `unread`, so an empty list is never a guess. `keeps` names the stops on a coin that go on.

### User-venue door (B1)

Off unless `TRADE_USER_VENUE_URL` is set; no ledger post, no event. Owner values, never defaulted, blank refuses: `TRADE_USER_VENUE_BUILDER_ADDRESS`/`_FEE_BPS`, `TRADE_USER_VENUE_SALE_FEE_BPS` (on a coin that is sold; blank sells none), `TRADE_USER_VENUE_WAITING_FEE_BPS` (on a perpetual order that can only wait; blank is no lower fee), `TRADE_MARKET_SLIPPAGE_CAP_BPS`, `TRADE_MARKET_SPREAD_LIMIT_BPS`, `TRADE_CLOSE_SLIPPAGE_BPS`, `TRADE_USER_VENUE_ELIGIBILITY_LEVEL`, `TRADE_CONVERT_ACCEPT_WINDOW_MS`, `TRADE_QUANT_LIVE_HEARTBEAT_MS`. Cancel and withdrawal stay open below level `basic`. `algo:`/`convert:` client-id prefixes are reserved. An agent account's limit is lowered at once; raising one needs a step-up bound to the value that stands and the new one, and a limit not set yet counts as the loosest. Self-freeze (J-wallet-13): a new permission is signed after the lift. Venue markets (J-cex-spot-16) need two operators' approvals.

A call that names a wallet (`owner`) is answered only to the person whose wallet it is, unless the venue says `publicAccounts`. One check in front of every route and tRPC call decides it (`src/venue/own-wallets.ts`), so a new one needs nothing of its own.

### Our builder fee in the ledger (D-venue-07, J-derivatives-17)

Post `builderFeeEarn` once per fill on an order our door signed; both sides of one trade post twice. Other fills are `not_our_order`, never posted. `admin.builderFees.recon` is read only and the venue's totals decide; unknown totals read `totals_unknown`. Collect posts one `builderFeeReceive` per claim (docs/adr/2026-11-10-launch-money-model.md, rule 5).

### A leader's part (`src/partner-desk/`)

Off unless `TRADE_PARTNER_DESK_URL` is set, and never on a live venue. With it, an order on a perpetual asks svc-partner-desk which desk its owner is in: the fee is the lower of ours and what the owner agreed to, and the leader's part is signed into it, so the exchange pays the leader itself and our books hold what is left. The order gives that question 400 ms. Without an answer it carries the last known part, or none.

Each such order keeps what it knew (`trade.user_venue_actions.leader_part`), and `venue.leader_parts` finishes it within seconds of the exchange's answer:

- `to_report`: the part was signed. The desk's service is told of the order, so that its statement adds up. Practice orders are not told: that service doesn't read practice.
- `to_check`: nobody could say. The desk's service is asked who was a member at that moment. Nobody: `done`. A member: `missed`, the alert `trade.leader_part_missed`, and the amount stands under "Owed to leaders of partner desks" in the console's treasury page until a person pays it.
- `report_refused` with the alert `trade.leader_part_not_reported`: the desk's service doesn't know these terms.

When the exchange refuses an order for the split itself (`trade.leader_part_refused_by_venue`), that desk's orders go out without the part for an hour, noted as `to_check`: a member can always trade and close.

An order asked for again keeps the part it was first prepared with. An amended order pays nobody at Hyperliquid, neither the leader nor us: its `modify` has no builder. Sales of coins carry no part.

## Events

Publishes the notices of a person's own venue account, wallet and bots (`packages/events/src/catalog.ts`). Consumes only the freeze and restriction events of svc-identity (`src/self-freeze-events.ts`).

## Ledger

The ledger lets this service post our own money only (project-state decision PR #5488): the builder fee (`builderFeeEarn`, `builderFeeReceive`) and our own funds (`ownFundsMove`). `TRADE_VIP_PROOF_KEY` blank refuses `vip.proof_key_unset`; `tierProgram` is the owner's, and unappliable rules must be `null`. On the sweep's schedule what the venue owes us is claimed first (`builder-fee/own-funds-claim.ts`) and brought to the side of our account from which it can be withdrawn; neither is booked there, because `venue.builder_fee_collect` books each payment from the venue's own list. Without the address's key both wait and say so (`trade.builder_signer_unset`). On the same schedule our books are held against what lies at the venue and in our wallet (`builder-fee/own-money.ts`): `TRADE_OWN_FUNDS_WALLET_RPC_URL` and `_WALLET_COIN` (`<chain id>:<0xcoin>:<decimals>`) say where the wallet is read, and `TRADE_OWN_FUNDS_PUT_IN_VENUE` and `_PUT_IN_WALLET` what we put there ourselves. What doesn't agree stands in `trade.own_money_troubles`, and the founders' bell reads it.

## Operations

- `TRADE_FUTURES_ENABLED` gates legacy market lifecycle readiness only; the venue's markets don't read it.
- `trade.markets` is the only authority on what we list, and which markets list or delist is the owner's decision. A delisting or halt stops new risk.
- A stop on a coin (`src/venue/spot-conditionals.ts`) runs on our engine, because the exchange has none: while it waits it holds nothing. When it fires it sells at most what the person still has of the coin, and first takes down their own sales that hold it. It ends by itself (`nothing_left`) when the coin was sold another way. It signs with the key of the protections permission, like an algo on a coin: the exchange gives an account three places for named agents and every device that trades takes one. Taking that permission back ends everything it signs for, and the answer about it says how much else that is (`otherUses`). An agent of its own, approved before that, stays the one for coins until it is taken back.
- A stop on a coin that its owner set or last moved more than 24 hours before they froze their account goes on in the freeze (`src/venue/stop-in-a-freeze.ts`, project-state decision PR #6089): that one sale may still be signed with the key the freeze ended, and the door asks for every step of it whether it is exactly that sale. It can be taken away in the freeze, not moved. Every other one ends with the freeze, and all of them do when we froze the account.
- Automatic top-up left the app (project-state decision PR #5732). `src/venue/auto-top-up-ended.ts` ends what was still switched on when the service starts: it signs and sends nothing, looks up what became of a transfer that was under way, and tells the person once (`intafaced.trade.venue_auto_top_up.closed`). A permission from before that signed only for top-ups is not used any more; the exchange lists it until it runs out. The three `trade.user_venue_auto_top_up*` tables stay as the record.
- An algo parent is a schedule: it never holds a balance, hold or fill. Its children are ordinary venue orders. A staff pause of TWAP refuses a new one; a paused market also holds the slices of a running one, and the schedule goes on where it stopped. An algo fee or a default participation rate is the owner's.
- `IDENTITY_ADMISSION_SECRET` must match identity's `IDENTITY_TRADE_ADMISSION_SECRET` and differ from every other key.
- Standing-instruction convert stays OFF until svc-identity decides the `standing_instruction` authority.
- Notices from a person's own accounts: the venue balance watch publishes `intafaced.trade.venue_order.filled` once per fill of their own venue order (spot or perpetual; not for fills already there at its first read), and the wallet watch publishes `intafaced.trade.wallet_arrival.confirmed` once per token transfer into the wallet that signs for their venue account. The wallet watch needs all four `TRADE_WALLET_WATCH_*` owner values (RPC URL, chain id, `ASSET:0xtoken:decimals` list, confirmations); all blank logs `trade.wallet_watch_unset` and watches nothing, some blank refuses boot. It starts at the chain head it first reads, so a transfer from before then, or while the service was down, sends no notice. It reads only; it holds no funds and posts nothing.
- A look of the balance watch is a glance first (`balanceGlance`, 4 of the venue's weight): it reads the whole balance only when a total moved, and fills and arrivals only when something other than a price did, once more 45 seconds later.
- Margin warnings (`src/venue/margin-use-watch.ts`): an account that may hold a position is read first, in a part of the venue's request limit that no other job can use (`watch` in `packages/venue-hyperliquid/src/budget.ts`). When one can't be read for 5 minutes, `workItems.list` refuses `trade.margin_use_unread`, so Home says it couldn't check Trade, and the log's `trade.margin_use_watch.minute` line becomes a warning.
- Closed-app urgent notices (`src/venue/urgent-notice-watch.ts`): watches linked accounts in the same `watch` lane for only two dangers that cannot wait while the app is closed — a trade without a protective exchange stop (missing, partial, or past liquidation) using the same past-year worst-day or 10% math as on screen, and a forced close within 10% of liquidation (rearms at 15%). Publishes `intafaced.trade.venue_urgent_notice.triggered` once per trade and danger, and for a forced close once more at 5% and at 2% (`worse`), strictly to the account's own user, and never as a push to trade. Idle accounts pay only one `positions` read per hour; open-position accounts check `positions` every 3 minutes and `openOrders` immediately on fills/size changes or every 5 to 30 minutes, the sooner the fewer accounts there are, sharing a 6-hour per-coin daily-candle cache. A loan on coins (`venue.loan`) goes the same way: the same steps, marks and pace, published as `intafaced.trade.venue_loan_near.triggered`. What the exchange then sold for it, read from the account's own moves once the loan has changed, goes out once for each sale as `intafaced.trade.venue_loan_sold.triggered`. An account with an open trade or a loan that can't be read for 15 minutes, or whose collateral has no price for so long, publishes `intafaced.trade.venue_unwatched.triggered` once until it can be read again, at most every 2 hours. Both go to the account's own person alone (project-state decision PR #6092). Who walked away from covered trades (`trade.walkAway.start`, `src/venue/walk-away.ts`, `trade.user_venue_away`) is held against how they stood then at every look, and `intafaced.trade.venue_walk_away.triggered` goes out once when a stop is gone or couldn’t close all of its trade within a minute, something opened that no stop covers whole, or the stops can lose a quarter more and at least $5. It ends with that message, or when they send something themselves.
- A person's own rules while their desk is closed (`src/venue/own-rule-watch.ts`): a daily loss limit that stops new trades is counted here too, and once it is reached, or somebody asked for no new trades until later (`coolDown.hold`), their own orders that wait to open something are cancelled with the key of the protections permission. Stops, targets, sales of coins and an order that fits into the position it goes against stay, and so does every order our door didn't place. An order that still stands, because we may not cancel it, the exchange refused five times or gave no answer for five minutes, publishes `intafaced.trade.venue_order_stays.triggered` once a day, to its own person alone. At an external venue one price list for everybody says who may have reached a limit, and those go first, inside the background share that leaves the orders' and the margin watch's alone. In practice the worker rotates through up to 4 accounts each turn, repricing the open part until the account changes or the day needs recounting. A waiting order can still fill before cancellation reaches the venue. The door checks new orders on submission.
- A key-signed call that fails is never retried against the shared secret (`crates/svc-ledger/CALLER-BINDING.md`).
