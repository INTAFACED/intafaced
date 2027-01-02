# svc-partner-desk

The leader of a trading group earns part of the app fee on every trade the group makes. Hyperliquid
pays the leader directly. This service never holds the money and never holds a trader's key.

It runs on Hyperliquid's test network only and refuses the real one. Every call and every refusal is written down in
`packages/partner-desk-contract`.

## Try it

```
pnpm install
pnpm --filter "@intafaced/svc-partner-desk..." run build
cd services/svc-partner-desk && pnpm local
```

It needs neither Docker nor a network. It brings a database of its own and a stand-in for the exchange, where everybody has 5,000 of practice money, and it sets a TEST
fee and TEST shares. Open `http://127.0.0.1:4030`:

| Do                                                                                | You see                                                                                         |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Name your group, press **use one made here** below **Make the link**, and sign in | Your group with nothing earned yet, its link, and a message to post with it                     |
| **See your invitation**                                                           | The invitation: what $1,000 costs, who gets which part, and what the leader sees of a member    |
| **use one made here** again, allow the fee, **Make the trading key**, and buy     | One trade with every fee in it, and what the leader got from it                                 |
| **Leader**                                                                        | How many are here and how far they are, from the next full hour on, and when the day is counted |
| **Share it with somebody**, then look as the member                               | The old and the new terms side by side. No order until the member says yes                      |

**Whoever builds a screen for it** calls the same things: a session from `POST /v1/session` goes into `x-partner-desk-key`. What a person has to
sign comes complete from the server. Never offer an order again before the service calls the first one "not placed".

## Practice

The beta's guests have no wallet and no test money. With `PARTNER_DESK_PRACTICE=on` they need neither: the page makes the wallet, and the exchange
is the stand-in from `test/fake-venue`, run beside the service by `tooling/beta/beta-rooms.mjs`. Everybody starts there with 5,000 that aren't
real, prices move, and what happened is kept over restarts, so a leader sees their days close
(project-state decision PR #5741, trying it with test money).

- It starts only on the beta, in dev and in tests, and only with an exchange on this machine. Beside a real network it refuses to start
  (`src/env.test.ts`).
- From outside the page can ask that exchange for prices and for a trading key, and nothing else (`src/practice.ts`,
  `test/e2e/practice.test.ts`). The switches that the tests use are shut there.
- **Nobody has to wait for the night.** The leader presses **Close today now**, and within seconds the day so far stands there with its exact pay
  and its members. It is the same count that closes the day at night, only without the hour it otherwise waits. What is traded afterwards is
  counted when the whole day closes, and that takes the place of the first count, so every trade is in it once. Until then the hours of that
  day say nothing more. It works once for each group and UTC day, so no leader can cut a day into minutes and read a single trade out of it.
  The service and the database hold both limits, and outside practice the service refuses it (`statement.closes_by_itself`,
  `test/e2e/close-today.test.ts`).
  It waits for every order that the exchange has not answered about yet, and says by when that is certain. An order that was only prepared is
  no trade and holds nothing up. If it is sent later, it belongs to the time after the press.
- **Times are the reader's own.** A day stays a UTC day for everybody, because the exchange counts by it, and the page says when that is on their
  clock.
- **One person can play both sides in one window.** The browser keeps a wallet for the leader and one for the member of each group, and changes
  between them without asking (`page/person.test.ts`).
- **One person can see a full group.** The leader lets six made-up people join. They go the way of every member through the same calls, five of
  them trade, and their keys are gone afterwards (`page/crew.js`, `test/e2e/practice.test.ts`). They join as what they are: each has a place of
  its own that a group fills once and for good, so the service refuses a second set, and they are marked in the list, beside every sum and in the
  file. They are no cover for anybody: today's rounded number still needs five real members who traded.
- **Members can join and trade in INTAFACED's app instead.** With `PARTNER_DESK_APP_URL` a leader's link opens the app, and `HL_API_URL` has to be the
  exchange that the app practises on: it answers in Hyperliquid's words from its own books. svc-trade tells this service who joined and which
  orders carried the split (`src/domain/in-app.ts`, `test/e2e/in-app.test.ts`). A group belongs to the exchange it was made on.
- It has a database of its own. A line `PARTNER_DESK_PRACTICE=` in `~/.intafaced/beta/rooms/desks.env` brings Hyperliquid's test network back,
  with everything that was done on it.

`pnpm local --practice` shows it on this computer.

## On the real servers

`APP_ENV=prod` refuses (`production.switched_off`) unless `PARTNER_DESK_PRODUCTION=on`. Then:

- **Members join and trade in INTAFACED's app alone.** `PARTNER_DESK_APP_URL` has to be its https address, and a leader's link opens it. This
  service refuses to let anybody join, accept terms or place an order here (`member.only_in_the_app`), so no order leaves from it and no wallet
  lives on its page. Leaders sign in and read their pay. Whoever is in a group can still leave here and end the fee.
- **It still reads the test network and nothing else.** The switch opens no network. The real one waits for the lock that the founders open
  (project-state#6129), and until then there is no real pay to show. The page names the network.
- Practice refuses to start beside it.

`test/e2e/production.test.ts` and `src/env.test.ts` hold this.

## Where things are

| Path                                            | What                                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/domain/split.ts`                           | The split: its limits, its words, and each fill's shares                                                                                                           |
| `src/domain/order-bytes.ts`                     | The exact bytes that are signed, stored and sent                                                                                                                   |
| `src/domain/orders.ts`                          | Prepare and submit, with every check before an order goes out                                                                                                      |
| `src/domain/approval.ts`                        | The maximum fee a member approved, and how old our copy of it may be                                                                                               |
| `src/domain/settle.ts`                          | Sending, crash recovery, reading fills                                                                                                                             |
| `src/domain/judge.ts`                           | Compares what the trades add up to with what the venue credited. No clock, no database, no venue                                                                   |
| `src/domain/chain.ts`                           | The one sequence of an account's trades, and whether one is missing between two positions the venue named: for "not placed" and for shrunk orders                  |
| `src/domain/statement.ts`                       | Readings of the venue's totals, and the statement around the judgement                                                                                             |
| `src/domain/for-leader.ts`                      | Everything a leader is told: their own pay, exact for closed days, and each member as a number with about what they brought. Never an address, a trade or an order |
| `src/venue/client.ts`, `src/venue/allowance.ts` | Plain reads and sends inside the request limit                                                                                                                     |
| `page/`                                         | The page. `make.mjs` builds it into `dist/page`, with the colours, panes, letters and coins of `apps/customer`                                                     |
| `test/fake-venue/`                              | A hostile stand-in for the venue, as its own process                                                                                                               |

## Commands

| Command           | Does                                                                       |
| ----------------- | -------------------------------------------------------------------------- |
| `pnpm local`      | Page, service, database and the stand-in for the exchange on this computer |
| `pnpm test`       | What a change would break first, with a Postgres of its own                |
| `pnpm test:long`  | The situations that `pnpm test` leaves out, and a kill at every point      |
| `pnpm db:migrate` | Migrations, only forward                                                   |

**Before you change what decides about an order or a day** (`src/domain/settle.ts`, `look.ts`, `chain.ts`, `judge.ts`, `statement.ts`), run
`pnpm test:long`. No check does it, because it takes too long for every change. What only runs there stays because it caught a mistake planted
in the code that nothing in `pnpm test` had caught.

**The random desks and more than 100 further tests** stand in git at the tag `desks-all-tests-2026-12-27`. The random desks trade at an
exchange that loses answers, shows trades late or never and pays too little, while the service is killed. On 27 December 2026,
800 of them were right and the other tests green. `capacity` and `share-size` measure speed by hand and were not run. In a branch of your own they run against the newest code:

```sh
git checkout desks-all-tests-2026-12-27 -- services/svc-partner-desk/test services/svc-partner-desk/vitest.long.config.ts
RANDOM_RUNS=400 RANDOM_SEED=1 pnpm test:long test/e2e/random.test.ts
```

## What a leader is told

One file makes all of it, `src/domain/for-leader.ts`, and `test/e2e/leader.test.ts` calls everything the service has as a leader and as a
member and looks for other people in the raw answers.

- **Their own pay,** to the last decimal, for each closed day and month: what the trades add up to, what Hyperliquid credited, the difference
  and what that means. Every day with trades closes by itself, about an hour after midnight UTC. An older version of a day is cut to two digits.
- **Today** has no number at all, only the closed days have. A leader who joins with a few wallets of their own could take those away from any sum
  and be left with one member's trades, and nobody can tell whose a wallet is. In practice alone there is a figure of two digits, renewed each
  hour, once five members have traded.
- **Each member** is a number, with how far they are (by the hour) and about how much they brought (from closed days, two digits, never rounded
  up).
- **Never** an address, a trade, an order, a market or a minute. The service keeps those for itself, because the pay is proven by them. Hyperliquid publishes them with
  the wallet all the same, so the terms a member agrees to say that a leader could find them there.

## Whose name stands there

A leader can write the name or handle their members know them by. The invitation shows it and says that nobody has checked it. Without one it shows
their whole address. No name may read like INTAFACED or Hyperliquid, also with a letter changed or taken from another alphabet
(`src/domain/pretends.ts`), and nobody can be paid at an address that has no owner, like the one that is all zeros.

## Changing to a new version

Run the migrations, start the new version, and stop the old one when `/ready` of the new one is fine (it says yes or no, and the log says why not).
In between two copies run, and
that is tested (`test/e2e/two-copies.test.ts`, `two-copies-share.test.ts`): no order goes out after somebody was told that nothing was sent, and both share one count of
the requests in the database.

## How many desks one server can serve

Measured on 24 December 2026, before days closed by themselves, against the fake exchange, with Hyperliquid's real request limit and every wait as a real
service has it (12 minutes for each size). Two leaders have their page open all the time. In
the end the statement of every desk added up.

| Load                                                                               | Payout addresses per desk | Desks | Orders in 12 minutes | Refused, nothing sent | A trade was here after at most |
| ---------------------------------------------------------------------------------- | ------------------------- | ----- | -------------------- | --------------------- | ------------------------------ |
| Every member places one order a minute                                             | 1                         | 50    | 600                  | 0                     | 13 minutes                     |
| The same                                                                           | 1                         | 20    | 240                  | 0                     | 11 minutes                     |
| Every member orders as fast as they may                                            | 1                         | 8     | 1,208                | 861                   | 13 minutes                     |
| The same                                                                           | 5                         | 3     | 849                  | 246                   | 5 minutes                      |
| One order waits in the book on each desk, and all of them trade in the same moment | 1                         | 40    | none                 | 0                     | 5 minutes                      |
| The same                                                                           | 5                         | 12    | none                 | 0                     | 6 minutes                      |

**Orders a minute:** about 100 is the most, for everybody together. One order costs about 8 of the 1,100 points a minute that
Hyperliquid gives one internet address when much is going on, and about 12 when 50 members who were away for a while all
order in the same minute (50 of 50 went through). At 50 a minute the room is almost used up: orders still go out at once,
but trades and totals are read later. A member's first order with a new trading key costs 20 points more, from a small room
for newcomers: 9 of 50 such orders went through in one minute, the others read "Try again in N seconds. Nothing was sent."

### Every group its part

While several groups place orders, each has the same part of the room for new ones. One that is alone in a minute may use it all but for a last
quarter, so another group's first order goes at once. Whoever is over reads when to try again, and that nothing was sent. An order that only
closes never asks, and a step that has begun is never stopped for it. Trades are read one account of each group in turn, so a group of hundreds
doesn't hold up the pay of a small one (`test/e2e/fair.test.ts`).

### One address with the app

**The hard limit is Hyperliquid's: 1,200 points a minute for one internet address, whoever asks.** The app's own server to the exchange uses up to
1,150 of them, so beside it there is no room for this service. Two ways:

- **An address of its own** for this service. Both keep all they have. This is the one to choose when groups trade a lot.
- **One address, shared:** `VENUE_WEIGHT_PER_MINUTE=500` here and `HL_OTHERS_WEIGHT_PER_MINUTE=500` for the app's server, which then keeps 700.
  Its floors for closes, cancels, stops and the margin watch stay whole; pages and new orders have less. 500 is enough here only where members
  trade in the app (`PARTNER_DESK_APP_URL`): in the measurement below it made a lost order certain after 667 s, and what it refused were new orders
  of this page, of which there are none then. With the page's own orders it stays at 600.

More than that needs another address, or the exchange's live connection instead of questions.

### The smallest share

**The service starts from 600 points a minute, and we recommend 700.** Where members trade in the app it starts from 500.

Measured on 25 December 2026, with every real wait. **The hard case:** one order never arrives. Every account
has 2,000 old orders, and the one in doubt has made 2,000 trades elsewhere, so both lists are as long as one answer can be. Four
others place an order a minute, and the leader has their page open.

| Points a minute      | "Not placed" is certain after | The others' orders: placed, refused | Most points in a minute |
| -------------------- | ----------------------------- | ----------------------------------- | ----------------------- |
| 500                  | 667 s                         | 43, 6                               | 327                     |
| 600, first run       | 608 s                         | 54, 0                               | 404                     |
| 600, second run      | 627 s                         | 55, 0                               | 392                     |
| 600, third run       | 633 s                         | 55, 0                               | 404                     |
| 600, a later version | 638 s                         | 144, **3**                          | 388                     |
| the same             | 627 s                         | 54, 0                               | 400                     |
| the same             | 627 s                         | 54, 0                               | 402                     |
| 700                  | 603 s                         | 53, 0                               | 434                     |
| 700, second run      | 628 s                         | 55, 0                               | 426                     |

**Five such accounts in doubt at once** with 600, as after a short outage: certain after 939, 1,080, 1,210, 1,331 and 1,451 s, one after the
other. Each further account adds about two minutes. Of the others' orders 85 went through and 16 were refused in that time, each with "Nothing was
sent", and two took 2 and 15 seconds.

**With 600 it works, but only just:** in one of six runs new orders were refused, each with "Nothing was sent", and nothing got lost. With 700
none was in two runs. The run with the refusals went on for
38 minutes instead of 15. With 600 the day of that order could close after 743 to 763 s, and with 700 after 724 and 754 s. No order that went through took longer than 1.5 s. With nobody in doubt nothing is refused
with 500 or 600. With short lists an earlier version was certain with 350 points too, but nobody else traded in that measurement.

**`venue_read_at`,** the time up to which every trade is in a statement, lies 6 minutes back when little is going on. Under
the loads above it moved by at most 2 minutes at a time on a page that asks every half minute, and lay at most 7½ minutes
back. On desks whose page nobody opens it moved by at most 6½ minutes at a time and lay at most 13 minutes back.

## What is still weak

- **The live proof is one day with four orders,** one leader and one member. What was built after it has only run
  against our own stand-in.
- **Rounding.** We know four ways in which Hyperliquid may round a share, and one of them has to fit exactly. If the real one
  is a fifth, every statement says "Does not add up" with a difference of millionths, until it is known and the rule is
  added.
- **After a lost answer** the page offers no other order until it is clear what became of the first one. Usually that
  takes seconds, at most about seven minutes. If Hyperliquid contradicts itself it can take longer; then the member can
  choose to place a different one, and reads that the first may have been filled. Two devices of one member do not
  know of each other's unclear orders: only the list of orders shows them there.
- **"Adds up so far" proves nothing,** and says so. It is said before every trade up to now is certainly listed, so for
  some minutes the money of such a trade can hide a missing payment there. "Matched" waits for that, and only there it
  stands what the numbers prove. So a day can close a quarter of an hour later.
- **What "Matched" means.** The exchange credited exactly what the trades add up to. This proves each trade as long as only
  INTAFACED pays this address. If somebody else pays the address exactly what a trade should have brought, that can cover a
  missing payment. If a reading of the total falls between the two, both are reported. A payout address that is used for
  nothing else rules it out. Anybody can pay a leader's address on purpose; it costs them the money, and the page then says
  that others have paid.
- **A difference is said after ten minutes,** not at once: until then it can be an old answer of Hyperliquid. Right after our
  service has started it can take five minutes more.
- **Request limit.** Hyperliquid allows 1,200 units of requests a minute per IP address. One order costs us
  about 8 to 12 of them, so one service places about 100 orders a minute, for everybody together. Near that
  limit trades show up later, up to 13 minutes in our measurement. A group of a few hundred who trade a lot
  needs more: then trades and orders have to come over Hyperliquid's live connection instead of being asked for.
- **An approval can be five minutes old here.** If a member takes it back at Hyperliquid itself, an order can
  still go out in that time. Our fake refuses it, and the member pays nothing. What the real exchange does is
  not known. If it took the order without the fee, the statement would name it.
- **An order that Hyperliquid never lists** keeps its own day open for a day longer. Other days are not held up.
- **More than about 4,000 fills in one millisecond** for one account cannot be read in full: the venue
  hands out 2,000 from each end. The statement then says it is not complete and stays open. The most we
  saw on the testnet was 16.
- **If one of Hyperliquid's servers gives answers that are older than five minutes,** a wrong difference can be shown for a
  while, a day can close with a trade missing, or an order can be called "not placed" that is there. All of it is put right when the newer answer comes. On the
  testnet we saw no such answer in 288 tries.
- **After a lost answer** it takes about seven minutes until the page says that an order was not placed, and about eleven for an
  account with long lists when this service has only 600 points a minute. Until then it says
  "we do not know yet, please do not place it again", why that is, and until when.
- **An order found after 30 days** is only noticed if the account still trades here.
- **Browser wallets are not tried.** The page has code for them, but only the wallets it makes itself were used.
- **A wallet made on the page, and the trading key,** are kept in the browser's storage. Fine as long as the money isn't real, not after
  that. The page says never to send money to such a wallet.
- **Two copies at once** are tested for the change to a new version: what one says stays true for the other, and together they
  stay under one share of the requests. For good it is better to run one: two do the same background work twice, and that uses
  up the share.
- **No cancel button.** A waiting order is cancelled at Hyperliquid itself; the service picks that up.

## Settings

| Variable                                     | Default                 |                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `DATABASE_POOL_MAX`          | none                    | Required                                                                                                                                                                                                                                                                                                                                 |
| `PARTNER_DESK_BUILDER_ADDRESS`               | blank                   | INTAFACED's fee account. Blank refuses `owner.builder_unset`                                                                                                                                                                                                                                                                             |
| `PARTNER_DESK_APP_FEE_TENTHS_BP`             | blank                   | The app fee in tenths of a basis point. The owner sets it. Blank refuses `owner.app_fee_unset`                                                                                                                                                                                                                                           |
| `PARTNER_DESK_LEADER_SHARE_MAX`              | blank                   | The most of it that a leader may give out, in thousandths of a percent. The owner sets it. Early leaders get it after their time. Blank refuses `owner.leader_share_unset`                                                                                                                                                               |
| `PARTNER_DESK_LEADER_SHARES`                 | nobody                  | Leaders with another part than that one, as `0x…=60000` with commas between them. It counts from a leader’s next terms on: what members said yes to stays                                                                                                                                                                                |
| `PARTNER_DESK_EARLY_SHARE`                   | blank                   | The same for early leaders. The owner sets it. Blank refuses `owner.early_share_unset`                                                                                                                                                                                                                                                   |
| `PARTNER_DESK_EARLY_MOST`                    | blank                   | How many leaders can ever be early ones. The owner sets it. Blank refuses `owner.early_most_unset`                                                                                                                                                                                                                                       |
| `PARTNER_DESK_EARLY_DAYS`                    | blank                   | For how long, counted from such a leader's first desk. The owner sets it. Blank refuses `owner.early_days_unset`                                                                                                                                                                                                                         |
| `PARTNER_DESK_EARLY_LEADERS`                 | nobody                  | The wallets of the early leaders, with commas between them. More names than places: the service does not start                                                                                                                                                                                                                           |
| `HTTP_PORT`                                  | 4030                    |                                                                                                                                                                                                                                                                                                                                          |
| `PARTNER_DESK_FRONT_DOOR`                    | blank                   | The address of the front door, or a range like `172.18.0.0/16`. Only from there `x-forwarded-for` says who asks. Blank: the header is ignored, and everybody behind a front door counts as one caller                                                                                                                                    |
| `PARTNER_DESK_OPEN_CALLS_PER_MINUTE`         | 300                     | How often one caller may ask for a sign-in, sign in or open an invitation, together. An IPv6 caller counts by their /64                                                                                                                                                                                                                  |
| `PUBLIC_ORIGIN`                              | `http://localhost:4030` | Written into the sign-in message                                                                                                                                                                                                                                                                                                         |
| `PARTNER_DESK_APP_URL`                       | blank                   | Where INTAFACED’s app is, when members join and trade there. A leader’s link opens it then, and this page has the leader’s side alone. Blank: members join and trade here                                                                                                                                                                |
| `PARTNER_DESK_PRODUCTION`                    | blank                   | `on`: it may start with `APP_ENV=prod`, and members join and trade in the app alone. See "On the real servers"                                                                                                                                                                                                                           |
| `HL_API_URL`                                 | the testnet             | Anything else refuses at the start, except a fake on `127.0.0.1` with `APP_ENV=test`                                                                                                                                                                                                                                                     |
| `ORDER_TTL_MS`                               | 60000                   | How long a prepared order can be signed and placed                                                                                                                                                                                                                                                                                       |
| `ORDER_GONE_MARGIN_MS`                       | 15000                   | How long after that the first look counts for "not placed"                                                                                                                                                                                                                                                                               |
| `TOTAL_READ_EVERY_MS`                        | 600000                  | How often the fee total of one address is read while its desks trade; ten times as often while it lacks money                                                                                                                                                                                                                            |
| `CLOSE_AFTER_MS`                             | 3600000                 | How long after its end a day or month is closed. Days with trades close by themselves                                                                                                                                                                                                                                                    |
| `SYNC_EVERY_MS`                              | 5000                    | Pause between passes over unfinished orders                                                                                                                                                                                                                                                                                              |
| `ORDER_LOOK_GAP_MS`                          | 30000                   | How long the trades of a reduce-only order must keep fitting the position before it counts as complete                                                                                                                                                                                                                                   |
| `LOOK_AGAIN_MS`                              | 60000                   | First wait before a given-up order is looked for again; the waits double, up to 6 hours                                                                                                                                                                                                                                                  |
| `ORDER_SURE_GONE_MS`                         | 600000                  | An order that was sent and never seen keeps the statement at "not certain yet" until a search this long after its deadline finds nothing                                                                                                                                                                                                 |
| `VENUE_LAG_MS`                               | 300000                  | How old an answer of the venue may be. The two looks for "not placed" are this far apart, a difference counts after twice as long                                                                                                                                                                                                        |
| `DEEP_READ_MS`                               | 300000                  | How long the list of trades can wait after an order when requests are scarce, and how often it is read again from the oldest open order on                                                                                                                                                                                               |
| `APPROVAL_KEPT_MS`                           | 300000                  | How long a member's approved maximum is used before it is read again. A refusal has it read at once                                                                                                                                                                                                                                      |
| `FEE_ACCOUNT_KEPT_MS`                        | 30000                   | How long the balance and the mode of INTAFACED's fee account are used, for everybody together                                                                                                                                                                                                                                            |
| `MAX_PREPARED_ORDERS`                        | 10                      | Orders one account may have prepared and not sent                                                                                                                                                                                                                                                                                        |
| `VENUE_WEIGHT_PER_MINUTE`                    | blank                   | This service's share of the 1,200 points a minute that Hyperliquid gives one internet address. It is never passed, also not across a crash. Blank refuses `owner.request_share_unset` and asks nothing. Below 600 the service does not start, below 500 where members trade in the app, and 700 is recommended: see "The smallest share" |
| `ORDER_READ_GAP_MS`, `STATEMENT_READ_GAP_MS` | 10000, 30000            | How often one caller can make us ask the venue                                                                                                                                                                                                                                                                                           |
