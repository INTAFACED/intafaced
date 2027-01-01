import type { Answer, Tape } from '@intafaced/follow-sum';
import { termsSchema } from '@intafaced/follow-contract';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { parseAmount as $ } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { dollars, percentLost, says, settledAnswer, soFarOf, sumTerms } from './answer.js';
import type { AccountReading } from './source.js';

const terms = termsSchema.parse({});
const sum = sumTerms(terms, { untilMs: 500 * 86_400_000, appFeeBps: $('2.5') });
const nobody: AccountReading = {
  knownFromMs: null,
  role: 'account',
  others: 0,
  elsewhere: [],
  fills: [],
  open: [],
  openAtMs: 0,
  funding: [],
  worth: [],
  rates: [],
  moves: [],
  purse: { kept: null, dollars: null, futures: [], moves: null },
};
const market = { tape: {} as Tape, reading: nobody, terms, sum, gapsUnknown: 0, stopFails: new Set<string>(), bitcoin: [] };

const gotWith = (theirTrades: string) =>
  Object.assign({} as Answer, {
    verdict: 'more',
    unsure: [],
    fromMs: sum.fromMs,
    untilMs: sum.untilMs,
    follower: { left: $('1300'), closed: 40, stoppedAtMs: null, forcedAtMs: null, worstFall: $('0.2'), worstFallInside: $('0.2') },
    between: { least: $('1290'), most: $('1310') },
    atTheirs: { least: $('1295'), most: $('1315'), bearsBps: $('73.4') },
    later: null,
    guessed: null,
    theyMade: $('1.2'),
    theirTrades: $(theirTrades),
    starts: [],
    few: false,
  });

// Catches: "what they made elsewhere took $2,231" for a trader whose copied trades would have used up everything (a real one, 30 Dec 2026).
it('says that the trades alone would have used up the money, instead of two amounts that only cancel out', () => {
  const steps = EXAMPLES.holder.answer?.steps ?? [];
  const text = (theirTrades: string) => says(gotWith(theirTrades), market, steps).join(' ');
  expect(text('0')).toContain('would have used up all your money');
  expect(text('0')).not.toContain('took the most');
  expect(text('1500')).toContain('took the most');
  expect(text('1500')).not.toContain('used up');
});

// Catches: a fee or a loss of theirs a cent smaller in the sentence than in the amount beside it (#22443).
it('no cost and no loss is told smaller than it was', () => {
  const text = says({ ...gotWith('800'), theyMade: $('-0.035766333667803526') }, market, [
    { step: 'exchange_fee', amount: '-36.117253267658044532' },
    { step: 'start', amount: '15.109' },
  ]).join(' ');
  expect(text).toContain('took the most on the way to you: the exchange’s fee, $36.12.');
  expect(text).toContain('They themselves lost 3.6%, which is $35.77 on your money.');
  // The control: what was spared is never told larger than it was.
  expect(text).toContain('they had before you came, $15.10.');
});

// Catches: "What spared you the most: the exchange’s fee" (a real trader, 30 Dec 2026).
it('no cost is told as something that spared money', () => {
  const steps = [
    { step: 'limits', amount: '-190' },
    { step: 'exchange_fee', amount: '26' },
    { step: 'start', amount: '12' },
  ] as const;
  const text = says(gotWith('800'), market, [...steps]).join(' ');
  expect(text).toContain('spared you the most: what they lost on positions they had before you came, $12.');
  expect(text).not.toContain('exchange’s fee');
});

// Catches: "What spared you the most: your own limits" for somebody who had switched them off (#21492).
it('calls nothing their own limits where they trade as large as the trader', () => {
  const text = (
    mostPerMarket: string,
    held: { limited: number; stopped: number; stoppedAtMs: number | null },
    amount = '190',
    stop?: string,
  ) => {
    const got = gotWith('800');
    const asked = termsSchema.parse({ mostPerMarket, mostLeverage: '50', ...(stop && { stop }) });
    const rests = { ...market, terms: asked, sum: sumTerms(asked, { untilMs: sum.untilMs, appFeeBps: sum.appFeeBps }) };
    return says(Object.assign(got, { follower: { ...got.follower, ...held } }), rests, [{ step: 'limits', amount }]).join(' ');
  };
  expect(text('50', { limited: 9, stopped: 0, stoppedAtMs: null })).toContain(
    'spared you the most: the most the exchange lets you hold, $190.',
  );
  expect(text('50', { limited: 9, stopped: 3, stoppedAtMs: 0 }, '-190')).toContain(
    'took the most on the way to you: the most the exchange lets you hold, your stops and your loss limit, $190.',
  );
  expect(text('50', { limited: 0, stopped: 3, stoppedAtMs: null })).toContain('spared you the most: your stops, $190.');
  // The control: with their own limits on, it says so.
  expect(text('1', { limited: 9, stopped: 3, stoppedAtMs: null })).toContain('spared you the most: your own limits, $190.');
  // With a stop nothing is borrowed, so it is their own money that held them back.
  expect(text('50', { limited: 9, stopped: 3, stoppedAtMs: null }, '190', '0.1')).toContain(
    'spared you the most: trading without borrowed money and your stops, $190.',
  );
});

// Catches: "the exchange may have closed everything" beside a lower end of $1,049, where only one position on its own margin can have ended (a real trader).
it('says that everything can have been closed only where nothing is left at worst', () => {
  const text = (least: string) => {
    const got = Object.assign(gotWith('800'), {
      verdict: 'unclear',
      unsure: ['forced', 'own_margin', 'funding'],
      between: { least: $(least), most: $('1900') },
    });
    return says(got, market, []).join(' ');
  };
  expect(text('1049')).toContain(
    'because the exchange may have closed a position by force on the way, and because what holding cost isn’t known for all of it.',
  );
  expect(text('0')).toContain('because the exchange may have closed everything by force on the way, and because');
  expect(text('0')).toContain('and for 1 more reason.');
});

// Catches: "your loss limit would have ended it" for a range of which the upper end, $952, never came near that limit (a real trader).
it('says that the loss limit ended it for certain only where it did at both ends', () => {
  const text = (most: string) => {
    const got = gotWith('800');
    const between = { least: $('438'), most: $(most) };
    return says(Object.assign(got, { verdict: 'less', between, follower: { ...got.follower, stoppedAtMs: 0 } }), market, []).join(' ');
  };
  expect(text('499')).toContain('Your loss limit would have ended it on');
  expect(text('952')).toContain('Your loss limit would most likely have ended it on');
});

// Catches: "none of 12 days would surely have left you with more" and not a word that by all that is known every one of them did (a real trader).
it('a day that ended above by what is known, and isn’t sure, is told as that', () => {
  const text = (days: readonly (readonly [least: string, isGain: boolean])[]) => {
    const starts = days.map(([least, isGain]) => ({ fromMs: 0, left: $('1500'), least: $(least), isGain }));
    return says(Object.assign(gotWith('800'), { starts }), market, []).find((one) => one.startsWith('Begun'));
  };
  expect(
    text([
      ['1444', false],
      ['1200', false],
      ['990', false],
    ]),
  ).toBe('Begun on 3 different days of that time, 2 would have left you with more than you had by what is known, and none of them surely.');
  expect(
    text([
      ['1444', true],
      ['1200', false],
      ['990', false],
    ]),
  ).toContain('2 would have left you with more than you had by what is known, and only 1 of them surely.');
  expect(
    text([
      ['1444', true],
      ['990', false],
    ]),
  ).toBe('Begun on 2 different days of that time, 1 would surely have left you with more than you had.');
  expect(text([['1000', false]])).toContain('none would surely');
});

// Catches: a gain told larger or a loss told smaller than it was, by the rounding of a sentence.
it('rounds against whoever hopes', () => {
  expect(['1048.079', '-0.001', '1234567.5'].map((text) => dollars($(text)))).toEqual(['$1,048.07', '−$0.01', '$1,234,567.50']);
  expect(['0.1161', '0.116', '0'].map((text) => percentLost($(text)))).toEqual(['11.7%', '11.6%', '0%']);
});

// Catches: "they made no trade" about somebody who trades ten thousand times an hour (a real one, 30 Dec 2026), or a trader who is still to be read
// and is sent away without an answer.
it('settles only what the trades and the money alone decide', () => {
  const { untilMs } = sum,
    day = 86_400_000;
  const trade = (atMs: number) => ({
    id: String(atMs),
    coin: 'BTC',
    side: 'buy' as const,
    price: '1',
    size: '1',
    before: '0',
    fee: '0',
    atMs,
  });
  const reading = (more: Partial<AccountReading>): AccountReading => ({
    knownFromMs: null,
    role: 'account',
    others: 0,
    elsewhere: [],
    openAtMs: untilMs,
    fills: [trade(untilMs - 80 * day), trade(untilMs - day)],
    open: [],
    rates: [],
    funding: [],
    worth: [{ atMs: untilMs - 100 * day, worth: '1000', made: '0' }],
    moves: [],
    purse: nobody.purse,
    ...more,
  });
  const why = (more: Partial<AccountReading>) => settledAnswer(reading(more), terms, sum)?.cannot ?? null;
  expect(why({})).toBeNull();
  const busy = { knownFromMs: untilMs + 60_000, fills: [trade(untilMs + 120_000), trade(untilMs + 180_000)] };
  expect(why(busy)).toBe('too_little_known');
  expect(soFarOf(reading(busy), sum)).toMatchObject({ trades: 2, markets: 1, lastTradeAt: new Date(untilMs + 180_000).toISOString() });
  expect(why({ knownFromMs: untilMs - 13 * day })).toBe('too_little_known');
  expect(why({ knownFromMs: untilMs - 14 * day })).toBeNull();
  expect(why({ fills: [trade(untilMs - 91 * day)] })).toBe('no_trades');
  expect(why({ worth: [] })).toBe('no_worth');
  expect(why({ fills: [], worth: [] })).toBe('never_used');
  expect(why({ role: 'trading key' })).toBe('trading_key');
  // Quiet here, and they trade from another account: that one is named, whether this one ever held money or not.
  const elsewhere = [{ address: `0x${'c'.repeat(40)}`, lastTradeAtMs: untilMs - day }];
  for (const worth of [reading({}).worth, []])
    expect(settledAnswer(reading({ fills: [], others: 2, elsewhere, worth }), terms, sum)?.elsewhere).toEqual([
      { address: `0x${'c'.repeat(40)}`, lastTradeAt: new Date(untilMs - day).toISOString() },
    ]);
  expect(settledAnswer(reading({ fills: [] }), terms, sum)).not.toHaveProperty('elsewhere');
});
