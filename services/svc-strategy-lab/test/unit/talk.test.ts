import { readFileSync } from 'node:fs';
import { parseAmount } from '@intafaced/money-math';
import { describe, expect, it } from 'vitest';
import type { DraftRequest } from '@intafaced/strategy-lab-contract';
import { readBack } from '../../src/format/read-back.js';
import type { Wish } from '../../src/signal/signal.js';
import { CoinNames } from '../../src/intake/coins.js';
import { draftFrom, draftOrOffers } from '../../src/intake/intake.js';
import { Unclear } from '../../src/intake/talk/phrases.js';
import { readTalk } from '../../src/intake/talk/talk.js';
import { Refusal } from '../../src/refusal.js';
import { rulesSignal } from '../../src/signal/rules.js';
import type { Candle } from '../../src/fx.js';
import { randomCandles } from '../support/candles.js';
import { randomSentence } from '../support/sentences.js';

const LISTED =
  'BTC ETH SOL NEAR HYPE XRP DOGE LINK AVAX LTC kPEPE BNB TAO SUI GRAM ADA DOT ARB OP UNI AAVE BCH TRX TON APT INJ ATOM FIL ETC MATIC POL kSHIB kBONK WIF FET RENDER SEI TIA JUP ENA ONDO LDO CRV MKR XLM ALGO ICP HBAR kFLOKI PENDLE WLD STX IMX RUNE PYTH JTO ORDI TRUMP FARTCOIN PENGU VIRTUAL ZEC XMR GALA SAND APE DYDX GMX SNX COMP PAXG'.split(
    ' ',
  );
const names = new CoinNames(LISTED);
/** What every reading ends with, whatever was said. */
const USUAL = [
  ' It decides only when a candle closes.',
  ' It is always there.',
  ' One position at a time. It never adds to one.',
  ' Each trade uses all the money there is at that moment.',
  ' Nothing but the stop ends a long position.',
  ' Nothing but the stop ends a short position.',
];
/** The reader alone, as a person reads it back. A stop of 0% stands for one that was not named: what is risked is then worked out from 10%. */
function meaning(text: string): string {
  const { rules, settings, assumed } = readTalk(text, { stopPercent: '10' }, names);
  const { coin = 'NOCOIN', interval = assumed ?? '1h', size = { percentOfMoney: '100' }, stopPercent = '0', takeProfitPercent } = settings;
  const lines = readBack({
    format: 'strategy-lab/1',
    name: 'x',
    coin,
    interval,
    size,
    stopPercent,
    signal: rules,
    ...(takeProfitPercent === undefined ? {} : { takeProfitPercent }),
  });
  return USUAL.reduce((said, usual) => said.replace(usual, ''), lines.join(' '));
}
const why = (text: string): string => {
  try {
    return `it was read as: ${meaning(text)}`;
  } catch (error) {
    if (error instanceof Unclear) return error.message;
    throw error;
  }
};
const words = (text: string, settings?: DraftRequest['settings']) => draftFrom({ from: 'words', text, settings }, LISTED);

describe('ideas as people say them', () => {
  // Written by people and models who did not know this reader, each held against the meaning they wrote beside it.
  const said: unknown = JSON.parse(readFileSync(new URL('../fixtures/talk.json', import.meta.url), 'utf8'));
  const rows = (Array.isArray(said) ? said : []).map((r: { say: string; means: string }) => [r.say, r.means] as const);
  it('are all here', () => expect(rows.length).toBeGreaterThan(140));
  it.each(rows)('%s', (say, means) => expect(meaning(say)).toBe(means));
  // Catches: "risk 1% of equity" beside a stop at a line, tested with all the money.
  it('whoever says what a trade may lose never gets all the money in it', () => {
    const risks = rows.filter(([say]) => /\brisk(?:ing)? (?:\$?\d|only)|% of (?:equity|a \$)|costs me \d/i.test(say));
    expect(risks.length).toBeGreaterThan(3);
    for (const [say, means] of risks) expect(means, say).toContain('Each trade uses');
  });
});

describe('a sentence read wrongly is worse than one not read', () => {
  // Each of these was read wrongly once, by a reading somebody else held against what was meant.
  it.each([
    ['Buy ETH when it drops through the 50 EMA, 5% stop', 'Buy ETH when price crosses below the 50 EMA, 5% stop'],
    ['Short ETH when it breaks through the 50 EMA, 5% stop', 'Short ETH when price crosses below the 50 EMA, 5% stop'],
    [
      'Buy XRP on the 4h when rsi goes under 25, sell when it hits 65, stop 7%',
      'Buy XRP on the 4h when rsi goes under 25, sell when rsi is at 65, stop 7%',
    ],
    [
      'Buy BTC when it goes up 2 days in a row, sell when it goes down 1 day, stop 5%',
      'Buy BTC when it goes up 2 days in a row, sell when it goes down 1 day in a row, stop 5%',
    ],
    ['Buy BTC above the ichimoku cloud, sell below, stop 5%', 'Buy BTC above the ichimoku cloud, sell below the cloud, stop 5%'],
    [
      'SOL 5m, long when it dumps 2% in one candle, out at +0.4 or -0.3',
      'SOL 5m, long when it dumps 2% in one candle, take profit 0.4%, stop 0.3%',
    ],
    ['SOL 15m, take 5%, cut at 3. Buy when RSI is below 30', 'SOL 15m, take profit 5%, stop 3%. Buy when RSI is below 30'],
    ['Enter short on BTC as long as RSI is above 70, stop 5%', 'Short BTC while RSI is above 70, stop 5%'],
    ['Buy BTC at $80,000 or above, stop 5%', 'Buy BTC when price is at or above 80000, stop 5%'],
    ['Buy BTC when RSI holds beneath 30, stop 5%', 'Buy BTC when RSI is below 30, stop 5%'],
    ['Buy SOL at 20:00 UTC on Fridays, stop 5%', 'Buy SOL on friday at 20:00, stop 5%'],
    ['Buy BTC when RSI is below 30, Monday to Friday only, stop 5%', 'Buy BTC when RSI is below 30, only on weekdays, stop 5%'],
    // Which line crosses which, also when it is said the other way round.
    [
      'Buy BTC when the 200 SMA gets crossed to the upside by the 50 SMA, stop 5%',
      'Buy BTC when the 50 SMA crosses above the 200 SMA, stop 5%',
    ],
    [
      'BTC 1h. Short when the 21 EMA is crossed from above by the 9 EMA, stop 5%',
      'BTC 1h. Short when the 9 EMA crosses below the 21 EMA, stop 5%',
    ],
    [
      'BTC 1h. Give me a short on the 9 EMA cross down past the 21 EMA, stop 5%',
      'BTC 1h. Short when the 9 EMA crosses below the 21 EMA, stop 5%',
    ],
    ['BTC 1h. Buy when stoch %K crosses to >20, stop 5%', 'BTC 1h. Buy when stoch %K crosses above 20, stop 5%'],
    ['Buy BTC on rsi>30 cross from <30, stop 5%', 'Buy BTC when RSI is above 30 and RSI crosses above 30, stop 5%'],
    ['BTC 1h. Buy at 95% of the 20 SMA, stop 5%', 'BTC 1h. Buy when price is 5% below the 20 SMA, stop 5%'],
    [
      'BTC. RSI under 30 is where I buy, I bail when we print back-to-back red candles, stop 5%',
      'Buy BTC when RSI is below 30, sell after 2 red candles in a row, stop 5%',
    ],
    [
      'BTC. Would it work to buy when RSI is below 30, sell every Friday at 00:00 UTC, stop 5%',
      'Buy BTC when RSI is below 30, sell every Friday at 00:00 UTC, stop 5%',
    ],
    [
      'RSI below 30 buys ETH on 4h candles, RSI above 70 sells it, stop 5%',
      'Buy ETH on 4h candles when RSI is below 30, sell when RSI is above 70, stop 5%',
    ],
    ['BTC 1h. S: rsi(14) > 75. stop 5%', 'BTC 1h. Short when RSI is above 75. stop 5%'],
    ['Get in long on BTC whenever RSI holds beneath 30, stop 5%', 'Buy BTC when RSI is below 30, stop 5%'],
    ['Buy BTC when RSI is below 30, close at the end of 12 bars, stop 5%', 'Buy BTC when RSI is below 30, sell after 12 bars, stop 5%'],
    ['Buy SOL when it dips 6% in 4 hours, sell at +4%, 3% stop, over 2025', 'Buy SOL when it dips 6% in 4 hours, sell at +4%, 3% stop'],
    ['Buy LINK when it goes up to 30, stop 5%', 'Buy LINK when price is at or above 30, stop 5%'],
    ['SOL 1h: buy after 4 consecutive higher closes, stop 5%', 'SOL 1h: buy when it closes higher 4 candles in a row, stop 5%'],
    ["Long ETH if volume is over 2x previous candle's volume, stop 5%", 'Long ETH if volume is above 2 * volume[1], stop 5%'],
    ['Buy BTC 1h when MACD line crosses above 0, stop 5%', 'Buy BTC 1h when the MACD crosses above zero, stop 5%'],
    [
      'BTC 1d: buy at a new 20 day high, exit on a 15 day low, stop 5%',
      'BTC 1d: buy at a new 20 day high, exit when price makes a new 15 day low, stop 5%',
    ],
  ])('%s', (say, plainly) => expect(meaning(say)).toBe(meaning(plainly)));

  it.each([
    // Two things that cannot be so together, or an end that is there from the beginning.
    ['Buy BTC when RSI is below 30 and RSI is above 40, stop 5%', 'never be so'],
    ['Buy BTC when RSI is above 70, sell at RSI 70, stop 5%', 'end at the same moment'],
    ['Buy BTC when price falls 0% in a day, stop 5%', 'no move'],
    // What was not said to the end, or can be meant in two ways.
    ['Buy BTC when price crosses above 9 or below the. stop 5%', 'stops in the middle'],
    ['Buy BTC when RSI crosses above 30 and. stop 5%', 'stops in the middle'],
    ['Buy BTC when price is above the 4 hour EMA, stop 5%', 'names the candles'],
    ['Buy BTC when price is above 3 for 5 candles, stop 5%', 'hold it that long'],
    ['Buy BTC at RSI 70, stop 5%', 'which side'],
    ['Buy BTC when RSI < 30 < 50, stop 3%', 'what is compared'],
    ['Buy BTC when RSI is below 30, take 5% of my money, stop 3%', 'does not know'],
    ['Buy ETH below 3000 and again below 2800, stop 10%', 'another way in'],
    ['Buy BTC when price is above the 50 SMA and the 200 SMA, sell when it falls below the average, stop 3%', 'more than one average'],
    ['Buy PEPE below 0.00001, sell at 0.00002, stop 5%', 'a thousand coins'],
    ['Buy BTC when price crosses above the 50 SMA, sell when it touches the 20 SMA, stop 5%', 'which side'],
    ['Buy BTC when RSI is below 30 and price is above 3. Sell when it is above 70. stop 5%', 'price or the line'],
    ['Buy BTC when price is above 3. Short when price is below 2. Sell when price is above 9. stop 5%', 'which one this ends'],
    ['Buy BTC when price is above 9 or price is below 3, only if RSI is below 70 or volume is above 5. stop 5%', 'belongs together'],
    ['Buy BTC when price is above 3. No stop. Stop 5%', 'to have no stop'],
    ['Buy BTC when RSI is below 30. Sell when it goes higher. stop 5%', 'does not know'],
    // What the lab does not do is never left out in silence.
    ['Buy BTC when price is far above the 200 SMA, stop 5%', ''],
    ['Buy BTC at 4200, sell when it goes to forty four, stop 5%', ''],
    ['Buy BTC when RSI is below 30, sell at the highs, stop 5%', ''],
    ['Buy BTC when RSI is below 30, rebalance weekly, stop 5%', ''],
    ['Short ETH on a shooting star and high volume or a red candle, stop 5%', ''],
    ['Buy BTC when RSI is below 30, sell half at 5% and the rest at 10%, stop 5%', ''],
    ['Buy BTC when RSI is below 30, add more every 2% down, stop 5%', ''],
    ['Buy ETH when BTC falls 5% in a day, stop 5%', 'one market'],
    ['Buy BTC with 5x leverage when RSI is below 30, stop 5%', 'does not borrow'],
    ['ETH 1h, when the Stochastic RSI is below 20 and cross up, open long, stop 5%', 'what crosses'],
    ['Buy BTC when price falls 5% in a while, stop 5%', ''],
    ['Buy BTC when price is above 3. 3% stop of the candle', ''],
    ['Buy ETH when Elon tweets, stop 5%', ''],
    // A number or a line nobody took in, and a way out that is there from the beginning.
    ['Take a long on BTC if the 50 EMA goes from above price to below it, stop 5%', ''],
    ['BTC 1d. 50 and 200 SMAs, long the golden cross and exit on the death cross or on the golden cross, stop 5%', ''],
    ['BTC 1h. So the nine EMA, uh, once it goes down through the twenty one EMA I would short, stop 5%', ''],
    ['Buy ETH when RSI is below 30 and Elon tweets, stop 5%', ''],
    ['Do not buy ETH when RSI is above 70, stop 5%', ''],
  ])('%s', (text, reason) => {
    expect(why(text)).not.toContain('it was read as');
    expect(why(text)).toContain(reason);
    expect(() => words(text)).toThrow(Refusal);
  });

  // #20625: three ways to say it that were refused, though they were said to be read.
  it.each([
    ['Buy BTC when it falls 5% in a day, take 3% or cut it at 2%', 'Buy BTC when it falls 5% in a day, take profit 3%, stop 2%'],
    ['buy BTC when RSI is below 30, sell at +3% / -2%', 'buy BTC when RSI is below 30, take profit 3%, stop 2%'],
    ['buy BCT when RSI is below 30, sell above 55, stop 3%', 'buy BTC when RSI is below 30, sell above 55, stop 3%'],
  ])('%s', (say, plainly) => expect(meaning(say)).toBe(meaning(plainly)));
  it('a slip in a coin is named, and only two swapped letters are one', () => {
    const { notes } = words('buy BCT when RSI is below 30, stop 3%');
    expect(notes.map((n) => n.why).join(' ')).toContain('"BCT" was read as "BTC"');
    for (const other of ['BTH', 'TEH', 'SXL']) expect(() => words(`buy ${other} when RSI is below 30, stop 3%`), other).toThrow(Refusal);
  });

  // Said in an order the grammar does not know. Every word is still accounted for, and one word more is refused.
  it.each([
    ['my entry trigger is RSI under 30 on BTC, stop 5%', 'Buy BTC when RSI is below 30, stop 5%'],
    // Days are days, also on candles of an hour.
    [
      'BTC 1h. price gets above its highest high in the last 7 days, long it, stop 5%',
      'BTC 1h. Buy when the close is above the highest high of the previous 7 days, stop 5%',
    ],
    ['BTC 1h. a fresh 7 day low it prints, there I buy, stop 5%', 'BTC 1h. Buy at a new 7 day low, stop 5%'],
    ['BTC 1h. for a long I need price above its 20 day ema, stop 5%', 'BTC 1h. Buy when price is above the 480 EMA, stop 5%'],
    ['BTC: 95 percent of the 20 SMA or less is where I buy, stop 5%', 'Buy BTC when price is 5% below the 20 SMA, stop 5%'],
    ['SOL. RSI goes from under 30 to over 30, enter long, stop 5%', 'Buy SOL when RSI crosses above 30, stop 5%'],
    ['ETH 4h. A buy as the supertrend turns up from down, stop 5%', 'ETH 4h. Buy when the supertrend turns green, stop 5%'],
    [
      'as soon as the MACD line pokes above its signal line I go long ETH, stop 5%',
      'Buy ETH when the MACD crosses above its signal line, stop 5%',
    ],
  ])('a second look: %s', (say, plainly) => {
    expect(meaning(say)).toBe(meaning(plainly));
    for (const more of ['unless it rains', 'until wednesday', 'not', '77', 'frobnicate'])
      expect(why(say.replace(', stop', ` ${more}, stop`)), more).not.toBe(`it was read as: ${meaning(plainly)}`);
  });

  // `talk/gist.ts` writes its units once, without an "s": `talk/plain-text.ts` has taken the "s" off before.
  it.each([
    [
      'BTC 1h. Buy when it closes above the last 10 candles high, stop 5%',
      'BTC 1h. Buy when it closes above the last 10 candle high, stop 5%',
    ],
    ['BTC 1h. there I buy, a new 7 days low it prints, stop 5%', 'BTC 1h. there I buy, a new 7 day low it prints, stop 5%'],
    [
      'BTC 1h. price under its lowest low of 20 candles, long it, stop 5%',
      'BTC 1h. Buy when the close is below the lowest low of the previous 20 candles, stop 5%',
    ],
    ['Short SOL after 3 days higher closes, stop 5%', 'Short SOL after 3 day higher closes, stop 5%'],
    ['BTC 1h. 3 red candles in a row, there I buy, stop 5%', 'BTC 1h. Buy after 3 red candle in a row, stop 5%'],
  ])('one or many, it means the same: %s', (many, one) => expect(meaning(many)).toBe(meaning(one)));

  // Catches: "Start with $10,000" as $10,000 in each trade.
  it.each(['Start with $10,000', 'Start with $10,000 and reinvest profits', 'starting capital $10,000', 'starting balance: 10000 usd'])(
    '%s is the money in the account, and no size',
    (start) => {
      const { strategy } = words(`Buy BTC when RSI is below 30, stop 3%. ${start}.`);
      expect(strategy.size).toEqual({ percentOfMoney: '100' });
    },
  );
  // Catches: an amount somebody named to begin with, dropped or taken as the size, while the test began with $1,000 (#20838).
  it.each([
    ['Start with $10,000', '10000'],
    ['start with $10,000.50', '10000.50'],
    ['Start with 10k', '10000'],
    ['Start with $1.5 million', '1500000'],
    ['My account is $10,000', '10000'],
    ['I have $10,000', '10000'],
    ['with a $10k portfolio', '10000'],
    ['$10,000 starting capital', '10000'],
    ['Test it with $10,000', '10000'],
  ])('%s: the test begins with exactly that, wherever it stands', (start, money) => {
    const idea = 'Buy BTC when it falls 5% in a day, sell when it is up 3%, stop 4%';
    for (const text of [`${start}. ${idea}.`, `${idea}. ${start}.`]) {
      const { startMoney, strategy } = words(text);
      expect([startMoney, strategy.size], text).toEqual([money, { percentOfMoney: '100' }]);
      expect(strategy.signal, text).toEqual(words(idea).strategy.signal);
    }
  });
  // Catches: a stop cut out of the sentence together with the amount beside it, and then called missing (#21008).
  it.each(['stop at 5%', 'stop at 7%', 'stop at 4%', '5% stop'])('%s and the amount stand in one sentence, and both are read', (stop) => {
    const [percent] = /\d/.exec(stop) ?? [];
    for (const start of ['start with $500', 'I have $500', 'my account is $500'])
      for (const idea of ['Buy BTC on the 5 minute chart when the price is above 1000', 'Buy BTC when RSI is below 30'])
        for (const text of [
          `${idea}, ${stop}, ${start}`,
          `${idea}, ${stop} and ${start}`,
          `${idea}, ${start}, ${stop}`,
          `${stop}, ${start}. ${idea}`,
        ]) {
          const { startMoney, strategy } = words(text);
          expect([startMoney, strategy.stopPercent, strategy.size], text).toEqual(['500', percent, { percentOfMoney: '100' }]);
          expect(strategy.signal, text).toEqual(words(`${idea}, ${stop}`).strategy.signal);
        }
  });
  it('a rule in the same sentence as the amount stays a rule', () => {
    for (const rule of ['Buy when the 14 RSI is below 30', 'Buy when the 20 EMA is above the 50 EMA'])
      expect(words(`${rule}, start with $500. BTC on the 1 hour chart, stop at 3%.`), rule).toMatchObject({
        startMoney: '500',
        strategy: { signal: words(`${rule}. BTC on the 1 hour chart, stop at 3%.`).strategy.signal },
      });
  });
  it('an amount beside another number is that of the account, and no amount named stays unnamed', () => {
    const idea = 'Buy BTC when RSI is below 30, stop 4%.';
    expect(words(`${idea} Start with $10,000 and use $500 per trade.`)).toMatchObject({
      startMoney: '10000',
      strategy: { size: { usd: '500' } },
    });
    expect(words(`${idea} Risk 1% of my $15k account.`)).toMatchObject({
      startMoney: '15000',
      strategy: { size: { percentOfMoney: '25' } },
    });
    // Once as itself and once in passing: it is one amount, and never the 2 before its "million".
    expect(words(idea + ' I have a $2 million account.')).toMatchObject({ startMoney: '2000000' });
    expect(words(idea + ' Risk 1% of a $1.5 million account.')).toMatchObject({ startMoney: '1500000' });
    expect(() => words('Buy BTC when RSI is below 30, sell when I have $500. Stop 4%.')).toThrow();
    expect(words(idea)).not.toHaveProperty('startMoney');
    expect(words(`${idea} Use $500 per trade.`)).not.toHaveProperty('startMoney');
  });
  it.each([
    ['Start with $5', 'at least $10'],
    ['Start with $3 billion', 'at most $1,000,000,000'],
    ['Start with $10,000. My budget is $5,000', 'two amounts to start with'],
    ['Risk 1% of my $15k account. Start with $10,000', 'two amounts to start with'],
    ['Starting at $50,000', 'does not know these words'],
  ])('%s is asked about, and no other amount is tested', (start, why) =>
    expect(() => words(`Buy BTC when RSI is below 30, stop 4%. ${start}.`)).toThrow(why),
  );
  it('and "with $500" beside a "start" is a size', () =>
    expect(words('start with BTC, buy when RSI is below 30, with $500, stop 3%').strategy.size).toEqual({ usd: '500' }));

  // Found by going through one kind of clause after the other. Each of these was read as something else before.
  it.each([
    // What has to stay so while it is held ends it, and is nothing the entry needs.
    [
      'Buy SOL when RSI goes above 60, hold it as long as RSI stays over 45, stop 5%',
      'Buy SOL when RSI goes above 60. Sell when RSI is at or below 45, stop 5%',
    ],
    [
      'Buy SOL when RSI goes above 60, stay long while price is above the 20 EMA, stop 5%',
      'Buy SOL when RSI goes above 60. Sell when price is at or below the 20 EMA, stop 5%',
    ],
    [
      'Short SOL when RSI goes below 40, hold it as long as RSI stays under 55, stop 5%',
      'Short SOL when RSI goes below 40. Cover when RSI is at or above 55, stop 5%',
    ],
    [
      'BTC long Monday 00:00 UTC to Wednesday 00:00 UTC, stop 5%',
      'Buy BTC on Monday at 00:00 UTC, sell on Wednesday at 00:00 UTC, stop 5%',
    ],
    ['Buy BTC 08:00 UTC to 20:00 UTC, stop 5%', 'Buy BTC at 08:00 UTC, sell at 20:00 UTC, stop 5%'],
    // A state is no crossing.
    ['Buy SOL 1d when RSI is below 30 and MACD is positive, stop 5%', 'Buy SOL 1d when RSI is below 30 and MACD is above zero, stop 5%'],
    [
      'Buy SOL 1d when RSI is below 30 and MACD is green, stop 5%',
      'Buy SOL 1d when RSI is below 30 and MACD is above its signal line, stop 5%',
    ],
    // What opens is the open, and what closes is the close, whatever was spoken of before.
    [
      'Buy BTC when the low is below the 20 EMA and it closes above it, stop 5%',
      'Buy BTC when the low is below the 20 EMA and the close is above the 20 EMA, stop 5%',
    ],
    [
      'Buy BTC when price is above both the 9 EMA and the 21 EMA, stop 5%',
      'Buy BTC when price is above the 9 EMA and price is above the 21 EMA, stop 5%',
    ],
    [
      'Buy BTC when volume is 1.5 times the 50 candle average, stop 5%',
      'Buy BTC when volume is at least 1.5 times its 50 candle average, stop 5%',
    ],
    [
      'Buy BTC on the first red day after three green days, stop 5%',
      'BTC daily. Buy on the first red candle after three green candles, stop 5%',
    ],
    [
      'Buy ETH when RSI is below 30, trail by 2% after 5% profit, stop 5%',
      'Buy ETH when RSI is below 30, once it is up 5% trail by 2%, stop 5%',
    ],
  ])('one clause: %s', (say, plainly) => expect(meaning(say)).toBe(meaning(plainly)));
  it('what opens, comes up to a line, is down on the day or trails later is read as that', () => {
    expect(meaning("Buy BTC when it opens above yesterday's high, stop 5%")).toContain(
      'the opening price is above the high of the candle before',
    );
    expect(meaning('Buy BTC when the close is the highest in 20 days, stop 5%')).toContain(
      'the highest closing price of the 20 candles before',
    );
    expect(meaning('Buy ETH when price comes up to the 50 EMA, stop 5%')).toContain('the high is at or above');
    expect(meaning('Buy ETH at 9am UTC, stop 5%')).toContain('it is 09:00 UTC');
    expect(why('Buy ETH every day except Monday, stop 5%')).not.toContain('it was read as');
    expect(meaning("Buy ETH at 14:00 UTC if it's down on the day, stop 5%")).toContain('below the open of the day so far (UTC)');
    expect(meaning('Buy ETH when RSI is below 30, once it is up 5% trail by 2%, stop 5%')).toContain(
      '(the highest price since the entry is at or above 5% above the price at the entry) and (the closing price is more than 2% below the highest price since the entry)',
    );
  });
  it.each([
    "Buy BTC when it's bullish, stop 5%",
    'Buy BTC when RSI is below 30 and go short, stop 4%',
    'Buy ETH when RSI is below 30, exit when 8 < 21, stop 2%',
    'Buy ETH when ATR is above 50, stop 2%',
    'BTC buy when RSI is below 30, then sell, stop 3%',
    'Buy BTC when the price is above the 50 SMA and the price is below the 50 SMA, stop 5%',
    'Buy BTC when RSI is below 30, wait for a green candle, then enter, stop 5%',
    'Buy SOL 1h when volume is higher than the previous day, stop 3%',
    "BTC 1h buy when it closes in the bottom 10% of the day's range, sell after 3 hours, stop 3%",
    'Sell all my ETH if it drops below 3000, stop 5%',
    'Buy SOL after the 2nd red day, stop 5%',
    'Short BTC. Buy when RSI is below 30. Stop 4%',
    'Long SOL when RSI crosses above 50, short when RSI crosses below 50, only when volume is above average, stop 3%',
    'Buy BTC when momentum is positive, stop 5%',
    'Buy BTC when RSI is below 30 and sell 3 candles after RSI goes above 70, stop 5%',
    'Buy BTC when RSI is below 30, sell at the end of the week, stop 5%',
    'Buy BTC when price drops less than 5% in a day, stop 5%',
    'Buy BTC when price is less than 2% above the 50 EMA, stop 5%',
    'Buy BTC when stochastic crosses up below 20, stop 5%',
    'Buy BTC when the 9 EMA crosses above the 21 EMA, sell when it is below the 50, stop 5%',
    'Buy BTC 3% below the 20 EMA and sell 3% above it, stop 5%',
    'Buy ETH when it is up 5% three days in a row, stop 5%',
    'Buy ETH when it gains 5% after losing 5%, stop 5%',
    'Buy ETH when RSI is below 30, hold 3 days then sell if RSI is above 50, stop 5%',
    'Buy ETH when RSI is below 30, sell if RSI is above 50 after 3 days, stop 5%',
    'Buy ETH when RSI is below 30, stop 5%, target 10% then trail 3%',
    'Buy ETH when price fails at the 50 EMA, stop 5%',
    'Short ETH when price drops to the 50 EMA, stop 5%',
  ])('asked about, and not guessed: %s', (say) => expect(why(say)).not.toContain('it was read as'));

  // The reader's own tests on 31 December 2026: "momentum" was left out as small talk, and the price or the RSI stood in its place (#20891).
  describe('momentum is never left out', () => {
    it.each([
      'momentum is above 5',
      'momentum is at its lowest in 20 candles',
      'momentum is at a 20 candle low',
      'momentum drops to its lowest in 20 candles',
      'the momentum crosses above 0',
      'price momentum > 5',
      'SOL momentum is above 5%',
      'momentum on the 4 hour chart is above 5',
      'momentum is positive',
      'momentum is falling for 3 candles',
      'momentum is above the 20 EMA',
      'momentum has been above 5 for 3 candles',
      'the 20 candle low of momentum is hit',
      'it has momentum above 5',
      'momentum: above 5',
      'RSI is below 30 and momentum is above 5',
      'momentum is above 5 and RSI is below 30',
      'RSI is below 30, sell when momentum is below 0',
      'daily momentum is above 5%',
      'mom is above 5',
      // Taken for a remark, it became "and the RSI is above 0".
      'the RSI is above 50 so momentum is positive',
      'momentum trades above 5',
      'momentum is above 5, sell when 10 day momentum is below 0',
    ])('%s: asked over how many candles', (rule) => {
      const said = why(`Buy SOL when ${rule}, stop 3%`);
      expect(said).toContain('Say over how many, as "10 candle momentum"');
    });
    it('a person sees the word they wrote', () => {
      let problems: readonly { readonly text: string }[] = [];
      try {
        words('Buy SOL when Momentum turns positive, stop 3%');
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        problems = error.more.problems ?? [];
      }
      expect(problems).toEqual([expect.objectContaining({ text: 'Momentum' })]);
    });
    // The answers to that question.
    it.each([
      ['10 candle momentum is above 5', 'is above 5'],
      ['momentum (10) is above 5', 'is above 5'],
      ['momentum over 10 candles is above 5%', 'is above 5'],
      ['momentum on 10 candles is above 5', 'is above 5'],
      ['momentum with a length of 10 is above 5', 'is above 5'],
      ['mom(10) is above 5', 'is above 5'],
      ['momentum of the last 10 candles is above 5%', 'is above 5'],
      ['momentum is above 5% over the last 10 candles', 'is above 5'],
      // Once read as 10 green candles in a row.
      ['10 candle momentum is positive', 'is above 0'],
      ['10 candle momentum turns negative', 'crosses below 0'],
      [
        '10 candle momentum is at its lowest in 20 candles',
        'is at or below the lowest of the change of the close over 10 candles in percent over 20 candles',
      ],
    ])('%s: the change over 10 candles', (rule, is) => {
      expect(meaning(`Buy SOL when ${rule}, stop 3%`)).toContain(
        `Buy (go long) when the change of the close over 10 candles in percent ${is}.`,
      );
    });
    it('named again without its length, it is the same one', () => {
      const said = meaning('Buy SOL when 10 candle momentum is above 5, sell when momentum turns negative, stop 3%');
      expect(said).toContain('Leave the long position when the change of the close over 10 candles in percent crosses below 0.');
      // Two lengths were named, so it can be either.
      expect(
        why('Buy SOL when 10 candle momentum is above 5 and 20 candle momentum is above 5, sell when momentum is below 0, stop 3%'),
      ).toContain('Say over how many');
    });
    it('the rate of change is asked about by the name they gave it', () => {
      expect(why('Buy SOL when ROC is above 5, stop 3%')).toContain('"10 candle ROC"');
      expect(() => words('Buy SOL when the rate of change is above 5, stop 3%')).toThrow(Refusal);
    });
    it('"momentum is above 5% over a day" is the change of a day', () => {
      const said = meaning('Buy SOL when momentum is above 5% over 1 day, stop 3%');
      expect(meaning('Buy SOL when momentum is above 5% over a day, stop 3%')).toBe(said);
      expect(said).toContain('the change of the close over');
    });
    it.each([
      ['Momentum strategy: buy SOL when RSI crosses above 50, stop 3%', 'the RSI of the closing price over 14 candles crosses above 50'],
      ['Momentum: buy SOL when RSI crosses above 50, stop 3%', 'the RSI of the closing price over 14 candles crosses above 50'],
      ['Buy SOL on a momentum breakout above 150, stop 3%', 'the closing price crosses above 150'],
      ['Buy SOL with momentum when price is above 150, stop 3%', 'the closing price is above 150'],
      ['Buy SOL on momentum at the 20 candle high, stop 3%', 'the closing price is above the highest high of the 20 candles before'],
      ['I like momentum, buy SOL when it is above 150, stop 3%', 'the closing price is above 150'],
      ['I trade momentum. Buy SOL when price is above 150, stop 3%', 'the closing price is above 150'],
    ])('beside a rule it still changes nothing: %s', (say, means) => expect(meaning(say)).toContain(`Buy (go long) when ${means}.`));
  });

  // Found beside #20910: small talk was left out where it is what the rule is about, and the price or the RSI stood in its place (#20911).
  describe('a word that is no line is never read as the price or as the line before it', () => {
    it.each([
      ['performance is above 5', 'performance'],
      ['winrate is above 50', 'winrate'],
      ['results are above 5', 'results'],
      ['RSI is below 30 and the trend is above 5', 'trend'],
      ['RSI is below 30 and performance is above 5', 'performance'],
      ['RSI is below 30 or performance is above 5', 'performance'],
      ['RSI is below 30 with the trend above 5', 'trend'],
      ['RSI is below 30 plus the trend above 5', 'trend'],
      ['RSI is below 30 and crypto is above 5', 'crypto'],
      ['performance beats 5', 'performance'],
      ['RSI is below 30, sell when performance is above 5', 'performance'],
      ['RSI is below 30, sell when winrate hits 70', 'winrate'],
      ['RSI is below 30, sell when the trade is above 5', 'trade'],
      ['performance is above 5 and RSI is below 30', 'performance'],
      ['performance > 5', 'performance'],
      ['performance: above 5', 'performance'],
      ['above 5 performance', 'performance'],
      ['performance of SOL is above 5%', 'performance'],
      ['performance today is above 5', 'performance'],
      ['performance has been well above 5', 'performance'],
      ['performance will be above 5', 'performance'],
      ['performance rises 5% in a day', 'performance'],
      ['performance is at its lowest in 20 candles', 'performance'],
      ['performance falls below the 20 EMA', 'performance'],
      ['the trend is above the 200 EMA', 'trend'],
    ])('%s: asked about "%s"', (rule, word) => {
      let problems: readonly { readonly text: string; readonly why: string }[] = [];
      try {
        words(`Buy SOL when ${rule}, stop 3%`);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        problems = error.more.problems ?? [];
      }
      expect(problems).toEqual([expect.objectContaining({ text: word, why: expect.stringContaining('no line by this name') })]);
    });
    // Words that really say nothing, and the same small talk where no rule is about it.
    it.each([
      ['Buy SOL when it is now above 5, stop 3%', 'the closing price is above 5'],
      ['Buy SOL when the market is above 5, stop 3%', 'the closing price is above 5'],
      ['Buy SOL when it honestly is above 5, stop 3%', 'the closing price is above 5'],
      ['Buy SOL when SOL is above 5, stop 3%', 'the closing price is above 5'],
      ['Trend strategy: buy SOL when price is above 5, stop 3%', 'the closing price is above 5'],
      ['I like the trend, buy SOL when it is above 5, stop 3%', 'the closing price is above 5'],
      ['My friend says buy SOL when it is above 5, stop 3%', 'the closing price is above 5'],
      ['Buy SOL on a breakout above 150, stop 3%', 'the closing price crosses above 150'],
      [
        'Buy SOL when the swing falls below the 20 EMA, stop 3%',
        'the closing price crosses below the exponential average of the closing price over 20 candles',
      ],
    ])('still read: %s', (say, means) => expect(meaning(say)).toContain(`Buy (go long) when ${means}.`));
    it('"it" and "the trade is up" still speak of what they did', () => {
      const RSI = 'the RSI of the closing price over 14 candles';
      expect(meaning('Buy SOL when RSI is below 30, sell when it is above 70, stop 3%')).toContain(`when ${RSI} is above 70.`);
      expect(meaning('Buy SOL when RSI is below 30, sell when the trade is up 5%, stop 3%')).toContain(
        'Target: it leaves at the first close that is 5% or more in profit.',
      );
      expect(meaning('Buy SOL when the MACD is above 0 and the signal is above 0, stop 3%')).toContain("the MACD's signal line");
    });
  });

  // A beta walk on 31 December 2026: "at its lowest" was taken for the price, whoever stood before it (#20876).
  describe('what stands at its lowest is what was named', () => {
    const RSI = 'the RSI of the closing price over 14 candles';
    const low = (n: number) => `${RSI} is at or below the lowest of ${RSI} over ${n} candles`;
    const high = (n: number) => `${RSI} is at or above the highest of ${RSI} over ${n} candles`;
    const priceLow = (n: number) => `the closing price is below the lowest low of the ${n} candles before`;
    const priceHigh = (n: number) => `the closing price is above the highest high of the ${n} candles before`;
    it.each([
      ['RSI is at its lowest in 20 candles', low(20)],
      ['the 14 RSI is at its lowest of the last 30 candles', low(30)],
      ['RSI (14) is at its lowest level in the last 20 candles', low(20)],
      ['RSI is at its lowest since 20 candles', low(20)],
      ['RSI drops to its lowest in 20 candles', low(20)],
      ['RSI is at its highest in 20 candles', high(20)],
      ['RSI is below 30 and at its lowest in 20 candles', `(${RSI} is below 30) and (${low(20)})`],
      ['RSI is at its lowest in 20 candles or price is at its lowest in 50 candles', `(${low(20)}) or (${priceLow(50)})`],
      ['RSI is at its lowest in 20 candles or the close is at its lowest in 50 candles', `(${low(20)}) or (${priceLow(50)})`],
      ['RSI is below 30 and price is at its lowest in 20 candles', `(${RSI} is below 30) and (${priceLow(20)})`],
      ['RSI crosses above 30 with price at its lowest in 20 candles', `(${RSI} crosses above 30) and (${priceLow(20)})`],
      ['it is at its lowest in 20 candles', priceLow(20)],
      ['CCI is at a 20 candle low', 'the CCI over 20 candles is at or below the lowest of the CCI over 20 candles over 20 candles'],
      ['volume is at its highest in 20 candles', 'the volume is at or above the highest of the volume over 20 candles'],
      [
        'volume is above average and at its highest in 20 candles',
        '(the volume is above the simple average of the volume over 20 candles) and (the volume is at or above the highest of the volume over 20 candles)',
      ],
    ])('%s', (when, means) => expect(meaning(`Buy SOL when ${when}, stop 3%`)).toContain(`Buy (go long) when ${means}. `));
    it.each([
      ['it is at its highest in 20 candles', high(20)],
      ['it is the highest in 20 candles', high(20)],
      ['it makes a 20 candle high', high(20)],
      ['price is at its highest in 20 candles', priceHigh(20)],
    ])('and sell when %s', (when, means) =>
      expect(meaning(`Buy SOL when RSI is at its lowest in 20 candles, sell when ${when}, stop 3%`)).toContain(
        `Leave the long position when ${means}.`,
      ),
    );
    it('an average has a lowest of its own, and "above it" is above the average', () => {
      const average = 'the exponential average of the closing price over 20 candles';
      expect(meaning('Buy SOL when the 20 EMA is at its highest in 50 candles and price is above it, stop 3%')).toContain(
        `(${average} is at or above the highest of ${average} over 50 candles) and (the closing price is above ${average})`,
      );
    });
    it.each(['VWAP', 'the lower Bollinger band', 'the 50 SMA'])('%s is no price', (line) => {
      const said = meaning(`Buy SOL when ${line} is at its lowest in 20 candles, stop 3%`);
      expect(said).toMatch(/Buy \(go long\) when (.+) is at or below the lowest of \1 over 20 candles\./);
      expect(said).not.toContain('the lowest low');
    });
    it('one candle is always at its own lowest, so that is asked about', () =>
      expect(why('Buy SOL when RSI is at its lowest in 1 candle, stop 3%')).toContain('Say of how many candles'));
  });
  it('the price at the open, the highest low and a closing high are not the usual ones', () => {
    expect(meaning('Buy BTC when the open is above the 6 EMA, stop 5%')).toContain('the opening price is above');
    expect(meaning('Buy BTC when price crosses above the highest low of the last 5 candles, stop 5%')).toContain('the highest low of');
    expect(meaning('Buy BTC when price crosses above the 20 day closing high, stop 5%')).toContain('highest closing price');
    expect(meaning('ADA 1d RSI<30 buy, RSI>65 sell, SL 8%')).toContain('Market: ADA, on 1 day candles.');
    expect(words('ADA 1d RSI<30 buy, RSI>65 sell, SL 8%').strategy.interval).toBe('1d');
  });

  it('the settings somebody names are the ones used, and yesterday is not today', () => {
    expect(meaning('Buy BTC when price closes below the lower band of BB(20, 2.5), stop 5%')).toContain('2.5 deviations');
    expect(meaning('SOL 1d: buy when RSI is below 30, stop at the previous candle low')).toContain(
      'low of the candle before as it was at the entry',
    );
    const cross = meaning('BTC 8/21 EMA crossover, long and short, stop 5%');
    expect(cross).toMatch(/Buy \(go long\) when [^.]* 8 candles crosses above/);
    expect(cross).toMatch(/Sell short when [^.]* 8 candles crosses below/);
  });

  it('brackets, "and" and "or" are read as written, or not at all: random sentences against a separate evaluation', () => {
    const wrong: string[] = [];
    let read = 0;
    // More are refused since "A and B or C" counts only where it is plain what belongs together: so more are tried.
    for (let seed = 1; seed <= 800; seed += 1) {
      const bars = randomCandles(seed, 40, 3_600_000);
      const [entry, exit] = [randomSentence(seed, bars), randomSentence(seed + 10_000, bars)];
      const text = `BTC on 1h candles, 3% stop. Buy when ${entry.text}. Close the long when ${exit.text}.`;
      if (why(text).startsWith('it was read as') === false) continue;
      read += 1;
      const signal = rulesSignal(readTalk(text, {}, names).rules);
      bars.forEach((b, i) => {
        const said = signal.next(b, 'long') as Wish;
        if (said.enterLong !== entry.at(i) || said.exitLong !== exit.at(i)) wrong.push(`${seed}/${i}: ${text}`);
      });
    }
    expect(wrong).toEqual([]);
    expect(read).toBeGreaterThan(30);
  });
});

describe('what was not said is filled in openly, or asked for', () => {
  it('the usual lengths, candles and size stand in the notes', () => {
    const d = words('buy btc when it dips 5%, get out up 4%, stop 3%');
    const notes = d.notes.map((n) => n.why).join(' ');
    expect(notes).toContain('You did not say in what time it falls by 5%, so the lab looks at 24 hours.');
    expect(notes).toContain('no length of candle');
    expect(d.notNamed.length).toBeGreaterThan(0);
  });
  it('what is risked decides the size, and what is won is a multiple of it', () => {
    const { strategy } = words('SOL: buy when the 20 ema crosses over the 50 ema, stop 4%, risk 2% per trade, target 2R');
    expect(strategy).toMatchObject({ stopPercent: '4', takeProfitPercent: '8', size: { percentOfMoney: '50' } });
    expect(why('SOL: buy when the 20 ema crosses over the 50 ema, stop 1%, risk 2% per trade')).toContain('does not borrow');
  });
  // Catches: a target in R worked out from a stop line further away than the stop in percent, so more than R (#20877). No type or schema sees it.
  it.each([
    // The line is 20% away and the stop in percent 5%: 2R is 10%. At 3% the line is closer: 2R is 6%.
    ['Buy SOL when price crosses above 150, stop at the 10 candle low or 5% max, take profit at 2R', true, 20, 10],
    ['Buy SOL when price crosses above 150, stop at the 10 candle low or 5% max, take profit at 2R', true, 3, 6],
    ['Buy SOL when price crosses above 150, stop at the 10 candle low, at most 5% away, take profit at 2R', true, 20, 10],
    ['Short SOL when price crosses below 150, stop at the 10 candle high or 5% max, whichever is tighter. Target 2.5R', false, 20, 12.5],
    ['Short SOL when price crosses below 150, stop at the 10 candle high or 5% max, whichever is tighter. Target 2.5R', false, 3, 7.5],
  ])('%s (long: %s): with the line %d percent away the target is at %d percent', (text, long, line, target) => {
    const { strategy, notes } = words(text);
    expect(strategy.stopPercent).toBe('5');
    expect(notes.map((n) => n.why).join(' ')).toContain('or 5% where the line is further away than that');
    if (strategy.signal.kind !== 'rules') throw new Error('no rules');
    const signal = rulesSignal(strategy.signal);
    const way = long ? 1 : -1;
    let hour = 0;
    const at = (price: number, far = price): Candle => {
      const [o, h, l, c] = [price, Math.max(price, far), Math.min(price, far), price].map((n) => parseAmount(String(n))) as [
        bigint,
        bigint,
        bigint,
        bigint,
      ];
      return { t: (hour += 3_600_000), o, h, l, c, v: parseAmount('1') };
    };
    const entry = long ? 151 : 149;
    const before = Array.from({ length: 12 }, () => at(entry - way * 2, entry * (1 - (way * line) / 100)));
    const wishes = [...before, at(entry)].map((bar) => signal.next(bar, 'flat') as Wish);
    const side = long ? 'long' : 'short';
    expect(wishes.at(-1)?.[long ? 'enterLong' : 'enterShort']).toBe(true);
    const leaves = (percent: number): boolean =>
      (signal.next({ ...at(entry * (1 + (way * percent) / 100)), o: parseAmount(String(entry)) }, side) as Wish)[
        long ? 'exitLong' : 'exitShort'
      ];
    expect([leaves(target - 0.1), leaves(target + 0.1)]).toEqual([false, true]);
  });
  it.each([
    ["Buy SOL when price breaks today's high, stop 5%", 'the high of the day so far (UTC) 1 candle earlier'],
    ["Buy SOL when it touches today's low, stop 5%", 'the low of the day so far (UTC) 1 candle earlier'],
    ['Buy SOL if price rises 3% from the low of the day, stop 5%', 'more than 3% above the low of the day so far'],
    [
      'Buy SOL when price breaks the 20 day high, exit when it falls back below, stop 5%',
      'the highest high of the 20 candles before as it was',
    ],
    [
      'Buy SOL when price breaks the high of the last 50 candles, sell when it closes back below that high, stop 5%',
      'as it was at the entry',
    ],
    ["Buy SOL if yesterday's close was below its open, stop 5%", 'is below the opening price of the candle before'],
    ['Buy SOL if yesterday closed below the 20 EMA and today closes above, stop 5%', 'over 20 candles 1 candle earlier) and (the closing'],
    ['Buy SOL if price drops 5% in a day and then turns green, stop 5%', 'is more than 5% below where it was 24 candles earlier'],
    ['Buy SOL at 50% retracement of the last 20 candles, stop 5%', '0.5 times (the highest of the high over 20 candles'],
    ['Buy SOL if price is in the bottom 20% of its 30 day range, stop 5%', 'the lowest of the low over 30 candles + 0.2 times'],
    ['Buy SOL when price closes below the 20 SMA two days in a row, stop 5%', 'over 20 candles, 2 candles in a row'],
    ['Buy SOL when price breaks the 20 day high by 1%, stop 5%', 'more than 1% above the highest high of the 20 candles before'],
    ['Buy SOL when price breaks the 20 day high on double volume, stop 5%', 'the volume is at or above 2 times'],
    ['Buy SOL if price is above the 20, 50 and 200 EMA, stop 5%', 'average of the closing price over 200 candles'],
    [
      'Buy SOL if the previous candle closed below the 20 EMA and this one closes above it, stop 5%',
      '1 candle earlier) and (the closing price is above',
    ],
    ['Buy SOL when RSI goes back above 35 after dipping below 30, stop 4%', 'over 14 candles over 10 candles is below 30'],
    ['Buy SOL when its 14 day RSI crosses above 30, stop 4%', 'on 1 day candles'],
    ['if btc drops 3% on the 1h chart then buy it, stop 4%', 'more than 3% below where it was 1 candle earlier'],
    [
      'LINK 1h Williams %R(14) crosses above -80 -> buy. Exit when Williams %R crosses below -20 or 3% stop loss.',
      'crosses below minus 20',
    ],
    ['SOL 4h: short when close < 20-bar low. Stop at 10-bar high or 5% max, whichever is tighter. Target 2.5R.', '2.5 times'],
    ['Buy BTC if RSI crosses above 60, stop 6%. Exit longs on close < 10-bar low.', 'the lowest low of the 10 candles before'],
    ['Buy SOL when Bollinger band width is at a 50 bar low, stop 3%', 'is at or below the lowest of 100 times'],
    [
      'ETH 1h. Buy when RSI crosses above 60 and volume bigger than 20 bar average, stop 4%',
      'the simple average of the volume over 20 candles',
    ],
    [
      'Buy SOL when RSI crosses above 60, sell when a red candle closes below the 20 EMA, stop 4%',
      'closes lower than it opened and (the closing',
    ],
    ['ADA 4h hull 55 turns green then long, turns red then short. Stop 4%', 'Sell short when the Hull average of 55 candles is below'],
    ['Buy BTC when the 20 bar mean volume is lower than current volume, stop 5%', 'over 20 candles is below the volume'],
    ['Buy BTC when RSI is below 30 and sell after RSI has been above 70 for 3 candles, stop 5%', 'is above 70, 3 candles in a row'],
    ['Buy BTC when the MACD histogram turns positive, sell when it turns negative, stop 5%', 'histogram (12, 26, 9) crosses below 0'],
    ['Buy BTC when the MACD turns green, sell when it turns red, stop 5%', 'signal line (12, 26, 9). Stop'],
    ['Buy TON when the Supertrend turns green, sell when it turns red, stop 6%', 'crosses below the supertrend line'],
    ['Buy BTC when RSI is between 30 and 40 and rising, stop 4%', 'is above the RSI of the closing price over 14 candles 1 candle earlier'],
    ['Buy BTC when there is a hammer at the 20 day low, stop 4%', 'the low is at or below the lowest low of the 20 candles before'],
    ["Buy BTC if it hasn't dropped more than 5% this week, stop 5%", 'when not (the closing price is more than 5% below'],
    ['Long SOL if price holds above 150 for 4 hours, stop 3%', 'is above 150, 4 candles in a row'],
    ['Long when BTC crosses above its 50 day, short when it crosses below, stop 5%', 'Sell short when the closing price crosses below'],
    [
      'Buy SOL when RSI crosses above 50. Sell when RSI crosses below 40. Only when volume is above average. Stop 3%',
      'crosses above 50) and (the volume',
    ],
    [
      'Long SOL when RSI crosses above 50, short when RSI crosses below 50. Only trade when ADX is above 25. Stop 3%',
      'crosses below 50) and (the ADX',
    ],
    ['Buy BTC when RSI turns up from below 30, stop 4%', '1 candle earlier and ('],
    ['ETH 15m: ema 8 > ema 21 > ema 55 long, stop 2%, exit when 8 < 21', 'over 8 candles is below'],
    ['ETH 1h, buy when it is up 3% from the close of yesterday, stop 2%', 'more than 3% above the close of the day before'],
    ['Buy ETH when RSI is above its 14 candle average, stop 2%', 'above the simple average of the RSI'],
    ['Buy ETH when ATR is rising, stop 2%', 'average true range over 14 candles 1 candle earlier'],
    [
      'Sell all my ETH when it drops 5% in a day and buy back when it goes up 5% in a day, stop 5%',
      'Buy (go long) when the closing price rises',
    ],
    ['Buy DOGE when the 9 EMA crosses above the 21 EMA and volume exceeds its 20 bar average, stop 3%', 'the volume is above'],
    ['Short XRP 15m if price drops below VWAP and stays below VWAP for 3 candles, stop 1%', '2 candles earlier'],
    ['BTC 1d buy when RSI is below 30, sell at the next close, stop 3%', 'when it has held the long position for 1 candle'],
    ['SOL buy when atr(14) / close > 0.02, stop 3%', 'is above 2. '],
    ['Buy SOL when volume is higher than the previous day, stop 3%', 'the volume 1 candle earlier'],
    ['Buy ETH 4h on an outside bullish bar, stop 4%', 'the low is below the low of the candle before'],
    ['Buy BTC 15m when the last 3 closes are ascending, hold 4 candles, stop 2%', '2 candles in a row'],
    ['SOL buy when close > close[5] * 1.05, stop 3%', 'more than 5% above'],
    ['BTC daily: go short on a death cross, get out at the first oversold reading on RSI 14, stop 5%', 'over 14 candles is below 30'],
    [
      'coin: AAVE\ntf: 4h\nentry_long: close > donchian_high(18) AND macd_hist(12,26,9) > 0\nexit_long: close < ema(18)\nstop_loss: 4.5%\nleverage: 1x',
      'histogram (12, 26, 9) is above 0). Leave the long position when',
    ],
    ['Buy BTC when RSI is below 30 but not on Mondays or Fridays, stop 5%', 'it is not Monday) and it is not Friday'],
    ['Buy BTC when RSI is below 30, only from 8 to 16 UTC, stop 5%', 'it is 08:00 UTC or later'],
    ['Buy BTC when the RSI was below 30 one candle earlier and the candle is green, stop 5%', 'is below 30) 1 candle earlier'],
    ['Buy BTC after a red candle followed by a green candle, stop 5%', 'lower than it opened 1 candle earlier'],
    [
      'ETH 4 hour, buy in when MACD line cross above signal line and price already above EMA 100. Cut loss at 3.5%, take profit 8%',
      'over 100 candles). Stop: 3.5%',
    ],
    [
      'AVAX 4h. Buy when RSI(14) goes above 60. Price must be above 50 EMA. Stop loss 4%.',
      'crosses above 60) and (the closing price is above',
    ],
    ['Buy XRP when RSI down below 25 and then cross up 30, stop 3%', 'over 10 candles is below 25'],
    ['BTC 1 min long on a green candle with 3x the volume of the last one, stop 1%', 'above 3 times the volume 1 candle earlier'],
    ['Buy SOL when RSI is below 30, stop 3%. Do not hold longer than 5 hours.', 'held the long position for 5 candles'],
    [
      'Supertrend (10,3) flip green = long / red = short on the BTC 1h chart, reverse on signal, stop 5%',
      'Sell short when the closing price crosses below the supertrend',
    ],
    ['SOL 5m scalp: go long when price reclaims VWAP, 0.4% stop, sell if it loses VWAP again.', 'crosses below the VWAP'],
    ['Buy BTC when MACD is over zero and fading, stop 4%', '26 candles) 1 candle earlier'],
    ['Opening range breakout: buy SOL when price crosses above 150, stop 5%, fees: 0.05% per side', 'crosses above 150'],
    ['Buy SOL when RSI crosses above 60, TrailingStop: 8%, stop 5%', 'more than 8% below the highest price since the entry'],
  ])('%s', (say, said) => expect(meaning(say)).toContain(said));
  it.each([
    'Buy SOL if price drops 3% and then rises 1%, stop 5%',
    'Buy SOL when RSI drops below 30 then up 5%, stop 3%',
    'Buy SOL if price crosses above the 50 SMA 2 days in a row, stop 5%',
    'Buy SOL when RSI crosses above -20 or 3% stop loss',
    'Not on weekends: buy SOL when price crosses above 150, stop 5%',
  ])('one step after another is asked about: %s', (say) => expect(why(say)).not.toContain('it was read as'));
  it('where only the stop is missing, their own words with one are a tap away', () => {
    const more = (text: string): unknown => {
      try {
        draftOrOffers({ from: 'words', text }, LISTED);
      } catch (error) {
        if (error instanceof Refusal) return error.more;
        throw error;
      }
      return undefined;
    };
    const text = 'buy SOL every monday and sell friday';
    expect(more(text)).toMatchObject({ offers: [{ kind: 'almost', text: `${text}. Stop at 5%.` }] });
    expect(words(`${text}. Stop at 5%.`).readBack.join(' ')).toContain('Monday');
    expect(more('buy SOL at the 20 day low, stop below the last swing low')).toMatchObject({
      offers: [{ text: expect.stringContaining('At most 10% away') }],
    });
  });
  it('what the person set beside the words counts, and two different ones are a contradiction', () => {
    expect(words('yo i wanna buy sol whenever it dumps 5% in a day and sell once im up 6%', { stopPercent: '3' }).strategy).toMatchObject({
      coin: 'SOL',
      stopPercent: '3',
      takeProfitPercent: '6',
    });
    expect(() => words('yo i wanna buy sol whenever it dumps 5% in a day, stop 4%', { stopPercent: '3' })).toThrow(Refusal);
  });
  // #20713: small talk where a condition stands was left out without a word, and somebody would think it was tested.
  it.each([
    ['Buy SOL when the RSI is below 30 and everyone is long, stop 4%', 'everyone is long'],
    ['Buy SOL when the RSI is below 30 and it feels right to me, stop 4%', 'it feels right to me'],
    ['Buy SOL when the RSI is below 30 or everyone is long, stop 4%', 'everyone is long'],
    ['Buy SOL when the RSI is below 30 while everyone is long, stop 4%', 'everyone is long'],
    ['Buy SOL when the RSI is below 30, everyone is long, stop 4%', 'everyone is long'],
    ['Buy SOL when the RSI is below 30 and everyone is short, stop 4%', 'everyone is short'],
    ['Buy SOL when everyone is long and the RSI is below 30, stop 4%', 'everyone is long'],
    ['There is momentum and the RSI is below 30, then buy SOL, stop 4%', 'There is momentum'],
    ['Buy SOL when the RSI is below 30 with momentum, stop 4%', 'momentum'],
    ['Buy SOL when the RSI is below 30 and the futures are popular, stop 4%', 'the futures are popular'],
    ['Buy SOL when the RSI is below 30 and the trend is bullish, stop 4%', 'the trend is bullish'],
    ['Buy SOL when the RSI is below 30 and it is low, stop 4%', 'it is low'],
    ['Buy SOL when the RSI is below 30, stop 4%, sell when the RSI is above 70 and everyone loves it', 'everyone loves it'],
  ])('%s: refused, and the words are quoted', (text, quoted) => {
    const problems = (): readonly { readonly text: string }[] => {
      try {
        words(text);
      } catch (error) {
        if (error instanceof Refusal) return error.more.problems ?? [];
        throw error;
      }
      return [];
    };
    expect(problems()).toEqual([expect.objectContaining({ text: expect.stringContaining(quoted) })]);
  });
  it.each([
    ['Buy SOL when the RSI is below 30, my friend swears by it, stop 4%', 'my friend swears by it'],
    ['Buy SOL when the RSI is below 30, stop 4% and everyone loves it', 'everyone loves it'],
  ])('%s: a remark beside the idea is named and left', (text, remark) => {
    const { notes, readBack: lines } = words(text);
    expect(notes.map((n) => n.why)).toContain(`Taken as a remark that changes nothing: "${remark}".`);
    expect(lines.join(' ')).toContain('Buy (go long) when the RSI of the closing price over 14 candles is below 30.');
  });
  it.each([
    'and see what happens',
    'and tell me how much I would make',
    'and keep it simple',
    'and please test it',
    'or so',
    'with default settings',
    'and let it run',
    'and that is a good signal',
  ])('"%s" behind a condition asks for nothing more', (tail) => {
    const plain = words('Buy SOL when the RSI is below 30, stop 4%');
    const { strategy, notes } = words(`Buy SOL when the RSI is below 30 ${tail}, stop 4%`);
    expect({ strategy, notes }).toEqual({ strategy: plain.strategy, notes: plain.notes });
  });
  it('a long story is read or refused within a moment', () => {
    for (const text of [
      `buy BTC when ${'the price is above 3 and '.repeat(40)}RSI is below 30, stop 5%`,
      `${'a b '.repeat(290)}`,
      `${'(('.repeat(550)}`,
      `buy ${'and then or '.repeat(90)}`,
      '9'.repeat(1_190),
      `stop ${'at the '.repeat(160)}`,
    ]) {
      const began = performance.now();
      why(text);
      expect(performance.now() - began).toBeLessThan(2_000);
    }
  });
});
