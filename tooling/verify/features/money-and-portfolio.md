# Money, Portfolio Activity, Asset Balances, PnL, and Bank Rooms

Money overview, activity ledger, per-asset balance & coin pages, Move money sheet, PnL, and bank spaces/cards/ramps.

## Sub-features

### Beta screens in this area

- `/money` (**Money**) — Holdings and available funds
- `/money/activity` (**Activity**) — Trades, orders and transfers
- `/money/activity/:id` (**Activity**) — Transaction details
- `/money/balance/:asset` (**Activity**) — Activity details
- `/money/move` (**Move money**) — Deposit, withdraw, send or pay yourself
- `/money/pnl` (**Profit and loss**) — What your trades have made or lost
- `/coin/:asset` (**Coin**) — Asset details and actions
- `/account/investing` (**Account overview**) (alias -> `/money?at=trading`)
- `/uc/assets` (**Supported assets**) (alias -> `/money/move?at=assets`)
- `/bank/spaces` (**Spaces**) — Organise funds for your goals
- `/bank/cards` (**Cards**) — Card issuer availability and controls
- `/bank/ramps/new` (**Add money**) — Pay in by bank transfer, bank or card

### Launch journeys covered

- **J-bank-31**: I pay myself from my trading (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-bank-31.pw.mjs`)
- **J-portfolio-01**: After I trade, I see what I hold, what is locked and what it is worth (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-portfolio-01-venue.pw.mjs`)
- **J-portfolio-02**: I see what my trades made or lost (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-portfolio-02-venue.pw.mjs`)
- **J-portfolio-03**: I find any movement of my money, open its detail, and annotate it (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-portfolio-03-custodial.pw.mjs`, `apps/customer/tests/real-app/J-portfolio-03-venue.pw.mjs`)
- **J-portfolio-18**: My closed futures trades fill my journal by themselves, with how far each went against and for me and the R I planned and got (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-portfolio-18.pw.mjs`)
- **J-portfolio-19**: I see what my trading made beside what it would have made had I kept my own rules (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-portfolio-19.pw.mjs`)

## How to get to it (user POV)

- **Money** (`/money`): Open **Money** > **Money** or navigate to `/money`.
- **Activity** (`/money/activity`): Open **Money** > **Activity** or navigate to `/money/activity`.
- **Activity** (`/money/activity/:id`): Open **Money** > **Activity** or navigate to `/money/activity/sample-id`.
- **Activity** (`/money/balance/:asset`): Open **Money** > **Activity** or navigate to `/money/balance/BTC`.
- **Move money** (`/money/move`): Open **Money** > **Move money** or navigate to `/money/move`.
- **Profit and loss** (`/money/pnl`): Open **Money** > **Profit and loss** or navigate to `/money/pnl`.
- **Coin** (`/coin/:asset`): Open **Home** > **Coin** or navigate to `/coin/BTC`.
- **Account overview** (`/account/investing`): Navigate directly to `/account/investing`.
- **Supported assets** (`/uc/assets`): Open **Money** > **Supported assets** or navigate to `/uc/assets`.
- **Spaces** (`/bank/spaces`): Navigate directly to `/bank/spaces`.
- **Cards** (`/bank/cards`): Navigate directly to `/bank/cards`.
- **Add money** (`/bank/ramps/new`): Navigate directly to `/bank/ramps/new`.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve
node tooling/verify/control-intafaced.mjs --checkout doctor
node tooling/verify/control-intafaced.mjs --checkout navigate "/money"
node tooling/verify/control-intafaced.mjs --checkout snapshot
node tooling/verify/control-intafaced.mjs --checkout screenshot
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

Observed accessible locators from real-app journey tests:

- `role=button name=/^sign in$/i`
- `role=button name='Show balances'`
- `role=button name='Continue'`
- `role=button name='Confirm'`
- `role=heading name='Spendable now'`
- `role=heading name='Locked in trades'`
- `role=textbox`
- `role=button name='Close 100%'`
- `role=button name='Confirm close'`
- `role=button name='Pay yourself 300.00'`
- `role=button name='Cancel'`
- `role=button name=/^Pay yourself /`
- `role=link name=/^Open the desk/`
- `role=link name='All activity'`
- `role=button`
- `role=dialog name='Move money'`
- `role=tab`
- `role=button name='Close'`

What proves it works:

- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.
- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).
- `console --errors-only` shows zero uncaught exceptions or React render crashes.
- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.

## Gotchas

- Sample concrete asset routes for CDP driving: /coin/BTC and /money/balance/USDC.
- All monetary amounts on the wire are decimal strings; verify zero floating-point rounding artifacts in rendered balances.
- /account/investing and /money/move are beta-shown screens reachable directly by URL.
