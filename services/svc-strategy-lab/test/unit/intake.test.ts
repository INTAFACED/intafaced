import { describe, expect, it } from 'vitest';
import type { DraftRequest, Rules } from '@intafaced/strategy-lab-contract';
import { approx, candleOf, type Candle } from '../../src/fx.js';
import { draftFrom } from '../../src/intake/intake.js';
import { Refusal } from '../../src/refusal.js';
import { rulesSignal } from '../../src/signal/rules.js';
import type { Wish } from '../../src/signal/signal.js';
import { randomCandles as marketOf } from '../support/candles.js';
import { randomSentence } from '../support/sentences.js';

const words = (text: string, settings?: DraftRequest['settings']) => draftFrom({ from: 'words', text, settings });
const FORM = { coin: 'BTC', interval: '1h', size: { usd: '200' }, stopPercent: '3' } as const;
const pine = (text: string, settings: DraftRequest['settings'] = FORM) => draftFrom({ from: 'pine', text, settings });
const refusalOf = (work: () => unknown): Refusal | null => {
  try {
    work();
  } catch (error) {
    if (error instanceof Refusal) return error;
    throw error;
  }
  return null;
};
const refusal = (work: () => unknown): Refusal => {
  const refused = refusalOf(work);
  if (refused === null) throw new Error('it was not refused');
  return refused;
};
const ema = (n: string) => ({ fn: 'ema', args: [{ price: 'close' }, { num: n }] });
const AVERAGES =
  'Buy BTC on the 1 hour chart when the 20 EMA crosses above the 50 EMA. Sell when it crosses below. Use a 3% stop and $200 per trade.';

describe('plain words', () => {
  // Catches: a first idea answered in the reader's own terms ("expected crosses above"), with half of the sentence called unclear.
  it('ask a beginner how much is a lot, and take the answer in its place', () => {
    const first = 'buy bitcoin when it drops a lot and sell when it is up 3% in a day, stop 5%',
      asked = refusal(() => words(first)).problems?.[0];
    expect(asked).toMatchObject({ text: 'a lot', why: expect.stringContaining('5% in a day') });
    expect(words(first.replace(asked!.text, '5% in a day')).strategy.signal).toMatchObject({ enterLong: expect.anything() });
    const up = refusal(() => words('buy bitcoin when it goes up, stop 5%')).problems?.[0]?.why;
    expect(up).toContain('how far');
  });
  // Catches: the stop, which was understood, quoted as unknown (#20683), and an answer that is added at the end while the unknown words stay, because
  // the quote stands nowhere in the text.
  it.each([
    ['the RSI is below 30 and whales are accumulating, stop 4%', 'whales are accumulating'],
    ['the RSI is below 30 and whales are accumulating. Stop 4%', 'whales are accumulating'],
    ['the RSI is below 30 and whales are accumulating with a 4% stop', 'whales are accumulating'],
    ['the RSI is below 30 and whales are accumulating stop 4%', 'whales are accumulating'],
    ['whales are accumulating and the RSI is below 30, stop 4%', 'whales are accumulating'],
    ['the RSI is below 30 and whales are accumulating on the 4 hour chart, stop 4%', 'whales are accumulating'],
    ['the RSI is below 30 and Elon’s dog says “go”, $200 per trade, stop 4%', 'Elon’s dog says “go”'],
    ['the RSI is below 30 and Whales buy 5% of supply, stop 4%', 'Whales buy 5% of supply'],
    [
      'the RSI is below 30 and the vibes on crypto Twitter are really very good today, stop 4%',
      'the vibes on crypto Twitter are really very good today',
    ],
    ['the RSI is below 30 and smart money is buying the dip, stop 4%', 'smart money is buying the dip'],
    ['the RSI is below 30 and open interest is rising fast, stop 4%', 'open interest is rising fast'],
    ['the RSI is below 30 and the order book looks thick, stop 4%', 'the order book looks thick'],
    ['the RSI is below 30 and whales buy SOL like mad, stop 4%', 'whales buy SOL like mad'],
  ])('quote only what could not be read, so that an answer can take its place: %s', (when, quote) => {
    const text = `Buy SOL when ${when}`;
    expect(refusal(() => words(text)).problems).toEqual([{ line: 1, text: quote, why: expect.any(String) }]);
    expect(words(text.replace(quote, 'volume is above 1000')).strategy).toMatchObject({ coin: 'SOL', stopPercent: '4' });
  });
  // Catches: "$500 above the" and "2 candle after it closes", which stand nowhere in these texts.
  it.each([
    ['buy btc when it is more than 500 dollars above the 50 ema, tp 5%, stop 4%', '500 dollars above the'],
    ['buy btc when rsi is below 30, sell 2 candles after it closes below the 20 ema, stop 4%', 'sell 2 candles after it closes'],
    ['i think eth bounces at 2000, so buy at 2000 and sell at 2200, stop 5%', 'i think eth bounces at 2000'],
    ['Buy BTC two hours after RSI crosses below 30, stop 5%', 'two hours after RSI'],
  ])('quote as it was typed what the lab reads in other words: %s', (text, quote) => {
    expect(refusal(() => words(text)).problems?.[0]?.text).toBe(quote);
  });
  it('quote all that a "not" speaks of, and nothing where the words simply end', () => {
    const quoted = (text: string) => refusal(() => words(text)).problems?.[0]?.text;
    expect(quoted("Don't buy BTC when the RSI is above 70, stop 4%")).toBe("Don't buy BTC when the RSI is above 70");
    expect(quoted('Buy BTC when price falls 5% in a while, stop 4%')).toBe('5%');
    expect(quoted('When the moon is full buy BTC, stop 4%')).toBe('the moon is full');
    expect(quoted('Buy BTC when the RSI is below. Stop 4%')).toBe('');
  });
  it('become the strict format, and the format is read back', () => {
    const d = words(AVERAGES);
    expect(d.strategy).toMatchObject({ coin: 'BTC', interval: '1h', size: { usd: '200' }, stopPercent: '3' });
    expect(d.strategy.signal).toEqual({
      kind: 'rules',
      inputs: [],
      lines: [],
      enterLong: { fn: 'crossover', args: [ema('20'), ema('50')] },
      exitLong: { fn: 'crossunder', args: [ema('20'), ema('50')] },
    });
    expect(d.readBack.join(' ')).toContain('Buy (go long) when the exponential average of the closing price over 20 candles crosses above');
  });

  it.each([
    [
      'Buy bitcoin when RSI 14 falls below 30 and the price is above the 200 SMA, sell when the 14 RSI rises above 70. 1h candles, 2% stop loss, take profit at 6%, use 50% of my money.',
      { size: { percentOfMoney: '50' }, stopPercent: '2', takeProfitPercent: '6' },
    ],
    [
      'Go long ETH on 4 hour candles if the price breaks above the 20 bar high. Exit when the price breaks below the 10 bar low. Stop loss of 5%. $100 per trade',
      { coin: 'ETH', interval: '4h', stopPercent: '5' },
    ],
    [
      'Trade SOL on the daily chart. Sell short when the 10 day EMA crosses below the 30 day EMA, close the short when the opposite happens. Put the stop at 8%. 100 dollars per trade.',
      { coin: 'SOL', interval: '1d' },
    ],
    [
      'Buy BTC when the close makes a new 55 day high, get out when the close makes a new 20 day low. daily candles. 10% stop. $500 per trade.',
      { interval: '1d' },
    ],
    [
      'Buy BTC on the 15 minute chart when volume is above the average volume over 20 bars and (price is over the 50 moving average or the 7 RSI is below 20). 1.5% stop, $50 per trade',
      { interval: '15m', stopPercent: '1.5' },
    ],
  ])('%s', (text, expected) => {
    expect(words(text).strategy).toMatchObject(expected);
  });

  it.each([
    ['volume is above the 20 bar average', 'volume', 'sma'],
    ['volume is above the 20 SMA', 'volume', 'sma'],
    ['volume crosses above the 20 EMA', 'volume', 'ema'],
    ['the 20 SMA is below volume', 'volume', 'sma'],
    ['the 20 SMA is below the close', 'close', 'sma'],
  ])('"%s": the average is of the %s', (text, of, fn) => {
    const { strategy } = draftFrom({
      from: 'words',
      text: `Buy BTC on the 1 hour chart when ${text}. Sell when price is below the 50 SMA. 3% stop, $100 per trade`,
    });
    const { enterLong } = strategy.signal as Rules;
    expect(JSON.stringify(enterLong)).toContain(JSON.stringify({ fn, args: [{ price: of }, { num: '20' }] }));
  });
  it('turns days into candles and says so', () => {
    const d = words('Buy BTC on the 4 hour chart when the price is above the 50 day average. 5% stop. $100 per trade.');
    expect(d.strategy.signal).toMatchObject({ enterLong: { op: '>', b: { fn: 'sma', args: [{ price: 'close' }, { num: '300' }] } } });
    expect(d.notes[0]?.why).toContain('300 candles');
  });

  const REST = '3% stop. $200 per trade.';
  it.each([
    [`Buy BTC on the 1 hour chart when Mercury is in retrograde. ${REST}`, 'lab.not_understood', '"Mercury is in retrograde"'],
    [`Buy BTC on the 1 hour chart when the 20 EMA crosses above the 50 EMA unless it rains. ${REST}`, 'lab.not_understood', 'rains'],
    [`Buy BTC on the 1 hour chart when the 20 EMA does not cross above the 50 EMA. ${REST}`, 'lab.not_understood', 'does not'],
    [`Buy BTC on the 1 hour chart when the EMA is below 30. ${REST}`, 'lab.not_understood', 'length'],
    [`Buy BTC on the 1 hour chart when the price is above the 50 day average. ${REST}`, 'lab.not_understood', '1200 candles'],
    [`Buy BTC on the 2 hour chart when the price is above 10. ${REST}`, 'lab.not_understood', '1 and 4 hours'],
    [`Buy BTC and ETH on the 1 hour chart when the price is above 10. ${REST}`, 'lab.not_understood', 'one market'],
    ['Buy BTC on the 1 hour chart when the 20 EMA crosses above the 50 EMA. $200 per trade.', 'lab.incomplete', 'stop'],
    ['Buy when the 20 EMA crosses above the 50 EMA.', 'lab.incomplete', 'market'],
    [`BTC 1 hour chart ${REST}`, 'lab.incomplete', 'when to buy'],
    [`Buy BTC now. 1 hour chart. ${REST}`, 'lab.not_understood', 'now'],
  ])('refuses: %s', (text, code, says) => {
    const r = refusal(() => words(text));
    expect([r.code, `${r.detail} ${JSON.stringify(r.problems ?? '')}`]).toEqual([code, expect.stringContaining(says)]);
  });

  const price = (name: string) => ({ price: name });
  const [close, num] = [price('close'), (n: string) => ({ num: n })];
  const is = (op: string, a: unknown, b: unknown) => ({ op, a, b });
  const rsi = (n: string) => ({ fn: 'rsi', args: [close, num(n)] });
  const sma = (n: string) => ({ fn: 'sma', args: [close, num(n)] });
  const extreme = (fn: string, of: string, n: string) => ({ of: { fn, args: [price(of), num(n)] }, ago: 1 });
  const above = (n: string) => is('>', close, num(n));
  const below = (n: string) => is('<', close, num(n));
  const ago = (of: unknown, candles: number) => ({ of, ago: candles });
  const times = (a: unknown, n: string) => is('*', a, num(n));
  const lower = is('<', close, ago(close, 1));
  const START = 'BTC on the 1 hour chart. 3% stop. $200 per trade.';

  it.each([
    [
      'when (the 14 RSI is below 30 or the 7 RSI is below 20) and the price is above the 200 SMA',
      is('and', is('or', is('<', rsi('14'), num('30')), is('<', rsi('7'), num('20'))), is('>', close, sma('200'))),
    ],
    ['when price is above 3 or price is below 2 and price is below 1', 'belongs together'],
    ['when price is above 3 and price is below 9 or price is below 1', 'belongs together'],
    ['when price is above 3 or (price is below 2 and price is below 1)', is('or', above('3'), is('and', below('2'), below('1')))],
    [
      'when price is above 3 and (price is below 9 or (price is below 2 and price is below 1))',
      is('and', above('3'), is('or', below('9'), is('and', below('2'), below('1')))),
    ],
    ['when ((price is above 3))', above('3')],
    ['when price is above the highest close of the last 20 bars', is('>', close, extreme('highest', 'close', '20'))],
    ['when price is below the lowest close over the past 20 bars', is('<', close, extreme('lowest', 'close', '20'))],
    ['when price is above the highest high of the last 20 bars', is('>', close, extreme('highest', 'high', '20'))],
    ['when price is below the lowest low in the last 20 bars', is('<', close, extreme('lowest', 'low', '20'))],
    ['when price is above the lowest high of the last 20 bars', is('>', close, extreme('lowest', 'high', '20'))],
    ['when price is above the highest price of the last 20 bars', is('>', close, extreme('highest', 'high', '20'))],
    ['when price is above the 20 bar high', is('>', close, extreme('highest', 'high', '20'))],
    [
      'when price is at least 1,234,567 and the RSI(14) is at most 30',
      is('and', is('>=', close, num('1234567')), is('<=', rsi('14'), num('30'))),
    ],
    ['when price >= 10 and price<20', is('and', is('>=', close, num('10')), below('20'))],
    ['when the 14 RSI is above 30 and it is below 70', is('and', is('>', rsi('14'), num('30')), is('<', rsi('14'), num('70')))],
    ['when price crosses back above the 50 SMA', { fn: 'crossover', args: [close, sma('50')] }],
    ['when price is back above 3', { fn: 'crossover', args: [close, num('3')] }],
    ['when price is 3% above the 50 SMA', is('>', close, times(sma('50'), '1.03'))],
    ['when price is above 9 or below 3', is('or', above('9'), below('3'))],
    // What happens, said as a thing.
    ['on a 5% drop in a day', { fn: 'crossunder', args: [close, times(ago(close, 24), '0.95')] }],
    ['after a drop of 5% in 24h', { fn: 'crossunder', args: [close, times(ago(close, 24), '0.95')] }],
    ['on a 5% daily drop', { fn: 'crossunder', args: [close, times(ago(close, 24), '0.95')] }],
    ['when there is a 5% drop from its 20 bar high', is('<', close, times(extreme('highest', 'high', '20'), '0.95'))],
    ['on a golden cross', { fn: 'crossover', args: [sma('50'), sma('200')] }],
    ['at a new 20 bar high', is('>', close, extreme('highest', 'high', '20'))],
    ['when it closes lower 3 candles in a row', is('and', is('and', lower, ago(lower, 1)), ago(lower, 2))],
    // Without a "when", and without saying what.
    ['above 3', above('3')],
    ['at RSI 30', is('<=', rsi('14'), num('30'))],
    ['on RSI below 30', is('<', rsi('14'), num('30'))],
    ['when RSI hits 30', is('<=', rsi('14'), num('30'))],
    ['when price drops to 3', is('<=', close, num('3'))],
    ['when price goes up to 3', is('>=', close, num('3'))],
    ['when a candle closes above 3', above('3')],
    // Other words for "and".
    ['when price is above 3 but only if the 14 RSI is below 70', is('and', above('3'), is('<', rsi('14'), num('70')))],
    ['when price is above 3 while the 14 RSI is below 70', is('and', above('3'), is('<', rsi('14'), num('70')))],
    ['when price is above 3 with the 14 RSI below 70', is('and', above('3'), is('<', rsi('14'), num('70')))],
    ['when price is above 3 with RSI below 70', is('and', above('3'), is('<', rsi('14'), num('70')))],
    ['when price is above 9 or price is below 3 but only if the 14 RSI is below 70', 'brackets'],
    ['when price is above 3 unless the 14 RSI is above 70', is('and', above('3'), { not: is('>', rsi('14'), num('70')) })],
    ['when price is above 3 but not when the 14 RSI is above 70', is('and', above('3'), { not: is('>', rsi('14'), num('70')) })],
    [
      'when price is above 9 or price is below 3 unless the 14 RSI is above 70',
      is('and', is('or', above('9'), is('<', close, num('3'))), { not: is('>', rsi('14'), num('70')) }),
    ],
    // As people say it, with simple forms and numbers in words.
    ['when it drop 5% in a day', { fn: 'crossunder', args: [close, times(ago(close, 24), '0.95')] }],
    ['when it falls five percent on the day', { fn: 'crossunder', args: [close, times(ago(close, 24), '0.95')] }],
    ['when price fall below fifty', { fn: 'crossunder', args: [close, num('50')] }],
    ['when price is above sixty five thousand', above('65000')],
    ['when price is above the two hundred candle average', is('>', close, sma('200'))],
    ['when price crosses the 50 SMA going up', { fn: 'crossover', args: [close, sma('50')] }],
    ['when RSI crosses 30 from below', { fn: 'crossover', args: [rsi('14'), num('30')] }],
    ['when price breaks out above 3', { fn: 'crossover', args: [close, num('3')] }],
    ['when it bounces 3% from its 20 bar low', { fn: 'crossover', args: [close, times(extreme('lowest', 'low', '20'), '1.03')] }],
    ['when it is 5% off its 20 bar high', is('<', close, times(extreme('highest', 'high', '20'), '0.95'))],
    ['when volume is 3 times higher than usual', is('>', price('volume'), times({ fn: 'sma', args: [price('volume'), num('20')] }, '3'))],
    ['on a close above the 20 bar high', is('>', close, extreme('highest', 'high', '20'))],
    ['on the 20 bar low', is('<', close, extreme('lowest', 'low', '20'))],
    ['when it falls 5-10% in a day', '5-10'],
    ['with a limit order at 3', 'no orders in the book'],
    // Never a price against an RSI, or a level from a side nobody named.
    ['when price is above the 14 RSI', 'cannot be compared'],
    ['when volume is above the 14 RSI', 'cannot be compared'],
    ['when the 14 RSI is below 130', '0 to 100'],
    ['at RSI 70', 'which side'],
    ['at 3', is('<=', close, num('3'))],
    ['on a 5% drop', { fn: 'crossunder', args: [close, times(ago(close, 24), '0.95')] }],
    ['when it is down for 3 candles', 'in a row'],
    ['with 5x leverage when price is above 3', 'without leverage'],
    ['when price is above 3 and close is above the 50 SMA', is('and', above('3'), is('>', close, sma('50')))],
    ['when price is above 3 and take profit at 9%', above('3')],
    ['when price is above 3 and a 9% target', above('3')],
    ['on the 4 hour chart when price is above 3', 'two candle lengths'],
    ['$200 worth of BTC with a 3% stop when price is above 3 on the 1 hour chart', above('3')],
    // A bracket that is not understood is named.
    ['when (price is above 3', 'closing bracket'],
    ['when price is above 3)', above('3')],
    ['(perp) when price is above 3', above('3')],
    ['when price is above 3 or price is below 2, and price is below 1', 'brackets'],
    // Words that would change the rule.
    ['when price is not above 3', is('<=', close, num('3'))],
    ['only when price is above 3', above('3')],
    ['when price is above 3 unless the volume is below 5', is('and', above('3'), { not: is('<', price('volume'), num('5')) })],
    ['when price is above 3 except on Monday', is('and', above('3'), { op: '!=', a: { clock: 'weekday' }, b: num('1') })],
    ['when price is above 3 except on holidays', 'except'],
    ['when price crosses above 3 twice', 'twice'],
    ['when price crosses above 3 again', { fn: 'crossover', args: [close, num('3')] }],
    ['when price has crossed above 3', { fn: 'crossover', args: [close, num('3')] }],
    ['when price is above 3 for 5 bars', 'hold it that long'],
    ['when price is above the low of the trade', 'of the trade'],
    ['when price is above 3 and every candle', 'after \\"and\\"'],
    ['when price is above 3 always', above('3')],
    ['when price is above 3!', above('3')],
    ['when either price is above 3 or price is below 2', is('or', above('3'), below('2'))],
    ['half when price is above 3', 'half'],
    ['1 contract when price is above 3', '1 contract'],
    // Percentages, units, second numbers, lists.
    ['when price is above the 50 SMA by 2%', is('>', close, times(sma('50'), '1.02'))],
    ['when price rises 3%', { fn: 'crossover', args: [close, times(ago(close, 24), '1.03')] }],
    ['when the 14 RSI is above 70%', is('>', rsi('14'), num('70'))],
    ['when price is above 5 million', 'million'],
    ['when price is above 1,2345', '2345'],
    ['when price is above 50 SMA 20', '20'],
    ['when price is between 3 and 9', is('and', is('>=', close, num('3')), is('<=', close, num('9')))],
    ['when price crosses above 9 or below the', 'stops in the middle'],
    ['when the 14 RSI is below 30 or 20', '20'],
    ['when price crosses above or below the 50 SMA', 'or below'],
    ['when price is above 9, price is below 3', 'never be so'],
    ['when price is above the 50 SMA of ETH', 'one market'],
    ['when the 20 bar average volume is above 5', 'volume is above 5'],
    ['when the 1 hour RSI is above 50', is('>', rsi('14'), num('50'))],
    ['when price is above the 1 hour EMA', 'one candle'],
    // What "it" and an exit speak of.
    ['when the 14 RSI is below 30 and price is above 3. Sell when it is above 70', 'what \\"it\\" is'],
    ['when the 14 RSI is below 30. Sell when it goes higher', 'higher'],
    ['when price is above 3. Short when price is below 2. Exit when price is above 9', above('3')],
    ['when price is above 3. Short when price is below 2. Sell when price is above 9', 'which position'],
    // Size and stop.
    ['when price is above 3. A stop 3% above the entry', 'does not stop a long'],
    ['when price is above 3. 3% stop of the candle', 'of the candle'],
    ['when price is above 3. $200 per bar', 'per bar'],
    ['when price is above 3. Risk $200 per trade', 'risk'],
    ['when price is above 3. Up to $200 per trade', 'one more condition'],
    ['when price is above 3. No stop', 'no stop'],
    ['when price is above 3. Take profit at 6% and 10%', '"10%"'],
  ])('means what it says or is refused: Buy %s', (text, expected) => {
    const read = () => words(`${START} Buy ${text}.`);
    if (typeof expected !== 'string') return expect(read().strategy.signal).toMatchObject({ enterLong: expected });
    const r = refusal(read);
    expect([r.code, `${r.detail} ${JSON.stringify(r.problems)}`]).toEqual(['lab.not_understood', expect.stringContaining(expected)]);
  });

  // A way out that is read is in the rules: leaving it out would trade past what the person said.
  it.each([
    ['when price is above 3 until the volume is below 5', is('<', price('volume'), num('5'))],
    [
      'when the 14 RSI is below 30. Sell when it makes a new 20 bar high',
      is('>', close, { of: { fn: 'highest', args: [price('high'), num('20')] }, ago: 1 }),
    ],
    ['when price is above 3. A 3% trailing stop', is('<', close, is('*', { held: 'highest' }, num('0.97')))],
  ])('keeps the way out of "%s"', (rest, exitLong) => {
    expect((words(`${START} Buy ${rest}.`).strategy.signal as Rules).exitLong).toEqual(exitLong);
  });

  it('reads any brackets, "and" and "or" as they are written: random sentences against a separate evaluation', () => {
    const one = process.env.WORDS_SEED;
    const seeds = one === undefined ? Array.from({ length: 400 }, (_, i) => i + 1) : [Number(one)];
    const wrong: string[] = [];
    let [asked, pointless] = [0, 0];
    for (const seed of seeds) {
      const bars = marketOf(seed, 40, 3_600_000);
      const entry = randomSentence(seed, bars, true);
      const exit = randomSentence(seed + 10_000, bars, true);
      const text = `${START} Buy when ${entry.text}. Close the long when ${exit.text}.`;
      if (one !== undefined) console.log(text);
      // "The high is above the close" is no rule: it is always so, or never. Whoever says that is told, and it is not tested.
      let read: Rules | null = null;
      const no = refusalOf(() => (read = words(text).strategy.signal as Rules));
      if (no !== null || read === null) {
        expect(no?.message, text).toContain('both are prices of the same candle');
        pointless += 1;
        continue;
      }
      const signal = rulesSignal(read);
      bars.forEach((b, i) => {
        const said = signal.next(b, 'long') as Wish;
        const [enters, leaves] = [entry.at(i), exit.at(i)];
        asked += Number(enters) + Number(leaves);
        if (said.enterLong !== enters || said.exitLong !== leaves) wrong.push(`WORDS_SEED=${seed}, candle ${i}: ${text}`);
      });
    }
    expect(wrong).toEqual([]);
    if (one === undefined) expect(asked).toBeGreaterThan(5_000);
    // The newer reader sees all of these since the brackets are written out, and it finds a few more of them.
    expect(pointless).toBeLessThan(20);
  });

  it('asks what belongs together wherever an "and" stands beside an "or" without brackets: random sentences', () => {
    let unclear = 0;
    for (let seed = 1; seed <= 150; seed += 1) {
      const entry = randomSentence(seed, marketOf(seed, 40, 3_600_000));
      if (entry.isClear) continue;
      const text = `${START} Buy when ${entry.text}.`;
      expect(refusalOf(() => words(text))?.message, text).toMatch(/belongs together|both are prices of the same candle/);
      unclear += 1;
    }
    expect(unclear).toBeGreaterThan(40);
  });

  it.each([
    ['when RSI is below 30, sell when it hits 50', { op: '>=', b: { num: '50' } }],
    ['when RSI is below 30, sell at RSI 70', { op: '>=', b: { num: '70' } }],
    ['when price is above 60000, sell at 58000', { op: '<=', b: { num: '58000' } }],
    ['when price falls 5% in a day, sell at 65000', { op: '>=', b: { num: '65000' } }],
    ['when it is 3% above the 50 SMA, sell when it touches the 50 SMA', { op: '<=', b: sma('50') }],
    ['when it is 3% below the 50 SMA, sell when it is back at the 50 SMA', { op: '>=', b: sma('50') }],
    ['when it touches the lower band, sell at the middle band', { op: '>=', b: sma('20') }],
    ['when RSI is below 30 sell when above 70', { op: '>', a: rsi('14') }],
    ['when price crosses above the 50 SMA, sell when it touches the 20 SMA', 'which side'],
    ['when RSI is above 70, sell at RSI 70', 'which side'],
    ['when price is above 3, sell at 5%', 'won or lost'],
    ['when price is above 3, sell half at 5% profit', 'never in parts'],
    ['when the 14 RSI is below 30, sell when it is above 65000', is('>=', close, num('65000'))],
  ])('an exit comes from the side its entry left open, or it is asked: Buy %s', (text, exit) => {
    const read = () => words(`${START} Buy ${text}.`);
    if (typeof exit !== 'string') return expect(read().strategy.signal).toMatchObject({ exitLong: exit });
    expect(`${refusal(read).detail}`).toContain(exit);
  });

  it.each([
    ["when it's up 5% or down 3%", { takeProfitPercent: '5', stopPercent: '3' }, false],
    ['at +5% or -3%', { takeProfitPercent: '5', stopPercent: '3' }, false],
    ['at a 5% profit or a 3% loss', { takeProfitPercent: '5', stopPercent: '3' }, false],
    ["when RSI is above 70 or it's up 5%", { takeProfitPercent: '5', stopPercent: '3' }, true],
    ["when it's up 5% or after 3 days", { takeProfitPercent: '5', stopPercent: '3' }, true],
  ])('whatever comes first ends the trade: sell %s', (text, settings, hasRule) => {
    const { strategy } = words(`Buy BTC when price is above 3. Sell ${text}. 3% stop`);
    expect(strategy).toMatchObject(settings);
    expect('exitLong' in (strategy.signal as Rules)).toBe(hasRule);
    // For a short, what goes down is won.
    expect(words('Short BTC when price is above 3. Cover at 5% profit or 3% loss').strategy).toMatchObject({
      takeProfitPercent: '5',
      stopPercent: '3',
    });
  });

  it.each([
    ['BTC drops 5% in a day -> buy, up 3% -> sell, stop 4%', { stopPercent: '4', takeProfitPercent: '3' }],
    [
      "ok so when bitcoin falls like 5% in a day I buy it, and I sell once I've made 3 percent, stop 4%",
      { stopPercent: '4', takeProfitPercent: '3' },
    ],
    [
      "Can you buy bitcoin when it falls 5% in a day? Sell when it's up 3% from where I bought! Stop at -4%",
      { stopPercent: '4', takeProfitPercent: '3' },
    ],
    ['put 100 dollars in btc when it falls 5% in a day, sell at 3% profit, stop 4%', { size: { usd: '100' }, takeProfitPercent: '3' }],
    ['Buying weakness on BTC 1h: buy when it falls 5% in 24h, sell at 3% profit, stop 4%', { interval: '1h', takeProfitPercent: '3' }],
    ['Long BTC on the 1H when it falls 5% in 24 hours. TP 3%, SL 4%.', { interval: '1h', takeProfitPercent: '3' }],
    ['by btc when it falls 5% in a day, sell at 3% profit, stop 4%', { takeProfitPercent: '3' }],
  ])('one idea, said in many ways: %s', (text, settings) => {
    const { strategy } = words(text);
    expect(strategy).toMatchObject({ coin: 'BTC', ...settings });
    expect(strategy.signal).toEqual({
      kind: 'rules',
      inputs: [],
      lines: [],
      enterLong: { fn: 'crossunder', args: [close, times(ago(close, 24), '0.95')] },
    });
  });

  it('"-5% in a day" is a state, as "is down 5% in a day"', () => {
    const { strategy } = words('btc -5% in a day buy, +3% sell, stop 4%');
    expect(strategy).toEqual({
      ...words('buy btc when it is down 5% in a day, sell at a 3% profit, stop 4%').strategy,
      name: strategy.name,
    });
    expect(strategy.signal).toMatchObject({ enterLong: is('<', close, times(ago(close, 24), '0.95')) });
  });

  it('a bare number after an entry by the RSI is the RSI, and that is said. One that cannot be is asked about', () => {
    for (const [text, level] of [
      ['Short SOL when RSI goes over 80, cover at 50, stop 4%', 50],
      ['Buy SOL at RSI 30 and sell at 70, stop 4%', 70],
    ] as const) {
      const d = words(text);
      expect(d.readBack.join(' ')).toMatch(new RegExp(`Leave the .* when the RSI .* ${level}\\.`));
      expect(d.notes.map((n) => n.why)).toContain(`"${level}" is read as the line named before it, and not as a price.`);
    }
    expect(refusal(() => words('Buy XRP at RSI 30 and sell at 2.5, stop 4%')).code).toBe('lab.not_understood');
    expect(words('Buy SOL at RSI 30 and sell at a price of 70, stop 4%').strategy.signal).toMatchObject({
      exitLong: is('>=', close, num('70')),
    });
    expect(words('Buy BTC when RSI is below 30, sell at 70000, stop 4%').strategy.signal).toMatchObject({
      exitLong: is('>=', close, num('70000')),
    });
  });

  it('a title changes nothing and is said, and words that would change something are no title', () => {
    const d = words('Trend following: buy ETH when price is above the 50 SMA, sell when it is below, stop 5%');
    expect(d.notes.map((n) => n.why)).toContain('"trend following" was read as a title and changes nothing.');
    for (const bad of ['Never do this: buy ETH when price is above 3, stop 5%', 'My 3 rules: buy ETH when price is above 3, stop 5%'])
      expect([bad, refusal(() => words(bad)).code]).toEqual([bad, 'lab.not_understood']);
  });

  /** What the app offers whoever has no idea yet (apps/customer/src/next/ui/lab/words.ts). A press writes one into the field, and nothing else is said. */
  it.each([
    [
      "Buy BTC when it falls 5% in a day, sell when it's up 3%, stop at 4%",
      { interval: '1h', stopPercent: '4', takeProfitPercent: '3' },
      'Buy (go long) when the closing price falls to more than 5% below where it was 24 candles earlier.',
    ],
    [
      'Buy BTC on the 1 hour chart when the 20 EMA crosses above the 50 EMA, sell when it crosses back below, stop at 5%',
      { interval: '1h', stopPercent: '5' },
      'Leave the long position when the exponential average of the closing price over 20 candles crosses below',
    ],
    [
      'Buy BTC on the 4 hour chart when it closes above the highest high of the last 20 candles, take profit at 8%, stop at 4%',
      { interval: '4h', stopPercent: '4', takeProfitPercent: '8' },
      'Buy (go long) when the closing price is above the highest high of the 20 candles before.',
    ],
    [
      'Buy BTC on the 1 hour chart when the 14 RSI falls below 30, sell when it rises above 55, stop at 6%',
      { interval: '1h', stopPercent: '6' },
      'Leave the long position when the RSI of the closing price over 14 candles crosses above 55.',
    ],
    [
      'Short BTC on the 4 hour chart when the 20 SMA crosses below the 50 SMA, take profit at 6%, stop at 3%',
      { interval: '4h', stopPercent: '3', takeProfitPercent: '6' },
      'Sell short when the simple average of the closing price over 20 candles crosses below',
    ],
  ])('is understood as it stands: %s', (text, strategy, says) => {
    const d = words(text);
    expect(d.strategy).toMatchObject({ coin: 'BTC', size: { percentOfMoney: '100' }, ...strategy });
    expect(d.readBack.join(' ')).toContain(says);
    expect(d.readBack).toContain('Each trade uses all the money there is at that moment.');
    // What was filled in is said, and only that.
    const filled = d.notes.filter((n) => n.line === null).map((n) => n.why);
    expect(filled).toEqual([
      ...(text.includes('chart') ? [] : [expect.stringContaining('no length of candle')]),
      expect.stringContaining('no size'),
    ]);
  });

  it('fills in nothing that was said, in the text or beside it, and never a stop', () => {
    const text = "Buy BTC when it falls 5% in a day, sell when it's up 3%";
    expect(refusal(() => words(text)).code).toBe('lab.incomplete');
    const d = words(text, { interval: '15m', size: { usd: '50' }, stopPercent: '2' });
    expect(d.strategy).toMatchObject({ interval: '15m', size: { usd: '50' }, stopPercent: '2' });
    expect(d.readBack.join(' ')).toContain('where it was 96 candles earlier');
    expect(d.notes.filter((n) => n.line === null)).toEqual([]);
  });

  it('a move in a time is measured against the close that long ago, and happens once', () => {
    const bars = marketOf(5, 400, 3_600_000);
    const c = bars.map((b) => approx(b.c));
    const under = (i: number): boolean => i >= 4 && (c[i] as number) < (c[i - 4] as number) * 0.99;
    const over = (i: number): boolean => i >= 4 && (c[i] as number) > (c[i - 4] as number) * 1.005;
    const rest = 'a 3% stop, 1 hour chart';
    const falls = rulesSignal(words(`Buy BTC when price drops 1% within 4 hours, ${rest}`).strategy.signal as Rules);
    const isUp = rulesSignal(words(`Short BTC when it is up 0.5% over the last 4 candles, ${rest}`).strategy.signal as Rules);
    let [fell, stood] = [0, 0];
    bars.forEach((b, i) => {
      const [first, second] = [falls.next(b, 'flat') as Wish, isUp.next(b, 'flat') as Wish];
      if (i > 5) expect([i, first.enterLong]).toEqual([i, under(i) && !under(i - 1)]);
      expect([i, second.enterShort]).toEqual([i, over(i)]);
      fell += Number(first.enterLong);
      stood += Number(second.enterShort);
    });
    expect([fell > 5, stood > 20]).toEqual([true, true]);
  });

  it('up and down from the entry are the target and the stop, for a short the other way round', () => {
    const start = 'Buy BTC when the 14 RSI is below 30';
    expect(words(`${start}. Sell when it's up 3%. Get out when it's down 2%.`).strategy).toMatchObject({
      takeProfitPercent: '3',
      stopPercent: '2',
    });
    expect(words('Short BTC when the 14 RSI is above 70. Cover when it is down 6%. 3% stop').strategy).toMatchObject({
      takeProfitPercent: '6',
    });
    // Said of a time, it speaks of the price and not of the trade.
    expect(words('Buy BTC when price is above 3. Sell when it is up 3% in a day. 2% stop').strategy.signal).toMatchObject({
      exitLong: { op: '>', b: { op: '*', b: { num: '1.03' } } },
    });
    for (const bad of [
      `${start}. Sell when it's up 3% and the RSI is above 50. 2% stop`,
      `${start}. Sell when it's up 3% or down 5%. 2% stop`,
      'Buy BTC when price falls 100% in a day. 2% stop',
      'Buy BTC when price falls 0% in a day. 2% stop',
      'Buy BTC when price falls 5% in a while. 2% stop',
    ])
      expect([bad, refusal(() => words(bad)).code]).toEqual([bad, 'lab.not_understood']);
  });

  it('refuses a form that says something else than the text', () => {
    expect(refusal(() => words(AVERAGES, { stopPercent: '4' })).code).toBe('lab.contradiction');
    expect(words(AVERAGES, { stopPercent: '3', coin: 'BTC' }).strategy.stopPercent).toBe('3');
  });

  it('a coin in the words is the one that is meant, and the coin of the page beside them is told (#20575)', () => {
    const rest = 'on the 4 hour chart when it falls 5% in a day, sell when it is up 3%, stop at 4%';
    for (const [said, coin] of [
      ['sui', 'SUI'],
      ['$near', 'NEAR'],
      ['NEAR', 'NEAR'],
      ['litecoin', 'LTC'],
    ] as const) {
      const { strategy, notes } = draftFrom({ from: 'words', text: `buy ${said} ${rest}`, settings: { coin: 'BTC' } }, [
        'BTC',
        'SUI',
        'NEAR',
        'LTC',
      ]);
      expect(strategy.coin).toBe(coin);
      expect(notes.map((n) => n.why)).toContain(
        `You wrote ${coin}, so this is about ${coin} and not about BTC, the coin beside your words.`,
      );
    }
    const same = draftFrom({ from: 'words', text: `buy bitcoin ${rest}`, settings: { coin: 'BTC' } }, ['BTC']);
    expect(same.notes.map((n) => n.why).join()).not.toContain('You wrote');
    expect(draftFrom({ from: 'words', text: `buy ${rest}`, settings: { coin: 'SUI' } }, ['SUI']).strategy.coin).toBe('SUI');
  });
});

const PINE = `//@version=5
strategy("Two averages", overlay=true, initial_capital=1000, commission_value=0.1)
fast = input.int(20, "Fast", minval=1)
slow = input.int(50, title="Slow")
quick = ta.ema(close, fast)
steady = ta.ema(close, slow)
plot(quick, color=color.red)
if ta.crossover(quick, steady)
    strategy.entry("L", strategy.long)
if ta.crossunder(quick, steady)
    strategy.close("L")
strategy.exit("X", "L", stop=strategy.position_avg_price * (1 - 2.5 / 100), limit=strategy.position_avg_price * 1.06)
`;

describe('Pine', () => {
  it('becomes the same rules as the words', () => {
    const d = pine(PINE, { coin: 'BTC', interval: '1h', size: { usd: '200' } });
    expect(d.strategy.name).toBe('Two averages');
    expect(d.strategy).toMatchObject({ stopPercent: '2.5', takeProfitPercent: '6' });
    expect(d.strategy.signal).toEqual({
      kind: 'rules',
      inputs: [
        { name: 'fast', value: '20' },
        { name: 'slow', value: '50' },
      ],
      lines: [
        { name: 'quick', is: { fn: 'ema', args: [{ price: 'close' }, { input: 'fast' }] } },
        { name: 'steady', is: { fn: 'ema', args: [{ price: 'close' }, { input: 'slow' }] } },
      ],
      enterLong: { fn: 'crossover', args: [{ line: 'quick' }, { line: 'steady' }] },
      exitLong: { fn: 'crossunder', args: [{ line: 'quick' }, { line: 'steady' }] },
    });
    expect(d.notes.map((n) => n.line)).toEqual([2, 7, 12]);
  });

  // Catches: a script that names its money and is tested with another amount, without a word about it (#20838).
  it('begins with its initial_capital, or says that it does not', () => {
    const having = (head: string) =>
      pine(PINE.replace('initial_capital=1000', head), { coin: 'BTC', interval: '1h', size: { usd: '200' } });
    expect(having('initial_capital=25000')).toMatchObject({ startMoney: '25000' });
    expect(having('initial_capital=25000, currency=currency.USD')).toMatchObject({ startMoney: '25000' });
    expect(
      having('initial_capital=25000')
        .notes.map((n) => n.why)
        .join(),
    ).not.toContain('initial_capital');
    for (const other of ['initial_capital=25000, currency=currency.EUR', 'initial_capital=25 * 1000']) {
      const read = having(other);
      expect(read).not.toHaveProperty('startMoney');
      expect(read.notes.map((n) => n.why).join()).toContain('initial_capital');
    }
    expect(refusalOf(() => having('initial_capital=1'))?.message).toContain('at least $10');
  });

  it('knows macd, bands, choices, else, looking back and version 6', () => {
    const d = pine(
      `//@version=6
strategy("mix", default_qty_type=strategy.percent_of_equity, default_qty_value=25)
[m, s, _] = ta.macd(close, 12, 26, 9)
[mid, up, low1] = ta.bb(close, 20, 2.0)
trend = close > ta.sma(close, 100) ? 1 : -1
long = m > s and close[1] < low1[1]
     and trend > 0
if long
    strategy.entry("L", strategy.long)
else if ta.cross(m, s) and not long
    strategy.entry("S", strategy.short)
if strategy.position_size > 0
    strategy.close_all()
`,
      { coin: 'BTC', interval: '1h', stopPercent: '3' },
    );
    expect(d.strategy.size).toEqual({ percentOfMoney: '25' });
    expect(d.strategy.signal).toMatchObject({ enterShort: { op: 'and', a: { not: { line: 'long' } } }, exitLong: { yes: true } });
    expect(d.strategy.signal).not.toHaveProperty('exitShort');
  });

  it.each([
    ['x = ta.ema(close[-1], 5)', 3, 'future'],
    ['x = request.security(syminfo.tickerid, "D", close, lookahead=barmerge.lookahead_on)', 3, 'future'],
    ['var float x = na', 3, 'var'],
    ['x = 1\nx := x[1] + 1', 4, 'keeps a value'],
    ['f(a) => a + 1\nx = f(close)', 3, 'functions'],
    ['x = 0\nfor i = 0 to 10\n    x := x + i', 4, 'for'],
    ['x = ta.supertrend(3, 10)', 3, 'ta.supertrend'],
    ['x = ta.sma(length=10, source=close)', 3, 'usual order'],
    ['x = 5 % 2', 3, '%'],
    ['x = close +', 3, 'missing'],
    ['x = ta.ema(close, 5', 3, 'bracket'],
    ['x = 0\nwhile true\n    x := 1', 4, 'while'],
    ['x = nothing_here', 3, 'nothing_here'],
    ['x = na(close)', 3, 'na'],
    ['x = strategy.equity', 3, 'strategy.equity'],
    ['x = "one"', 4, 'text'],
    ['x = close > open', 3, 'number'],
  ])('refuses a value an order needs, with its line number: %s', (line, at, says) => {
    const r = refusal(() =>
      pine(
        `//@version=5\nstrategy("x")\n${line}\n${line.includes('x = close > open') ? 'y = x + 1\n' : ''}if close > x\n    strategy.entry("Z", strategy.long)\n`,
      ),
    );
    expect(r.code).toBe('lab.not_understood');
    expect(r.problems?.map((p) => [p.line, p.why])).toContainEqual([
      line.includes('x = close > open') ? 5 : at,
      expect.stringContaining(says),
    ]);
  });

  it.each([
    ['if close > open\n    strategy.entry("L", strategy.long, qty=3)', 4, 'qty'],
    ['if close > open\n    strategy.entry("L", strategy.long, stop=high)', 4, 'stop'],
    ['if close > open\n    strategy.order("L", strategy.long)', 4, 'strategy.order'],
    ['strategy.entry("L", strategy.long)\nstrategy.exit("X", "L", stop=low[1])', 4, 'position_avg_price'],
    ['strategy.entry("L", strategy.long)\nstrategy.exit("X", "L", stop=strategy.position_avg_price * 1.02)', 4, 'winning'],
    ['strategy.entry("L", strategy.long)\nstrategy.exit("X", "L", stop=strategy.position_avg_price - 2)', 4, 'share'],
    ['import someone/library/1', 3, 'import'],
    ['unused = request.security(syminfo.tickerid, "D", close)', 3, 'request.security'],
    ['f() =>\n    strategy.entry("L", strategy.long)', 4, 'inside'],
    ['for i = 0 to 3\n    strategy.close_all()', 4, 'inside'],
    ['if bar_index > 3\n    strategy.entry("L", strategy.long)', 3, 'bar_index'],
    ['if bar_index > 3\n    alert("x")\nelse\n    strategy.entry("L", strategy.long)', 3, 'bar_index'],
    ['strategy.risk.max_intraday_loss(5, strategy.percent_of_equity)', 3, 'risk'],
    ['if close > open\n    runtime.error("no")', 4, 'runtime.error'],
    ['strategy.entry("L", strategy.long, when=close)', 3, 'yes or no'],
  ])('refuses with the line number: %s', (line, at, says) => {
    const r = refusal(() => pine(`//@version=5\nstrategy("x")\n${line}\nif close > open\n    strategy.entry("Z", strategy.long)\n`));
    expect(r.code).toBe('lab.not_understood');
    expect(r.problems?.map((p) => [p.line, p.why])).toContainEqual([at, expect.stringContaining(says)]);
  });

  it.each(['process_orders_on_close=true', 'calc_on_every_tick=true', 'pyramiding=3', 'timeframe="D"'])(
    'refuses strategy(..., %s)',
    (arg) => {
      expect(refusal(() => pine(`//@version=5\nstrategy("x", ${arg})\nstrategy.entry("L", strategy.long)`)).problems?.[0]?.line).toBe(2);
    },
  );

  it('refuses other versions and indicators', () => {
    expect(refusal(() => pine('//@version=4\nstrategy("x")')).detail).toContain('version');
    expect(refusal(() => pine('//@version=5\nindicator("x")')).problems?.[0]?.line).toBe(1);
  });

  it('reports every bad line at once', () => {
    const r = refusal(() =>
      pine('//@version=5\nstrategy("x")\na = ta.vwap(close)\nb = ta.sar(1, 2, 3)\nstrategy.entry("L", strategy.long, when=a > b)'),
    );
    expect(r.problems?.map((p) => p.line)).toEqual([3, 4]);
  });
});

/** One script, line 3 onwards given, read as version 5 unless it says otherwise. */
const script = (body: string, version = 5, head = 'strategy("x")') => `//@version=${version}\n${head}\n${body}\n`;
const rulesOf = (body: string, version = 5) => pine(script(body, version)).strategy.signal as Rules;
const problemsOf = (body: string, version = 5, head?: string) =>
  refusal(() => pine(script(body, version, head))).problems?.map((p) => [p.line, p.why]);
const says = (text: string) => expect.stringContaining(text) as unknown;
const ENTRIES = 'if close > open\n    strategy.entry("L", strategy.long)\nif close < open\n    strategy.entry("S", strategy.short)\n';
const LONG = 'if close > open\n    strategy.entry("L", strategy.long)\n';
const AVG = 'strategy.position_avg_price';
const GREEN = candleOf([0, '100', '106', '98', '105', '1000']);

describe('Pine that would mean something else in TradingView', () => {
  it('an "if" with nothing under it decides nothing', () => {
    expect(problemsOf('if close > open\nstrategy.entry("L", strategy.long)')).toEqual([[3, says('nothing is indented')]]);
    expect(problemsOf(`${LONG}else\nstrategy.close("L")`)).toEqual([[5, says('nothing is indented')]]);
    expect(problemsOf(`${LONG}else strategy.close("L")\n    alert("x")`)).toEqual([[5, says('"else"')]]);
  });

  it('"else" after a question about the position keeps its condition', () => {
    const rules = rulesOf(
      `${LONG}if strategy.position_size > 0\n    strategy.close("L")\nelse if close < low[1]\n    strategy.entry("S", strategy.short)\nelse\n    strategy.close("S")`,
    );
    expect(rules.enterShort).toMatchObject({ op: 'and', a: { not: { position: 'long' } }, b: { op: '<' } });
    expect(rules.exitLong).toEqual({ yes: true });
    // Reached with a short position: not long, and not under the low before.
    expect(rules.exitShort).toMatchObject({ not: { op: '<' } });
  });

  it('a condition in the place of the comment does not close at every candle', () => {
    expect(problemsOf(`${LONG}strategy.close("L", close < open)`)).toEqual([[5, says('second value of strategy.close')]]);
    expect(problemsOf(`${LONG}strategy.close_all(close < open)`)).toEqual([[5, says('first value of strategy.close_all')]]);
    expect(problemsOf(`${LONG}strategy.close("L", "bye", 5)`)).toEqual([[5, says('too many values')]]);
    expect(rulesOf(`${LONG}if close < open\n    strategy.close("L", "bye")`).exitLong).toMatchObject({ op: '<' });
    expect(problemsOf('strategy.entry("L", strategy.long, when=close > open)', 6)).toEqual([[3, says('version 6 has no "when"')]]);
  });

  it('a stop or target for one side does not reach the other', () => {
    const exit = (side: string, stop: number, limit: number) =>
      `strategy.exit("X${side}", "${side}", stop=${AVG} * ${stop}, limit=${AVG} * ${limit})`;
    expect(problemsOf(`${ENTRIES}${exit('L', 0.98, 1.05)}`)).toEqual([[7, says('"short S" has none')]]);
    expect(problemsOf(`${ENTRIES}${exit('L', 0.98, 1.05)}\n${exit('S', 1.03, 0.95)}`)).toEqual([[7, says('one stop')]]);
    expect(
      pine(script(`${ENTRIES}${exit('L', 0.98, 1.05)}\n${exit('S', 1.02, 0.95)}`), { ...FORM, stopPercent: '2' }).strategy,
    ).toMatchObject({
      stopPercent: '2',
      takeProfitPercent: '5',
    });
  });

  it('a second exit for the same position is not joined with the first', () => {
    expect(problemsOf(`${LONG}strategy.exit("A", "L", stop=${AVG} * 0.98)\nstrategy.exit("B", "L", limit=${AVG} * 1.05)`)).toEqual([
      [6, says('second strategy.exit')],
    ]);
  });

  it('an exit placed together with the entry is not dropped because the position is still flat', () => {
    expect(
      problemsOf(
        'if close > open and strategy.position_size == 0\n    strategy.entry("L", strategy.long)\n    strategy.exit("X", "L", stop=close * 0.98)',
      ),
    ).toEqual([[5, says('share')]]);
  });

  it('a distance in dollars is not a share of the price', () => {
    expect(problemsOf(`${LONG}strategy.exit("X", "L", stop=${AVG} - 2)`)).toEqual([[5, says('share')]]);
    expect(problemsOf(`${LONG}strategy.exit("X", "L", stop=${AVG} * ${AVG} * 0.0098)`)).toEqual([[5, says('share')]]);
  });

  it('closing one of two ids is not closing both', () => {
    const two =
      'if close > open\n    strategy.entry("A", strategy.long)\nif close > high[1]\n    strategy.entry("B", strategy.long)\nif close < open\n';
    expect(problemsOf(`${two}    strategy.close("B")`)).toEqual([[8, says('"A" opens long positions too')]]);
    expect(rulesOf(`${two}    strategy.close("B")\n    strategy.close("A")`).exitLong).toMatchObject({ op: '<' });
    expect(rulesOf(`${two}    strategy.close_all()`).exitLong).toMatchObject({ op: '<' });
  });

  it('a name of Pine itself used for something else', () => {
    expect(problemsOf(`close = ta.ema(open, 5)\n${LONG}`)).toEqual([[3, says('close is a name of Pine')]]);
    expect(problemsOf(`[hl2, a, b] = ta.macd(close, 12, 26, 9)\nif hl2 > 0\n    strategy.entry("L", strategy.long)`)).toEqual([
      [3, says('hl2 is a name of Pine')],
    ]);
  });

  it('whole numbers divided in version 5 lose their rest, and only constants do', () => {
    const line = (body: string, version = 5) =>
      rulesOf(`${body}\nif close > x\n    strategy.entry("L", strategy.long)`, version).lines.find((l) => l.name === 'x')?.is;
    expect(line('x = 5 / 100')).toEqual({ num: '0' });
    expect(line('a = 7\nx = -a / 2')).toEqual({ num: '-3' });
    expect(line('x = 5 / 100', 6)).toMatchObject({ op: '/' });
    expect(line('x = 5. / 100')).toMatchObject({ op: '/' });
    expect(line('float a = 5\nx = a / 100')).toMatchObject({ op: '/' });
    expect(line('a = input.int(5)\nx = a / 100')).toMatchObject({ op: '/' });
    expect(line('a = 5\nif close > open\n    a := 6\nx = a / 100')).toMatchObject({ op: '/' });
    const stop = (version: number) =>
      pine(script(`${LONG}strategy.exit("X", "L", stop=${AVG} * (1 - 5 / 100))`, version), { ...FORM, stopPercent: '5' }).strategy
        .stopPercent;
    expect(stop(6)).toBe('5');
    expect(refusal(() => stop(5)).detail).toContain('5.0 / 100');
  });

  it('a whole number that changes, or that an input chose, keeps its rest in version 5', () => {
    const wants = (body: string) => rulesSignal(rulesOf(`${body}\nif x > 2\n    strategy.entry("L", strategy.long)`)).next(GREEN, 'flat');
    expect(wants('a = 0\nx = 0.0\nif close > open\n    a := 5\n    x := a / 2')).toMatchObject({ enterLong: true });
    expect(wants('kind = input.string("one")\na = kind == "one" ? 5 : 3\nx = a / 2')).toMatchObject({ enterLong: true });
    expect(wants('a = 5\nx = a / 2')).toMatchObject({ enterLong: false });
    expect(
      problemsOf(`a = 5\nif close > open\n    a = 3\n    a := 4\nx = a / 2\nif x > 2\n    strategy.entry("L", strategy.long)`),
    ).toEqual([[7, says('name of two values')]]);
  });

  it('a name given again inside a branch leaves the change made before it', () => {
    const rules = rulesOf('a = 1.0\nif close > open\n    a := 2.0\n    a = 9.0\nif a == 2\n    strategy.entry("L", strategy.long)');
    expect(rulesSignal(rules).next(GREEN, 'flat')).toMatchObject({ enterLong: true });
  });

  // Up from 100 to 105 with a low of 98: the first branch and the second both hold, and only the first one runs.
  it.each([
    ['"else if"', 'if close > open\n    a := 1.0\n    b := 1.0\nelse if close > low\n    a := 2.0\n    b := 2.0', '0.0'],
    [
      '"else if", three values',
      'if close > open\n    a := 1.0\n    b := 1.0\n    c := 1.0\nelse if close > low\n    a := 2.0\n    b := 2.0\n    c := 2.0',
      '1.0',
    ],
    [
      '"switch"',
      'switch\n    close > open =>\n        a := 1.0\n        b := 1.0\n    close > low =>\n        a := 2.0\n        b := 2.0',
      '0.0',
    ],
  ])('%s without a last "else" keeps the order of its branches for every value', (_, body, c) => {
    const wants = (when: string) =>
      rulesSignal(rulesOf(`a = 0.0\nb = 0.0\nc = 0.0\n${body}\nif ${when}\n    strategy.entry("L", strategy.long)`)).next(GREEN, 'flat');
    expect(wants(`a == 1.0 and b == 1.0 and c == ${c}`)).toMatchObject({ enterLong: true });
    expect(wants('a != b')).toMatchObject({ enterLong: false });
  });

  it('says where TradingView skips candles of an average and the lab does not', () => {
    const notes = (body: string, version: number) =>
      pine(script(body, version))
        .notes.filter((n) => n.why.includes('only on some candles'))
        .map((n) => n.line);
    const joined = 'if close > open and ta.rsi(close, 14) < 30\n    strategy.entry("L", strategy.long)';
    expect(notes(joined, 6)).toEqual([3]);
    expect(notes(joined, 5)).toEqual([]);
    expect(notes('if input.bool(true) and ta.rsi(close, 14) < 30\n    strategy.entry("L", strategy.long)', 6)).toEqual([]);
    expect(notes('x = close > open ? ta.sma(close, 5) : close\nif close > x\n    strategy.entry("L", strategy.long)', 5)).toEqual([3]);
    expect(notes(`${LONG}else if ta.crossunder(close, open)\n    strategy.entry("S", strategy.short)`, 5)).toEqual([5]);
  });

  it('checks values without a name in strategy(...) like named ones', () => {
    expect(problemsOf(LONG, 5, 'strategy("x", "y", true, format.price, 2, scale.right, 5)')).toEqual([[2, says('pyramiding=5')]]);
    expect(problemsOf(LONG, 5, 'strategy("x", "y", true, format.price, 2, scale.right, 0, false, true)')).toEqual([
      [2, says('calc_on_every_tick')],
    ]);
    expect(pine(script(LONG, 5, 'strategy("x", "y", true, format.price, 2)')).strategy.name).toBe('x');
    expect(
      pine(script(LONG, 5, 'strategy("x", default_qty_type=strategy.percent_of_equity)'), { ...FORM, size: undefined }).strategy.size,
    ).toEqual({
      percentOfMoney: '1',
    });
  });

  it('says what happens when it asks for both sides at once', () => {
    expect(pine(script(ENTRIES)).notes).toContainEqual(expect.objectContaining({ line: 6, why: says('long and short at the same close') }));
  });

  it('says when there are more values than the format holds', () => {
    const body = `x = close\n${'x := x + 1\n'.repeat(60)}if x > 1\n    strategy.entry("L", strategy.long)`;
    expect(problemsOf(body)).toEqual([[1, says('61 named values')]]);
  });

  it('reads two statements on one line as two', () => {
    expect(rulesOf('a = 5, b = a\nif close > b\n    strategy.entry("L", strategy.long), strategy.close("L")')).toMatchObject({
      exitLong: { op: '>' },
      lines: [{ name: 'a' }, { name: 'b' }],
    });
  });
});

describe('Pine that no order depends on', () => {
  const DRAWN = `teal = #26a69a80
var box last = na
var count = 0
size(x) =>
    y = x * 2
    y
shown = close > open ? teal : #ff0000
if close > open
    label.new(bar_index, high, "up", color=shown)
    count += 1
for i = 0 to 3
    line.new(i, low, i + 1, low)
plot(size(close), color=shown)
if barstate.islast
    last := box.new(1, 2, 3, 4)`;

  it('is left out, and one note names the lines', () => {
    const d = pine(script(`${DRAWN}\n${LONG}`));
    expect(d.strategy.signal).toMatchObject({ inputs: [], lines: [], enterLong: { op: '>' } });
    expect(d.notes).toEqual([
      { line: 3, text: 'teal = #26a69a80', why: 'left out, because no order depends on it: lines 3 to 9 and 11 to 17' },
    ]);
  });

  it.each([
    ['count > 2', 5],
    ['size(close) > 2', 6],
    ['shown == teal', 3],
  ])('is refused when an order asks for it: %s', (when, at) => {
    expect(problemsOf(`${DRAWN}\nif ${when}\n    strategy.entry("L", strategy.long)`)?.map(([line]) => line)).toContain(at);
  });

  it('follows what an order needs through other names, branches and changes', () => {
    const at = (body: string) => problemsOf(`${body}\nif z\n    strategy.entry("L", strategy.long)`)?.map(([line]) => line);
    expect(at('a = ta.vwap(close)\nb = a + 1\nz = close > b')).toEqual([3]);
    expect(at('z = close > open\nif bar_index > 5\n    z := false')).toEqual([4]);
    expect(at('z = close > open\nif close > high[1]\n    z := ta.vwap(close) > close')).toEqual([5]);
    expect(at('z = close > open\nz := ta.vwap(close) > close')).toEqual([4]);
    expect(at('a = close > open, z = a\nfor i = 0 to 3\n    z := false')).toEqual([4]);
  });
});

describe('Pine blocks, options and small words', () => {
  it('reads back what was so earlier apart from a value of earlier', () => {
    const back = (when: string) => pine(script(`if ${when}\n    strategy.entry("L", strategy.long)`)).readBack.join(' ');
    expect(back('ta.crossover(close, open)[1]')).toContain('(the closing price crosses above the opening price) 1 candle earlier');
    expect(back('ta.crossover(close, open[1])')).toContain('the closing price crosses above the opening price of the candle before');
  });

  it('asks for the side of the position', () => {
    const when = (text: string) => rulesOf(`if ${text}\n    strategy.entry("L", strategy.long)`).enterLong;
    expect(when('strategy.position_size > 0')).toEqual({ position: 'long' });
    expect(when('strategy.position_size < 0')).toEqual({ position: 'short' });
    expect(when('0 == strategy.position_size')).toEqual({ position: 'flat' });
    expect(when('0 > strategy.position_size')).toEqual({ position: 'short' });
    expect(when('strategy.position_size != 0')).toEqual({ not: { position: 'flat' } });
    expect(when('strategy.position_size <= 0')).toEqual({ not: { position: 'long' } });
    expect(when('strategy.position_size[1] == 0')).toEqual({ of: { position: 'flat' }, ago: 1 });
    expect(when('strategy.position_size == 0 and close > open')).toMatchObject({ op: 'and', a: { position: 'flat' } });
    expect(problemsOf('if strategy.position_size > 2\n    strategy.entry("L", strategy.long)')).toEqual([[3, says('comparison with 0')]]);
    expect(problemsOf('p = strategy.position_size\nif p * 2 > 0\n    strategy.entry("L", strategy.long)')).toEqual([
      [4, says('comparison with 0')],
    ]);
    expect(pine(script('if strategy.position_size == 0\n    strategy.entry("L", strategy.long)')).readBack).toContain(
      'Buy (go long) when it holds no position.',
    );
  });

  it('decides by the position it is told', () => {
    const signal = rulesSignal(
      rulesOf(
        'if strategy.position_size == 0\n    strategy.entry("L", strategy.long)\nif strategy.position_size[1] > 0\n    strategy.entry("S", strategy.short)',
      ),
    );
    const said = (['flat', 'long', 'short'] as const).map((p) => signal.next(randomCandles(1)[0] as Candle, p) as Wish);
    expect(said.map((w) => [w.enterLong, w.enterShort])).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
  });

  it('joins what "if", "switch" and := set', () => {
    const x = (body: string) => rulesOf(`${body}\nif close > x\n    strategy.entry("L", strategy.long)`);
    const [open, high, low] = [{ price: 'open' }, { price: 'high' }, { price: 'low' }];
    const up = { op: '>', a: { price: 'close' }, b: open };
    const down = { op: '<', a: { price: 'close' }, b: open };
    const joined = { when: up, so: high, else: { when: down, so: low, else: open } };
    expect(x('x = if close > open\n    high\nelse if close < open\n    low\nelse\n    open').lines).toEqual([{ name: 'x', is: joined }]);
    expect(x('x = switch\n    close > open => high\n    close < open => low\n    => open').lines).toEqual([{ name: 'x', is: joined }]);
    expect(x('x = open\nif close > open\n    x := high\nelse if close < open\n    y = low\n    x := y').lines).toEqual([
      { name: 'x', is: open },
      { name: 'y', is: low },
      { name: 'x_2', is: { when: up, so: high, else: { when: down, so: { line: 'y' }, else: { line: 'x' } } } },
    ]);
    expect(x('float x = na\nif close > open\n    x := high\nelse\n    x := low').lines).toEqual([
      { name: 'x', is: { when: up, so: high, else: low } },
    ]);
    expect(problemsOf('float x = na\nif close > open\n    x := high\nif close > x\n    strategy.entry("L", strategy.long)')).toEqual([
      [6, says('na')],
    ]);
    expect(problemsOf('if close > open\n    x = high\nif close > x\n    strategy.entry("L", strategy.long)')).toEqual([
      [5, says('not defined')],
    ]);
  });

  it('does not take a value that is still to change for one that is settled', () => {
    const body = (at: string) =>
      `x = close\ny = ${at}\nif close > open\n    x := open\nz = x[1]\nif z > y\n    strategy.entry("L", strategy.long)`;
    expect(problemsOf(body('x[1]'))).toEqual([[4, says('still changes later')]]);
    expect(problemsOf(body('ta.sma(x, 5)'))).toEqual([[4, says('still changes later')]]);
    expect(rulesOf(body('x')).lines.find((l) => l.name === 'z')?.is).toEqual({ of: { line: 'x_2' }, ago: 1 });
  });

  it('settles a choice between texts with the option as written, and names it', () => {
    const d = pine(
      script(
        'kind = input.string("EMA", "Kind", options=["SMA", "EMA", "VWAP"])\nx = kind == "VWAP" ? ta.vwap(close) : kind == "SMA" ? ta.sma(close, 9) : ta.ema(close, 9)\nif close > x\n    strategy.entry("L", strategy.long)',
      ),
    );
    expect(d.strategy.signal).toMatchObject({ lines: [{ name: 'x', is: { fn: 'ema' } }] });
    expect(d.notes).toEqual([expect.objectContaining({ line: 4, why: says('"EMA"') })]);
    const s = rulesOf(
      'kind = input.string("b")\nx = switch kind\n    "a" => open\n    "b" => high\n    => low\nif kind != "b"\n    strategy.entry("S", strategy.short)\nif close > x\n    strategy.entry("L", strategy.long)',
    );
    expect(s).toMatchObject({ lines: [{ name: 'x', is: { price: 'high' } }] });
    expect(s).not.toHaveProperty('enterShort');
  });

  it('reads inputs inside a sum, inputs in [ ], and exponents', () => {
    const rules = rulesOf(
      'part = input.float(5, "Percent") / 100\nback = input.int(3)\nx = close[back] * part * 25e-1 + 1e-3\nif close > x\n    strategy.entry("L", strategy.long)',
    );
    expect(rules.inputs).toEqual([{ name: 'part_input', value: '5' }]);
    expect(rules.lines).toEqual([
      { name: 'part', is: { op: '/', a: { input: 'part_input' }, b: { num: '100' } } },
      {
        name: 'x',
        is: {
          op: '+',
          a: { op: '*', a: { op: '*', a: { of: { price: 'close' }, ago: 3 }, b: { line: 'part' } }, b: { num: '2.5' } },
          b: { num: '0.001' },
        },
      },
    ]);
    expect(problemsOf('back = input.int(-3)\nif close > close[back]\n    strategy.entry("L", strategy.long)')).toEqual([
      [4, says('future')],
    ]);
  });

  it('ta.tr and ta.stoch give what a plain calculation gives', () => {
    const bars = randomCandles(120);
    const c = bars.map((b) => ({ h: approx(b.h), l: approx(b.l), c: approx(b.c) }));
    const range = (i: number): number =>
      Math.max((c[i] as Bar).h, (c[i - 1] ?? (c[i] as Bar)).c, 0) - Math.min((c[i] as Bar).l, (c[i - 1] ?? (c[i] as Bar)).c);
    const last = c.map((_, i) => c.slice(Math.max(0, i - 8), i + 1));
    const stoch = last.map(
      (w, i) =>
        (100 * ((c[i] as Bar).c - Math.min(...w.map((b) => b.l)))) / (Math.max(...w.map((b) => b.h)) - Math.min(...w.map((b) => b.l))),
    );
    const asked = (value: string, level: number): boolean[] => {
      const signal = rulesSignal(rulesOf(`if ${value} > ${level}\n    strategy.entry("L", strategy.long)`));
      return bars.map((b) => (signal.next(b, 'flat') as Wish).enterLong);
    };
    for (const level of [0, 1, 2, 3]) {
      expect(asked('ta.tr', level)).toEqual(c.map((_, i) => i > 0 && range(i) > level));
      expect(asked('ta.tr(true)', level)).toEqual(c.map((_, i) => range(i) > level));
    }
    for (const level of [10, 35, 50, 80])
      expect(asked('ta.stoch(close, high, low, 9)', level)).toEqual(stoch.map((v, i) => i >= 8 && v > level));
    const flat = rulesSignal(rulesOf('if ta.stoch(close, close, close, 2) >= 0\n    strategy.entry("L", strategy.long)'));
    const same = bars[0] as Candle;
    expect([same, same, same].map((b) => (flat.next(b, 'flat') as Wish).enterLong)).toEqual([false, false, false]);
  });

  it('a joined value gives what the script gives, candle by candle', () => {
    const body =
      'x = 0.0\nif close > open\n    x := close - open\n    if x > 1\n        x += 2\nelse\n    x := open - high\nx := x * 2\nif x > 1 and x[1] < 0\n    strategy.entry("L", strategy.long)';
    const signal = rulesSignal(rulesOf(body));
    const bars = randomCandles(300);
    const x = bars.map((b) => {
      const [o, h, c] = [b.o, b.h, b.c].map(approx) as [number, number, number];
      if (c <= o) return (o - h) * 2;
      return (c - o > 1 ? c - o + 2 : c - o) * 2;
    });
    const got = bars.map((b) => (signal.next(b, 'flat') as Wish).enterLong);
    expect(got).toEqual(x.map((v, i) => v > 1 && i > 0 && (x[i - 1] as number) < 0));
    expect(got.filter(Boolean).length).toBeGreaterThan(10);
  });
});

interface Bar {
  readonly h: number;
  readonly l: number;
  readonly c: number;
}
/** The same ones every time, with prices of two digits. */
function randomCandles(n: number): Candle[] {
  let seed = 7;
  const random = (): number => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  let close = 100;
  return Array.from({ length: n }, (_, i) => {
    const o = close + random() - 0.5;
    close = Math.max(20, o + 6 * (random() - 0.5));
    const row = [o, Math.max(o, close) + random(), Math.min(o, close) - random(), close, 10 * random()].map((v) => v.toFixed(2));
    close = Number(row[3]);
    return candleOf([i * 3_600_000, ...(row as [string, string, string, string, string])]);
  });
}

describe('the format itself', () => {
  const good = words(AVERAGES).strategy;
  const given = (change: Record<string, unknown>) => () => draftFrom({ from: 'format', text: JSON.stringify({ ...good, ...change }) });
  const rules = (enterLong: unknown) => ({ signal: { kind: 'rules', inputs: [], lines: [], enterLong } });

  it('takes what it wrote itself, and the name does not change the hash', () => {
    expect(given({})().hash).toBe(words(AVERAGES).hash);
    expect(given({ name: 'other' })().hash).toBe(words(AVERAGES).hash);
    // Written down, so that a strategy keeps its hash when the format gains a word.
    expect(words(AVERAGES).hash).toBe('5717c88d6af3b11b9cae76eb7afcf8e105118e0fda554419933b73e2d422b462');
    expect(given({ stopPercent: '4' })().hash).not.toBe(words(AVERAGES).hash);
  });
  it.each([
    [rules({ op: '>', a: { of: { price: 'close' }, ago: -1 }, b: { num: '1' } })],
    [rules({ price: 'close' })],
    [rules({ line: 'nowhere' })],
    [rules({ op: '>', a: { fn: 'ema', args: [{ price: 'close' }, { num: '5000' }] }, b: { num: '1' } })],
    [{ stopPercent: '0' }],
    [{ size: { percentOfMoney: '300' } }],
    [{ size: { usd: '1' } }],
    [{ extra: 1 }],
  ])('refuses %j', (change) => {
    expect(refusal(given(change)).code).toBe('lab.format_invalid');
  });
});
