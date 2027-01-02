# venue-practice

The exchange behind the beta's play-money trading: it takes orders signed by a person's own wallet or session and fills them
at the real market's live public prices (project-state decision PR #5418). It stands behind the same adapter as Hyperliquid's
test network, so the app and `svc-trade` work with it as with any outside exchange.

- **Play money only** (project-state decision PR #5418). Every account starts once, with the amount its caller sets or a larger one the person chose. Nothing here
  ever reaches our ledger, and the server listens on this machine only.
- **Dollars go to a wallet and back, on a TEST chain only.** `src/moves.ts` takes them off the account the moment a withdrawal is
  signed, and gives them back if they can't be paid. `@intafaced/venue-sim` watches the chain and pays, and it accepts only an
  Anvil node on this machine. Each payment is on disk before it is sent, so a restart never pays one twice. Without such a chain
  nothing can leave.
- **Coins** (`src/coins.ts`) are bought and sold on the live book of the coin's own future: of most of them the real exchange has no
  market of the coin itself. An order for one fills at once or waits at its price, by the exchange's rules for coins: a purchase that
  waits holds its whole price in dollars, a sale holds the coin, and what waited pays the lower fee. The exchange takes no stop and no
  target for a coin, so there is none here. The dollars and the coin are written under one key.
- **What futures made** is the account's worth less what was put into it. A coin, a deposit and a withdrawal are never a gain or a
  loss there.
- **Its fees aren't ours.** `svc-trade` posts, collects, sweeps and compares no builder fee of an exchange that says it is
  practice (project-state decision PR #5418).
- **A public account of the real exchange can be copied into it** (`src/copies.ts`, `src/copy.ts`, project-state decision PR #5606). It is
  read once by `@intafaced/address-reader` and opens as a new account of the same person at its own size. Nothing they do on it can reach
  the real one. The dollars are what was there without the open results, and each trade keeps its size, its entry and its leverage, so the
  copy is worth what the account was worth, to a millionth. What isn't here is named, never dropped.
  - Who has never traded here gets it by itself. Anybody else is asked, and what they had is set aside whole, not deleted.
  - Taking the copy back puts the account from before in its place again, as it was. Orders sent before go with the person from one to the
    other, so none of them is filled twice.
  - The reading is the copy's key. One reading makes one copy, also when the call comes twice or the server stops in the middle.
  - **What happened there before stands beside the copy** (`src/past.ts`). Its fills and its funding begin with `copied:` and only `fills` and
    `fundingPayments` with `past` tell them, as `arrivals`, `departures` and `ownMoves` do the money that came and went: they moved no dollar here,
    so no fee tier, daily limit or notice counts them. `past` says from when on nothing is missing. The line of what it was worth is worked out from
    those lists and from what futures made in the exchange's record, and begins where they stop explaining that record.
  - **All that the first screen shows comes with the copy:** the record, every fill, every move and the funding of at least the last day are asked for
    at once while the account itself is shown, in as few questions as that takes: who copies in the same minute shares the minute. What isn't there after two seconds comes behind the copy (`coming`). The funding from before those days
    follows by itself, the newest first, and `older` says that some is still on its way. Each part is written once. A stop in the middle leaves the
    copy without the rest, and the next start reads it.
  - The address lies only in this file, and no log line holds it. It goes on one press (`forgetCopied`), out of every copy of theirs, and with a copy that is taken back:
    a copy that can't come back any more keeps neither the address nor what happened there (project-state decision PR #5606).
  - **Borrowed books** (`src/books.ts`) are for whoever has no address: two or three real ones, picked among those who trade at that moment.
    Whose they are is told to nobody. It lies only in this file and for some hours, so that a new version of our service doesn't end what somebody
    looks at. None belongs to somebody who trades here or whose address was pasted here.
    A signed-in copy keeps the public chart separately until the copy is forgotten or discarded. Each point has only a time and a worth.
    Those points never enter the account's own balances, returns or trading history.
  - **What a looked-at account did before** (`src/before.ts`) is read once, and only when somebody asks for it. Of a borrowed one that reading serves
    everybody for five minutes, or until one of its trades has ended. A pasted account shows its fills
    and its closed trades. A borrowed one shows only closed trades, each with market, side, result and day: the public list of trades names both
    sides, so one exact fill would tell whose account it is. For the same reason its orders carry only the day they were placed.
- **It is no order book.** A person meets only the real book and the real trades, which `@intafaced/market-reader` reads.
  They never meet another person, and nothing they do shows in the prices anybody sees.
- **Somebody who lost it all begins again** (`src/runs.ts`). A fresh start opens another account behind the same address,
  with a `start:practice` entry of its own in whole dollars. The one before is kept whole and can be brought back. No dollar goes from one to the other.
  - The turn is the key: which account stands there, and since when. A second press, another tab or a call sent again finds another turn and does nothing.
  - Nothing is left behind: with an open position, a waiting order, money on its way or an unpaid hour of funding, the account stays where it is.
  - What was signed for the account before never reaches the next one.
  - **A deposit names the account it was confirmed for** (`withDepositAccount` in `@intafaced/venue-contracts`): 32 bytes behind the transfer, signed
    with it. It is credited to that one wherever it is by then, once, also after a stop in between. One that is set aside gets it as it lies there,
    and can be brought back from then on even if nobody had used it. A number that isn't the payer's own is credited nowhere, and their list says so.
    Only the wallet we made is asked for it, and only here (`namesAccount` in the route).
  - A payment that names none belongs to the account that stood there when it was sent. So right before another account takes a place, the chain is read
    up to that moment: what is in a block is credited first, what is sent holds the change back, and a chain that can't be read refuses it.
- **Accounts beside the main one** (`create_sub_account`, `sub_account_transfer`), so that a strategy trades on dollars of its own. One begins with nothing.
  What moves between the two is one write of both accounts (`changeBoth`), an `own_move:` entry on each and a profit on neither.
  - Orders, positions, limits and trading keys of the two never mix, and only the owner's wallet moves dollars. They leave for a wallet from the main account alone.
  - Each belongs to the account it was opened from. A fresh start or a copy waits until nothing is open beside it, and whoever goes back finds them there.
- **More dollars while it goes on.** An account that runs can be given whole dollars on top, with positions and orders left as they are.
  They are a `grant:n` entry: money that came in, never profit, so no result, fee or daily loss changes with them. How many it had is part of the key, so
  two windows that saw the same account give it once.
- **Money adds up.** An account is a chain of entries in one SQLite file. A change is worked out on a copy, written whole, and
  only then true, so a stop at any moment loses nothing. `src/adds-up.property.test.ts` replays random days and restarts.
  `src/second-books.property.test.ts` lets many people trade through a day and compares each account with books kept by hand, which take
  nothing from the exchange. Some of them trade at their limit or with next to nothing left, so orders are refused, debts are covered and
  positions are closed by the exchange itself. `BOOKS_DAYS` and `BOOKS_FIRST_DAY` choose how many days of forty people, and from which on.
- **A full hour's funding is owed from the hour on, and comes to the same whenever it is paid** (`src/owed.ts`). What it rests on is written
  down as the hour strikes: the size, the price, and on isolated margin what the position has. Until the published rate is read, every figure
  and every decision counts it with the rate the exchange expected. What closed a part of the position meanwhile is worked out again with the
  payment in it. `src/owed.property.test.ts` plays each random day twice, paid at once and paid late, and both end equal to the last digit.
- **The rates of nearly all markets come in one read** (`src/rates.ts`), out of the public statement of the exchange's own liquidity vault, which
  holds nearly every market. The few that aren't in it are read one by one, with a small share of each minute, behind everybody who waits.
- **The real market's closed candles** lie in a file of their own beside it. It may be deleted at any time.
- **The open interest of every market** (`src/interest-file.ts`) is noted every five minutes out of the prices that come in anyway, in a file of its own that
  may be deleted at any time. It keeps eight days, about 37 MB for 400 markets, and never grows beyond 128 MB. A gap stays a gap: `openInterestChanges`
  names the moment it really counts from, and leaves out a market it can't tell. `openInterestChange` of `svc-trade`'s door answers for one market.
- **Every public trade of the real market is written down** (`src/tape/`), because the exchange keeps none for us: time, price, size, side and its own
  number, never who traded. It hears what the prices' connection brings anyway and asks for nothing. `GET /past/seconds` makes candles of 1, 5, 15 and 30
  seconds of it, with what was bought and sold at each price.
  - Only time that was surely heard is written down as heard. Everything else is a gap, also after a crash, so none ever looks like a quiet market.
  - A day lies as lines, about 105 MB, and is packed hour by hour once it is over, to about a third. At 12 GB the oldest whole days go.
  - With less than 5 GB free it adds nothing until there is room again. When the disk can't keep up, the record loses trades and says so. An order never waits for it.
- **What closes an entry closes what that entry filled** (`leftToClose` in `src/engine.ts`): its stop, its target and the exits our service
  places for its parts (`closesEntryKey`) count together, over restarts too. One with nothing left to close leaves.
- **No price, no fill.** When a market's live prices are away, only cancelling works there. A resting order that the price
  passed meanwhile is worked out from the real trades of that time, or stays open.
- **The exchange's own rules** come from its public pages: tick and lot sizes, margin steps, liquidation, hourly funding, fee
  tiers and what each market charges of them, reduce-only orders, and an entry that leaves together with its stop and target. Each rule says where it was read.
- **Practice can protect each fill itself.** For a group signed with `protectEachFill`, the stop and target stand for the open part
  in the same write as the fill. Cancelling the unfilled remainder keeps both on what filled. A crossing closes only the part open
  at that mark. Further fills get their own protection. Groups signed without this term still wait for the full entry while the
  trading service covers the parts.
- **Its signatures are its own.** They carry the name `INTAFACED Practice` and a test chain, so none of them means anything
  on the real exchange.
