# market-reader

Reads the real market's public prices, for the beta's play-money trading (project-state decision PR #5418): the order book, the trades,
the mark and oracle price, the funding rate and the candles. It can only read.

- The real exchange's address stands in one file, `src/door.ts`. That file also holds the closed list of what may be asked. No
  option changes either.
- Nothing here can sign or place an order, and no request names an account. `tooling/ci/boundary-scan.mjs` holds this
  (rules `R-host`, `R-reader` and `R-deps`), and `src/only-reads.test.ts` follows every import to its end.
- When a price can't be trusted, `onAway` says so at once. A coin is back when its next `onBook` and its next `onPrices` have
  both arrived. An old book is never used again.
- A price that has not changed comes again every 15 seconds, so `onPrices` falls silent only when prices stop.
- `onTrades` gives only trades made while the reader was listening and the coin had a real price.
- An open chart is read from the exchange once a minute, and once an hour when its bars last an hour or more. Between two
  reads the live trades keep its newest bars right.
