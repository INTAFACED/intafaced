# svc-trade

Listings, the order lifecycle and fees (§5.2). It does not match orders (svc-matching) and holds no balances (svc-ledger).

## The one thing that matters

svc-matching is pure only because every order it sees is already funded. This service is that condition: auth and scope, risk checks, `ledger.post(orderHold)`, submit to the engine, then settle fills with `tradeFill` and cancels with `orderHoldRelease`. The hold comes before the engine submission. Reverse them and a fill can print against money that is not there, and a printed fill cannot be un-printed.

Crash order that keeps funds safe (do not reorder): the intent row comes before the hold (a hold against an order id that exists nowhere cannot be found); a transport failure on submit is indeterminate, so the hold is kept and recovery is a cancel; a fill row is recorded before the `tradeFill` post (the reverse understates `consumed`, and the next release hands back money the fill spent); the release posts before the terminal status.

## API

Every amount on this boundary is a decimal string, in and out.

- `trade:withdraw` appears nowhere on purpose: it is an `INTERACTIVE_ONLY_SCOPE` no API key may hold, which protects a leaked bot key.
- Cancelling is not gated on the market being tradable or on any kill-switch: a control that traps funds is not a safety control.
- `listMarket()` and `setMarketStatus()` have no user route. A listing decides the tick and lot grid, and so whether a legal fill can be worth nothing.
- Dead-man switch `POST /api/v1/orders/cancel-all-after`: blank `TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC` refuses `trade.cancel_all_after_unset`; the credential must outlive the deadline; the durable row `trade.cancel_all_after` holds the caller's own claims, never a token.
- Batch cancel is per item, never atomic; scope and jurisdiction are checked before any item.
- Futures: `family` is `linear` only (`inverse` refuses `trade.inverse_family_unsupported`); blank pre-market params refuse `trade.premarket_params_unset`. Operator writes under `admin.*` need `admin:write` and a second operator's `approvalId`.
- Derivatives access (D-account-07): no risk agreement, margin terms, suitability quiz or ADL acknowledgement gates an open or a copy (owner decision 2026-10-27, until launch prep). The verification tier is the caller's own principal claim; no identity vendor is called here.
- Charts owner values (C-ops-04, LD-14): blank is `null`, nothing has a default; `staleAgeSeconds` is the owner's stale age (row d115). A data class write needs a second operator's approval; if it fails after the approval is consumed, the approval is spent and a retry needs a new one. Migration `0098_chart_owner_values.down.sql` is destructive: it drops both tables, so run it only on a database with no live values.
- Fee versions (`admin.fees.set`, two-person): an order keeps the version in force when it was placed.

### User-venue door (B1)

Off unless `TRADE_USER_VENUE_URL` is set. The ledger posts nothing for venue orders and no event is sent: the venue is the record. Owner values, never defaulted, blank refuses: `TRADE_USER_VENUE_BUILDER_ADDRESS` / `_FEE_BPS` (`builder_fee_not_published`), `TRADE_MARKET_SLIPPAGE_CAP_BPS`, `TRADE_MARKET_SPREAD_LIMIT_BPS`, `TRADE_CLOSE_SLIPPAGE_BPS` (`src/venue/close-slippage.ts` is its one home; the desk prices closes from it), `TRADE_USER_VENUE_ELIGIBILITY_LEVEL`, `TRADE_CONVERT_ACCEPT_WINDOW_MS`, `TRADE_QUANT_LIVE_HEARTBEAT_MS`. A TEST venue is refused unless the raw APP_ENV is dev or test. A new or amended order needs level `basic`; a cancel and a withdrawal stay open below it, so a held account never strands its own funds. Venue reads are by wallet address; the door does not yet bind a wallet to a user. The `algo:` and `convert:` client-id prefixes are reserved to live runs and venue convert. Cash-currency convert is not offered (no partner is set). The older `convert.*` tRPC path settles on our own book and is the custodial layer.

The owner's own freeze (J-wallet-13): on identity's `selfFreezeApplied` svc-trade revokes every agent permission it keeps for the person; nothing is restored on the lift, the person signs a new permission. Doors that make or change one refuse 423 `trade.account_frozen_self`; an unreadable freeze refuses 503 `trade.freeze_unavailable`.

Venue markets we list (J-cex-spot-16): a market shows only when two operators listed it; each write consumes identity's two-person approval. None of this cancels an order, touches an open venue order, or posts to the ledger.

### Our builder fee in the ledger (D-venue-07, J-derivatives-17)

Poster, Collect and the own-funds sweep name their recipe on svc-ledger's `postRecipe` door (`RecipePoster`), so a raw post does not compile in `src/builder-fee/`. The poster posts `builderFeeEarn` once per fill on an order our door stored and signed, keyed `builder-fee:<venueId>:<venueAccount>:<fillId>`; the two sides of one trade, each one of our accounts, post twice (OWNER 288). A builder-fee fill on any other order is recorded `not_our_order` and never posted; it never posts a customer's fill, margin or balance. A run that fails other than on one fill stops and raises `trade.builder_fee_poster_stopped`.

`admin.builderFees.recon`: the venue's own totals decide (OWNER 288 change 1e): per fee asset, the ledger's earned total at the venue (owed plus the ledger's payout transaction under each claim, never our builder account's balance, which the own-funds sweep draws down) against the venue's earned total for `TRADE_USER_VENUE_BUILDER_ADDRESS`, and owed against the venue's unclaimed figure. `matched` only when every fill and both totals match and at least one fill was compared; totals the venue cannot give read `totals_unknown`, never matched. Read only: it never posts to make the two agree. Collect posts one `builderFeeReceive` per claim to our builder address, keyed `builder-fee-payout:<venueId>:<claimId>`, and waits until the venue adapter reads the claim record (docs/adr/2026-11-10-launch-money-model.md, rule 5).

## Events

Publishes `intafaced.identity.xp.earned` (key `trade.order.xp:<orderId>`) when an order reaches a terminal state having filled at least partly. No subject of its own: `intafaced.trade.*` is not in `packages/events/src/catalog.ts`. svc-identity is the only writer of rank state (§4.1).

Consumes `intafaced.matching.order.filled` (durable `trade-fills`: `tradeFill`, then close out both orders) and `intafaced.matching.order.cancelled` (durable `trade-cancels`: release the remainder once its fills are settled). These are the recovery path: a submission settles its own fills inline, and a process that died between the engine printing a fill and settling it heals on delivery. Both handlers are idempotent twice over (`idempotent()` and business keys), because a redelivered fill that settled twice would pay a counterparty out of a hold that funded one trade.

The two durables are separate, so a cancel can arrive before its fill: while `trade.fills` holds less than the engine filled, the cancel refuses (`trade.cancel_ahead_of_fill`) and is redelivered; if the fill never settles within the delivery budget the cancel is abandoned and the hold stays with the order. A person's cancel waits the same way (#6874): a miss never releases; after `POST_IN_FLIGHT_BOUND_SECONDS` from the first miss with nothing heard, the order moves to `recovery_required` with its hold for reconcile (the scheduled reconcile does the same on its next tick, #7025).

## Ledger

| Recipe             | Accounts                                                                                                   | Idempotency key             |
| ------------------ | ---------------------------------------------------------------------------------------------------------- | --------------------------- |
| `orderHold`        | user available -> user hold                                                                                | `order.hold:<orderId>`      |
| `tradeFill`        | taker hold -> maker available + `houseFees('trade')`; maker hold -> taker available + `houseFees('trade')` | `trade.fill:<fillId>`       |
| `orderHoldRelease` | user hold -> user available                                                                                | `order.release:<orderId>:0` |

Every key is a business key: `fillId` derives from `(marketId, engineSequence)`, `orderId` from `(userId, marketId, clientOrderId)`. One release per order, ever (sequence 0). On the spot live place path a random UUID is used only when the caller omits `clientOrderId`, and a retry of that order can double-hold; send a unique `clientOrderId` per intent and reuse it on retries.

House-maker, OTC, convert and copy fee-share posts name their recipe on svc-ledger's `postRecipe` door (`RecipePoster`), so a raw post does not compile there. Convert settle: a house shortfall releases the customer's hold under `order.release:<orderId>:0`.

Token buyback (`POST /internal/buyback/ioc-buy`, svc-token only): the rewards engine's money, never a person's. The house buyback user (`HOUSE_BUYBACK_USER_UUID`) trades from engine account `house:buyback`, distinct from `house:market-maker`. A buy against a resting house market-maker ask is refused (`trade.buyback_house_maker`). Not live yet: svc-ledger has not granted svc-trade the three recipes, and svc-token does not call this door.

Rounding: buy hold `price x qty` rounds up, fill `price x qty` rounds down (a partial fill can never out-spend its hold), fee discounts round down.

Market buy: funded at `bestAsk x (1 + TRADE_MARKET_SLIPPAGE_CAP_BPS)` rounded up to the tick and sent as an IOC limit at exactly that price; blank cap refuses `trade.slippage_cap_unset`, never invent 200. `maxSlippageBps` per order only tightens.

Fee tiers: the perk table's `feeDiscountBps` is read once at placement and snapshotted onto the order; the fill path makes no network call; an unreadable table refuses the order. Known limit: `tradeFill` takes integer bps, so a small discount on a small fee rounds away (SOCKET §13; needs a `packages/ledger-client` PR). Volume tiers (`tierProgram`, J-cex-spot-10) are the owner's; rules this service cannot apply (`downgradeGraceDays`, `subAccounts`, `botsAndCopy`, `minAssets`) must be `null`. `tierProgram.benefits` is applied by nothing here. `TRADE_VIP_PROOF_KEY` blank refuses `vip.proof_key_unset`.

Seeded orders: public tape and candles exclude fills involving a seeded order (SD-3).

## Operations

- Trailing-stop mark pump, candle jobs, venue marks, futures jobs and the scheduled engine-ledger reconcile (`TRADE_RECONCILE_JOBS_ENABLED`) are OFF by default and never invent markets, candles, mids or rates; blank owner values refuse by named code. Enable candle jobs and venue marks on the one process meant to run them, not every replica.
- `TRADE_OPERATOR_SWEEP_ENABLED` is off by default. The sweep releases an order the engine no longer has only on a second sighting at least the age floor later, because a fill reaches `trade.fills` late on the bus. `admin.orders.bust` consumes the approval and then refuses `trade_bust_recipe_missing`: no recipe reverses a fill yet, so nothing moves and the approval is spent.
- Funding rate: all owner numbers (`admin.fundingParams`) are blank by default and a blank one refuses the period with `trade.funding_rate_unset`; no money moves in the computer.
- Kill-switch: `TRADE_SPOT_ENABLED=false` refuses new orders only. It follows the custody switch (OWNER 288; docs/adr/2026-11-10-launch-money-model.md): unset is on only with `LEDGER_CUSTODY_LAYER=on`, and set on with custody off refuses boot. Spot and futures (`TRADE_FUTURES_ENABLED`) are separate switches; neither halts the other; neither refuses a cancel.
- Futures orderability: off is a product state, refused `trade.futures_disabled` (CCXT `NotSupported`, 403). On, futures match on the same svc-matching book. It adds no leverage (leverage and margin defaults are owner-only, §8 item 8) and no funding (reserved to the owner, docs/adr/2026-08-05-futures-risk-and-mark-law.md; needs `TRADE_FUTURES_JOBS_ENABLED` and `TRADE_FUTURES_FUNDING_MARKET_IDS`). `TRADE_FUTURES_PROFIT_SOURCE` has no compose default (docs/adr/2026-10-20-futures-matched-traders.md). Convert and TWAP stay spot-only (`assertSpotSurface`).
- Stop and take-profit orders are refused (`trade.order_type_unsupported`): a stop buy cannot be funded honestly until a trigger-time funding callback exists in svc-matching (SOCKET §13).
- Copy: `TRADE_COPY_FEE_SHARE_LAW` is 1000 bps of our fee (D26-P0-02). Jurisdiction (D26-P0-15) is refuse-closed in every region under the accepted 2026-08-15 ADR: blank `TRADE_COPY_JURISDICTION_LAW` refuses, compose has no default, engineers must not seed region codes, and a published empty list means serve none. `deskStatus().sovereign` is a legacy name; the path is custodial and must not be described as non-custodial. `copy.killFeeShare` and `copy.unfollow` stay reachable while rates are blank.
- Founder restrictions: apply migration `0048_account_controls.sql` before enabling controls. Production needs `IDENTITY_URL` and `IDENTITY_ADMISSION_SECRET`, matching identity's `IDENTITY_TRADE_ADMISSION_SECRET`, which must differ from every other service and admission key. Own restriction refuses `trade.desk_restricted`; identity's refuses `trade.account_restricted`. Cancelling, closing and recovery stay open.
- Standing-instruction convert (`TRADE_STANDING_INSTRUCTION_ENABLED`, OFF): svc-bank only; turn it on only once svc-identity decides the `standing_instruction` authority. Services share one `INTERNAL_SERVICE_SECRET` until per-service keys land.
- `TRADE_MAX_OPEN_ORDERS` is an optional owner integer; unset compares nothing. Runbook: `docs/runbooks/trade-pretrade-limits.md`.
- Posting freeze: a refusal before the engine is 400 `posting_frozen` (nothing exists); after the engine accepted, filled or cancelled the order it is 503 `trade.settlement_pending` (read the order before resending). The mapping lives in `src/ledger-public-code.ts`. The spot close door answers `{error, message}`, outside the CCXT catalogue.
- Service keys: `S2S_AUTH_MODE`, `S2S_KEYRING`, `S2S_SIGNING_KID`, `S2S_SIGNING_KEY`; a key-signed call that fails is never retried against the shared secret. Setup and rotation: `crates/svc-ledger/CALLER-BINDING.md`.
- `TRADE_LOCAL_TEST_TAPE_RETIME=on` outside an explicit `APP_ENV` of `dev` or `test` stops startup; any value other than on or off also stops it. It changes only `trade.fills.ts`.

```bash
docker compose up -d
pnpm --filter @intafaced/svc-trade db:migrate
pnpm --filter @intafaced/svc-trade test
pnpm gate svc-trade
pnpm order-path-smoke   # fleet down: HONEST_SKIP exit 0; ORDER_PATH_SMOKE_STRICT=1 fails instead
```

Tests run the money paths against real Postgres with the ledger's in-memory reference and a stub matching engine (§15.2 forbids importing another service's source).
