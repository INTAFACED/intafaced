# address-reader

Reads one public account at the real exchange, on our server, for whoever wants it as play money (project-state decision PR #5606): its
positions, orders, coins and dollars at one moment. It can only read.

- The real exchange's address stands in one file, `src/door.ts`. That file also holds the closed list of what may be asked. No option
  changes either. Nothing here can sign or place an order. `tooling/ci/boundary-scan.mjs` holds this (rules `R-host`, `R-reader` and
  `R-deps`), and `src/only-reads.test.ts` follows every import to its end.
- **Only `packages/venue-practice` may load it.** Which address somebody pasted is their private matter: no error and no log line here
  holds one.
- **The account itself costs none of the reads the prices live on.** The exchange's live connection hands it over whole in about half a
  second. Only the list of coins, what it traded and what it keeps elsewhere are asked for, through the line of `market-reader`, which
  counts them and gives them less than half.
- **One moment, not a mixture.** Positions and dollars come in two messages, and one can be a price older than the other. The dollars would
  then be wrong by that much. So an account is read until two readings agree. One that trades all the time is `steady: false` after three
  seconds, and says so.
- **Three ways to keep money.** By market list, all together, or with coins that stand behind a loan: `money` says which, because in the
  second the dollars already hold the open results.
  -- **What was before says who waits for it.** Somebody who looks at the account (`person`) gets it with the account itself, and everything else
  (`past`) comes after whoever waits. It is the fills the exchange still tells of (at most 2,000), those of orders it worked off in slices, which
  stand in a list of their own, what came and left without a trade, and what the account was worth over time. A full answer may lack older
  lines, so each says from when on nothing is missing. Funding is asked for one stretch of time after the other, because the exchange tells the
  oldest of it first: a stretch is told whole or not at all.
- **An order that never filled is told too.** The exchange keeps every change of an account's last orders, so what stood at one minute is what
  stands now and what ended since. A busy account's list begins hours ago: `fromMs` says when, and before it nothing may be taken for whole.
- **One thing that nobody here can own doesn't refuse the rest.** A side of a prediction market is held like a coin, has no number in the answer
  and comes with its price. A balance nobody can name has `token: null`, and the copy lists it as left out. What refuses the whole account is
  what would make every sum wrong: an amount, a way of keeping money or the money of a market list that can't be read.
- **It never takes a part of the orders for all of them.** The exchange's list of waiting orders ends at 100 entries for a vault and at 2,000 for
  anybody, and doesn't say so. `ordersCut` says that there may be more, and then nobody may say that a trade has no stop.
- What can't be read is an error, never an empty account. Only the exchange itself says that nothing is there.
- It differs from `account-reader`, which follows an account live in the visitor's own browser, on a page that can't reach our servers.
