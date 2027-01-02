import type { Answer, Tape } from '@intafaced/follow-sum';
import { termsSchema } from '@intafaced/follow-contract';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { parseAmount as $ } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { dollars, dollarsLost, percentLost, says, saysInCents, settledAnswer, soFarOf, sumTerms } from './answer.js';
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
  expect(text('0')).toContain('would have lost all your money');
  expect(text('0')).not.toContain('Largest cost');
  expect(text('1500')).toContain('Largest cost');
  expect(text('1500')).not.toContain('would have lost all');
});

// Catches: "What spared you the most: the exchange’s fee" (a real trader, 30 Dec 2026).
it('no cost is told as something that spared money', () => {
  const steps = [
    { step: 'limits', amount: '-190' },
    { step: 'exchange_fee', amount: '26' },
    { step: 'start', amount: '12' },
  ] as const;
  const text = says(gotWith('800'), market, [...steps]).join(' ');
  expect(text).toContain('Largest loss avoided: their losses on positions opened before you started, $12.');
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
    'Largest loss avoided: the most the exchange lets you hold, $190.',
  );
  expect(text('50', { limited: 9, stopped: 3, stoppedAtMs: 0 }, '-190')).toContain(
    'Largest cost to you: the most the exchange lets you hold, your stops and your loss limit, $190.',
  );
  expect(text('50', { limited: 0, stopped: 3, stoppedAtMs: null })).toContain('Largest loss avoided: your stops, $190.');
  // The control: with their own limits on, it says so.
  expect(text('1', { limited: 9, stopped: 3, stoppedAtMs: null })).toContain('Largest loss avoided: your own limits, $190.');
  // With a stop nothing is borrowed, so it is their own money that held them back.
  expect(text('50', { limited: 9, stopped: 3, stoppedAtMs: null }, '190', '0.1')).toContain(
    'Largest loss avoided: trading without leverage and your stops, $190.',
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
  expect(text('1049')).toContain('because a position may have been liquidated during the period, and because some funding is unknown.');
  expect(text('0')).toContain('because all positions may have been liquidated during the period, and because');
  expect(text('0')).toContain('and for 1 more reason.');
});

// Catches: "your loss limit would have ended it" for a range of which the upper end, $952, never came near that limit (a real trader).
it('says that the loss limit ended it for certain only where it did at both ends', () => {
  const text = (most: string) => {
    const got = gotWith('800');
    const between = { least: $('438'), most: $(most) };
    return says(Object.assign(got, { verdict: 'less', between, follower: { ...got.follower, stoppedAtMs: 0 } }), market, []).join(' ');
  };
  expect(text('499')).toContain('Your loss limit would have stopped the copy on');
  expect(text('952')).toContain('Your loss limit would most likely have stopped the copy on');
});

// Catches: "none of 12 days would surely have left you with more" and not a word that by all that is known every one of them did (a real trader).
it('a day that ended above by what is known, and isn’t sure, is told as that', () => {
  const text = (days: readonly (readonly [least: string, isGain: boolean])[]) => {
    const starts = days.map(([least, isGain]) => ({ fromMs: 0, left: $('1500'), least: $(least), isGain }));
    return says(Object.assign(gotWith('800'), { starts }), market, []).find((one) => one.includes('other start dates'));
  };
  expect(
    text([
      ['1444', false],
      ['1200', false],
      ['990', false],
    ]),
  ).toBe('Of 3 other start dates, 2 would have made a profit as far as known, none of them for certain.');
  expect(
    text([
      ['1444', true],
      ['1200', false],
      ['990', false],
    ]),
  ).toContain('2 would have made a profit as far as known, only 1 of them for certain.');
  expect(
    text([
      ['1444', true],
      ['990', false],
    ]),
  ).toBe('Of 2 other start dates, 1 would have made a profit for certain.');
  expect(text([['1000', false]])).toContain('none would have made a profit for certain');
});

// Catches: a gain told larger or a loss told smaller than it was, by the rounding of a sentence.
it('rounds against whoever hopes', () => {
  expect(['1048.079', '-0.001', '1234567.5'].map((text) => dollars($(text)))).toEqual(['$1,048.07', '−$0.01', '$1,234,567.50']);
  expect(['36.1101', '36.11', '0'].map((text) => dollarsLost($(text)))).toEqual(['$36.12', '$36.11', '$0']);
  // Said without a sign, and still the same cent as the bar beside it (#22443).
  const told = says(Object.assign(gotWith('1500'), { theyMade: $('-0.0357661') }), market, [{ step: 'exchange_fee', amount: '-36.1101' }]);
  expect(told.join(' ')).toContain('the exchange’s fee, $36.12.');
  expect(told).toContain('The trader lost 3.6%, or $35.77 on your money.');
  expect(['0.1161', '0.116', '0'].map((text) => percentLost($(text)))).toEqual(['11.7%', '11.6%', '0%']);
});

// Catches: "our fee, $40.40" in the copied words beside a bar of −$40.39, which is cut so that all bars add up to the result (#23177).
it('gives each amount the cents of its bar, also in an answer that was kept before', () => {
  // 1,020.00 by the trader's trades, 1,300 in the end: the bars share out 280.00, and each cut by itself they would come to 279.98.
  const steps = [
    { step: 'start', amount: '320.396' },
    { step: 'later', amount: '-0.0021' },
    { step: 'app_fee', amount: '-40.3939' },
  ] as const;
  const got = Object.assign(gotWith('1020'), { theyMade: $('0.02') });
  const told = says(got, market, [...steps]);
  const [cost, avoided] = [
    'Largest cost to you: our fee, $40.39.',
    'Largest loss avoided: their losses on positions opened before you started, $320.39.',
  ];
  expect(told).toEqual(expect.arrayContaining([cost, avoided]));
  const kept = { ...EXAMPLES.holder.answer!, began: '1020', left: '1300', steps: [...steps] };
  const before = [cost.replace('.39.', '.40.'), avoided.replace('.39.', '.38.'), 'The trader made 2%, or $20 on your money.'];
  expect(saysInCents({ ...kept, says: before })).toEqual([cost, avoided, before[2]]);
});

// Catches: "They themselves lost 62.6%, which is $626.39" copied beside 62.7% and $626.40, in an answer kept from before the sentences were reworded (#23811).
it('gives a kept answer in the older wording the amounts of the screen, and leaves its words', () => {
  const kept = {
    ...EXAMPLES.holder.answer!,
    money: '1000',
    trader: { made: '-0.626394', onYourMoney: '-626.394' },
    began: '373.606',
    left: '971.566',
    steps: [
      { step: 'not_followed' as const, amount: '-302.9757' },
      { step: 'limits' as const, amount: '900.9459' },
      { step: 'app_fee' as const, amount: '-0.0102' },
    ],
  };
  const others = [
    'Following them 10 seconds later with $1,000 for 90 days would have left you $971.56 after costs, and between $960.10 and $980.20 by the worst and the best price each of your orders can have got.',
    'The same money in Bitcoin, bought once and left alone, would have become $1,287.19.',
    'On the way you would have been down 12.4% from the highest point.',
  ];
  const lines = (percent: string, ...[lost, took, spared]: readonly string[]) => [
    ...others,
    `They themselves lost ${percent}, which is ${lost} on your money.`,
    `What took the most on the way to you: what they made with money and markets you can’t follow, ${took}.`,
    `What spared you the most: your own limits, ${spared}.`,
  ];
  const now = lines('62.7%', '$626.40', '$302.98', '$900.95');
  expect(saysInCents({ ...kept, says: lines('62.6%', '$626.39', '$302.97', '$900.94') })).toEqual(now);
  // Opened once more it stays as it is, and a gain was always cut as the screen cuts it.
  expect(saysInCents({ ...kept, says: now })).toEqual(now);
  const gain = 'They themselves made 16.1%, which is $161.88 on your money.';
  expect(saysInCents({ ...kept, trader: { made: '0.16188', onYourMoney: '161.882' }, says: [gain] })).toEqual([gain]);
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
