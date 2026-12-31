import { readFileSync } from 'node:fs';
import { refusalSchema, type DraftRequest, type Offer } from '@intafaced/strategy-lab-contract';
import { describe, expect, it } from 'vitest';
import { draftFrom, draftOrOffers } from '../../src/intake/intake.js';
import { Refusal } from '../../src/refusal.js';

const LISTED = ['BTC', 'ETH', 'SOL', 'NEAR', 'HYPE', 'XRP', 'DOGE', 'LINK', 'AVAX', 'LTC', 'kPEPE', 'BNB', 'TAO', 'SUI'];
const read = (text: string) => draftFrom({ from: 'words', text }, LISTED);
/** What stands beside the "no" to a request. */
function offersFor(request: DraftRequest | string): readonly Offer[] {
  try {
    draftOrOffers(typeof request === 'string' ? { from: 'words', text: request } : request, LISTED);
  } catch (error) {
    if (error instanceof Refusal) return error.more.offers ?? [];
    throw error;
  }
  throw new Error(`understood: ${JSON.stringify(request)}`);
}
/** What an idea tests, without its name. */
function meant(text: string) {
  const { name: _, ...rest } = read(text).strategy;
  return rest;
}
const told = (offers: readonly Offer[]): string => offers.flatMap((o) => o.changed).join(' ');

describe('a sentence that is not understood gets ideas near it', () => {
  // #20998: beside the "no" stood another rule on candles of an hour, and nobody learned that their own works on days.
  it.each([
    ['SOL 1h buy when volume is higher than yesterday, stop 3%', '1h', 'SOL 1d buy when volume is higher than yesterday, stop 3%'],
    [
      "BTC 1h buy when it closes in the bottom 10% of the day's range, sell after 3 days, stop 3%",
      '1h',
      "BTC 1d buy when it closes in the bottom 10% of the day's range, sell after 3 days, stop 3%",
    ],
    ['Buy ETH on the 4 hour chart after a red day, stop 3%', '4 hour', 'Buy ETH on the 1d chart after a red day, stop 3%'],
  ])('their own idea on candles of one day, where only those can show it: %s', (typed, length, text) => {
    expect(offersFor(typed)).toEqual([
      { kind: 'almost', text, changed: [`You wrote “${length}”. Here it looks at the price once a day.`] },
    ]);
    expect(read(text).strategy.interval).toBe('1d');
  });
  it('offers no days where they would not help, or where the length was chosen beside the words', () => {
    const helpless = 'SOL 1h buy when volume is higher than yesterday and mars is in retrograde, stop 3%';
    const chosen = { from: 'words', text: 'SOL buy when volume is higher than yesterday, stop 3%', settings: { interval: '1h' } } as const;
    for (const no of [helpless, chosen]) expect(told(offersFor(no))).not.toContain('once a day');
  });
  // There "1h" is part of the rule and no length of candles: "in 1d" would be another idea, and the offer would not say so.
  it.each([
    'SOL buy when volume is higher than yesterday and it falls 2% in 1h, stop 3%',
    'SOL buy after a red day and when it is up 2% in 1 hour, stop 3%',
    'SOL buy when it falls 2% in 1h and closes in the bottom 10% of its daily range, stop 3%',
    'SOL buy after a red day, sell after 1h, stop 3%',
  ])('never makes a day of an hour that is part of the rule: %s', (typed) => {
    expect(offersFor(typed).filter(({ text }) => /1d/.test(text))).toEqual([]);
  });

  // #20713: ME, PEOPLE and NEAR are markets too, and small talk with such a word in it was never left out.
  it.each([
    ['Buy SOL when the RSI is below 30 and it feels right to me, stop 4%', 'SOL', 'Left out “it feels right to me”'],
    ['Buy SOL when the RSI is below 30 and people are fearful, stop 4%', 'SOL', 'Left out “people are fearful”'],
    ['Buy near when the RSI is below 30 and it feels right to me, stop 4%', 'NEAR', '“near” is taken as the coin NEAR'],
  ])('%s: a word that is a market too', (text, coin, changed) => {
    try {
      draftOrOffers({ from: 'words', text }, [...LISTED, 'ME', 'PEOPLE']);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const [first] = error.more.offers ?? [];
      expect(first?.text).toContain(`Buy ${coin} when the 14 RSI is below 30.`);
      expect(first?.changed.join(' ')).toContain(changed);
      return;
    }
    throw new Error('understood');
  });

  // Catches: 'Left out “smart money is buy the dip”' under a refusal that quotes "smart money is buying the dip" (#20932).
  it.each([
    'smart money is buying the dip',
    'whales buy SOL like mad',
    'CNBC was selling fear',
    'Elon’s dog says “go”',
    'whales sold above 60k',
    'whales hold forty four coins',
    'Whales bought 5 percent of it',
  ])('the refusal and the offer below it both quote the words as they were typed: %s', (typed) => {
    try {
      draftOrOffers({ from: 'words', text: `Buy SOL when the RSI is below 30 and ${typed}, stop 4%` }, LISTED);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      expect(error.more.problems?.[0]?.text).toBe(typed);
      expect(error.more.offers?.[0]?.changed.join(' ')).toMatch(/^(Left out|This is only a part of your idea\. Left out is) “/);
      expect(error.more.offers?.[0]?.changed.join(' ')).toContain(` “${typed}”, which the lab cannot read.`);
      return;
    }
    throw new Error('understood');
  });
  it('also where the lab had to put the spelling right, or had one of its rules stand in', () => {
    expect(told(offersFor('Buy SOL when the RSI is belwo 30 and Smart Mony is Bullishh, stop 4%'))).toContain(
      'Left out “Smart Mony is Bullishh”',
    );
    expect(told(offersFor('buy tao each time it drops another 5 percent, stop 30 percent'))).toContain(
      'The lab cannot read “each time it drops another 5 percent”.',
    );
  });

  // As somebody wrote it, the nearest idea in plain words, and what has to be named beside it.
  it.each([
    [
      'Buy BTC when it falls 5% in a day, but not on holidays. Sell when it is up 3%. Stop 4%',
      'buy BTC when it falls 5% in a day, take profit at 3%, stop 4%',
      '“not on holidays”',
    ],
    ['Buy BTC with 3x leverage when it falls 5% in a day, stop 4%', 'buy BTC when it falls 5% in a day, stop 4%', 'the leverage'],
    [
      'Buy BTC at 80k with a stop at 76k and target at 90k, but not on holidays',
      'buy BTC when the price falls to 80000, stop 5%, take profit at 12.5%',
      '76000 is about 5% away from 80000',
    ],
    [
      'Get into SUI at 3.20 and out at 3.80, stop at 3, but not on holidays',
      'buy SUI when the price falls to 3.20, sell when the price rises to 3.80, stop 6.2%',
      '3 is about 6.2% away from 3.20',
    ],
    [
      'Entry: price touches -10% from the local high. Exit: +5% above the entry. Stop 8%. BTC',
      'buy BTC when the price is down 10% in a day, take profit at 5%, stop 8%',
      'target of 5%',
    ],
    ["Don't buy BTC when RSI is above 70, stop 5%", 'buy BTC when the 14 RSI is at or below 70, stop 5%', 'whenever it is at or below 70'],
    ['buy pepe if it doubles volume, 10% stop', 'buy $kPEPE when the volume is above 2 times the average volume, stop 10%', 'as kPEPE'],
    [
      'Buy the first time BTC trades 3% below its 24 hour high. Sell at 2% profit. Stop loss 3%.',
      'buy BTC when the price is 3% below the 24 hour high, take profit at 2%, stop 3%',
      '“the first time”',
    ],
  ])('%s', (text, plain, named) => {
    const offers = offersFor(text);
    expect(meant(offers[0]?.text ?? '')).toEqual(meant(plain));
    expect(offers[0]?.changed.join(' ')).toContain(named);
  });

  it('a rule of ours is told apart from theirs, with their coin, stop and size', () => {
    const [near] = offersFor('Buy $200 of ETH when a morning doji star forms above the 60 EMA, stop 3%');
    expect(near?.kind).toBe('like_it');
    expect(near?.text).toBe(
      'Buy ETH when the price is above the 60 EMA. Sell when the price is below the 60 EMA. $200 per trade. Stop at 3%.',
    );
    expect(near?.changed[0]).toContain('cannot read');
  });

  it('where nothing was a rule there are three common ones to start from', () => {
    for (const text of ['make me money', 'what is a good strategy for beginners?', 'Buy SOL when Elon tweets about it, stop 7%']) {
      const offers = offersFor(text);
      expect(offers.map((o) => o.kind)).toEqual(['to_start', 'to_start', 'to_start']);
      expect(new Set(offers.map((o) => o.text)).size).toBe(3);
      for (const offer of offers) expect(offer.changed[0]).toContain('not your idea');
    }
    expect(offersFor('Buy SOL when Elon tweets about it, stop 7%')[0]?.text).toMatch(/^Buy SOL .* Stop at 7%\.$/);
  });

  it('what stands in the form holds for the offers too', () => {
    const offers = offersFor({
      from: 'words',
      text: 'buy when it looks cheap',
      settings: { coin: 'LTC', stopPercent: '2', interval: '4h' },
    });
    expect(offers.length).toBeGreaterThan(0);
    for (const { text } of offers) expect(read(text).strategy).toMatchObject({ coin: 'LTC', stopPercent: '2', interval: '4h' });
  });

  // Catches: "Of what you wrote it keeps the coin", said to somebody who named none and only had SOL open.
  it('calls nothing their words that only stands in the form', () => {
    const wrote = (text: string, settings?: DraftRequest['settings']): string =>
      told(offersFor({ from: 'words', text, ...(settings && { settings }) }));
    const open = wrote('buy when Elon tweets about it, stop 7%', { coin: 'SOL' });
    expect(open).toContain('Of what you wrote it keeps the stop, and nothing else.');
    expect(open).toContain('The lab found no coin in your words that it can test, so this is SOL.');
    expect(wrote('buy when Elon tweets about it', { coin: 'SOL', stopPercent: '7' })).not.toContain('Of what you wrote');
    // What they did name is still theirs, also where the form says the same.
    const named = 'Buy SOL when Elon tweets about it, stop 7%';
    for (const said of [wrote(named), wrote(named, { coin: 'SOL' })]) {
      expect(said).toContain('Of what you wrote it keeps the coin and the stop, and nothing else.');
      expect(said).not.toContain('no coin in your words');
    }
  });

  it('a stop at a price stays that price, and only how far away it may be at most is asked', () => {
    const text = 'Buy BTC at 80k with a stop at 76k and target at 90k';
    expect(offersFor(text)).toMatchObject([{ kind: 'almost', text: `${text}. At most 10% away.` }]);
    expect(read(`${text}. At most 10% away.`).strategy.stopPercent).toBe('10');
    expect(read(`${text}. At most 10% away.`).readBack.join(' ')).toContain('the closing price is below 76000');
  });

  it('only words get offers, and what is understood gets none', () => {
    expect(offersFor({ from: 'pine', text: '//@version=6\nstrategy("x")\nplot(foo)' })).toEqual([]);
    expect(read('buy BTC when it falls 5% in a day, stop 4%').strategy.coin).toBe('BTC');
  });
});

it('the example in the contract is what the lab answers', () => {
  const url = new URL('../../../../packages/strategy-lab-contract/examples/draft-not-understood.json', import.meta.url);
  const { offers } = refusalSchema.parse(JSON.parse(readFileSync(url, 'utf8')));
  expect(offersFor('Buy BTC when RSI < 30, sell when it is overheated, but not on weekends. Stop 4%')).toEqual(offers);
});

describe('an offer never passes for something else', () => {
  /** No offer beside this text may test any of these. */
  it.each([
    // The "not" goes with all it speaks of, or stays.
    ["Don't buy BTC when RSI is above 70, stop 5%", /RSI is above 70/],
    ['Never sell BTC below 60k, buy whenever RSI is under 25, stop 6%', /60000/],
    // A number stays with what it counts, and a move with its own number.
    ['Buy BTC two hours after RSI crosses below 30, stop 5%', /\b2 RSI/],
    ['Buy LINK when it crosses the 50 day line', /(above|below) 50\b/],
    ['buy BTC when the price drops by at least 6% and recovers by 1%, sell at 2%, stop 4%', /falls 1%/],
    ['Buy BTC if it dips 5% but only during US hours, stop 3%', /in an hour/],
    // What a comparison is about is never lost.
    ['Buy BTC if ADX is below 30 and close is below the lower band, but not on holidays, stop 3%', /price is below 30/],
    ['long btc if rsi goes from very low to above 30, stop 4%', /price crosses above 30/],
    ['buy sol when rsi is strong, above 60, and rising, stop 4%', /price is above 60/],
    // "RSI 4h" is no RSI over 4 candles.
    ['short btc when rsi 4h > 75 and rsi 1h > 80, stop 3%', /\b4 RSI/],
    // The same thing the other way round is not near.
    ['buy sol when volume dries up and price is flat, stop 3%', /above 2 times the average volume/],
    ['Buy BTC when MACD is over zero and falling hard, stop 4%', /MACD crosses above/],
    ['Short BTC when the bands squeeze and price breaks up, stop 2%', /below the lower/],
    // Whoever sells what they have, or leaves a trade, does not sell short and does not buy on it.
    ['sell half my eth at 4000 and the rest at 4500', /Short/],
    ['get out of SOL if it loses 5% in an hour', /Buy SOL when the price falls/],
    ['SMA 50/200 golden cross on BTC daily, sell on the death cross, stop 10%', /Short/],
    // Money that was made or lost is no size.
    ['buy eth, sell when I have made 100 dollars, stop 50 dollars', /\$\d+ per trade/],
    // Something else that falls is not the coin.
    ["I'd like to go long DOGE when bitcoin dominance falls, stop 7%", /DOGE when the price falls/],
  ])('%s', (text, never) => {
    const offers = offersFor(text);
    expect(offers.length).toBeGreaterThan(0);
    for (const offer of offers) expect(offer.text).not.toMatch(never);
  });

  // Catches: "in $500 steps" as $500 per trade, 06:00 as a price of 6, "at 3% move the stop" as a target of 3%.
  it.each([
    ['Test a neutral grid on BTC from 50k to 70k in $500 steps', /\$500|per trade/],
    ['Long LINK on a daily close through $20 with a $19.20 stop, size it so a stop costs 1% of a $15k account', /per trade|15000/],
    ['Trade Bitcoin when the moon crosses the sun: go long then. Start with $10,000 and reinvest profits.', /per trade/],
    ['Short SUI on 1h when it fails twice at the old top. Stop 1.5% above the high, target 6%.', /Stop at 1\.5%/],
    ['BTC 1h: buy the Asian breakout. Stop at the Asian session low, cap stop at 2.5% max.', /Stop at 2\.5%/],
    ['BTC spread under 2 bucks, three upticks in a row go long for $30 with $20 stop per coin', /per trade/],
    ['Scale out of my Bitcoin in thirds at 80, 90 and 100 thousand dollars', /per trade|profit/],
    ['when i am profit 3% move stop to my enter and let go until 8 for eth', /profit at 3/],
    ['buying ETH at 06:00 UTC whenever it is red since midnight UTC and closing at 18:00 UTC the same day', /price is [a-z ]*(?:06|18)\b/],
  ])('%s: no number in it stands for something else', (text, wrong) => {
    const offers = offersFor(text);
    expect(offers.length).toBeGreaterThan(0);
    for (const offer of offers) expect(offer.text).not.toMatch(wrong);
  });
  // Catches: "start with $10,000" called unreadable because of other words, and an idea offered in its place that begins with $1,000 (#20838).
  it.each([
    'Start with $10,000. Buy BTC when the moon is full and it falls 5% in a day, stop 4%',
    'Buy BTC when it falls 5% in a day, sell when it is up 3%. Start with $10,000.',
    'Trade Bitcoin when the moon crosses the sun: go long then. Start with $10,000 and reinvest profits.',
  ])('%s: every idea near it begins with the same money', (text) => {
    const offers = offersFor(text);
    expect(offers.length).toBeGreaterThan(0);
    expect(told(offers)).not.toContain('10000');
    for (const offer of offers) expect(read(offer.text).startMoney, offer.text).toBe('10000');
  });
  it('and a size that is one stays', () => {
    for (const said of [
      'buy $500 of SOL when the moon is full',
      'when the moon is full buy SOL, $500 per trade',
      'SOL when the moon is full, use $500',
    ])
      expect(offersFor(said)[0]?.text, said).toContain('$500 per trade');
  });
  it('nobody is told that they did not say what they said', () => {
    expect(told(offersFor('Buy ETH if it falls 8% from where it was on Sunday, stop 5%'))).not.toContain('You did not say in what time');
    expect(told(offersFor('Buy BTC if it is up 3% but not more than 6% in a day, stop 5%'))).not.toContain('You did not say');
    expect(told(offersFor('buy near when near is near its low, stop 5%'))).not.toContain('no coin in your words');
    // They named a stop the lab could not read, or wanted none.
    expect(told(offersFor('Buy SOL with stop at the last order block when it crosses the 50 EMA upwards'))).toContain(
      'could not read your stop',
    );
    expect(told(offersFor('Buy BTC when it falls 5% in a day, sell when it is up 3%, no stop'))).toContain('You want no stop');
  });

  it('bought and sold for the same reason, or sold in the same moment, is no idea', () => {
    for (const { text } of offersFor('buy bnb at 600 or lower, take profits at 650, 700 and 750, stop 580'))
      expect(text).not.toContain('Sell when the price is at or below 650');
  });
});

describe('every offer can be tapped', () => {
  const WORDS =
    'buy sell short cover btc eth pepe near when if and or but not never above below crosses rsi macd ema 20 50 30 70 5 % $100 3x price volume average the a falls rises in day 4 hours stop take profit at to from between out exit close , . : ( ) half rest everything my green red candle high low daily golden cross 50/200 histogram gas dominance'.split(
      ' ',
    );
  it('and is read as exactly what it says, whatever stood before it', () => {
    let seed = 7;
    const pick = (n: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    let refusals = 0;
    for (let i = 0; i < 120; i += 1) {
      const text = Array.from({ length: 6 + pick(20) }, () => WORDS[pick(WORDS.length)]).join(' ');
      try {
        draftOrOffers({ from: 'words', text }, LISTED);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        refusals += 1;
        const offers = error.more.offers ?? [];
        expect(offers.length, text).toBeGreaterThan(0);
        expect(offers.length, text).toBeLessThanOrEqual(3);
        for (const offer of offers) {
          expect(offer.changed.length, text).toBeGreaterThan(0);
          // Understood, and by the plain reader: nothing in it had to be spelled anew.
          expect(read(offer.text).strategy.signal.kind, offer.text).toBe('rules');
        }
      }
    }
    expect(refusals).toBeGreaterThan(100);
  });

  it('a very long text gets a bounded search and still an answer', () => {
    const text = `buy BTC when ${'the moon is full and the rsi is somewhere near the average of it '.repeat(40)}, stop 5%`;
    expect(offersFor(text).length).toBeGreaterThan(0);
  });

  it('what was filled in without their words still counts as not named', () => {
    const [offer] = offersFor('Buy BTC when it falls 5% in a day, but not on holidays. Stop 4%');
    expect(read(offer?.text ?? '').notNamed).toEqual(['interval', 'size']);
  });
});

describe('an offer never calls something theirs that it is not', () => {
  it.each([
    ['ETH 4h: buy when close is above the 20 bar high, risk 1% of equity per trade, take half off at 2R, stop 5%', 'risk'],
    ['Buy DOGE when it is up 5% in an hour and the moon is full, then trail a stop 3% behind it', 'follows the price'],
    ['Short ADA on 4h when it rallies while whales are selling, stop 2% above the 200 EMA, take profit 8%', 'measured from a line'],
    ['Buy $200 of ETH every time it drops 4% in 24 hours, sell when it is up 10% from my average price, stop 5%', 'nothing is added'],
  ])('%s', (text, about) => {
    const offers = offersFor(text);
    expect(offers.length).toBeGreaterThan(0);
    for (const offer of offers) expect(offer.changed.join(' '), offer.text).toContain(about);
    for (const offer of offers) expect(offer.text).not.toMatch(/1% of my money/);
  });
});

describe('found on the way', () => {
  it('a price with a decimal point is no length', () => {
    expect(meant('buy XRP when the price is above 1.5 and below 2.5, stop 5%').signal).toMatchObject({
      enterLong: { op: 'and', a: { b: { num: '1.5' } }, b: { b: { num: '2.5' } } },
    });
  });
  it('the RSI of a chart is that of its candles and never one over so many hours', () => {
    for (const text of ['buy BTC when RSI 4h is below 30, stop 5%', 'buy BTC when the 4 hour RSI is below 30, stop 5%'])
      expect(read(text).strategy).toMatchObject({
        interval: '4h',
        signal: { enterLong: { op: '<', a: { fn: 'rsi', args: [{ price: 'close' }, { num: '14' }] } } },
      });
  });
});

describe('an offer that takes a guess names it', () => {
  // #20831: each of these said only that it is "written in the lab's own words", and traded something else.
  const EITHER = /both have to be so, the time and the rule\. Here either one ends the trade: 3 days after it began/;
  it.each([
    [
      'Buy BTC when it falls 5% in a day, hold 3 days, then sell if it is up 2%, stop at 4%',
      /Sell after 3 days\. .*Take profit at 2%/,
      EITHER,
    ],
    ['Short BTC when it rises 5% in a day, hold 3 days, then cover if it is down 2%, stop at 4%', /Cover after 3 days\./, EITHER],
    // Beside something that was left out, the guess is named too.
    [
      'Buy BTC when it falls 5% in a day, hold 3 days, then sell if it is up 2%, but not on holidays, stop at 4%',
      /Sell after 3 days\./,
      EITHER,
    ],
    [
      'Buy BTC on the 1 hour chart when it is below the 50, take profit at 5%, stop at 3%',
      /price is below 50\./,
      /Here it is a price of \$50\./,
    ],
    ['Sell BTC when it is above the 50, take profit at 5%, stop at 3%', /price is above 50\./, /Here it is a price of \$50\./],
    ['Buy SOL when it is below the 150 and it feels right, stop 5%', /price is below 150\./, /Here it is a price of \$150\./],
    [
      'Long SOL when RSI crosses above 50, short when RSI crosses below 50, only when volume is above average, stop 3%',
      /Buy SOL when the 14 RSI crosses above 50\. /,
      /Here it is only about going short/,
    ],
    ['Short ETH when price drops to the 50 EMA, stop 5%', /at or below the 50 EMA/, /the price comes up to that line/],
    // #20891: only two averages of ours were offered.
    ['Buy SOL when momentum is above 5, stop 3%', /up 5% in 10 /, /over how many candles .* over 10 candles/],
    ['Buy SOL when RSI is below 30 and momentum is below -5%, stop 3%', /RSI is below 30 and .*down 5% in 10 /, /over how many candles/],
    // #20911: the price was taken for the trend without a word.
    ['Buy SOL when the trend is above the 200 EMA, stop 3%', /price is above the 200 EMA\. Stop/, /“trend” is no line of the lab/],
    [
      'Buy SOL when RSI is below 30 and the trend is above the 50 EMA, stop 3%',
      /RSI is below 30 and .*above the 50 EMA/,
      /the price that is meant/,
    ],
  ])('%s', (text, offered, named) => {
    const found = offersFor(text).filter((o) => offered.test(o.text));
    expect(found.length).toBeGreaterThan(0);
    for (const { changed } of found) expect(changed.join(' ')).toMatch(named);
  });

  it('"the 50" is offered as the average first, which is what most people mean', () => {
    for (const [text, plain] of [
      ['Buy BTC on the 1 hour chart when it is below the 50, take profit at 5%, stop at 3%', 'price is below the 50 EMA'],
      ['Buy BTC when price is above the 200 and the volume is above the average, stop 5%', 'price is above the 200 EMA'],
      ['Buy BTC when the 9 SMA crosses above the 21 SMA, sell when the price is below the 50, stop 5%', 'price is below the 50 SMA'],
      ['Buy BTC when the price is below the 50 line, stop 5%', 'price is below the 50 EMA'],
      // No price is below 50 and above 200, and with two averages it is an everyday rule.
      ['Buy ETH when it is below the 50 and above the 200, stop 3%', 'price is below the 50 EMA and the price is above the 200 EMA'],
    ] as const) {
      const [first] = offersFor(text);
      expect(first?.text, text).toContain(plain);
      expect(first?.changed.join(' '), text).toContain('is taken as the average of the last');
    }
  });

  it('what can never be so is not offered', () => {
    for (const text of [
      'Buy BTC when RSI is below 30 and RSI is above 40, stop 5%',
      'Buy BTC when the price is above the 50 SMA and the price is below the 50 SMA, stop 5%',
    ])
      for (const offer of offersFor(text)) {
        expect(offer.text).not.toMatch(/below 30 and .* above 40|above the 50 SMA and .* below the 50 SMA/);
        expect(offer.changed.join(' ')).not.toMatch(/own words/);
      }
  });

  it('the same doubt is never read past in silence', () => {
    for (const text of [
      'Buy BTC when it falls 5% in a day, sell after 3 days if it is up 2%, stop at 4%',
      'Buy BTC when it falls 5% in a day, hold it a week and sell if the RSI is above 70, stop at 4%',
      'Buy BTC when it falls 5% in a day and sell 3 days later if it is up 2%, stop at 4%',
      'Buy BTC when it falls 5% in a day, keep it 3 days, then sell if it is up 2%, stop at 4%',
      'Buy BTC when it falls 5% in a day. After 3 days sell if up 2%. Stop 4%',
      'Buy BTC when it falls 5% in a day, wait 3 days, then sell at 2% profit, stop at 4%',
    ])
      expect(() => read(text), text).toThrow(/whether the time and the rule both have to be so/);
    for (const text of [
      'Buy BTC when it crosses above the 50, stop at 3%',
      'Buy ETH when it is below the 50 and the RSI is below 30, stop at 3%',
    ])
      expect(() => read(text), text).toThrow(/say whether 50 is a price/);
    // How far up it begins is not how far behind it follows.
    expect(() => read('Buy BTC when it falls 5% in a day, trail the stop once it is up 3%, stop 4%')).toThrow(
      /trailing stop could not be read/,
    );
    expect(read('Buy BTC when it falls 5% in a day, trail by 2% once it is up 5%, stop 4%').strategy.signal.kind).toBe('rules');
    // Two ways out, a level of the RSI and a price that is one ask for nothing.
    for (const text of [
      'Buy BTC when it falls 5% in a day, sell after 3 days or when it is up 2%, stop at 4%',
      'Buy BTC when it falls 5% in a day, sell at 2% profit or after 3 days, stop at 4%',
      'Buy BTC when the 14 RSI crosses above the 50, stop at 3%',
      'Buy SOL when it is below $50, stop at 3%',
    ])
      expect(read(text).strategy.signal.kind, text).toBe('rules');
  });
});
