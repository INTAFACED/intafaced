import { describe, expect, it } from 'vitest';
import { draftFrom } from '../../src/intake/intake.js';
import { Refusal } from '../../src/refusal.js';

const words = (text: string) => draftFrom({ from: 'words', text });
/** What a sentence tests, without its name. */
function meant(text: string) {
  const { name: _, ...rest } = words(text).strategy;
  return rest;
}
function refused(text: string): string {
  try {
    words(text);
  } catch (error) {
    if (error instanceof Refusal) return `${error.code} ${String(error.detail)}`;
    throw error;
  }
  return 'understood';
}

describe('how people say it', () => {
  // Each pair is one idea: as a stranger wrote it, and in the plainest words the lab has.
  it.each([
    [
      'Entry: when the fast EMA (9) crosses over the slow EMA (21). Exit: when the fast EMA crosses under the slow EMA. BTC 1h, 3% stop',
      'on the 1 hour chart buy BTC when the 9 EMA crosses above the 21 EMA, sell when the 9 EMA crosses below the 21 EMA, 3% stop',
    ],
    [
      'Entry (long only): EMA 20 crosses above EMA 50 on a closed candle. Exit: EMA 20 crosses below EMA 50. ETH 4h, 5% stop.',
      'on the 4 hour chart buy ETH when the 20 EMA crosses above the 50 EMA, sell when the 20 EMA crosses below the 50 EMA, 5% stop',
    ],
    [
      'Open long on ETH when 9-EMA crosses above 21-EMA and RSI above 55, close the long when 9-EMA crosses below 21-EMA, 2% stop loss',
      'buy ETH when the 9 EMA crosses above the 21 EMA and the RSI is above 55, sell when the 9 EMA crosses below the 21 EMA, 2% stop',
    ],
    [
      'Close the long position when the RSI falls below its 50.00 level. Open it when the RSI moves above its 50.00 level. BTC 4h chart, stop 4%',
      'on the 4 hour chart buy BTC when the RSI crosses above 50, sell when the RSI crosses below 50, stop 4%',
    ],
    [
      'what if i bought bitcoin each time it dropped 4% in a day and sold after 24 hours? stop 5%',
      'buy BTC when it falls 4% in a day, sell after 24 hours, stop 5%',
    ],
    [
      'How much would I have made buying BTC whenever it fell 5% in a day and selling when it was up 3%? stop 4%',
      'buy BTC when it falls 5% in a day, sell at a 3% profit, stop 4%',
    ],
    [
      'wait for eth to dip 6% in 24h then buy, sell for 4% profit, 6% stop',
      'buy ETH when it falls 6% in 24 hours, sell at a 4% profit, stop 6%',
    ],
    ['short doge after it pumps 15% in a day, take 5%, stop 7%', 'short DOGE when it rises 15% in a day, take profit 5%, stop 7%'],
    [
      'Put $250 into XRP every time it loses 7% in 24 hours, take profit 4%, stop loss 5%',
      'buy XRP with $250 when it falls 7% in 24 hours, take profit 4%, stop 5%',
    ],
    [
      'please buy some eth if it crashes more than 8 percent in one day. i would sell it when i am 5 percent in profit. never lose more than 6 percent',
      'buy ETH when it falls 8% in a day, sell at a 5% profit, stop 6%',
    ],
    [
      'get in btc when price reclaims the 200 ema on the 4h, get out when it loses it, stop 5%',
      'on the 4 hour chart buy BTC when price crosses above the 200 EMA, sell when price crosses below the 200 EMA, stop 5%',
    ],
    [
      'bitcoin 1h. long when close > sma 100. flat when close < sma 100. stop 4%',
      'on the 1 hour chart buy BTC when price is above the 100 SMA, sell when price is below the 100 SMA, stop 4%',
    ],
    [
      'Buy BTC when price is less than the 20 period moving average minus 5%, stop 6%',
      'buy BTC when price is below the 20 SMA minus 5%, stop 6%',
    ],
    [
      'Purchase ETH whenever the price sits 10% below its 30 bar average. Let it go when price returns to the average. 15% stop.',
      'buy ETH when price is 10% below the 30 SMA, sell when price is at or above the 30 SMA, stop 15%',
    ],
    [
      'Sell everything when BTC falls below its 200 day average, buy back when it is above. Stop 5%',
      'on the 1 day chart buy BTC when price crosses above the 200 SMA, sell when price crosses below the 200 SMA, stop 5%',
    ],
    [
      'Long AVAX when EMA9 > EMA21 > EMA50, exit when EMA9 < EMA21, stop 4%',
      'buy AVAX when the 9 EMA is above the 21 EMA and the 21 EMA is above the 50 EMA, sell when the 9 EMA is below the 21 EMA, stop 4%',
    ],
    ['Sell BTC short below 90000, buy it back at 85000, stop 3%', 'short BTC when price is below 90000, cover at 85000, stop 3%'],
    [
      'When the price of SOL gets 5 percent under its 20 EMA, buy. When it is back at the 20 EMA, sell. Stop 6%.',
      'buy SOL when price gets 5% below its 20 EMA, sell at the 20 EMA, stop 6%',
    ],
    [
      'Buy bitcoin once the MACD line crosses above the signal line while price is over the 200 EMA. Exit on the opposite cross. Stop 3%.',
      'buy BTC when the MACD crosses above the signal line and price is above the 200 EMA, sell when the MACD crosses below the signal line, stop 3%',
    ],
    [
      'We buy BTC the moment RSI dips under 25 and we are out as soon as it climbs over 55. Stop 4%.',
      'buy BTC when the RSI crosses below 25, sell when the RSI crosses above 55, stop 4%',
    ],
  ])('%s', (said, plain) => {
    expect(meant(said)).toEqual(meant(plain));
  });

  it('"it" is what was spoken of, also where the way out is said first', () => {
    const plain = meant('buy BTC when the RSI is below 30, sell when the RSI is above 70, stop 3%');
    expect(meant('I sold BTC when RSI was above 70 and bought it when it was below 30, stop 3%')).toEqual(plain);
    expect(meant('Sell BTC when RSI is above 70 and buy when it is below 30, stop 3%')).toEqual(plain);
  });

  it('after "5% below its average", "it" is the average, and "above" alone is asked about', () => {
    expect(meant('Buy BTC when price is 5% below the 50 SMA, sell when it is above it, stop 3%')).toEqual(
      meant('Buy BTC when price is 5% below the 50 SMA, sell when price is above the 50 SMA, stop 3%'),
    );
    expect(refused('Buy BTC when price is 5% below the 50 SMA, sell when it is above, stop 3%')).toContain('say above or below what');
    expect(refused('Buy BTC when price falls 5% in a day, sell when it is above it, stop 3%')).toContain('what "it" is');
  });

  it.each([
    ['SOL $ buy when volume is higher than yesterday, stop 3%', 'the volume against that of the day before'],
    ['ETH $ buy when volume is lower than the day before, stop 4%', 'the volume against that of the day before'],
    ["BTC $ buy when it closes in the bottom 10% of the day's range, sell after 3 hours, stop 3%", 'the range of a day'],
    ["ETH $ buy when it closes in the top 15% of the day's range, stop 4%", 'the range of a day'],
    ['BTC $ buy after a red day, stop 3%', 'each day by itself'],
    ["ETH $ buy if it's the third red day, stop 6%", 'each day by itself'],
  ])('says that it needs day candles, where shorter ones were named: %s', (idea, what) => {
    for (const length of ['15m', '1h', '4h']) {
      const no = refused(idea.replace('$', length));
      expect(no).toContain(what);
      // No words of theirs are quoted as the fault: only the length of the candles is.
      expect(no).toMatch(/needs candles of one day$/);
    }
    // Chosen beside the words, it is the same.
    expect(() => draftFrom({ from: 'words', text: idea.replace('$ ', ''), settings: { interval: '1h' } })).toThrow(
      expect.objectContaining({ detail: expect.stringContaining('needs candles of one day') }),
    );
    // What it asks for is true: on those candles the same words are an idea.
    expect(meant(idea.replace('$', '1d').replace('3 hours', '3 days')).interval).toBe('1d');
  });

  it('says what it filled in: "today", and an entry without a side', () => {
    expect(words('buy HYPE if its down 8% today and sell it up 5%, stop 8%').notes.map((n) => n.why)).toContain(
      '"Today" was read as the last 24 hours.',
    );
    expect(words('Entry: RSI below 30. Exit: RSI above 70. BTC, stop 3%').notes.map((n) => n.why)).toContain(
      'You did not say whether it buys or sells short, so it buys.',
    );
    expect(meant('Close the short when RSI is below 30. Open it when RSI is above 70. BTC stop 3%')).toEqual(
      meant('Short BTC when RSI is above 70, cover when RSI is below 30, stop 3%'),
    );
  });

  it.each([
    'Buy BTC when RSI < 30 < 50, stop 3%',
    'Buy BTC when EMA9 > EMA21 < EMA50, stop 3%',
    'Buy BTC when RSI is below 30, sell when it was above 70 yesterday, stop 3%',
    'Buy BTC when price was above 60000 a week ago, stop 3%',
    'Buy BTC when RSI is below 30 for the second time, stop 3%',
    'Buy BTC when RSI is below 30 at the close of the week, stop 3%',
    'Buy BTC when price crosses the 50 SMA from below to the downside, stop 3%',
    'Buy BTC when RSI is below 30, take 5% of my money, stop 3%',
    'Buy ETH below 3000 and again below 2800, stop 10%',
    'Buy BTC when volume doubles, stop 3%',
    'Buy BTC while I sleep, stop 3%',
    'When it is above 60000 dont buy BTC, sell short, stop 3%',
    'Buy BTC when price is above the 50 SMA and above the 200 SMA, sell when it falls below the average, stop 3%',
  ])('is refused, because it could mean something else: %s', (text) => {
    expect(refused(text)).toContain('lab.not_understood');
  });

  it('comes to an end with any words in any order, and either understands or refuses them', () => {
    const parts =
      'buy sell short cover close exit entry open it the a when if while after and or but only unless above below at on to from back : . , ( ) % > < 5 30 50 btc eth price rsi ema sma average volume high low day hour candles red green stop target take profit up down falls rises crosses is was today yesterday first wait for in minus twice opposite cross'.split(
        ' ',
      );
    let seed = 7;
    const next = (): number => (seed = (seed * 48271) % 2147483647);
    let understood = 0;
    for (let i = 0; i < 1500; i += 1) {
      const text = `Buy BTC when price is above 3, stop 3%. ${Array.from({ length: 2 + (next() % 9) }, () => parts[next() % parts.length]).join(' ')}`;
      if (refused(text) === 'understood') understood += 1;
    }
    expect(understood).toBeLessThan(150);
  }, 60_000);
});
