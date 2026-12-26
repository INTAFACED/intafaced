# What is counted, written down before the run (26 December 2026)

## The sums (enough to write a second calculation from nothing else)

Input: Hyperliquid's public `userFillsByTime`, `userFunding`, `fundingHistory`, `candleSnapshot`. All decimal, 18 places kept, halves away from zero, shown to the cent.

1. **Fills:** perps only (no coin starting with `@` or containing `/`), each once. In time order; several in one millisecond in the order in which each one's `startPosition` equals what the one before left. If a fill's `startPosition` isn't what the fill before it on that coin left, there is a hole.
2. **Trade:** one coin from flat (startPosition 0) to flat. A fill that crosses zero ends one trade and starts the next at the same price; its fee is split by size. A trade that was open before the record starts, has a hole, or whose own sum differs from the exchange's booked `closedPnl` by more than $1 + 0.05% of the value traded, is "not whole" and is never replayed. It still counts as a closed trade: its result is the exchange's `closedPnl` − fees + funding of the part we see (including the hours before the first fill, at that fill's `startPosition`, if it is the coin's first fill in the record). If a hole is followed by a fill that starts from 0, the old trade counts as closed at the time of that fill, the first moment at which we know it.
3. **Result of a whole trade:** sold − bought − fees + funding.
4. **Funding:** paid at each full hour to the size held then (a fill in that same millisecond counts). A row with `nSamples` is a whole UTC day in one sum, stamped at its start: shared over the hours of that day in which this account held that coin, in proportion to size × that hour's rate from `fundingHistory` (to size alone if a rate is missing, or the rates cancel out so far that the total is under a quarter of the parts); the last hour takes the rounding.
5. **Out now, at a moment:** sold − bought so far − fees so far + funding so far + held × price − the fee for selling it. The fee is held × price × the rate the exchange last took from this account for a market order on this coin before the trade opened, else on any coin in the last 90 days, else 0.045%; rounded to six places.
6. **Moments:** every fill inside the trade (after it, at its price; fills in one millisecond are one moment, at the last price), and the close of every candle that ended inside the trade. Candles: the finest of 1m, 5m, 15m, 30m, 1h, 2h that the exchange still has for the trade's start, at most 1,500 of them.
7. **The line speaks** once per trade: at the first moment at which something is held, at least 8 trades of the account have closed before it, one of them at a loss, and "out now" is a bigger loss than any trade that closed before that moment. Nothing later is looked at.

## The number

- **Accounts:** chosen by REPLAY's own way of finding people and its own filter against bots and vaults (`fetch-shard.mjs`, `classifier.mjs`, unchanged), and with at least one whole closed trade in the last 365 days.
- **The night:** the whole trade with the biggest loss in those 365 days.
- **One decision mattered** if all four hold: (a) the line speaks in that trade; (b) getting out at that moment changes its result by at least half of what it lost; (c) the trade lost at least $20; (d) that change is at least a tenth of everything the account lost on losing trades that year.
- Also counted, so nobody has to trust the cut: how many drop out at each step; (b) at a quarter and at three quarters; how long these trades lasted; how fine the candles were; and over ALL trades of the year in which the line spoke, how often getting out was better, how often worse, and for how many accounts the whole year came out better or worse.
- Only totals leave the runner. No address, no row per account, no biggest or smallest amount.
- **Second round, 26 December, same definition.** The first round read 53 accounts and is not used: accounts that took long were given up on, while their requests kept the queue full, so most others timed out and small accounts were favoured. Now every account that is begun is finished. Only the rest of a year (never the worst trade) stops after six minutes, and then counts under "not all seen".
