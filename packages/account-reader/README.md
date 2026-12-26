# account-reader

Reads any public account at the real exchange in the visitor's own browser: open positions, waiting orders and stops, with the prices,
candles and order books they need. It is for the page where somebody pastes an address and sees their own trades before they have an
account with us. It can only read.

- The real exchange's address stands in one file, `src/door.ts`. That file also holds the closed list of what may be asked. No option
  changes either. Nothing here can sign or place an order. `tooling/ci/boundary-scan.mjs` holds this (rules `R-host`, `R-reader` and
  `R-deps`), and `src/only-reads.test.ts` follows every import to its end.
- **Only that page may load it,** and one file of the Raycast extension (`apps/raycast/src/look.ts`), which looks once at the address its
  person pasted. The page's own connection rule lets it reach the exchange and none of our servers, so the address somebody
  pastes never gets to us. The app that can sign stays unable to reach the exchange.
- What can't be read is `null` or away, never zero and never the last value. An order whose kind we don't know is `unknown`: it counts
  neither as a stop nor as harmless.
- When the line is lost, `onAway` says so at once. `onAccount` comes back only after positions and orders have both arrived again. After a
  trade it is the same: the orders from before may protect nothing that is open now.
- It spends at most 1,000 of the 1,200 points a minute that the exchange allows one internet address, because a home or an office shares one.
