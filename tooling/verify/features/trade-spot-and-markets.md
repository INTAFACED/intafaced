# Spot Trading, Markets, Buy, Convert, and Screener

Markets overview, spot trading desk, quick buy, convert, screener, analytics, journal, and market downloads.

## Sub-features

### Beta screens in this area

- `/trade` (**Markets**) — Prices for every market
- `/trade/spot/:pair` (**Trade**) — Linked chart, book and order ticket
- `/trade/buy` (**Buy and sell**) — Buy crypto in a few steps
- `/trade/convert` (**Convert**) — Convert between available assets
- `/trade/screener` (**Screener**) (alias -> `/trade/futures?open=scanner`)
- `/trade/markets/downloads` (**Data downloads**) (alias -> `/developers?at=downloads`)
- `/trade/analytics/:pair` (**Market analytics**) — Who took liquidity in a named window, from the public trades
- `/trade/journal` (**Journal**) — Your closed futures trades from the venue, and what you made beside keeping your own rules

### Launch journeys covered

- **J-cex-spot-01**: I sign up, get verified, fund my venue account from my wallet, trade on the desk, see my result, and withdraw back to my wallet (12 steps, 12 automated — tests: `apps/customer/tests/real-app/J-cex-spot-01-hl-venue.pw.mjs`, `apps/customer/tests/real-app/J-cex-spot-01.pw.mjs`)
- **J-cex-spot-02**: I place orders safely: a retry, a lost answer or a double press never makes a second order or asks for a second signature (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-cex-spot-02.pw.mjs`)
- **J-cex-spot-03**: I place market orders and every time in force, and know what each one does before I send it (9 steps, 9 automated — tests: `apps/customer/tests/real-app/J-cex-spot-03.pw.mjs`)
- **J-cex-spot-05**: I change and cancel my open orders, one by one or all at once (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-cex-spot-05.pw.mjs`)
- **J-cex-spot-08**: I protect a position with stops, OCO and a bracket (10 steps, 10 automated — tests: `apps/customer/tests/real-app/J-cex-spot-08.pw.mjs`)
- **J-cex-spot-10**: I see what I pay, what tier I am in, and how to get cheaper (11 steps, 11 automated — tests: `apps/customer/tests/real-app/J-cex-spot-10-venue.pw.mjs`, `apps/customer/tests/real-app/J-cex-spot-10.pw.mjs`)
- **J-cex-spot-14**: I know whether a market is open, limited, closing, new, or risky before I trade it (11 steps, 11 automated — tests: `apps/customer/tests/real-app/J-cex-spot-14.pw.mjs`)
- **J-cex-spot-15**: I build a trading bot against the API (10 steps, 10 automated — tests: `apps/customer/tests/real-app/J-cex-spot-15-algo.pw.mjs`, `apps/customer/tests/real-app/J-cex-spot-15-api.pw.mjs`, `apps/customer/tests/real-app/J-cex-spot-15.pw.mjs`)
- **J-cex-spot-18**: I look up a customer's routed order, and later reconcile or bust a trade on our own book (5 steps, 5 automated — tests: `apps/customer/tests/real-app/J-cex-spot-18-custodial.pw.mjs`, `apps/customer/tests/real-app/J-cex-spot-18.pw.mjs`)

## How to get to it (user POV)

- **Markets** (`/trade`): Open **Trade** > **Markets** or navigate to `/trade`.
- **Trade** (`/trade/spot/:pair`): Open **Trade** > **Trade** or navigate to `/trade/spot/BTC-USDT`.
- **Buy and sell** (`/trade/buy`): Open **Trade** > **Buy and sell** or navigate to `/trade/buy`.
- **Convert** (`/trade/convert`): Open **Trade** > **Convert** or navigate to `/trade/convert`.
- **Screener** (`/trade/screener`): Open **Trade** > **Screener** or navigate to `/trade/screener`.
- **Data downloads** (`/trade/markets/downloads`): Open **Trade** > **Data downloads** or navigate to `/trade/markets/downloads`.
- **Market analytics** (`/trade/analytics/:pair`): Open **Trade** > **Market analytics** or navigate to `/trade/analytics/BTC-USDT`.
- **Journal** (`/trade/journal`): Open **Trade** > **Journal** or navigate to `/trade/journal`.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve
node tooling/verify/control-intafaced.mjs --checkout doctor
node tooling/verify/control-intafaced.mjs --checkout navigate "/trade"
node tooling/verify/control-intafaced.mjs --checkout snapshot
node tooling/verify/control-intafaced.mjs --checkout screenshot
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

Observed accessible locators from real-app journey tests:

- `role=button name='Cancel'`
- `role=group name='Buy or sell'`
- `role=button name='Buy'`
- `role=textbox name='Price'`
- `role=textbox name='Amount'`
- `role=button name=`Buy ${BASE`
- `role=button name='Cancel again'`
- `role=dialog name='Check before you sign'`
- `data-testid="venue-open-orders"`
- `data-testid="dk-order"`
- `data-testid="venue-bottom"`
- `data-testid="venue-outcome"`
- `role=button name='Buy BTC'`
- `role=button name='Confirm buy'`
- `role=button name='Send the same order again'`
- `role=button name=`Buy ${market.base`
- `role=textbox name='Your client order id (optional)'`
- `role=button name=`Buy ${base`

What proves it works:

- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.
- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).
- `console --errors-only` shows zero uncaught exceptions or React render crashes.
- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.

## Gotchas

- Sample concrete pair route for CDP driving: /trade/spot/BTC-USDT and /trade/analytics/BTC-USDT.
- Convert settles against house inventory on custodial stacks; with LEDGER_CUSTODY_LAYER=off, venue trading uses connected wallets.
- On mobile viewports (390x844), order ticket lives behind the Order tab button in perps/spot phone tabs.
