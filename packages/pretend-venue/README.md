# pretend-venue

Hyperliquid's perps in memory, for tests. Behind its one address stand several servers: most are up to date, one is seconds behind, one stands still for minutes. It answers `/info`, `/exchange` and `/ws`, checks signatures, and loses answers of orders it has done. Nothing in the product may import it.

Its tests hold it against real answers. Recorded on Hyperliquid's test network; addresses, hashes and order numbers are made up.

## In ten lines

```ts
import { PretendVenue } from '@intafaced/pretend-venue';

const venue = new PretendVenue({ mix: 'ordinary', seed }); // or 'calm', 'rare', or a mix of your own
const url = await venue.listen(); // give it to your service as the venue's address; venue.wsUrl for websockets
venue.deposit(wallet, '10000');
venue.marks({ BTC: '51000' }); // the price jumps; stops, resting orders and liquidations follow
venue.money('withdraw', { user: wallet, usdc: '-100', fee: '1' }); // 22 kinds of the ledger; a third value of false: never listed
venue.byHand(wallet, { coin: 'BTC', size: '-0.01' }); // the owner trades on the venue's own page
venue.calm(); // the end of a run: every server is right, so what your feature now says must be the truth
venue.truth(wallet); // the judge: what the account really holds
console.log(venue.told); // when a test fails: every request, how old its answer was, what went wrong with it
await venue.close();
```

`venue.world` is what really is, and `venue.world.log` everything that happened. Only the test may look there; the service asks the address.

In another process: `node dist/bin.js [port] [mix] [seed]` prints `pretend-venue ready <address>`. The same names go to `/control`:

```
POST /control  {"do": [["deposit", "0x...", "10000"], ["marks", {"BTC": "51000"}], ["setMix", "rare"]]}
GET  /control/log?from=12   /control/told   /control/truth?user=0x...
```

## One fault on purpose

By chance alone a run seldom meets the one bad moment you know of. Write that one down:

```ts
venue.aim({ what: 'clearinghouseState', behindMs: 2_000 }); // the next one comes from a server two seconds behind
venue.aim({ what: 'entry', fault: 'lost answer' }); // the next entry is done, and nobody hears of it
venue.aim({ what: 'entry', meanwhile: () => venue.marks({ BTC: '49000' }) }); // the price jumps while it is on its way
venue.aim({ what: 'userFills', user: wallet, fault: 'unknown', times: Infinity });
venue.setMix({ ...ORDINARY, servers: [{ share: 0.5, behindMs: 2_000 }] }); // every second answer
```

`what` is an info type, or `entry`, `stop`, `close`, `cancel`, `approveAgent`... An aimed request has only the fault you gave it.

| Fault             | The request   | What comes back                                              |
| ----------------- | ------------- | ------------------------------------------------------------ |
| `lost`            | never arrives | the connection is cut                                        |
| `lost answer`     | is done       | the connection is cut                                        |
| `cut`             | is done       | half an answer                                               |
| `500`, `429`      | is not done   | the status. Half of the 429s by chance have no `Retry-After` |
| `502`             | is done       | a gateway's page                                             |
| `null`, `unknown` | reads only    | `null`; an order nobody knows, an empty list                 |
| `hangs`           | is not done   | nothing, ever                                                |

Each mix also has late rows (a fill or a transfer that shows up in its list seconds later), partial fills, fills in pieces, slow answers that overtake each other, and the limit of 1,200 a minute (`venue.limit`). The three mixes are in `src/faults.ts`.

Where we could not find out what the real venue does, `venue.setRules` has it either way: a client id used twice, a stop before its position, the stop of an entry that filled partly, sharers of a fee who are unknown.

## Two clocks

Left alone, it runs on this computer's clock; `aheadMs` puts the venue ahead of ours. With `startAt` it has a clock of its own that moves only with `venue.world.advance(ms)`: then nothing travels, a run takes as long as your code, and the same seed gives the same run, answer for answer. On the real clock the same seed gives the same chances, but your service's timing decides who meets them.

## Candles

`setCandles(venue.world, { coin: 'BTC', interval: '1h', rows })` gives it a past, and after `play(venue.world, 'BTC', '1h')` the mark follows them as you move the clock: open, low, high, close, with every stop on the way. Without that, candles come from the trades that happened.

## Does it find anything?

Measured on 25 December 2026, before it came into this repository: random trades against two versions with a known fault, over real HTTP, with Postgres in memory. Only the venue's truth judged.

| Version        | Fault                                                     | With one server 2 to 5 seconds behind                    | `--lag 0`: every server agrees |
| -------------- | --------------------------------------------------------- | -------------------------------------------------------- | ------------------------------ |
| Limited runner | a position grows past its limit                           | found at seeds 1, 20 and 40, after 9 to 12 seconds each  | nothing in 6 seeds, 328 orders |
| Partner desks  | a statement says "matched" though the venue had paid more | found at seeds 1, 20 and 40, after 14 to 15 seconds each | nothing in 6 seeds, 142 trades |

These hunts set one kind of fault themselves, a slow server that answers 40 to 80% of the reads. With the `ordinary` mix alone they were not run.

## Checked against the real one

[`REAL.md`](REAL.md) says what was compared with real answers, what could not be confirmed, and where the pretend venue is still kinder. Read that list before you trust a green run.
