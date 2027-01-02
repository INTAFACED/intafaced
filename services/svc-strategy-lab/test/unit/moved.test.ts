import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Expr } from '@intafaced/strategy-lab-contract';
import { MARKETS, bellTimes, type Bell, type MarketName } from '../../src/format/market-hours.js';
import { localIn, ZONE_NAMES, localTime, utcOf, type ZoneName } from '../../src/format/local-time.js';
import { draftFrom, draftOrOffers } from '../../src/intake/intake.js';
import { draftOf } from '../../src/lab/ideas.js';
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
    // Small hours, and 12, stay at night; Friday night at 2 lies on Saturday.
    ['buy btc every night at 2, sell every night at 9, stop 3%', ['Buy (go long) when it is 02:00 UTC', 'when it is 21:00 UTC']],
    ['buy btc at 11 at night, sell at 2 at night, stop 3%', ['Buy (go long) when it is 23:00 UTC', 'when it is 02:00 UTC']],
    ['buy btc at night at 3, sell at 12 at night, stop 3%', ['Buy (go long) when it is 03:00 UTC', 'when it is 00:00 UTC']],
    ['buy btc every night at 12, sell every evening at 5, stop 3%', ['Buy (go long) when it is 00:00 UTC', 'when it is 17:00 UTC']],
    [
      'buy btc friday night at 2, sell sunday night at 12, stop 3%',
      ['when it is Saturday and it is 02:00 UTC', 'when it is Monday and it is 00:00 UTC'],
    ],
    ['buy btc friday night at 10, sell after 6 hours, stop 3%', ['when it is Friday and it is 22:00 UTC']],
    [
      'buy btc between 1 and 4 at night if rsi is below 40, sell after 6 hours, stop 3%',
      ['it is 01:00 UTC or later and it is before 04:00 UTC'],
    ],
    [
      'buy btc between 12 and 2 at night if rsi is below 40, sell after 6 hours, stop 3%',
      ['it is 00:00 UTC or later and it is before 02:00 UTC'],
    ],
    [
      'buy btc between 8 and 11 at night if rsi is below 40, sell after 6 hours, stop 3%',
      ['it is 20:00 UTC or later and it is before 23:00 UTC'],
    ],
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
    [
      'half of my money into eth when it falls 6% in two days, sell 4% up, stop 5',
      ['Buy (go long)', '48 candles earlier', 'uses 50% of the money', 'that is 4% or more'],
    ],
    [
      'put 25% in sui when it falls for 3 days straight, out after 2 days, stop 7%',
      ['on 1 day candles', '3 candles in a row', 'held the long position for 2 candles', 'uses 25% of the money'],
    ],
    ['put a quarter of my money in sui when it falls 5% in a day, stop 7%', ['uses 25% of the money']],
    [
      'buy btc when the fast average crosses the slow one, 20 and 50, sell when it crosses back, stop 4%',
      ['over 20 candles crosses above the simple average of the closing price over 50', 'over 20 candles crosses below the simple average'],
    ],
    [
      'buy btc when the slow ema goes below the fast one, 50 and 20, stop 4%',
      ['over 50 candles crosses below the exponential average of the closing price over 20 candles'],
    ],
    ['buy sol when the last 5 candles were all red, stop 4%', ['the candle closes lower than it opened, 5 candles in a row']],
    [
      'go long sol if the last 3 hours were all green, bail if it drops 2%, take 4%',
      ['the candle closes higher than it opened, 3 candles in a row', 'Stop: 2%', 'that is 4% or more'],
    ],
    ["buy doge when it's down for the third day in a row, stop 5%", ['on 1 day candles', 'the candle before, 3 candles in a row']],
    ['short btc at new york close, buy back at the open, stop 2%', ['Sell short when the stock market in New York closes', 'York opens']],
    [
      'buy sol at 9:30 new york time and sell at 4pm new york time, stop 2%',
      ['09:30 in New York (14:30 UTC in winter', '16:00 in New York (21:00 UTC in winter'],
    ],
    [
      "buy eth on a 7% drop from this week's high, sell when it's back at the high, stop 8%",
      ['more than 7% below the highest high of the 7 candles before', 'the high is at or above the highest high of the 7 candles before'],
    ],
    ['buy hype when it breaks out of its 10 day range to the upside, trail 4%', ['the highest high of the 10 candles before']],
    ["when rsi is under 35 and it's a weekday buy btc, stop 3", ['is below 35) and it is Monday to Friday']],
    ['get me into solana after a 6% crash in 12 hours, get me out 4% higher or 3% lower', ['12 candles earlier', 'Stop: 3%', 'that is 4%']],
    ["buy near protocol when it's 15% below its monthly high, stop 10", ['Market: NEAR', 'the 30 candles before']],
    [
      'buy btc 1000 dollars every monday morning at 9, sell friday at 5pm, stop 5%',
      ['it is Monday and it is 09:00 UTC', 'it is Friday and it is 17:00 UTC', 'Each trade is $1000'],
    ],
    [
      'buy ada if yesterday was red and today is green, stop 4%, sell after 2 days',
      ['on 1 day candles', 'closes lower than it opened 1 candle earlier and the candle closes higher than it opened'],
    ],
    [
      "buy btc when it's the lowest in 30 days, sell when it's the highest in 10 days, stop 8%",
      ['lowest low of the 30', 'highest high of the 10'],
    ],
    ['buy sui on the way up through 4 dollars, stop 6%, trail 6%', ['crosses above 4.']],
    ['buy btc when rsi is under 35 on weekends, stop 3', ['it is Saturday or Sunday']],
    [
      'buy btc for 100 dollars every day at noon, sell a week later, stop 20%',
      ['it is 12:00 UTC', 'position for 168 candles', 'trade is $100'],
    ],
    ['buy sol monday morning at 9:30, stop 3%, sell after 2 hours', ['on 15 minute candles', 'it is Monday and it is 09:30 UTC']],
    [
      'buy sol on tuesdays and thursdays at 14:00 utc, sell 6 hours later, stop 3%',
      ['(it is Tuesday and it is 14:00 UTC) or (it is Thursday and it is 14:00 UTC)'],
    ],
    [
      "buy sol if it's the third red day, sell on the next green day, stop 6%",
      ['on 1 day candles', 'closes lower than it opened, 3 candles in a row'],
    ],
    ['buy bitcoin after a flash crash of 5% in 15 minutes, stop 3%', ['on 15 minute candles', 'more than 5% below']],
    ['buy eth when it goes from red to green on the day, stop 2%', ['crosses above the open of the day so far']],
    [
      'short ton when price is stretched 10% above the 50 ema, stop 6%',
      ['Sell short when the closing price is more than 10% above the exponential'],
    ],
    [
      'buy sol when it is up more than 2% in the first hour of the day, stop 2%',
      ['2% above where it was 1 candle earlier) and it is 01:00 UTC'],
    ],
    ['buy btc when volume is 50% higher than normal, stop 2%', ['the volume is above 1.5 times the simple average of the volume']],
    ['buy sol monday to friday at 1pm, close at 8pm, stop 2%', ['it is 13:00 UTC and it is Monday to Friday', 'when it is 20:00 UTC']],
    [
      'short eth on a 5% pop within an hour, take 2 percent, cut at 2 percent',
      ['Sell short when the closing price is more than 5% above', 'Stop: 2%'],
    ],
    [
      "buy avax when it's 10% lower than its average price of the last 30 days, sell at that average, stop 12%",
      ['more than 10% below the simple average', '30 candles'],
    ],
    ["buy bnb if it's 3% under its open today, sell at the close of the day, stop 3%", ['more than 3% below the open of the day so far']],
    ["buy bnb when it's 3% below its open, stop 3%", ['more than 3% below the open of the day so far']],
    ['buy bnb when the 1 hour candle is 3% below its open, stop 3%', ['more than 3% below the opening price']],
    ["buy ton if it's green 3 days straight, stop 6%", ['on 1 day candles', 'closes higher than it opened, 3 candles in a row']],
    ['buy btc with a third of my money when it falls 10% in a week, stop 15%', ['uses 33.33% of the money']],
    [
      'buy eth when it is below 3000 for more than 2 days, stop 6%',
      ['on 1 day candles', 'is below 3000, 3 candles in a row', 'Nothing but the stop'],
    ],
    ['buy eth when rsi goes below 30 for at least 3 hours, stop 6%', ['is below 30, 3 candles in a row', 'Nothing but the stop']],
    ['short xrp for 24 hours whenever it rallies 8% in a day, stop 5%', ['Sell short when', 'held the short position for 24 candles']],
    [
      'if doge does 10% in an hour sell it short, stop 5%',
      ['Sell short when the closing price is more than 10% above where it was 1 candle'],
    ],
    ["buy avax if the drop from yesterday's high is more than 7%, stop 4%", ['more than 7% below the high of the candle before']],
  ])('%s', (text, parts) => {
    const back = said(text);
    for (const part of parts) expect(back).toContain(part);
  });

  // An hour is too short to look back 50 days, and a day too long to see 4 hours.
  it('a drop of some hours above an average of many days is seen on candles between the two', () => {
    const draft = read('buy sol when it falls 3% in 4 hours but only above the 50 day average, stop 3%');
    expect(draft.strategy.interval).toBe('4h');
    expect(draft.readBack.join(' ')).toContain('above the simple average of the closing price over 300 candles');
  });
  it('a stop that would be far from the price they name is in percent, and it says so', () => {
    const draft = read('if btc closes under 90000 short it, take profit 5, stop 3');
    expect(draft.strategy).toMatchObject({ stopPercent: '3', takeProfitPercent: '5' });
    expect(draft.notes.map((n) => n.why).join(' ')).toContain('"Stop 3" is read as 3%, because as a price');
  });
  it.each(['buy eth above 3400, stop 33, take 36', 'buy sol above 150, stop 5, take 8', 'buy eth when it is above 3000, stop 3'])(
    'a stop that could be a price is asked about: %s',
    (text) => expect(() => read(text)).toThrow(Refusal),
  );
  it('ten times the money is refused as borrowing, and offered without', () => {
    const [offer, ...more] = offersFor('buy sol with 10x when it dips 2% in an hour, stop 1%, take 3%');
    expect(more).toEqual([]);
    expect(offer?.changed.join(' ')).toContain('Left out the leverage');
    expect(refusal('buy sol with 10x when it dips 2% in an hour, stop 1%, take 3%').message).toContain('does not borrow');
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
      // Whoever has to choose never reads that all of it is clear but the stop, with one of the two taken for them.
      const no = ((): unknown => {
        try {
          return draftOf({ from: 'words', text }, LISTED);
        } catch (error) {
          return error;
        }
      })();
      expect(no).toMatchObject({ code: 'lab.incomplete', more: { offers: [stop, share] } });
      expect(no).not.toHaveProperty('more.understood');
    },
  );
  it('without a stop and with nothing else open, what was understood stands beside the question', () => {
    expect(() => draftOf({ from: 'words', text: 'buy sol when RSI is below 30' }, LISTED)).toThrow(
      expect.objectContaining({ more: expect.objectContaining({ understood: expect.arrayContaining([expect.stringContaining('RSI')]) }) }),
    );
  });
  it.each([
    ['Buy BTC when it closes above the 20 SMA and above the 50 EMA, sell when it closes below, stop 5%', '20 SMA', '50 EMA'],
    ['Buy BTC when it closes above the 50 EMA and above the 20 SMA, sell when it closes below, stop 5%', '50 EMA', '20 SMA'],
    ['Buy BTC when it closes above the 200 EMA and the 20 EMA, sell when it closes back below it, stop 5%', '200 EMA', '20 EMA'],
    ['short eth when it closes below the 20 sma and below the 50 ema, cover when it closes above, stop 5%', '20 sma', '50 ema'],
  ])('a way out that could mean either of two lines is asked about: %s', (text, one, other) => {
    const offers = offersFor(text);
    expect(offers.map(({ changed }) => changed.join(' '))).toEqual([expect.stringContaining(one), expect.stringContaining(other)]);
    const [first, second] = offers.map((offer) => JSON.stringify(read(offer.text).strategy.signal));
    expect(first).not.toBe(second);
  });
  // Catches: "Only the stop loss is missing" with whichever of the two lines was named last read back as theirs (#23135).
  it.each([
    ['Buy BTC when it closes above the 20 SMA and above the 50 EMA, sell when it closes below', '20 candles', '50 candles'],
    ['Buy BTC when it closes above the 50 EMA and above the 20 SMA, sell when it closes below', '50 candles', '20 candles'],
  ])('without a stop the line is asked first, and then the stop beside the one they chose: %s', (text, ...lines) => {
    const no = (words: string): Refusal => {
      try {
        draftOf({ from: 'words', text: words }, LISTED);
      } catch (error) {
        if (error instanceof Refusal) return error;
        throw error;
      }
      throw new Error(`"${words}" was read`);
    };
    const first = no(text);
    expect(first.code).toBe('lab.not_understood');
    expect(first.more).not.toHaveProperty('understood');
    expect(first.more?.offers).toHaveLength(2);
    for (const [i, offer] of first.more!.offers!.entries()) {
      const then = no(offer.text);
      expect(then.code).toBe('lab.incomplete');
      expect(then.more?.understood?.filter((one) => one.startsWith('Leave'))).toEqual([expect.stringContaining(lines[i]!)]);
    }
  });
  it.each([
    ['Buy BTC when it is above the 200 EMA and closes above the 20 EMA, sell when it closes back below, stop 5%', '20 candles'],
    ['Buy BTC when it crosses above the 20 SMA while above the 200 EMA, sell when it crosses back below, stop 5%', '20 candles'],
    ['Buy BTC when it closes above the 20 SMA and above the 50 EMA, sell when it closes below the 50 EMA, stop 5%', '50 candles'],
    ['Buy BTC when it closes above the 50 EMA and volume is above its 20 day average, sell when it closes below, stop 5%', '50 candles'],
  ])('where the words say which line, nothing is asked: %s', (text, line) => {
    const [out] = draftOrOffers({ from: 'words', text }, LISTED).readBack.filter((one) => one.startsWith('Leave'));
    expect(out).toContain(line);
  });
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
    ['lines', `buy ${'above the 20 sma and above the 50 ema '.repeat(50)} ${'sell when it closes below it '.repeat(40)}`],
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
  // A market never rings its bell at 00:00: such a rule would never buy.
  it.each([
    'buy sol at the new york open on mondays, sell at the close on friday, stop 5%',
    'buy sol on monday at the new york open, sell on friday at the new york close, stop 5%',
    'buy sol at market open in new york if it is monday, sell on friday at the close, stop 5%',
  ])('a day beside a stock market is that market on that day: %s', (text) => {
    const { signal } = read(text).strategy;
    const { enterLong, exitLong } = signal.kind === 'rules' ? signal : {};
    for (const [rule, day] of [
      [enterLong, '1'],
      [exitLong, '5'],
    ] as const) {
      expect(JSON.stringify(rule)).toContain(`{"op":"==","a":{"clock":"weekday"},"b":{"num":"${day}"}}`);
      expect(JSON.stringify(rule)).not.toContain('{"clock":"minute"},"b":{"num":"0"}');
    }
    expect(said(text)).toContain('it is Monday and the stock market in New York opens');
    expect(said(text)).toContain('it is Friday and the stock market in New York closes');
  });
  // On candles of a day it goes in as the day ends, so "the end of the day" would be a whole day later.
  it.each([
    "long btc after it broke yesterday's high, exit end of day, stop 2%",
    "buy btc when it closes above yesterday's high, sell at midnight, stop 2%",
    'buy btc on daily candles if rsi is below 30, sell at midnight utc, stop 2%',
  ])('the end of a day that is already over is asked about, with what would work: %s', (text) => {
    expect(() => read(text)).toThrow(Refusal);
    expect(() => read(text)).toThrow('Say "sell after 1 day"');
  });
  it('seen by the hour, the end of the day is the same day', () =>
    expect(said('buy sol when it is down 5% in a day, sell at the end of the day, stop 2%')).toContain(
      'Leave the long position when it is 00:00 UTC',
    ));
  // Else it would have to fall through the 3% at that very candle.
  it.each([
    'buy arb if it is down more than 3% at 8 in the morning, stop 3%',
    'buy arb at 8am if it is down more than 3%, stop 3%',
    'buy arb if it drops 3% in a day at the new york open, stop 3%',
  ])('a move at a time is looked at then: %s', (text) => {
    expect(said(text)).toContain('the closing price is more than 3% below where it was');
    expect(JSON.stringify(read(text).strategy.signal)).not.toContain('crossunder');
  });
  it.each([
    'buy sol if it drops 2% right after midnight, stop 2%',
    'buy sol if it drops 2% in an hour right after the new york open, stop 2%',
  ])('a fall right after a time is asked about, and not looked for before it: %s', (text) => expect(() => read(text)).toThrow(Refusal));
  it('a limit on how often it trades is never passed over', () =>
    expect(refusal('buy sol only once a day when it drops 3% in an hour, stop 2%').message).toContain('no limit on how often'));
  it('green candles after red ones are not the red ones', () =>
    expect(said('buy sui when it had 2 green candles after 3 red ones, stop 3%')).toContain(
      'the candle closes lower than it opened, 3 candles in a row 2 candles earlier and the candle closes higher than it opened, 2 candles in a row',
    ));
  it('a week that is over is looked at once, when the day begins', () =>
    expect(said('buy btc on sunday if the whole week was red, sell on wednesday, stop 5%')).toContain(
      '(it is Sunday and it is 00:00 UTC) and',
    ));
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

/** A rule about the clock alone, worked out for one moment. */
const atThen = (e: Expr, when: Date): number | boolean => {
  if ('num' in e) return Number(e.num);
  if ('not' in e) return !atThen(e.not, when);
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
  const [a, b] = [atThen(e.a, when), atThen(e.b, when)];
  if (e.op === 'and') return a === true && b === true;
  if (e.op === 'or') return a === true || b === true;
  if (e.op === '==') return a === b;
  const [x, y] = [Number(a), Number(b)];
  return e.op === '-' ? x - y : e.op === '<' ? x < y : e.op === '<=' ? x <= y : e.op === '>' ? x > y : x >= y;
};

describe('when a stock market opens and closes', () => {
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
        if (atThen(rule, when) !== isIt) expect.fail(`${MARKETS[market].name} ${bell} at ${when.toISOString()}`);
        if (isIt) rang += 1;
      }
    expect(rang).toBeGreaterThan(2_600);
  });
});

describe('a time of day with its place', () => {
  const THERE: Record<ZoneName, string> = {
    ny: 'America/New_York',
    la: 'America/Los_Angeles',
    london: 'Europe/London',
    berlin: 'Europe/Berlin',
    dubai: 'Asia/Dubai',
    india: 'Asia/Kolkata',
    bali: 'Asia/Makassar',
    singapore: 'Asia/Singapore',
    hongkong: 'Asia/Hong_Kong',
    tokyo: 'Asia/Tokyo',
  };
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  // The computer's own table of time zones is the judge, for ten years. The clocks change on a Sunday between these times.
  it.each(ZONE_NAMES)('%s is right on every day from 2020 to 2029', (zone) => {
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: THERE[zone], hour: '2-digit', minute: '2-digit', weekday: 'short' });
    const times = [
      { zone, minute: 480, weekday: null },
      { zone, minute: 1380, weekday: 7 },
      { zone, minute: 30, weekday: 1 },
      { zone, minute: 240, weekday: 7 },
    ].map((time) => ({ time, rule: localTime(time), rang: 0 }));
    for (let when = Date.UTC(2020, 0, 1); when < Date.UTC(2030, 0, 1); when += 1_800_000) {
      const [minutes, moment] = [(when / 60_000) % 1440, new Date(when)];
      const mine = times.filter(({ time }) => {
        const { winter, summer } = utcOf(time);
        return winter.minute === minutes || summer.minute === minutes;
      });
      if (mine.length === 0) continue;
      const parts = Object.fromEntries(local.formatToParts(moment).map((p) => [p.type, p.value]));
      const there = Number(parts.hour) * 60 + Number(parts.minute);
      for (const one of mine) {
        const isIt = there === one.time.minute && (one.time.weekday === null || DAYS[one.time.weekday - 1] === parts.weekday);
        if (atThen(one.rule, moment) !== isIt) expect.fail(`${zone} ${String(one.time.minute)} at ${moment.toISOString()}`);
        if (isIt) one.rang += 1;
      }
    }
    expect(times.map(({ rang }) => rang)).toEqual([3653, 522, 522, 522]);
  });
  it.each([
    [
      'buy link at 8 in the morning new york time and sell four hours later, stop 2%',
      ['it is 08:00 in New York (13:00 UTC in winter and 12:00 UTC in summer)', 'held the long position for 4 candles'],
    ],
    ['buy sol at 9 london time, sell after 3 hours, stop 2%', ['it is 09:00 in London (09:00 UTC in winter and 08:00 UTC in summer)']],
    ['buy sol at 9am tokyo time, sell after 3 hours, stop 2%', ['it is 00:00 UTC']],
    [
      'buy eth every friday afternoon and sell sunday night, stop 5%',
      ['it is Friday and it is 15:00 UTC', 'it is Monday and it is 00:00 UTC'],
    ],
  ])('%s', (text, parts) => {
    const back = said(text);
    for (const part of parts) expect(back).toContain(part);
    expect(back).not.toMatch(/price is (?:at or )?(?:above|below) \d/);
  });
  it('the hour it takes for an afternoon is said', () =>
    expect(
      read('buy eth every friday afternoon and sell sunday night, stop 5%')
        .notes.map((n) => n.why)
        .join(' '),
    ).toContain('Friday afternoon is read as 15:00 UTC. Name the hour if you mean another.'));
  it.each([
    'buy sol monday 8am ny time and sell wednesday 8am ny time, stop 6%',
    'buy sol on monday at 8am new york time, sell on wednesday at 8am new york time, stop 6%',
  ])('the same hour on two days is two moments: %s', (text) => {
    expect(said(text)).toContain('it is Monday and it is 08:00 in New York');
    expect(said(text)).toContain('it is Wednesday and it is 08:00 in New York');
  });
  it.each([
    "buy arb when it breaks yesterday's high after 9am london time, stop 3%, tp 6%",
    "buy arb after 14:00 utc when it breaks yesterday's high, stop 3%",
    'buy arb when it falls 2% in an hour after the new york open, stop 3%',
    'buy arb on tuesday after 9:00 utc, stop 3%',
    'buy arb after monday, stop 3%',
  ])('what begins at a time is no single moment: %s', (text) => expect(() => read(text)).toThrow(Refusal));
  it.each(['8 my time', '8 local time', '8 tonight', '8 oclock', '8 our time', '8 sydney time', '8:00 my time'])(
    'an hour nobody can place is asked about, and never a price: at %s',
    (hour) => {
      const text = `buy sol at ${hour} and sell four hours later, stop 2%`;
      expect(refusal(text).message).not.toContain('price');
      for (const offer of offersFor(text)) expect(offer.text).not.toMatch(/price [a-z ]*\b8\b/);
    },
  );
  it.each(['9 my time', '4 berlin time', '9 sydney time'])(
    'an hour of every day that nobody can place is still asked about: at %s',
    (hour) =>
      expect(() => read(`buy btc every day at ${hour}, sell after 3 hours, stop 4%`)).toThrow('the lab cannot know which hour that is'),
  );
  it.each([
    'buy btc tonight at 8 and sell four hours later, stop at 4%',
    'buy btc tonight at 8, sell after 3 hours',
    'buy btc tonight around 11 and sell after 3 hours, stop 4%',
  ])('"tonight" before the hour is asked about too: %s', (text) => {
    expect(() => read(text)).toThrow('the lab cannot know which hour that is');
  });
  it.each([
    ['buy btc tonight at 8pm utc, sell after 3 hours, stop 4%', 'it is 20:00 UTC'],
    ['buy btc tonight at 20:00 utc, sell after 3 hours, stop 4%', 'it is 20:00 UTC'],
    ['buy btc tonight at 21:30, sell after 3 hours, stop 4%', 'it is 21:30 UTC'],
    ['buy btc tonight at 8 new york time, sell after 3 hours, stop 4%', 'it is 20:00 in New York'],
    ['buy btc tonight at 1 utc, sell after 3 hours, stop 4%', 'it is 01:00 UTC'],
    ['buy xrp tonight at $2, stop 4%', 'price is at or below 2'],
    ['buy btc at 9 berlin time, sell after 3 hours, stop 4%', 'it is 09:00 in Berlin (08:00 UTC in winter and 07:00 UTC in summer)'],
    [
      'Buy BTC every day at 9 Berlin time, sell after 3 hours, stop 4%',
      'it is 09:00 in Berlin (08:00 UTC in winter and 07:00 UTC in summer)',
    ],
    [
      'buy btc every day at 9 london time, sell after 3 hours, stop 4%',
      'it is 09:00 in London (09:00 UTC in winter and 08:00 UTC in summer)',
    ],
    [
      'buy btc every day at 9:00 berlin time, sell after 3 hours, stop 4%',
      'it is 09:00 in Berlin (08:00 UTC in winter and 07:00 UTC in summer)',
    ],
    [
      'buy btc every day at 9 in berlin, sell after 3 hours, stop 4%',
      'it is 09:00 in Berlin (08:00 UTC in winter and 07:00 UTC in summer)',
    ],
    ['buy btc daily at 9 berlin time, sell after 3 hours, stop 4%', 'it is 09:00 in Berlin (08:00 UTC in winter and 07:00 UTC in summer)'],
    ['buy btc each day at 21 berlin time, sell after 3 hours, stop 4%', 'it is 21:00 in Berlin'],
    ['buy btc every monday at 9:00 berlin time, sell after 3 hours, stop 4%', 'it is Monday and it is 09:00 in Berlin'],
    ['buy btc every monday at 8:00 london time, sell after 3 hours, stop 4%', 'it is Monday and it is 08:00 in London'],
  ])('%s', (text, back) => expect(said(text)).toContain(back));
  // Berlin and London change their clocks at the same moment, so one hour in one is always one hour in the other.
  it('a place that changes its clocks is read back as itself, at every hour and on every day', () => {
    for (const zone of ZONE_NAMES)
      for (const weekday of [null, 1, 7])
        for (let minute = 0; minute < 1440; minute += 30) {
          const time = { zone, minute, weekday };
          expect(localIn(localTime(time))).toEqual(utcOf(time).winter.minute === utcOf(time).summer.minute ? null : time);
        }
  });
});

describe('one kind of number never becomes another', () => {
  it.each([
    ['go long eth with 300 when it falls 3% in a day, 4% target, 2% stop', ['Each trade is $300', 'Stop: 2% from', 'that is 4% or more']],
    ['buy btc when volume triples in an hour and it is green, take 2%, stop 1%', ['above 3 times the volume 1 candle earlier']],
    ['put 1000 in eth when it falls below 2500 and take it out at 3000, stop 10%', ['Each trade is $1000', 'is at or above 3000']],
    ['if eth is 10 percent cheaper than a week ago buy it, stop 15%', ['more than 10% below where it was 168 candles']],
    [
      'get some sol whenever it loses 6% within two days, let go at 5% up, 4% stop',
      ['more than 6% below', '48 candles', 'that is 5% or more'],
    ],
    ['buy btc when it falls 3% in an hour, sell at 2 percent, stop 2 percent', ['Stop: 2% from', 'that is 2% or more']],
  ])('%s', (text, parts) => {
    const back = said(text);
    for (const part of parts) expect(back).toContain(part);
  });
  it.each([
    'sell avax short at resistance 40, stop at 42, target 35',
    'buy avax at support 40, stop at 38, target 45',
    'buy avax at support of 40, stop 38, target 45',
    'buy link at 12, stop 11, tp 15',
  ])('a stop beside a price is no percentage: %s', (text) => {
    expect(() => read(text)).toThrow(Refusal);
    for (const offer of offersFor(text)) expect(offer.text).not.toMatch(/(?:11|15|35|38|42|45)%/);
  });
  it.each([
    'sell xrp short when it loses the 200 ema on the 1h, stop half a percent above it',
    'buy tao each time it drops another 5 percent, stop 30 percent',
  ])('what "it" and "another" count from is asked about: %s', (text) => expect(() => read(text)).toThrow(Refusal));
  it.each([
    [
      'long near protocol while it stays above its 20 day average, stop 8 percent',
      'Leave the long position when the closing price is at or below',
    ],
    ['short btc as long as it stays below the 50 ema, stop 5%', 'Leave the short position when the closing price is at or above'],
  ])('a while has an end: %s', (text, part) => expect(said(text)).toContain(part));
  it('"A and B or C" has two meanings, and both are offered with their brackets', () => {
    const text = 'buy BTC when RSI is below 30 and volume is above average or price is above the 200 EMA, stop 3%';
    expect(refusal(text).message).toContain('belongs together');
    const [first, second, ...more] = offersFor(text).map((o) => o.text);
    expect(first).toContain('(the 14 RSI is below 30 and the volume is above the average volume over 20 bars) or the price');
    expect(second).toContain('the 14 RSI is below 30 and (the volume is above the average volume over 20 bars or the price');
    expect(more).toEqual([]);
  });
  it.each([
    ['Buy BTC when the 5 ema is at or below the price, stop 3%', 'over 5 candles is at or below the closing price'],
    [
      'Buy BTC when the 9 ema is at or above the 21 ema and the 50 ema, stop 3%',
      'is at or above the exponential average of the closing price over 50',
    ],
  ])('"at or below" is not "below": %s', (text, part) => expect(said(text)).toContain(part));
  it('a risk without an idea says what is missing', () =>
    expect(refusal('risk 2% per trade, target 2R').message).toContain('when to buy or to sell short'));
  it('a volume that doubles has two meanings, and both are offered', () => {
    const offers = offersFor('buy btc when volume doubles, stop 2%').map((o) => o.text);
    expect(offers.join(' ')).toContain('2 times the average volume');
    expect(offers.join(' ')).toContain("2 times the previous candle's volume");
  });
  it('what an idea on two coins is offered keeps where to get out', () => {
    const text = 'buy ethereum when bitcoin goes up 3 percent in an hour, sell at 2 percent, stop 2 percent';
    const mine = offersFor(text).filter((o) => o.kind !== 'to_start');
    expect(mine.length).toBeGreaterThan(0);
    for (const offer of mine) expect(offer.text).toMatch(/Take profit at 2%/);
  });
  it.each([
    ['buy eth when it closes below 3000 for over 3 hours, stop 5%', 'is below 3000, 4 candles in a row'],
    ['buy eth when it closes below 3000 for at least 3 hours, stop 5%', 'is below 3000, 3 candles in a row'],
    ['buy ada once rsi has been under 30 for more than a day, sell at rsi 55, stop 7%', 'below 30, 2 candles in a row'],
    ['buy xrp if it is red for longer than 3 hours, stop 3%', 'lower than it opened, 4 candles in a row'],
  ])('longer than is not as long as: %s', (text, part) => expect(said(text)).toContain(part));
  it('a move without a length of time is asked about', () =>
    expect(() => read('buy eth when it drops 5% in more than 3 hours, stop 5%')).toThrow(Refusal));
});

describe('what comes first and what comes later', () => {
  it.each([
    'buy btc on the first green candle after it falls 5% in a day, stop 2%',
    'buy the first green hour after btc falls 5% in a day, take 3%, stop 2%',
    'buy btc when rsi was below 30 and now the candle is green, stop 2%',
    'buy eth on the first close above the 20 ema after rsi was below 30, stop 3%',
    'buy btc when it falls 5% in a day, then wait for a green hour, stop 3%',
  ])('is never wanted at the same close: %s', (text) => expect(refusal(text).message).toContain('comes after the other'));
  it.each([
    ['buy btc on a green candle after a 5% drop in a day, stop 2%', '24 candles earlier) 1 candle earlier and the candle closes higher'],
    ['buy eth when it crosses the 20 ema after a red day, stop 3%', 'the candle closes lower than it opened 1 candle earlier and'],
  ])('the very next candle is: %s', (text, part) => expect(said(text)).toContain(part));
  it.each([
    ['buy bnb if monday closes red, sell wednesday morning, stop 4%', 'below the open of the day so far', 'Tuesday'],
    ['buy bnb on tuesday if monday was red, stop 4%', 'below the open of the day so far', 'Tuesday'],
    ['if sunday is green short btc, cover on tuesday, stop 4%', 'above the open of the day so far', 'Monday'],
  ])('how a day went is known when the next one begins: %s', (text, way, day) => {
    expect(said(text)).toContain(way);
    expect(said(text)).toContain(`it is ${day} and it is 00:00 UTC`);
  });
  it('a day further back is asked about', () => expect(() => read('buy bnb on friday if monday was red, stop 4%')).toThrow(Refusal));
  it.each([
    ['buy ada after it lost a fifth of its value in a month, stop 20%', 'more than 20% below where it was 30 candles earlier'],
    ['buy sol when price was above the 50 ema yesterday and is below it today, stop 5%', 'crosses below the exponential average'],
    [
      "could you test buying ethereum each time it's three percent under the day's open and selling at the close of the day with a stop at two percent",
      'more than 3% below the open of the day so far (UTC). Leave the long position when it is 00:00 UTC.',
    ],
    [
      'what if i bought bitcoin every time the rsi on the four hour chart went below 25 and sold when it got back to 50, stop 5 percent',
      'on 4 hour candles',
    ],
    ["when toncoin's price sinks beneath 2 dollars 50 buy, when it surpasses 3 dollars 20 sell, stop 12 percent", 'crosses above 3.2'],
    [
      'purchase uniswap once the price has been climbing for four consecutive days, dispose of it after another three days, stop 7 percent',
      'above the closing price of the candle before, 4 candles in a row',
    ],
    [
      'get me into arbitrum as soon as it is 6 percent off its 24 hour high, get me out 4 percent higher or 3 percent lower',
      'more than 6% below the highest high of the 24 candles before',
    ],
    ['i only trade weekends: buy sol when it falls 3% in 4 hours, sell at plus 2%, stop 3%', 'it is Saturday or Sunday'],
    ['buy btc at midnight new york time and sell at 6am new york time, every day, stop 2%', 'it is 00:00 in New York (05:00 UTC in winter'],
    ["buy arbitrum with a tenth of my money when it's down 8% in a day, stop 8%", 'uses 10% of the money'],
    ['grab litecoin at a 10% discount to its 30 day high and hold until it makes a new 30 day high, stop 15%', 'more than 10% below'],
    ['when the market opens in new york and bitcoin is up on the day, go long until new york closes, stop 1.5%', 'New York opens'],
    ['buy bnb if price dips under the low of the previous 4h candle, tp 2, sl 1', 'crosses below the low of the candle before'],
    ['buy sol when it is above 20, stop 15, take 30, at most 10% away', 'at or above 30) or (the closing price is below 15'],
    ["buy doge when it's cheaper than 0.2 and sell once it's 0.25, stop 15%", 'the closing price is below 0.2'],
  ])('%s', (text, part) => expect(said(text)).toContain(part));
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

describe("yesterday's price in the way out", () => {
  const STAYS = 'is the one from before the trade, and does not move on with the days';
  it.each([
    "buy bnb 3% below yesterday's close, sell at yesterday's close, stop 5%",
    "sell at yesterday's close, buy bnb 3% below yesterday's close, stop 5%",
    "wait for bnb to drop 3 percent below yesterday's close, then buy, and sell at yesterday's close, stop 5%",
    "buy bnb 3% below yesterday's close, sell when it is back at yesterday's close, stop 5%",
    "buy bnb 3% below yesterday's close and sell when it touches yesterday's close again, stop 5%",
    "buy bnb 3% below yesterday's close, target yesterday's close, stop 5%",
  ])('is the price it fell from: %s', (text) => {
    const { readBack, notes } = read(text);
    expect(readBack.join(' ')).toContain('more than 3% below where it was 1 candle earlier');
    expect(readBack.join(' ')).toContain('the high is at or above the closing price of the candle before as it was at the entry');
    expect(notes.some(({ why }) => why.includes(STAYS))).toBe(true);
  });
  it('is held for a short as well, and by the hour', () => {
    expect(said("short bnb 3% above yesterday's close, cover at yesterday's close, stop 5%")).toContain(
      'the low is at or below the closing price of the candle before as it was at the entry',
    );
    expect(
      said("buy bnb when it is 3% below yesterday's close on 1h candles, sell when it is back at yesterday's close, stop 5%"),
    ).toContain('the high is at or above the close of the day before (UTC) as it was at the entry');
  });
  it('is a new line every day where a close above or below it is meant', () => {
    const text = "buy bnb when it closes above yesterday's close and sell when it closes below yesterday's close, stop 5%";
    expect(said(text)).toContain('Leave the long position when the closing price is below the closing price of the candle before.');
    expect(said(text)).not.toContain('at the entry');
  });
  it('says so when another line of yesterday moves on', () => {
    const { notes } = read("buy bnb when it opens below yesterday's low, sell at yesterday's high, stop 5%");
    expect(notes.some(({ why }) => why.includes('it moves on with every day the trade lasts'))).toBe(true);
  });
});

describe('how far, and on which side', () => {
  const buy = (rule: string): string => `buy btc when it is ${rule}, sell 8% higher, stop 4%`;
  it.each([
    'less than 1% away from its 50 day average',
    'no more than 1% away from the 50 day average',
    'under 1% from its 50 day average',
    '1% or less away from its 50 day average',
    'within 1% of its 50 day average',
  ])('near is near, on either side: %s', (rule) => {
    expect(said(buy(rule))).toContain('without its sign is at or below 0.01 times the simple average of the closing price over 50 candles');
  });
  it.each([
    ['5% away from its 7 day low', 'more than 5% above the lowest low of the 7 candles before'],
    ['more than 5% off its 7 day low', 'more than 5% above the lowest low of the 7 candles before'],
    ['5% away from its 7 day high', 'more than 5% below the highest high of the 7 candles before'],
    ['5% off its 30 day high', 'more than 5% below the highest high of the 30 candles before'],
    ['down 5% from the open', 'more than 5% below the open of the day so far'],
  ])('%s', (rule, what) => {
    expect(said(buy(rule))).toContain(what);
  });
  it.each([
    ['5% away from the 50 ema', 'on which side of it'],
    ['more than 5% away from the 50 ema', 'on which side of it'],
    ['2% or less below its 30 day high', 'this kind of nearness'],
    ['just above the 50 ema', 'how near'],
    ['only just above the 50 ema', 'how near'],
    ['a bit under the 50 ema', 'how near'],
    ['way under the 50 ema', 'how far'],
    ['much lower than the 50 ema', 'how far'],
  ])('is asked about: %s', (rule, why) => {
    expect(refusal(buy(rule)).message).toContain(why);
  });
  it.each(['every second friday', 'every other friday', 'this friday', 'next friday'])('%s is not every Friday', (day) => {
    expect(refusal(`buy btc ${day} at 9:00 utc, sell 3% higher, stop 4%`).message).toContain('a day that comes back every week');
  });
  it('keeps the number itself in "30 or less"', () => {
    expect(said('buy btc when the rsi is 30 or less, sell when the rsi is 70 or more, stop 4%')).toMatch(
      /is at or below 30\..*is at or above 70\./,
    );
  });
});

describe('a second way out, and what waits', () => {
  const EMA = 'the exponential average of the closing price over 50 candles';
  it.each([
    'stop 4% or when it closes under the 50 ema, tp 5%',
    'stop 4%, or if it closes under the 50 ema, tp 5%',
    'stop 4% or a close under the 50 ema, tp 5%',
    'tp 5% or if it closes under the 50 ema, stop 4%',
  ])('belongs to selling: %s', (ends) => {
    const text = said(`buy btc when rsi is below 30, ${ends}`);
    expect(text).toContain('Buy (go long) when the RSI of the closing price over 14 candles is below 30.');
    expect(text).toContain(`Leave the long position when the closing price is below ${EMA}.`);
    expect(text).toContain('Stop: 4% from');
    expect(text).toContain('first close that is 5% or more');
  });
  it('belongs to covering a short', () => {
    expect(said('short btc when rsi is over 70, stop 4% or if it closes above the 50 ema, tp 5%')).toContain(
      `Leave the short position when the closing price is above ${EMA}.`,
    );
  });
  it.each(['with a 4% stop when rsi is below 30, tp 5%', 'stop 4% when rsi is below 30, tp 5%'])(
    'leaves the rule to buy alone: %s',
    (rest) => {
      expect(said(`buy btc ${rest}`)).toContain('Buy (go long) when the RSI of the closing price over 14 candles is below 30.');
    },
  );
  it.each([
    ['buy btc when rsi is below 30, stop 4% if it closes under the 50 ema, tp 5%', 'what that rule is for'],
    ['buy btc one hour after the rsi falls below 30, tp 5%, stop 4%', 'does not wait from there'],
    ['one hour after the rsi falls below 30 buy btc, tp 5%, stop 4%', 'does not wait from there'],
    ['sell btc short one hour after the rsi rises above 70, tp 5%, stop 4%', 'does not wait from there'],
    ['buy btc when rsi is below 30, sell when it is less than 5% up, stop 4%', 'almost every moment'],
    ['buy btc with up to 500 dollars when rsi is below 30, tp 5%, stop 4%', 'say one amount'],
  ])('asks: %s', (text, why) => {
    expect(refusal(text).message).toContain(why);
  });
});

describe('when nothing is bought, and what is no rule', () => {
  const RSI = 'the RSI of the closing price over 14 candles is below 30';
  it.each([
    ['but if it is a sunday wait', 'it is not Sunday'],
    ['but if it is a sunday skip it', 'it is not Sunday'],
    ['if it is under the 50 ema stay out', 'not (the closing price is below the exponential average of the closing price over 50 candles)'],
    ['if it is under the 50 ema leave it', 'not (the closing price is below the exponential average of the closing price over 50 candles)'],
    ['hold off if it is under the 50 ema', 'not (the closing price is below the exponential average of the closing price over 50 candles)'],
  ])('%s', (unless, what) => {
    const text = said(`buy btc when rsi is below 30, ${unless}, tp 5%, stop 4%`);
    expect(text).toContain(`Buy (go long) when (${RSI}) and ${what}.`);
    expect(text).not.toContain('Leave the long position');
  });
  it('reads the lowest price of the day as the low of the day so far', () => {
    const text = said('buy btc at the lowest price of the day, sell at the highest price of the day, stop 4%');
    expect(text).toContain('Buy (go long) when the closing price is below the low of the day so far (UTC) 1 candle earlier.');
    expect(text).toContain('Leave the long position when the closing price is above the high of the day so far (UTC) 1 candle earlier.');
  });
  it.each([
    ['buy btc when rsi is below 30, tp 5% if it is above the 50 ema, stop 4%', 'what that rule is for'],
    ['buy btc when rsi is below 30, sell at 5% if it is above the 50 ema, stop 4%', 'what that rule is for'],
    ['i think eth bounces at 2000, so buy at 2000 and sell at 2200, stop 5%', 'is no rule'],
    ['eth is at 2100 now, buy at 2000 and sell at 2200, stop 5%', 'is no rule'],
    ['buy btc 5% lower than now, tp 5%, stop 4%', 'every moment there was'],
    ['buy btc 5% below the current price, tp 5%, stop 4%', 'every moment there was'],
  ])('asks: %s', (text, why) => {
    expect(refusal(text).message).toContain(why);
  });
});

describe('lines on the move, and from one price to another', () => {
  const ema = (n: number): string => `the exponential average of the closing price over ${n} candles`;
  const up = (n: number): string => `(${ema(n)} is above ${ema(n)} 1 candle earlier)`;
  it.each([
    'both the 9 and 21 ema are rising',
    'the 9 and 21 ema are rising',
    'the 9 ema and the 21 ema are rising',
    'the 9 and 21 ema point up',
  ])('%s: each of them', (rule) => {
    expect(said(`buy btc when ${rule}, tp 5%, stop 4%`)).toContain(`Buy (go long) when ${up(9)} and ${up(21)}.`);
  });
  it('still knows them crossing', () => {
    expect(said('buy btc when the 9 and 21 ema cross, tp 5%, stop 4%')).toContain(`${ema(9)} crosses above ${ema(21)}`);
  });
  it.each(['falls', 'drops', 'goes down', 'turns down', 'is falling'])('the 9 ema %s: its own way', (way) => {
    expect(said(`buy btc when rsi is below 30, sell when the 9 ema ${way}, stop 4%`)).toContain(
      `Leave the long position when ${ema(9)} is below ${ema(9)} 1 candle earlier.`,
    );
  });
  it.each([
    [
      'buy aave when it crosses 100, sell when it crosses 120, stop 7%',
      /Leave the long position when the closing price (?:crosses|is) above 120\./,
    ],
    [
      'buy aave when it falls to 100, sell when it breaks 120, stop 7%',
      /Leave the long position when the closing price (?:crosses|is) above 120\./,
    ],
    [
      'buy aave when it crosses 100, sell when it crosses 90, stop 17%',
      /Leave the long position when the closing price (?:crosses|is) below 90\./,
    ],
    [
      'short aave when it crosses 100, cover when it crosses 80, stop 7%',
      /Leave the short position when the closing price (?:crosses|is) below 80\./,
    ],
  ])('%s', (text, out) => {
    expect(said(text)).toMatch(out);
  });
});

describe('a number is what it was said for', () => {
  const ema = 'the exponential average of the closing price over 20 candles';
  it.each([
    ['buy dot when the stochastic goes above 20, exit at stochastic 80, stop 4%', '%K over 14 candles is at or above 80'],
    ['buy btc when rsi is below 30, exit on stochastic 80, 4% stop', '%K over 14 candles is at or above 80'],
    ['buy btc when stochastic(9) is below 20, tp 5%, stop 4%', '%K over 9 candles is below 20'],
  ])('%s: where the stochastic stands, or how long it looks back', (text, what) => {
    expect(said(text)).toContain(what);
  });
  it.each(['dump it at +4', 'sell it at +4', 'sell at +4', 'close it at +4%'])('%s is what is won, and no price', (out) => {
    const text = said(`buy sol when it drops 7% in a day, ${out}, stop 5%`);
    expect(text).toContain('first close that is 4% or more in profit');
    expect(text).not.toContain('at or above 4');
  });
  it.each([
    'dump it at +4, bail at -5',
    'bail at -5, dump it at +4',
    'close it at +4, close it at -5',
    'sell all at +4, unload at minus 5',
  ])('both ends without a percent are what is won and what is lost: %s', (out) => {
    const text = said(`buy eth when the rsi is under 30, ${out}`);
    expect(text).toContain('first close that is 4% or more in profit');
    expect(text).toContain('Stop: 5% from the entry');
  });
  it.each([
    ['after 2 candles below it', `Leave the long position when the closing price is below ${ema}, 2 candles in a row.`],
    ['after two closes under the 20 ema', `Leave the long position when the closing price is below ${ema}, 2 candles in a row.`],
    ['after 5 hours below 60000', 'Leave the long position when the closing price is below 60000, 5 candles in a row.'],
    ['after 3 candles or when it is below the 20 ema', `held the long position for 3 candles or (the closing price is below ${ema})`],
  ])('sell %s', (out, what) => {
    expect(said(`buy btc when it is above the 20 ema, sell ${out}, stop 4%`)).toContain(what);
  });
  it.each([
    ['buy btc unless it is already up 5% today, when rsi is under 40, stop 3%', 'not (the closing price is more than 5% above'],
    ['buy btc when rsi is under 40 unless it is already up 5%, stop 3%', 'not (the closing price rises to more than 5% above'],
    ['buy btc when rsi is under 40 and it is not up 5% today, stop 3%', 'not (the closing price is more than 5% above'],
    ['buy btc unless it is a friday when rsi is below 30, stop 3%', 'it is not Friday'],
    ['buy btc except on fridays when rsi is below 30, stop 3%', 'it is not Friday'],
    ['buy eth only on weekends when it falls 2% in 4 hours, stop 3%', 'it is Saturday or Sunday'],
  ])('%s: that holds it back from buying', (text, what) => {
    expect(said(text)).toContain(what);
    expect(said(text)).not.toContain('Target:');
  });
  it.each([
    ['long eth over 3500, close under 3400, stop 5%', 'Leave the long position when the closing price is below 3400.'],
    ['short eth under 3500, close over 3600, stop 5%', 'Leave the short position when the closing price is above 3600.'],
    [
      'long eth when rsi is above 50, close below 40, stop 5%',
      'Leave the long position when the RSI of the closing price over 14 candles is below 40.',
    ],
  ])('%s: the way out', (text, what) => {
    expect(said(text)).toContain(what);
  });
  it.each([
    ['get out after 10 candles even if it is losing', 'held the long position for 10 candles'],
    ['sell 2 days later even if im down', 'held the long position for 2 candles'],
  ])('%s: it is so anyway', (out, what) => {
    expect(said(`can i see what happens if i buy btc when rsi is below 30, ${out}, stop 4%`)).toContain(what);
  });
  it.each([
    ['rsi is above 30 again', 'the RSI of the closing price over 14 candles crosses above 30'],
    ['rsi is no longer below 30', 'the RSI of the closing price over 14 candles crosses above 30'],
    ['it is above the 20 ema again', `the closing price crosses above ${ema}`],
    ['price is under 60000 again', 'the closing price crosses below 60000'],
    ['macd is positive again', 'crosses above 0'],
  ])('%s: it was on the other side before', (rule, what) => {
    expect(said(`buy btc when ${rule}, tp 5%, stop 4%`)).toContain(what);
  });
  it.each([
    ['i want 300 dollars in aave when rsi is below 30, sell when it is above 70, stop 9%', 'Each trade is $300'],
    ['get me 50 dollars of sol every time it drops below 100, sell at 110, stop 8%', 'Each trade is $50'],
    ['buy ltc if it had 5 red days in a row, stop 9%', 'lower than it opened, 5 candles in a row'],
  ])('%s', (text, what) => {
    expect(said(text)).toContain(what);
  });
  it('and two rules to buy stay two', () => {
    expect(said('buy eth when rsi is below 30, close above the 200 ema, stop 5%')).toContain(
      'is below 30) and (the closing price is above the exponential average of the closing price over 200 candles)',
    );
  });
  it('a price or a target, whichever comes first', () => {
    const text = said('buy btc when rsi is below 30, sell at 60000 or 5% up, whichever comes first, stop 4%');
    expect(text).toContain('Leave the long position when the closing price is at or above 60000');
    expect(text).toContain('first close that is 5% or more in profit');
  });
  it.each([
    ['buy btc when it drops 5% from where i sold, tp 5%, stop 4%', 'knows nothing of the one before'],
    ['buy btc when it is 5% below my last buy, tp 5%, stop 4%', 'knows nothing of the one before'],
    ['buy btc when rsi is below 30, sell 2 candles after it closes below the 20 ema, stop 4%', 'does not wait from there'],
    ['buy btc when rsi is below 30, hold 3 candles above the 20 ema, stop 4%', 'say each by itself'],
  ])('asks: %s', (text, why) => {
    expect(refusal(text).message).toContain(why);
  });
});

describe('how many, which day and at which hour', () => {
  it.each([
    'at least 3 of the last 5 candles were red',
    '4 out of the last 5 days were green',
    'most of the last 5 candles were red',
    'one of the last 5 candles was red',
    'any of the last 5 candles fell 3%',
  ])('is not all of them in a row: %s', (rule) => {
    expect(refusal(`buy btc when ${rule}, tp 5%, stop 4%`).message).toContain('not how many of the last ones');
  });
  it('is all of them where that is said', () => {
    expect(said('buy btc when all of the last 5 candles were red, tp 5%, stop 4%')).toContain(
      'closes lower than it opened, 5 candles in a row',
    );
  });
  it('asks about a day that is judged and another one to buy on', () => {
    const text = 'if eth gains more than 5% on a monday, buy it tuesday at midnight utc and sell on friday, stop 5%';
    expect(refusal(text).message).toContain('how a day went is known when the next one begins');
    expect(said('buy eth on tuesday at midnight if it is up 5% in a day, sell on friday, stop 5%')).toContain(
      '(it is Tuesday and it is 00:00 UTC) and (the closing price is more than 5% above where it was 24 candles earlier)',
    );
  });
  it.each(['at 9 and 15 utc', 'at 9am and 3pm utc', 'at 9:00 and 15:00 utc', 'at 9:00 utc or at 15:00 utc'])(
    '%s is at either hour',
    (when) => {
      expect(said(`buy btc ${when}, sell 2 hours later, stop 5%`)).toContain('Buy (go long) when it is 09:00 UTC or it is 15:00 UTC.');
    },
  );
  it.each([
    ['buy btc at 9 and 15 new york time, sell 2 hours later, stop 5%', 'each time in full'],
    ['buy btc when it is less than 500 dollars above the 50 ema, tp 5%, stop 4%', 'how far in percent'],
    ['buy btc when it is more than 500 dollars above the 50 ema, tp 5%, stop 4%', 'how far in percent'],
    ['buy btc when rsi crosses 30, tp 5%, stop 4%', 'from which side'],
  ])('asks: %s', (text, why) => {
    expect(refusal(text).message).toContain(why);
  });
});

describe('what rises or falls for days', () => {
  it.each([
    [
      'the 20 EMA has been rising for 5 candles',
      'over 20 candles is above the exponential average of the closing price over 20 candles 1 candle earlier, 5',
    ],
    ['the rsi has been falling for 5 candles', 'the RSI of the closing price over 14 candles is below the RSI'],
    ['volume has been climbing for 4 days', 'the volume is above the volume 1 candle earlier, 4 candles in a row'],
    ['it has been climbing for 4 days', 'the closing price is above the closing price of the candle before, 4 candles in a row'],
    [
      'it is above the 50 ema and has been climbing for 4 days',
      'the closing price is above the closing price of the candle before, 4 candles in a row',
    ],
  ])('%s', (rule, what) => {
    expect(said(`buy sol when ${rule}, tp 8% sl 4%`)).toContain(what);
  });
  it.each([
    [
      'five times its average of the last 20 hours',
      'on 1 hour candles',
      'at or above 5 times the simple average of the volume over 20 candles',
    ],
    [
      'five times the average over the past 3 weeks',
      'on 1 day candles',
      'at or above 5 times the simple average of the volume over 21 candles',
    ],
    ['above the average volume of the last 20 days', 'on 1 day candles', 'above the simple average of the volume over 20 candles'],
  ])('volume is %s', (rule, candles, what) => {
    const text = said(`buy sol when volume is ${rule}, tp 8% sl 4%`);
    expect(text).toContain(candles);
    expect(text).toContain(what);
  });
});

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
