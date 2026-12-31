# svc-trader-record

Turns a public Hyperliquid address into one signed record: deposits, trades, fees per app, funding, result. Read-only: it places no orders, holds no money and needs nobody's key. Every call and every refusal is written down in `packages/trader-record-contract`.

## Try it

```
pnpm install
pnpm --filter "@intafaced/svc-trader-record..." run build
cd services/svc-trader-record && pnpm local
```

It needs neither Docker nor a network. It brings a database of its own, a stand-in for the exchange with four made-up people, and a test key. Open `http://localhost:4036` and paste one of the addresses it prints:

| Who                               | What you see                                                                                                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| only perps                        | A signed record from the first deposit on. **CSV** saves the file, then drop it under **Is a file genuine?**: it is. Change one digit in it and choose it again: it no longer is |
| with coins, a payout and two apps | The same, with an account for the coin and the fees of each app                                                                                                                  |
| the oldest trades are gone        | Signed as well, from a later day on, with what was there at that moment                                                                                                          |
| a trade is missing                | Not signed. It says what is missing and where. There is only an overview, and that says on every page that it is not signed                                                      |

`TRADER_RECORD_WEIGHT_PER_MINUTE=400 pnpm local:live` does the same with public data of the real exchange, and any address there. `TRADER_RECORD_WEIGHT_PER_MINUTE=50 pnpm local` stays on this computer and is as slow as a small share makes it.

## How it works

1. `POST /v1/records` stores the wish and answers at once, with a record and a link that only this person has. Whoever asks for the same address and start while it is being read gets a record of their own too, and the reading is still done once. Nobody has an account here, so the `Idempotency-Key` header tells a request that is sent again from a new one. Up to eight records are built side by side, two for one caller. They share one limit on venue reads, and whoever used the least of it goes first.
2. Each source (transfers, funding, trades, TWAP trades) is read page by page. Rows and the place reached are stored in one transaction, so a crash costs one page at most. What was looked up after that is kept for some hours as well, so a restart goes on where the record was and doesn't begin again.
3. A snapshot of the venue's own figures is taken. [`verdict.ts`](src/domain/verdict.ts) puts the events in order and runs one check for each kind of figure ([`checks.ts`](src/domain/checks.ts), [`funding.ts`](src/domain/funding.ts)). It says what else it needs to see, [`proofs.ts`](src/venue/proofs.ts) looks that up, and it judges again. The venue has many servers and some are behind, so a difference is looked at again until two looks in a row say the same, up to seven times. [`build.ts`](src/domain/build.ts) tells "does not add up" from "its answers still change".
4. Only when every check agrees are the files signed. Otherwise there is an unsigned overview.
5. Rows, totals and both files are stored in one transaction. They never change afterwards.

**Every dollar is cut to whole cents, never rounded up:** a gain of 1.239 is 1.23, a loss of 1.239 is -1.23. What a sum comes to is the exact figure, cut the same way, and what the cutting takes from its lines has the line "Rounding to whole cents". So the result is one amount on the page, in the sum, in the PDF and in the CSV. A record signed before keeps the figures it was signed with.

Run one instance. Two would read the same address twice and count the request limit separately.

## Settings

Blank is allowed for all but the first. Where a blank one takes something away, the service says so by name.

| Variable                                                                               | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                         | Postgres. The role needs the schema `trader_record` only. `pnpm db:migrate` creates it                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `TRADER_RECORD_WEIGHT_PER_MINUTE`                                                      | **How much of Hyperliquid's limit this service may use in a minute.** Hyperliquid allows one IP address 1,200, for everything that runs behind it. So whoever runs all of them sets it, at least 50. **From 122 on no minute has more than that, everything included.** With less, a single minute can have up to 122: leave room for that when you add up the shares. Blank: no request leaves, to none of the four places below, and a new record is refused with `trader_record.exchange_share_unset` |
| `TRADER_RECORD_OUR_PERP_FEE_BPS`, `..._OUR_SPOT_FEE_BPS`                               | INTAFACED's app fee in basis points, both or none. Blank: no comparison, `trader_record.our_fee_unset`                                                                                                                                                                                                                                                                                                                                                                                                   |
| `TRADER_RECORD_SIGNING_KEY_FILE`                                                       | JSON outside the repository: `label`, `test`, `privateKeyPem` (Ed25519, PKCS 8). Blank: records without signed files, `trader_record.signing_key_unset`                                                                                                                                                                                                                                                                                                                                                  |
| `TRADER_RECORD_PUBLIC_URL`                                                             | Printed in the files, so that a bank knows where to check them                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `TRADER_RECORD_FRONT_DOOR`                                                             | The address of the front door, or a range like `172.18.0.0/16`. Only from there `x-forwarded-for` says who asks. Blank: the header is ignored, and everybody behind a front door shares one limit                                                                                                                                                                                                                                                                                                        |
| `TRADER_RECORD_RECORDS_PER_HOUR`                                                       | New records for one caller. Blank: 10                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `TRADER_RECORD_MAX_FOLLOWED`, `..._FOLLOW_SECONDS`                                     | How many addresses are followed, and how often each is read. Blank: 50, every 900 seconds                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TRADER_RECORD_VENUE_URL`, `..._EXPLORER_URL`, `..._APP_FILES_URL`, `..._ARBITRUM_URL` | Blank: the real ones. Anything else must be on this computer                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `TRADER_RECORD_KEEP_DAYS`                                                              | After so many days without anybody asking for it a record is deleted, and with the last one of an address all we hold about it. Blank: only when somebody deletes it                                                                                                                                                                                                                                                                                                                                     |
| `HTTP_PORT`, `HTTP_HOST`                                                               | 4036, 127.0.0.1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

`node scripts/new-key.mjs <file>` makes such a key file where it will be used and shows only the public half. It never overwrites one. `--real` makes the one for launch.

## How long a record takes

Nearly all of it is waiting for the share. Measured with the whole service against a stand-in for the exchange that costs what the real one does (`test/sim/share.test.ts`):

| Points a minute | Small: 22 trades, 591 points | Middle: 1,440 trades, 1,658 points | 240 trades with coins and funding, 2,133 points |
| --------------- | ---------------------------- | ---------------------------------- | ----------------------------------------------- |
| 50              | 16 minutes                   | 41 minutes                         | 52 minutes                                      |
| 100             | 9 minutes                    | 21 minutes                         | 27 minutes                                      |
| 150             | 5 minutes                    | 14 minutes                         | 17 minutes                                      |
| 200             | 4 minutes                    | 10 minutes                         | 13 minutes                                      |
| 400             | 1 minute                     | 4 minutes                          | 5 minutes                                       |

That is for one record at a time. People who ask at the same moment share the points. If the exchange's answers don't fit together, it looks again, up to ten times, and each look costs about 300 points: with 50 a minute that can be an hour more. One record may cost 6,000 points for looking things up, two hours with 50. Then it says `trader_record.not_finished`, and asking again goes on from there. So every record comes to an end.

**From 122 points on the share is never passed.** What a list costs is known only when it is there, so it is counted as a full page before, or as long as it was the last time and 200 rows more. A read counts from the moment its answer is there, and the look at the exchange's clock has two points of its own that nothing else gets. After a restart the first minute counts as used up. The test runs through whole made-up worlds with servers that are behind or answer wrongly, and adds up every minute. What it can't rule out: a list that has grown by more than 200 rows since the last look costs one point more for every 20 of them.

**With less than 122 it is an average.** A single read can cost 120 points, and one look at an account costs 100, because its parts have to be of one moment. Then the service lets nothing else go before and after it, until the average is right again.

**What a small share makes worse:**

- **Whoever has a real gap and trades on all the time** is told more often to come back later, instead of what is missing. To say that something is missing, two looks have to find the same, and between two looks lie many minutes.
- **Following falls behind.** Following one address costs about 85 points each time. Fifty of them every 15 minutes are some 280 points a minute, more than a small share has. Then they are read less often, and records get their turn in between. That is enough as long as an address doesn't trade more than Hyperliquid keeps, 10,000 trades and 2,000 pieces of TWAP orders, between two reads. With 200 points or less, set `TRADER_RECORD_MAX_FOLLOWED` lower.

Nobody has to wait with an open page. The page says how long it takes before anybody asks. While the lists are read it says how far back it has come, because nobody knows yet how long they are. Once they are there it says how long is left, from what is really left to look up at the share as it is now. Its address leads back to the record. The calls answer at once.

## What happens with an address

- **The server sees it and keeps it,** with everything it has read about it and the finished records. Who asked is kept as a mark that leads back to nobody once the service has been restarted. A followed address is read on and on, until the last record that wants it is deleted.
- **Only the browser that made a record can delete it** (`POST /v1/records/:id/delete`, the button "Delete this"). The answer to making it carries a `deleteKey`, the browser keeps it, and the service has only its hash. It follows from the `Idempotency-Key` of that request, which is random and known to that browser alone, so the same request sent again gets the same key again, and somebody else who asks for the same address gets a record and a key of their own. Whoever has only the link can read. A record from before there were keys is still deleted by its link. What is being read only for it stops at once. With the last record of an address goes everything read about it, in one transaction: a server that is killed meanwhile has deleted all of it or nothing. If another record of the same address is left, or the record of somebody who had a transfer with it still names it, the answer says so. A signed file that somebody has saved stays genuine, because the check goes by its bytes and our key.
- **What nobody asks for goes by itself** after `TRADER_RECORD_KEEP_DAYS`. Asked for means: made, opened, or a file of it taken. Being followed alone doesn't count. It is looked through once an hour when nothing is being read, after a busy day all the same, and never touches what is being read.
- **Copies of the database still have it** until they are thrown away themselves.
- **Four places are asked:** Hyperliquid, its explorer and its daily files of apps, and Arbitrum's public node. Their addresses stand in `src/exchange.ts` and nowhere else. Hyperliquid and its explorer see the address. The files are asked for by app and day, Arbitrum by transaction. Without a share none of the four is asked.
- **The other side of a transfer is looked up as well:** Hyperliquid is asked for the entry that the other address has of it, and the answer is kept.
- **It reaches no trading bot of ours.** That rests on three things. The service sends requests from one place in its code, `src/venue/client.ts`, and only to those four; a test holds that. It places no orders and has no key for any. And no other service may read its tables, which INTAFACED's `boundary` rule refuses; the database role has to allow it as little. What it can't prevent: whoever has the number of a record can read it, a program as well.

## Tests

`pnpm test` takes some ten minutes on a busy computer: the judge against made-up worlds, and the main flow with a real server and a real Postgres. `pnpm test:long` runs everything against the real server and 2,000 worlds, about an hour.

## The page

`page/` is the page in INTAFACED's look. `page/make.mjs` puts it together into `dist/page`, with the glass, the letters and the coins taken from `apps/customer` and `packages/ui` as they are in this checkout; `pnpm build` runs it after the service itself. Its list "On this device" lives in the browser alone and asks the service nothing, because opening a record begins its days anew.

The example on the first page, and the files for trying the check, stand in `example/` and are no record, so nobody can delete them. The service's own code writes them from a person who doesn't exist: `node --import tsx scripts/example.ts`, whenever `test/judge/example.test.ts` says that they are out of date. They are signed with a TEST key whose private half is never kept. The check knows its public half, and it is not among the keys we sign with.

What the owner wants of it: project-state decision PR #5741.

## App names

[`known-apps.json`](known-apps.json) holds the published fee addresses of apps with the source of each name. An app is only credited with a trade that is in that app's own daily file at the venue. To add one, add a line with its source and restart.
