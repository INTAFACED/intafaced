# Futures Desk, Charts Workbench, Orders, Positions, and Risk

Perpetual futures desk, interactive charting workbench, open positions, orders list/detail, trading account, and risk rules.

## Sub-features

### Beta screens in this area

- `/trade/futures` (**Futures**) — Perpetual and dated contracts
- `/charts/:symbol` (**Charts**) — Linked charts for one market
- `/trade/positions` (**Positions**) — Futures positions on every connected venue, with totals, leverage, close all and sub-accounts
- `/trade/orders` (**Order history**) — Past orders by side, state and date, with each order’s fills and fees
- `/trade/orders/:id` (**Order detail**) — One order’s fills, fees and changes
- `/trade/account` (**Trading account**) (alias -> `/trade/futures?open=account`)
- `/trade/risk/rules` (**Risk rules**) — A daily loss limit on your venue account that warns you or stops new trades, and never stops an exit

### Launch journeys covered

- **J-charts-desk-01**: I open a chart for a market, switch interval and type, and read the live candles (10 steps, 10 automated — tests: `apps/customer/tests/real-app/J-charts-desk-01-venue.pw.mjs`)
- **J-charts-desk-07**: I arrange my desk: Classic or Advanced widgets, saved layouts and templates that follow me (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-charts-desk-07.pw.mjs`)
- **J-charts-desk-12**: I screen the market for what fits my rules and save the screen (5 steps, 5 automated — tests: `apps/customer/tests/real-app/J-charts-desk-12.pw.mjs`)
- **J-charts-desk-14**: I read the order flow: time and sales, depth, ladder and the DOM, and trade from the ladder (9 steps, 9 automated — tests: `apps/customer/tests/real-app/J-charts-desk-14.pw.mjs`)
- **J-charts-desk-15**: I place and move orders from the chart itself (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-charts-desk-15.pw.mjs`)
- **J-charts-desk-20**: I replay a closed trade from my journal, with its entry, stop and exit appearing as the bars reach them (4 steps, 4 automated — tests: `apps/customer/tests/real-app/J-charts-desk-20.pw.mjs`)
- **J-charts-desk-21**: My fills and margin warnings reach me on Telegram, and I check my positions and P&L there without being able to trade (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-charts-desk-21.pw.mjs`)
- **J-charts-desk-24**: I arrange the futures desk from a gallery of panels, use its ready-made layouts, and find them on another device (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-charts-desk-24.pw.mjs`)
- **J-charts-desk-25**: I trade from the futures desk's chart: every stop and target drawn, my alerts, a candle countdown, size in dollars and sounds (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-charts-desk-25.pw.mjs`)
- **J-derivatives-01**: I open my first futures position with isolated margin, watch it, and close it (11 steps, 11 automated — tests: `apps/customer/tests/real-app/J-derivatives-01-hl-orders-venue.pw.mjs`, `apps/customer/tests/real-app/J-derivatives-01-hl-venue.pw.mjs`, `apps/customer/tests/real-app/J-derivatives-01-venue.pw.mjs`)
- **J-derivatives-02**: I size a trade and check my risk before I open it (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-derivatives-02-venue.pw.mjs`)
- **J-derivatives-03**: I protect a position with take-profit, stop-loss, stops and trailing (10 steps, 10 automated — tests: `apps/customer/tests/real-app/J-derivatives-03-entry-exits.pw.mjs`, `apps/customer/tests/real-app/J-derivatives-03-hl-venue.pw.mjs`, `apps/customer/tests/real-app/J-derivatives-03.pw.mjs`)
- **J-derivatives-04**: I manage futures orders in the orders room, and learn which order controls each venue offers (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-derivatives-04-venue.pw.mjs`)
- **J-derivatives-05**: I run my positions room: mode, leverage, closed P&L, combined view and sub-accounts (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-derivatives-05.pw.mjs`)
- **J-derivatives-06**: I watch and top up the margin on an isolated position (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-derivatives-06-custodial.pw.mjs`, `apps/customer/tests/real-app/J-derivatives-06-venue.pw.mjs`)
- **J-derivatives-07**: I understand a liquidation on the venue and its aftermath: fee, insurance fund and auto-deleveraging (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-derivatives-07.pw.mjs`)
- **J-derivatives-08**: I see the funding rate and what I paid or received (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-derivatives-08.pw.mjs`)
- **J-derivatives-12**: I see my derivatives fees, VIP level, account summary and bills (5 steps, 5 automated — tests: `apps/customer/tests/real-app/J-derivatives-12.pw.mjs`)
- **J-derivatives-17**: I reconcile the builder fees the venues report against the ledger (5 steps, 5 automated — tests: `apps/customer/tests/real-app/J-derivatives-17.pw.mjs`)
- **J-derivatives-21**: I trade a gold, forex or index perpetual around the clock (5 steps, 5 automated — tests: `apps/customer/tests/real-app/J-derivatives-21.pw.mjs`)
- **J-derivatives-25**: I trade spot and perps from one trading account with cross margin (14 steps, 14 automated — tests: `apps/customer/tests/real-app/J-derivatives-25.pw.mjs`)
- **J-derivatives-26**: My spending money stays untouched when my cross account is liquidated (9 steps, 8 automated — tests: `apps/customer/tests/real-app/J-derivatives-26.pw.mjs`)
- **J-derivatives-27**: I trade a stock perpetual around the clock (10 steps, 10 automated — tests: `apps/customer/tests/real-app/J-derivatives-27.pw.mjs`)
- **J-derivatives-28**: My order goes to the best venue I can sign for (9 steps, 8 automated — tests: `apps/customer/tests/real-app/J-derivatives-28.pw.mjs`)
- **J-derivatives-29**: My venue account's mode decides whether my spot and perps money is one balance or two (11 steps, 11 automated — tests: `apps/customer/tests/real-app/J-derivatives-29.pw.mjs`)
- **J-derivatives-32**: I set and move my stop and target by dragging them on the chart, and move my stop to breakeven in one press (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-derivatives-32.pw.mjs`)
- **J-derivatives-33**: I flatten everything with one hold and hear "all clear" only when the venue confirms it (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-derivatives-33.pw.mjs`)
- **J-derivatives-34**: I size a trade from what I am willing to lose and tick my checklist before I open it (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-derivatives-34.pw.mjs`)
- **J-derivatives-35**: I set a daily loss limit that warns me or stops new trades, can't be loosened for 24 hours, and never stops an exit (10 steps, 10 automated — tests: `apps/customer/tests/real-app/J-derivatives-35.pw.mjs`)

## How to get to it (user POV)

- **Futures** (`/trade/futures`): Open **Trade** > **Futures** or navigate to `/trade/futures`.
- **Charts** (`/charts/:symbol`): Open **Trade** > **Charts** or navigate to `/charts/BTC-PERP`.
- **Positions** (`/trade/positions`): Open **Trade** > **Positions** or navigate to `/trade/positions`.
- **Order history** (`/trade/orders`): Open **Trade** > **Order history** or navigate to `/trade/orders`.
- **Order detail** (`/trade/orders/:id`): Open **Trade** > **Order detail** or navigate to `/trade/orders/sample-id`.
- **Trading account** (`/trade/account`): Open **Trade** > **Trading account** or navigate to `/trade/account`.
- **Risk rules** (`/trade/risk/rules`): Open **Trade** > **Risk rules** or navigate to `/trade/risk/rules`.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve
node tooling/verify/control-intafaced.mjs --checkout doctor
node tooling/verify/control-intafaced.mjs --checkout navigate "/trade/futures"
node tooling/verify/control-intafaced.mjs --checkout snapshot
node tooling/verify/control-intafaced.mjs --checkout screenshot
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

Observed accessible locators from real-app journey tests:

- `role=application name=`Price chart of ${symbol`
- `role=group name='Chart intervals'`
- `role=button name='1h'`
- `role=button name='Chart focus'`
- `role=combobox`
- `role=img name=`Price chart of ${SPOT`
- `role=button name='1m'`
- `role=group name='Favourite intervals'`
- `role=application name=`Price chart of ${SYMBOL`
- `role=form name='Go to date'`
- `role=button name='Panel menu'`
- `role=textbox name='Go to date'`
- `role=button name='Layouts'`
- `role=dialog name='Desk layout'`
- `role=button name='Buy BTC'`
- `role=img name=`Price chart of ${symbol`
- `role=radio name='Classic'`
- `role=radio name='Advanced'`

What proves it works:

- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.
- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).
- `console --errors-only` shows zero uncaught exceptions or React render crashes.
- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.

## Gotchas

- Sample concrete symbol route for CDP driving: /charts/BTC-PERP or /charts/BTC-USDT.
- Futures opens require open-interest limits configured (TEST_FUTURES_OI_LIMITS on local stacks); unset markets refuse cleanly.
- Verify chart canvas renders non-zero dimensions and price readouts never display NaN or undefined.
