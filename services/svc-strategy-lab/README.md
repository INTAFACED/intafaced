# svc-strategy-lab

A signed-in person writes a trading idea in plain words, Pine or JavaScript. The lab reads it into one strict format and shows what it understood. After the person's yes it plays the idea over real past prices with every cost, and says whether the result was more than luck. What it is asked and what it answers stands in [`packages/strategy-lab-contract`](../../packages/strategy-lab-contract).

It trades nothing. It holds no key, sends no order, and reaches no address outside its own machine.

## Where each promise is kept

| Promise                                                                               | Where                                                                                                                                          |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Only what was confirmed is tested                                                     | `src/format/check.ts` (one hash of the format), `src/lab/ideas.ts` (`confirmDraft`)                                                            |
| Nobody sees anything of another person                                                | `src/routes/app.ts` (`who`: only the front door's signature says who asks), the account in every query of `src/lab/`, `test/e2e/doors.test.ts` |
| No looking ahead                                                                      | `src/signal/signal.ts` (one closed candle at a time), `src/engine/peek.ts` (checked in every test)                                             |
| Every try and every opened held-back period counts, and the verdict follows the count | `src/lab/tests.ts` (`ask`), `src/engine/trust.ts` (`judge`, worked out when read)                                                              |
| A held-back period opens once                                                         | `drizzle/` (`seen_days` primary key), `src/lab/tests.ts` (`openHeldBack`)                                                                      |
| No idea loses its held-back period unasked, and one that lost it says so for good     | `src/lab/ideas.ts` (`refuseSeen`: `wouldLose`, `costsNothing`, `givesUp`), `src/engine/trust.ts` (`unseen_days`)                               |
| More than luck, or not                                                                | `src/engine/chance.ts` (100 versions with the same number, sides and lengths of trades at random moments), `src/engine/luck.ts`                |
| Foreign code gets nothing                                                             | `sandbox/child.mjs`, `src/signal/code.ts`, `test/unit/sandbox.test.ts`                                                                         |
| Nobody can keep the lab busy with a strategy                                          | `src/fx.ts` (`bounded`, `turns`), `src/signal/rules.ts`                                                                                        |
| What is not known is said, never taken for good                                       | `src/engine/trust.ts` (`unknown`)                                                                                                              |
| A hole in the prices is named, never filled                                           | `src/market/history.ts` (`refuseHoles`)                                                                                                        |
| How much can be lost                                                                  | `src/engine/loss.ts`                                                                                                                           |
| No market is left out                                                                 | `src/lab/markets.ts` (`together`)                                                                                                              |
| What breaks on our side is no try, and runs at the next press                         | `src/lab/tests.ts` (`failed`, `lab.failed`), `src/lab/ideas.ts` (`counts`), `test/e2e/broke.test.ts`                                           |
| A deleted idea is gone, and its tries go on counting                                  | `src/lab/forget.ts`, `drizzle/` (`gone_tests`: no words, rules, trades or money), `test/e2e/forget.test.ts`                                    |

## Words

Every market the exchange lists can be named (`src/market/coins.ts`, `src/intake/coins.ts`). Where a name is also an ordinary word, as NEAR or MOVE, small letters bring a question and never a guess: `NEAR`, `$NEAR` and `near-perp` are the coin. PEPE is asked about too, because the exchange trades it a thousand at a time as kPEPE. Markets of other exchanges inside this one (`xyz:GOLD`) have other fees and cannot be tested yet.

One market and one stop in every idea, in the text or in the form. A candle length or size somebody left out becomes one hour and all the money, which a note says before the yes. `notNamed` tells it to whatever starts a run with money: that has to ask and never takes the filled-in value. Conditions:

- **Money:** "start with $10,000", "my account is $5,000", "I have $2,000". The draft gives it back as `startMoney`, and whoever asks for the test sends it. It is read apart from the rest (`src/intake/start-money.ts`), so it also stays in every idea offered. Two amounts, or one no test can begin with, are asked about.
- **Values:** price, open, high, low, volume, `20 EMA`, `50 SMA` or `50 day average`, `14 RSI`, `RSI(14)`, `20 bar high`, `highest close of the last 20 bars` (or high, low, open, volume), `average volume over 20 bars`, numbers. `20 bar high` and `highest price` mean the highest high. A high or low over some bars is that of the candles before this one. Lengths in days, hours or minutes become candles of the chart, and a note says how many.
- **Comparisons:** crosses above or below (also `crosses 30 from below`, `crosses its average going up`), breaks, rises, falls, `drops to 60000`, touches, is above or below, is at least or at most (`>`, `>=`, `<`, `<=`), `makes a new 20 bar high`, `it crosses back below`, `the opposite happens`, `3% below the 50 SMA`. Join with `and`, `or`, `but only if`, `while`, `unless` and brackets; without brackets `and` binds tighter. `but only if` and `unless` speak of everything before them, so with an `or` there they need brackets.
- **Moves:** `falls 5% in a day`, `is up 3% in 12 hours`, `on a 5% drop in a day`, `5% off its 7 day high`: the price against where it was so long before, or against a level. `down 3 days in a row`, `three red candles`.
- **Lines with usual numbers:** RSI without a length (14), oversold and overbought (30 and 70), MACD (12, 26, 9), Bollinger bands (20 and 2), a golden cross (50 and 200), the usual volume (20). A note says each of them before the yes.
- **Actions:** buy, grab, go long, sell, get out, close, sell short, cover, also as `Entry: ...` and `Exit: ...`, and as a question about the past (`what if I bought BTC when ... and sold after a day`). An entry that names no side buys, which a note says. An exit may also say `at a 5% profit`, `when it's up 3% or down 4%` (target and stop), `after 3 days`, `at the upper band`.

Where a level can be reached from two sides, as in `buy at 60000`, the lab asks. An exit is taken from the side its entry left open: bought at an RSI below 30 and sold at 50 is on the way up. "It" is what was spoken of before. After `5% below its average`, "it" is the average, and `above` alone is asked about. A price is never compared with an RSI or a volume.

Every word means something or is refused by name. Fillers ("the", "I want to") are skipped only at the start of a sentence and between an action and its "when", never after a condition, a size or a stop. A few words before a colon at the very start are a title, if none of them could change a rule, and a note says so. Small talk joined to a condition ("and everyone is long", "with momentum") is meant as one, so it is refused with those words quoted. Behind a comma or a stop ("my friend swears by it") it is a remark, which a note names. What cannot be read is read once more with its spelling put right (`src/intake/spelling.ts`): only slips that can have been one word, each with a note. So these are refused: `only` before a rule, `until`, `twice`, `again`, `for 3 bars`, `or` with `and` and a comma, `it` when several values were named, times of day, parts of a position, trailing stops, leverage, and an exit that could end the long or the short.

A sentence that is not understood is never a dead end. The "no" quotes only the words that could not be read, up to the next thing that can, and with the person's own letters (`src/intake/quote.ts`): the page puts an answer exactly in their place. Where the words need candles of one day and shorter ones were named, the "no" says so, and beside it stands their own idea on days, if the lab reads it so (`withDays`, `src/intake/intake.ts`). Otherwise up to three whole ideas near it stand beside the "no" (`offers`, `src/intake/offers.ts`), and a tap sends one of them as a new draft, which is read back like any other. The search changes their words as little as it can until the reader itself understands them: small repairs (`src/intake/fixes.ts`), leaving out a whole phrase, filling in a coin or a stop. Only then a rule of ours stands in for theirs (`src/intake/rules-of-ours.ts`). What comes out is written anew (`src/intake/plain.ts`) and read once more, and has to give the very same rules. `changed` names everything that is not as they said it. What was left out is quoted there as it was typed, by the same function as in the "no". Every offer also stands up to the check that refused their words (`heldAgainst`, `src/intake/talk/talk.ts`): where that asks which of two things is meant, the offer says which one it took, and an offer that cannot say what it does otherwise is not made. An offer may be far from what somebody meant, but never point the other way or claim something about their words that is not so:

- Only whole phrases are left out. A "not" goes with all it speaks of, a number stays with what it counts, a comparison keeps what it is about, and one of two coins is never dropped in passing.
- A rule of ours has to name the same thing and point the same way. A volume that dries up brings no high volume, and a falling dominance is no falling coin.
- Whoever only sells what they have gets no short, and whoever only says when to get out gets no way in.

How well it understands people is counted on sentences nobody builds for, each with its meaning written down first. Understood wrongly counts apart from not understood, and has to stay at 0.

## Pine

`//@version=5` or `6`, and `strategy(...)`. What an order needs and the lab cannot read is refused with its line number, also when the order needs it through other lines or through an `if`. What no order needs is left out, and one note names those lines. Always refused, needed or not: `request.security`, `import`, `runtime.error`, and orders inside a loop or a function.

|           |                                                                                                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Values    | `open high low close volume hl2 hlc3 ohlc4`, numbers (also `1e-3`), `true`, `false`, `x[n]` with a fixed `n`                                                                       |
| Money     | `initial_capital` as a plain number of dollars. In another currency, or worked out, a note says that it is left out                                                                |
| Inputs    | `input`, `input.int`, `input.float`, `input.bool`, `input.source`, also inside a sum. `input.string` compared with a text: settled with the option as written, and a note names it |
| Functions | `ta.sma ema rma wma rsi stdev highest lowest change mom atr tr stoch crossover crossunder cross`, `ta.macd` and `ta.bb` into three names, `math.max min abs`                       |
| Operators | `+ - * /`, comparisons, `and or not`, `? :`                                                                                                                                        |
| Blocks    | `if`, `else if`, `else`, `switch`, also as a value (`x = if ...`), and `:=` in or outside them. `x_2` in the read-back is `x` after a change                                       |
| Position  | `strategy.position_size` compared with 0, also `[n]` candles earlier. It is what is held at the candle's close                                                                     |
| Orders    | `strategy.entry` (`when` in version 5), `strategy.close`, `strategy.close_all`, `strategy.exit` with `stop` or `limit` as a fixed share of `strategy.position_avg_price`           |

`test/unit/pine-random.test.ts` compares 1,000 random scripts, candle by candle, with a second interpreter that knows nothing of the first.

Refused because it would quietly mean something else here:

- `var`, and a changing value that looks back at itself (`x := x[1] + 1`): they keep a value from candle to candle.
- In version 5, a division by or of a whole number whose name is given twice and also changed: write two names.
- An `if` with nothing indented under it, and a name of Pine itself used for your own value (`close = ...`).
- A condition where `strategy.close` has its comment: `strategy.close("L", x < y)`.
- A stop or target for one side only, or a different one for each side, when both sides trade: the lab has one of each.
- A second `strategy.exit` for the same position. TradingView gives the whole position to the first.
- `strategy.close("B")` when `"A"` opens the same side too.
- A stop as a distance in dollars, or from another price than the entry.

Differences from TradingView:

- The stop is there from the entry on. There it starts at the first close after the entry. The target is checked when a candle closes.
- Long and short asked for at the same close: the lab does nothing, TradingView does one after the other. A close and a new entry on the same side at the same close: the lab only closes.
- A function after `?`, in an `else if` or inside an `if`, and in version 6 after `and` or `or`, is reached there only on some candles and remembers only those. Here it sees every candle. A note names the line.
- `ta.stoch` is not known when the highest and the lowest are the same, so every comparison with it is a no.
- `not` of a yes or no that is not known yet (`not up[1]` on the first candle) is a yes here.
- Prices come from Hyperliquid, and averages start where the period starts.

## Code

```js
// Called once for each closed candle, oldest first.
function onBar(bar, { position, history }) {
  // bar: { time, open, high, low, close, volume }. position: 'long', 'short' or 'flat'. history: all candles so far.
  return 'long'; // or 'short', 'flat', or nothing for no change
}
```

Values you keep outside the function stay from candle to candle. There is no `Date`, no `Math.random`, no network and no `require`. 200 ms of processor time a candle, 120 seconds for a whole test (which plays the code about ten times) and 32 MB. An error in a test names only its line and kind; the whole text comes when the idea is read in. Prices are ordinary JavaScript numbers here: they only decide, and no amount of money is made from them.

## Numbers and time

Rules and Pine are worked out in the lab's own process. So no number may get larger than 10^30: the strategy is refused with `lab.number_too_big`, the line and the candle. A lookback of 500 candles costs no more than one of 5, and work that goes on for more than 10 ms lets everybody else have a turn. The heaviest strategy the format allows (60 lines, 400 parts, lookbacks of 500) kept the others waiting for at most 76 ms in a whole test of 5,000 candles, on a busy PC. `test/unit/bounds.test.ts` measures it again.

## Where the prices come from

From the practice exchange on the same machine (`LAB_HISTORY_URL`, `packages/venue-practice/src/past-door.ts`). It is the one program that reads the real market, and live prices go first there. So the first test on a market can take some minutes: until its history is here the lab answers `lab.collecting`, goes on by itself, and the caller asks again. A closed candle never changes, so each is read once, for everybody, and kept. The exchange itself gives out only the newest 5,000 candles of a length (208 days of hours); what we have kept stays when it forgets. A new period begins on the same day all day long, and the spread is looked at once a day, or is the one of the person's own last test on that coin (`src/lab/spread.ts`). So the same words give the same cents.

A period begins on the first whole day on which the coin was traded there. The exchange also gives out candles from before that for many coins, with a volume of 0, prices from elsewhere and no funding rate, and a test on them would show a profit nobody could have made. The hour of the first funding rate decides (`History.span`). `earliest` in the draft and in `/v1/markets/:coin` says the day, a note says it before the yes, and whoever asks for earlier days gets the period from that day on. A coin with too few candles is refused with the draft, together with the length that would do.

Every result names its source, period and number of candles. A period with a hole is refused, with the longest stretch that has none.

## Is it right?

- `test/unit/by-hand.test.ts`: three strategies on real BTC hours from 19 November to 30 December 2026, worked out a second time by `test/by-hand/by_hand.py`. That is another language with another kind of number, and it shares no line with the lab. All 116 trades and every cost agree to less than a trillionth of a cent. Six planted mistakes, such as forgotten funding or a fill at the close that decided it, are all noticed.
- `test/unit/reckoning.test.ts`: random strategies on random markets against a third reckoning (`test/support/reckon.ts`).
- `test/unit/pine-random.test.ts`: random Pine scripts against a second interpreter.

## Settings

| Name                                                              | Default                     |                                                                                                                          |
| ----------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                    | none                        | A login that may write the schema `strategy_lab`                                                                         |
| `EDGE_PRINCIPAL_PUBLIC_KEY`                                       | none                        | How `svc-edge` signs who is asking. Without it the lab does not start                                                    |
| `LAB_HISTORY_URL`                                                 | none                        | The practice exchange on this machine. Anything but `http://127.0.0.1` refuses to start                                  |
| `LAB_APP_FEE_BPS`, `LAB_APP_FEE_LABEL`                            | **none, the owner decides** | Together. Blank refuses every test with `lab.app_fee_unset`. On the beta it is the fee the exchange takes (`trade.json`) |
| `LAB_TESTS_PER_HOUR`, `LAB_IDEAS_PER_HOUR`, `LAB_DRAFTS_PER_HOUR` | 120, 20, 300                | For one account. They protect the process; they are not a plan                                                           |

It runs as the room `lab` beside the beta (`tooling/beta/beta-rooms-list.mjs`), behind `/api/lab`. It is not in the container files yet: there the practice exchange would be on another machine, and the lab asks only its own.

## Commands

```
DATABASE_URL=<schema owner> pnpm db:migrate
pnpm test                                     # unit and e2e; the e2e files start Postgres and the lab
python3 test/by-hand/by_hand.py test/by-hand/btc-1h.json    # the second program
npx tsx scripts/examples.ts                   # writes the contract's example answers from a running lab
```
