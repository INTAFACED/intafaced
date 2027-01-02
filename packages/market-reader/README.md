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
- **A market list that doesn't fit its names** (the exchange is adding or removing a market) is never used. Its markets go on with the quick
  prices, which come by name, and only funding, volume and open interest wait. Where a mark doesn't come by name, or after ten minutes, the
  connection starts again as for a list that stopped.
- What the exchange leaves unanswered it may have refused, for example because it still counts the connection before. It is asked for again after 10
  seconds, then after a growing wait. A chart lives from its market's trades only once the exchange has answered for them.
- `onTrades` gives only trades made while the reader was listening and the coin had a real price.
- **A chart is read from the exchange once, for everybody.** Closed bars never change, and live trades keep the newest ones
  right. When trades were missed, one read of the day's minutes puts every timeframe of that market right: the exchange's longer
  bars are exactly its shorter ones joined. `kept` holds closed bars through a restart.
- **A gap is checked once more.** The exchange's list can be minutes late and then shows the minutes of a gap as empty. Unless the list has a
  trade in each of them and in a later one, no bar from there on is kept as whole until it was read again after 15 minutes, at the next look or
  a day later. Charts kept before this was so (`doubted`) are read anew once, one every 15 seconds, those somebody looks at first.
- **All reads share one budget** of 1,200 a minute, and the reader stops well below it (`src/info.ts`). Money and the list of
  markets go first, then the chart somebody asked for last. What is left reads ahead: a year of days of every market, and every
  timeframe of the 100 most traded. A chart that has to wait says `busy` and when to ask again, and its read goes on.
- **A full hour's funding rates (`owed`) take six reads a minute at most.** They may use the room above the charts, so a busy minute never stops
  them, and no chart waits behind them.
- **The book in wide steps doesn't stand in that line.** Up to 100 of its weight a minute goes out at once, above the 1,000 that money may fill;
  what is over waits with the charts.
- **The reader of public accounts asks through this line too** (`room`) and has a share of the budget. An account that somebody waits for
  goes before the charts, because its page stands empty until all of it is there, and however many copy at once, a third of each minute stays
  with the charts.
