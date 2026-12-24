# venue-practice

The exchange behind the beta's play-money trading: it takes orders signed by a person's own wallet or session and fills them
at the real market's live public prices (project-state decision PR #5418). It stands behind the same adapter as Hyperliquid's
test network, so the app and `svc-trade` work with it as with any outside exchange.

- **Play money only.** Every person starts once with the amount its caller sets. Nothing here can be deposited, withdrawn or
  sent, and nothing here ever reaches our ledger. The server listens on this machine only.
- **Its fees aren't ours.** `svc-trade` posts, collects, sweeps and compares no builder fee of an exchange that says it is
  practice (project-state decision PR #5418).
- **It is no order book.** A person meets only the real book and the real trades, which `@intafaced/market-reader` reads.
  They never meet another person, and nothing they do shows in the prices anybody sees.
- **Money adds up.** An account is a chain of entries in one SQLite file. A change is worked out on a copy, written whole, and
  only then true, so a stop at any moment loses nothing. `src/adds-up.property.test.ts` replays random days and restarts.
- **The real market's closed candles** lie in a file of their own beside it. It may be deleted at any time.
- **No price, no fill.** When a market's live prices are away, only cancelling works there. A resting order that the price
  passed meanwhile is worked out from the real trades of that time, or stays open.
- **The exchange's own rules** come from its public pages: tick and lot sizes, margin steps, liquidation, hourly funding, fee
  tiers, reduce-only orders, and an entry that leaves together with its stop and target. Those two stand once the entry has
  filled whole, and leave with it when it ends before that. Each rule says where it was read.
- **Its signatures are its own.** They carry the name `INTAFACED Practice` and a test chain, so none of them means anything
  on the real exchange.
