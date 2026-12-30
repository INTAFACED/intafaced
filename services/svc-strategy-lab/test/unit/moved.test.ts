import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Expr } from '@intafaced/strategy-lab-contract';
import { MARKETS, bellTimes, type Bell, type MarketName } from '../../src/format/market-hours.js';
import { draftFrom, draftOrOffers } from '../../src/intake/intake.js';
import { Refusal } from '../../src/refusal.js';

const LISTED = 'BTC ETH SOL SUI LINK AAVE ADA UNI AVAX XRP DOGE TON OP ARB SEI TAO NEAR BNB LTC DOT'.split(' ');
const read = (text: string) => draftFrom({ from: 'words', text }, LISTED);
const said = (text: string): string => read(text).readBack.join(' ');
const refusal = (text: string): Refusal => {
  try {
    draftOrOffers({ from: 'words', text }, LISTED);
  } catch (error) {
    if (error instanceof Refusal) return error;
    throw error;
  }
  throw new Error(`"${text}" was read`);
};
const offersFor = (text: string): readonly { readonly kind: string; readonly text: string; readonly changed: readonly string[] }[] =>
  refusal(text).more?.offers ?? [];

describe('ideas in ordinary words', () => {
  it.each([
    [
      'when solana drops 4 percent in a day I buy with 200 dollars and get out after it is up 3 percent or down 2',
      ['more than 4% below where it was 24 candles', 'Each trade is $200', 'Stop: 2% from', 'first close that is 3% or more'],
    ],
    [
      'if bitcoin loses 3 percent in an hour buy 500 bucks and sell it when it makes 2 percent, cut it at 1.5',
      ['more than 3% below where it was 1 candle', 'Each trade is $500', 'Stop: 1.5% from', 'first close that is 2% or more'],
    ],
    [
      'when btc goes up three days in a row short it, stop at 3 and take 4',
      ['on 1 day candles', 'Sell short when', '3 candles in a row', 'Stop: 3% from', 'first close that is 4% or more'],
    ],
    [
      'buy sol at the open of new york and sell at the close, 2% stop',
      ['New York opens (14:30 UTC in winter and 13:30 UTC in summer', 'New York closes (21:00 UTC in winter and 20:00 UTC in summer'],
    ],
    [
      'buy xrp when volume is twice the usual and price is going up, stop 3%, tp 6%',
      ['above 2 times the simple average of the volume', 'the candle closes higher than it opened', 'Stop: 3% from', 'that is 6% or more'],
    ],
    [
      'buy the dip on link: minus 6% from the high of the last day, stop 2%, take 4%',
      ['Market: LINK', 'more than 6% below the highest high of the 24 candles before', 'Stop: 2% from', 'that is 4% or more'],
    ],
    [
      'buy avax when it touches the lower bollinger band, sell in the middle, stop 4%',
      ['the low is at or below the lower Bollinger band', 'at or above the simple average of the closing price over 20 candles'],
    ],
    [
      "buy sol when it's down 4% on the day, out at plus 3 or minus 2, 200 dollars each time",
      ['Each trade is $200', 'Stop: 2% from', 'first close that is 3% or more'],
    ],
    ['SOL: buy the token when RSI is below 30, stop 4%', ['Market: SOL', 'is below 30']],
    ["ETH: buy daily when it closes above the previous month's high, stop 6%", ['on 1 day candles', 'the 30 candles before']],
    [
      "buy eth when it's down 5 percent since yesterday, sell when it's up 3, stop 4",
      ['24 candles earlier', 'Stop: 4%', 'that is 3% or more'],
    ],
    [
      "short btc if it can't hold the 50 day average, stop 5%, target 10%",
      ['Sell short when the closing price is below the simple average'],
    ],
    [
      'buy sol with 300 usd each night at 10pm, sell in the morning at 8, stop 3%',
      ['when it is 22:00 UTC', 'when it is 08:00 UTC', 'Each trade is $300'],
    ],
    ['buy sol every evening at 8, sell every morning at 7, stop 3%', ['when it is 20:00 UTC', 'when it is 07:00 UTC']],
    [
      'wait for eth to fall 6% from its top of the last week then buy, stop 5%, take 6%',
      ['more than 6% below the highest high of the 168 candles'],
    ],
    [
      "buy bnb if it's cheaper than yesterday and the day before, sell when it's higher than yesterday, stop 5%",
      ['price of the candle before) and (the closing price is below the closing price 2 candles earlier', 'Leave the long position'],
    ],
    [
      "SOL 1d: go long when today's close is higher than the close 20 days ago; go short when lower than 20 days ago, stop 5%",
      ['is above the closing price 20 candles earlier. Sell short when the closing price is below the closing price 20 candles earlier'],
    ],
    ['Buy BTC when RSI is below 30, 50bp stop, 100 bps take', ['Stop: 0.5% from', 'that is 1% or more']],
    [
      'go short on btc when it falls below its lowest price of the last 10 days, cover when it goes above the highest of the last 5, stop 5%',
      ['on 1 day candles', 'the lowest low of the 10 candles before', 'the highest high of the 5 candles before'],
    ],
    [
      "buy bitcoin whenever it loses 4% in a single day and hold it until it's 6% up, stop 5%",
      ['that is 6% or more in profit', 'Stop: 5%'],
    ],
    ['buy avax if today it is down more than 5%, sell tomorrow, stop 6%', ['more than 5% below', 'held the long position for 1 candle']],
    ["buy btc if it's been falling for 4 hours straight, stop 1.5%", ['below the closing price of the candle before, 4 candles in a row']],
    ["buy arb when it's cheaper than 50 cents, sell above 70 cents, stop 10%", ['is below 0.50', 'is above 0.70']],
    [
      'if bitcoin closes the day more than 3% higher than it opened, buy, sell the next day, stop 3%',
      ['on 1 day candles', 'more than 3% above the opening price', 'held the long position for 1 candle'],
    ],
    [
      "buy eth between 9 and 11 in the morning if it's down 1% in an hour, stop 2%",
      ['it is 09:00 UTC or later and it is before 11:00 UTC', 'more than 1% below where it was 1 candle earlier'],
    ],
    ['buy eth between 2 and 4 in the afternoon when rsi is below 30, stop 2%', ['it is 14:00 UTC or later and it is before 16:00 UTC']],
    ['buy eth when it goes up 1% in 5 minutes, take 1%, stop half a percent', ['on 5 minute candles', 'Stop: 0.5% from']],
  ])('%s', (text, parts) => {
    const back = said(text);
    for (const part of parts) expect(back).toContain(part);
  });

  it('a stop without a unit is 10% where nothing else could be meant, and it says so', () => {
    const draft = read('buy sol when RSI is below 30, stop 10');
    expect(draft.strategy.stopPercent).toBe('10');
    expect(draft.notes.map((n) => n.why).join(' ')).toContain('is read as 10%');
  });
  it('a coin that is also a word is asked about, with the answer one tap away', () => {
    const text = "buy near when it's 15% below its monthly high, sell when it's up 10%, stop 5%";
    expect(offersFor(text)).toEqual([expect.objectContaining({ kind: 'almost', text: text.replace('near', () => '$NEAR') })]);
  });
  // Beside a price it could be one, so the lab asks and one tap answers.
  it('beside a price the same stop is asked about, with the answer one tap away', () => {
    const text = 'buy sol when it closes above 150, sell when it falls below, stop 10';
    expect(() => read(text)).toThrow(Refusal);
    expect(offersFor(text)).toEqual([expect.objectContaining({ kind: 'almost', text: `${text}%` })]);
  });
  it.each(['buy sol when RSI is below 30, risk 2%', 'buy the dip on link: minus 6% from the high of the last day, risk 2%, take 4%'])(
    '"risk 2%%" can be the stop or a share of the money, and both are offered: %s',
    (text) => {
      const [stop, share, ...more] = offersFor(text);
      expect(more).toEqual([]);
      const [asStop, asShare] = [read(stop?.text ?? ''), read(share?.text ?? '')];
      expect(asStop.strategy).toMatchObject({ stopPercent: '2', size: { percentOfMoney: '100' } });
      expect(asShare.strategy).toMatchObject({ stopPercent: '5', size: { percentOfMoney: '40' } });
      expect(stop?.changed.join(' ')).toContain('taken as your stop');
      expect(share?.changed.join(' ')).toContain('share of all your money');
    },
  );
});

describe('no text keeps the reader busy', () => {
  // A pattern that tries every way to cut a long word up would hold up everybody else's ideas.
  it.each([
    ['digits', '1'.repeat(2_000)],
    ['digits before a colon', `${'1'.repeat(60)}: buy SOL when RSI is below 30, stop 5%`],
    ['letters', 'a'.repeat(2_000)],
    ['money', `${'$5 my '.repeat(200)}buy SOL`],
    ['settings', `${'with a stop of 3% '.repeat(60)}: buy SOL when RSI is below 30`],
    ['conditions', 'only when a . buy when '.repeat(40)],
    ['exits', 'up 3 or down 2 '.repeat(60)],
    ['holding on', 'hold it until it is '.repeat(100)],
    ['falling', 'been falling for 4 hours '.repeat(100)],
    ['words before a colon', `${'some words '.repeat(200)}daily: buy`],
    ['hours', 'between 9 and 11 '.repeat(150)],
  ])('%s', (_, text) => {
    const began = performance.now();
    try {
      read(text);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
    }
    expect(performance.now() - began).toBeLessThan(3_000);
  });
});

describe('a sell after going in is a way out, and no short nobody asked for', () => {
  // "Grab", "pick up", "load up on" and "jump in" were once no way in, and the sell behind them went short.
  it.each(
    ['grab', 'pick up', 'load up on', 'jump in', 'scoop up', 'get into', 'ape into', 'trade', 'purchase', 'snap up', 'bid'].map((verb) => [
      verb,
    ]),
  )('%s', (verb) => {
    const { signal } = read(`${verb} eth when RSI is below 30, sell when RSI is above 70, stop 2%`).strategy;
    expect(signal).toMatchObject({ kind: 'rules', enterLong: expect.anything(), exitLong: expect.anything() });
    expect(signal).not.toHaveProperty('enterShort');
  });
  it('"sell at plus 2 percent" is what is won', () =>
    expect(read('grab eth on a 3% dip within two hours, sell at plus 2 percent, stop loss minus 2 percent').strategy).toMatchObject({
      takeProfitPercent: '2',
      stopPercent: '2',
    }));
  it.each(['own', 'hold'])('where it could be both the lab asks: %s', (verb) =>
    expect(() => read(`${verb} eth when RSI is below 30, sell when RSI is above 70, stop 2%`)).toThrow(Refusal),
  );
});

describe('an offer says what it does', () => {
  it('a short is told as a short', () => {
    for (const { text, changed } of offersFor(
      'AVAX 30m ORB 13:30-14:00 UTC. Lng abv range H, shrt blw L. SL opp side, TP 1.5R, max 1/day, flat 21:00 UTC.',
    ))
      if (text.startsWith('Short')) expect(changed.join(' ')).not.toContain('it buys');
  });
  it('a goal for how much it swings is no profit to take', () => {
    const text = 'SOL 1d: buy when the moon is full. Rebalance daily to target 15% annualized volatility.';
    for (const offer of offersFor(text)) expect(offer.text).not.toContain('Take profit');
  });
  it('a size is no price', () => {
    const text =
      'XLM 4h, buy $500 when RSI(14) cross above 50 from below and close above 20 EMA. If profit reach +5%, add $250 more. Stop loss 4%.';
    for (const offer of offersFor(text)) expect(offer.text).not.toMatch(/when \d+ is/);
  });
  it('an exit at 45 beside an RSI is no price of 45', () => {
    const text = 'RSI has to get above 80 first then I short DOGE when it comes back through 70, cover at 45 or stop at the spike high';
    for (const offer of offersFor(text)) expect(offer.text).not.toContain('price is at or below 45');
  });
  it('without a stop the whole idea is offered with one, and nothing is dropped from it', () => {
    const text =
      'AVAX daily: go long once price closes above the 200 EMA for 3 consecutive days. Exit to flat when it closes below the 200 EMA for 2 consecutive days. No stop or target.';
    const [offer] = offersFor(text);
    expect(offer?.text).toBe(`${text.replace(' No stop or target.', '')} Stop at 5%.`);
  });
});

describe('days', () => {
  const FRIDAY = { op: '==', a: { clock: 'weekday' }, b: { num: '5' } };
  it.each(['Buy SOL when RSI is below 30, only on Fridays, stop 5%', 'Buy SOL on Fridays when RSI is below 30, stop 5%'])(
    'a day beside another rule is the whole day: %s',
    (text) => {
      const { strategy, notes } = read(text);
      const all = JSON.stringify(strategy.signal);
      expect(all).toContain(JSON.stringify(FRIDAY));
      expect(all).not.toContain('"clock":"minute"');
      expect(notes.map((n) => n.why).join(' ')).toContain('the whole day counts');
      expect(notes.map((n) => n.why).join(' ')).not.toContain('start of that day');
    },
  );
  it('a day alone is the moment it begins, and a time that was named stays', () => {
    expect(said('Buy SOL every Friday, sell every Monday, stop 5%')).toContain('when it is Friday and it is 00:00 UTC');
    expect(said('Buy SOL on Friday at 10:00 when RSI is below 30, stop 5%')).toContain('it is Friday and it is 10:00 UTC');
  });
  // Once read as 00:00 on Thursday, where that day only begins.
  it.each(['at the close on thursday', 'thursday at the close', "at thursday's close"])('the close of a day is its end: %s', (when) =>
    expect(said(`Buy SOL ${when}, stop 5%`)).toContain('when it is Friday and it is 00:00 UTC'),
  );
  it('one move after another is asked about, and never wanted at the same close', () =>
    expect(() => read('if sol pumps 10% in a day wait for a 3% pullback and buy, stop 4%')).toThrow(Refusal));
});

describe('what "it" is', () => {
  const FIRST = 'Leave the long position when the closing price is below the exponential average of the closing price over 20 candles.';
  // Once read as the ADX, which closes nowhere.
  it.each([
    'Buy ETH when it closes above the 20 EMA, only trade when ADX is above 25, sell when it closes below, stop 3%',
    'Buy ETH when it closes above the 20 EMA, stop 3%. Only trade when ADX is above 25, sell when it closes below',
    'Only trade when ADX is above 25. Buy ETH when it closes above the 20 EMA, sell when it closes below, stop 3%',
    'Buy ETH when it is above the 20 EMA and MACD is above zero, sell when it closes below it, stop 3%',
  ])('only a price closes: %s', (text) => expect(said(text)).toContain(FIRST));
  it.each([
    'Buy ETH when it closes above the 20 EMA and ADX is above 25, sell when it drops below, stop 3%',
    'Buy ETH when the 9 EMA crosses above the 21 EMA and RSI is above 50, sell when it closes below, stop 3%',
  ])('where two lines could be meant the lab asks: %s', (text) => expect(() => read(text)).toThrow(Refusal));
  it('with one line named it is that line', () =>
    expect(said('Buy ETH when RSI crosses above 50, sell when it drops below, stop 3%')).toContain('over 14 candles crosses below 50'));
});

describe('when a stock market opens and closes', () => {
  /** A rule about the clock alone, worked out for one moment. */
  const at = (e: Expr, when: Date): number | boolean => {
    if ('num' in e) return Number(e.num);
    if ('not' in e) return !at(e.not, when);
    if ('clock' in e) {
      const clocks: Record<string, number> = {
        minute: when.getUTCHours() * 60 + when.getUTCMinutes(),
        weekday: when.getUTCDay() === 0 ? 7 : when.getUTCDay(),
        date: when.getUTCDate(),
        month: when.getUTCMonth() + 1,
      };
      return clocks[e.clock] ?? NaN;
    }
    if (!('op' in e)) throw new Error('not a rule about the clock');
    const [a, b] = [at(e.a, when), at(e.b, when)];
    if (e.op === 'and') return a === true && b === true;
    if (e.op === 'or') return a === true || b === true;
    if (e.op === '==') return a === b;
    const [x, y] = [Number(a), Number(b)];
    return e.op === '-' ? x - y : e.op === '<' ? x < y : e.op === '<=' ? x <= y : e.op === '>' ? x > y : x >= y;
  };
  const ZONES = { ny: 'America/New_York', london: 'Europe/London' } as const;
  const LOCAL = { ny: { open: '09:30', close: '16:00' }, london: { open: '08:00', close: '16:30' } } as const;
  const markets = (['ny', 'london'] as const).flatMap((m) => (['open', 'close'] as const).map((b) => [m, b] as const));
  // The computer's own table of time zones is the judge, for every day of ten years.
  it.each(markets)('%s %s is right on every day from 2020 to 2029', async (market: MarketName, bell: Bell) => {
    const { bellRings } = await import('../../src/format/market-hours.js');
    const rule = bellRings(market, bell);
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: ZONES[market], hour: '2-digit', minute: '2-digit', weekday: 'short' });
    const { winter, summer } = bellTimes(market, bell);
    let rang = 0;
    for (let day = Date.UTC(2020, 0, 1); day < Date.UTC(2030, 0, 1); day += 86_400_000)
      for (const minute of [winter, summer]) {
        const when = new Date(day + minute * 60_000);
        const parts = Object.fromEntries(local.formatToParts(when).map((p) => [p.type, p.value]));
        const isIt = `${parts.hour}:${parts.minute}` === LOCAL[market][bell] && !['Sat', 'Sun'].includes(parts.weekday ?? '');
        if (at(rule, when) !== isIt) expect.fail(`${MARKETS[market].name} ${bell} at ${when.toISOString()}`);
        if (isIt) rang += 1;
      }
    expect(rang).toBeGreaterThan(2_600);
  });
});

/** The same rule, whatever order its parts came in. */
function sameRule(e: unknown): unknown {
  if (Array.isArray(e)) return e.map(sameRule);
  if (e === null || typeof e !== 'object') return e;
  const op = 'op' in e ? e.op : undefined;
  if (op !== 'and' && op !== 'or') return Object.fromEntries(Object.entries(e).map(([k, v]) => [k, sameRule(v)]));
  const flat = (x: unknown): unknown[] =>
    x !== null && typeof x === 'object' && 'op' in x && x.op === op && 'a' in x && 'b' in x ? [...flat(x.a), ...flat(x.b)] : [sameRule(x)];
  return {
    op,
    of: flat(e)
      .map((x) => JSON.stringify(x))
      .sort(),
  };
}
const idea = (text: string, withSize: boolean): string => {
  const { size, ...strategy } = read(text).strategy;
  return JSON.stringify(sameRule({ ...strategy, name: '', ...(withSize ? { size } : {}) }));
};
const TAIL =
  /^(?:and |then |with )?(?:a )?(?:(?:hard |fixed )?(?:stop|sl|tp|take|target|out|cut)|(?:sell|exit|cover|close|get out) (?:at|when|after|if|once|it))\b/i;
/** Everything that says how much a trade is: a second size beside it is refused on purpose. */
const SIZED = /\$|usd|dollar|bucks|money|cash|acc(?:oun)?t|risk|size|all in|equity|\beq\b|capital|\d%? of|with \d/i;

/** One idea with its parts in another order, and with a size, a stop or its coin put somewhere else. */
function moved(text: string): { readonly text: string; readonly withSize: boolean }[] {
  const plain = text.replace(/[.\s]+$/, '');
  const all: { text: string; withSize: boolean }[] = [];
  const add = (withSize: boolean, ...texts: string[]): void => void all.push(...texts.map((t) => ({ text: t, withSize })));
  if (!SIZED.test(text))
    add(
      false,
      `${plain}, 200 dollars each time`,
      `${plain}. Use 200 dollars per trade.`,
      `With 200 dollars each time: ${plain}`,
      `200 dollars per trade, ${plain}`,
    );
  const parts = plain.split(/, (?=\S)/);
  let i = parts.length;
  while (i > 1 && TAIL.test(parts[i - 1] ?? '')) i -= 1;
  const [head, tail] = [parts.slice(0, i).join(', '), parts.slice(i)];
  if (tail.length > 1) add(true, [head, ...[...tail].reverse()].join(', '));
  if (tail.length > 0) add(true, `${[head, ...tail].join('. ')}.`);
  if (tail.length > 0 && !SIZED.test(text)) add(false, [head, '200 dollars each time', ...tail].join(', '));
  const stop = tail.find((x) => /^(?:and |with )?(?:a )?(?:stop|sl)\b/i.test(x));
  if (stop !== undefined) {
    const [first, rest] = [stop.replace(/^(?:and|with) /, ''), [head, ...tail.filter((x) => x !== stop)].join(', ')];
    add(true, `${first}, ${rest}`, `${first}: ${rest}`);
  }
  const [, coin] = /\b(?:buy|short|long) (SOL|BTC|ETH|LINK|XRP|DOGE|AVAX)\b/.exec(text) ?? [];
  if (coin !== undefined) {
    const without = plain.replace(new RegExp(`\\b(buy|short|long) ${coin}\\b`, 'i'), '$1');
    add(true, `${coin}: ${without}`, `${without}, ${coin}`, `${without}. On ${coin}.`);
  }
  return all;
}

describe('an idea is the same in any order', () => {
  const rows = JSON.parse(readFileSync(new URL('../fixtures/talk.json', import.meta.url), 'utf8')) as readonly { readonly say: string }[];
  // A heading, or shorthand of a sort with no word for buying, is only known where a text begins.
  const isHeaded = (say: string): boolean => /^(?:opening|ride|l |s |do like)/i.test(say) || say.includes('\n');
  const ideas = rows
    .map(({ say }) => say)
    .filter((say) => !isHeaded(say))
    .filter((say) => {
      try {
        read(say);
        return true;
      } catch {
        return false;
      }
    });
  const PARTS = 8;
  it.each(Array.from({ length: PARTS }, (_, i) => i))('part %i', (part) => {
    const wrong: string[] = [];
    let tried = 0;
    for (const [n, say] of ideas.entries()) {
      if (n % PARTS !== part) continue;
      for (const { text, withSize } of moved(say)) {
        tried += 1;
        try {
          if (idea(text, withSize) !== idea(say, withSize)) wrong.push(`read differently: ${text}`);
        } catch (error) {
          if (!(error instanceof Refusal)) throw error;
          wrong.push(`refused: ${text}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(tried).toBeGreaterThan(30);
  });
});
