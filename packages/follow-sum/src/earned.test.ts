import { expect, it } from 'vitest';
import { mul, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { answer, untoldDays } from './answer.js';
import { DAY_MS as DAY, HOUR_MS as HOUR } from './run.js';
import type { Bar, Fill, Funding, Purse, Tape, Terms, Worth } from './types.js';
import { $, apart, STEPS_20, TERMS } from './world.testkit.js';

/**
 * A gain has to be earned: it is said only where everything it rests on was established. Each test here takes one thing away from a trader of whom all
 * is known, and says beside it what is told once it is known again.
 */
const { fromMs: START, untilMs: END } = TERMS;
const NOW: Terms = { ...TERMS, delayMs: 0, appFeeBps: ZERO };
type At = readonly [hour: number, size: string, price: string, coin?: string];

/** The price at the full hour, and how far that hour went. */
type Hour = string | { readonly at: string; readonly low?: string; readonly high?: string };
const rowsOf = (at: (hour: number) => Hour | null): Bar[] =>
  Array.from({ length: (END - START) / HOUR + 3 }, (_, n) => n - 3).flatMap((hour) => {
    const told = at(hour);
    if (told === null) return [];
    const { at: is, low = is, high = is } = typeof told === 'string' ? { at: told } : told;
    return [{ openMs: START + hour * HOUR, open: $(is), close: $(is), low: $(low), high: $(high) }];
  });

/** Trades as (hour, how much more or less, price). Twenty small ones in another market bring nothing, so that no answer here is only about luck. */
function made(trades: readonly At[], more: Partial<Tape> & { readonly rows?: readonly Bar[]; readonly money?: string } = {}): Tape {
  const { rows = rowsOf(() => '100'), money = '10000', ...rest } = more;
  const held = new Map<string, Amount>();
  const many = Array.from({ length: 40 }, (_, n): At => [n / 60 + 0.02, n % 2 === 0 ? '2' : '-2', '100', 'QQQ']);
  const all = [...many, ...trades].sort((a, b) => a[0] - b[0]);
  const fills = all.map(([hour, by, price, coin = 'AAA'], n): Fill => {
    const [before, change] = [held.get(coin) ?? ZERO, $(by)];
    held.set(coin, before + change);
    const size = change < ZERO ? -change : change;
    return {
      id: String(n),
      coin,
      side: change < ZERO ? 'sell' : 'buy',
      price: $(price),
      size,
      before,
      fee: ZERO,
      atMs: START + hour * HOUR,
    };
  });
  const coins = [...new Set(all.map(([, , , coin = 'AAA']) => coin))];
  const nothing = coins.flatMap((coin) =>
    Array.from({ length: (END - START) / HOUR + 1 }, (_, n): Funding => ({
      coin,
      size: $('1'),
      amount: ZERO,
      atMs: START + n * HOUR,
      hours: 1,
    })),
  );
  const last = rows.at(-1)?.close ?? ZERO;
  const paid = (rest.funding ?? []).reduce((sum, { amount }) => sum + amount, ZERO);
  const brought = fills.reduce((sum, { side, size, price }) => sum + mul(side === 'buy' ? size : -size, last - price), paid);
  const worth = rest.worth ?? [
    { atMs: START - DAY, worth: $(money), made: ZERO },
    { atMs: END, worth: $(money) + brought, made: brought },
  ];
  return {
    fills,
    knownFromMs: null,
    open: [...held].flatMap(([coin, size]) => (size === ZERO ? [] : [{ coin, size }])),
    openAtMs: END,
    funding: nothing,
    rates: new Map(),
    worth,
    moves: [],
    purse: apart(worth, rest.moves),
    markets: new Map(
      coins.map((coin) => [coin, { coin, lotDecimals: 4, exchangeFeeBps: ZERO, gapBps: ZERO, steps: STEPS_20, margin: 'shared' }]),
    ),
    gone: new Set(),
    bars: new Map(coins.map((coin) => [coin, [{ barMs: HOUR, rows: coin === 'QQQ' ? rowsOf(() => '100') : rows }]])),
    ...rest,
  };
}
const ask = (tape: Tape, terms: Partial<Terms> = {}, delaysMs: readonly number[] = []) =>
  answer(tape, { ...NOW, ...terms }, { delaysMs, isWhole: true });

// Catches: a position that has only its own money behind it, closed by force at the low of an hour, told as a gain of a fifth.
it('where a position has only its own money behind it, it can end alone, and no gain is told', async () => {
  const rows = rowsOf((hour) => (hour < 5 ? '100' : hour === 5 ? { at: '100', low: '75', high: '120' } : '120'));
  const tape = made(
    [
      [2, '100', '100'],
      [10, '-100', '120'],
    ],
    { rows },
  );
  const steps = [{ from: ZERO, mostLeverage: $('3'), keep: $('0.16666667'), less: ZERO }];
  const as = (margin: 'own' | 'shared') =>
    ask({ ...tape, markets: new Map([...tape.markets].map(([coin, one]) => [coin, { ...one, steps, margin }])) });
  const alone = await as('own');
  expect(alone).toMatchObject({ verdict: 'unclear', unsure: ['forced', 'own_margin'] });
  // A third of its worth stood behind it, and that is lost.
  expect(alone.between.least).toBeLessThan($('667'));
  expect(alone.between.least).toBeGreaterThan($('600'));
  expect(alone.between.most).toBe($('1200'));
  expect(await as('shared')).toMatchObject({ verdict: 'more', unsure: [], between: { least: $('1200') } });
});

/** Every hour of the time costs or brings what `at` says, for the trader's whole position. */
const hourly = (at: (hour: number) => string): Funding[] =>
  Array.from({ length: (END - START) / HOUR + 1 }, (_, n) => ({
    coin: 'AAA',
    size: $('1'),
    amount: $(at(n)),
    atMs: START + n * HOUR,
    hours: 1,
  }));

// Catches: thirty dollars paid that are told as a hundred earned, because one line tells of a day of which the follower saw only the end.
it('a day told in one line says nothing to whoever was in it for a part of the day', async () => {
  // Ten since before the time, which nobody copies who comes later, turned round for the last six hours of the first day.
  const trades: readonly At[] = [
    [-2, '10', '100'],
    [17.5, '-20', '100'],
    [24.01, '10', '100'],
  ];
  const cost = (hour: number) => (hour < 18 ? '-10' : hour < 24 ? '-5' : '0');
  const byHour = hourly(cost).map((row, n) => ({ ...row, size: n < 18 ? $('10') : $('-10') }));
  const day: Funding = { coin: 'AAA', size: $('-10'), amount: $('-210'), atMs: START, hours: 24 };
  const byDay = [day, ...byHour.slice(24)];
  const known = await ask(made(trades, { funding: byHour, money: '10180' }));
  expect(known).toMatchObject({ verdict: 'less', unsure: [], follower: { lines: { funding: $('-3') } } });
  const tape = made(trades, { funding: byDay, money: '10180' });
  const untold = await ask(tape);
  expect(untold).toMatchObject({ verdict: 'cannot', cannot: 'no_funding' });
  expect(untold.between.least).toBeLessThan($('997'));
  // The exchange's rate of each hour tells it, and which ones are missing is known before anything is asked for.
  expect(await untoldDays(tape, NOW, { delaysMs: [] })).toMatchObject([{ coin: 'AAA', dayMs: START }]);
  const rates = new Map([['AAA', new Map(Array.from({ length: 24 }, (_, n) => [START + n * HOUR, n < 18 ? $('0.01') : $('-0.005')]))]]);
  expect(await ask({ ...tape, rates })).toMatchObject({ verdict: 'less', unsure: [], follower: { lines: { funding: $('-3') } } });
});

// Catches: a doubt about what holding cost that stays although the exchange tells it, because nobody asked for the day on which one way of following ended.
it('every day of which an answer needs the public rate is named, also where a position can have ended alone', async () => {
  const rows = rowsOf((hour) => (hour === 29 ? { at: '100', low: '75' } : '100'));
  const steps = [{ from: ZERO, mostLeverage: $('3'), keep: $('0.16666667'), less: ZERO }];
  const funding = [0, 1, 2].map((day): Funding => ({ coin: 'AAA', size: $('100'), amount: $('-24'), atMs: START + day * DAY, hours: 24 }));
  const world = made(
    [
      [0, '100', '100'],
      [72, '-100', '100'],
    ],
    { rows, funding: [...funding, ...hourly(() => '0').slice(72)] },
  );
  const markets = new Map([...world.markets].map(([coin, one]) => [coin, { ...one, steps, margin: 'own' as const }]));
  const tape = { ...world, markets };
  const days = await untoldDays(tape, NOW, { delaysMs: [] });
  expect(days.map(({ dayMs }) => dayMs)).toContain(START + DAY);
  expect((await ask(tape)).unsure).toContain('funding');
  const rates = new Map([
    ['AAA', new Map(days.flatMap(({ dayMs }) => Array.from({ length: 24 }, (_, n) => [dayMs + n * HOUR, $('0.0001')] as const)))],
  ]);
  expect((await ask({ ...tape, rates })).unsure).toEqual(['forced', 'own_margin']);
});

// Catches: half of a payment, worked out with a price that was two hours old when it had doubled.
it('a payment by the public rate is worked out at the price of that hour, or it is not told', async () => {
  const trades: readonly At[] = [
    [2, '100', '100'],
    [6.5, '-100', '101.5'],
  ];
  const funding = hourly(() => '0').filter((_, n) => n !== 6);
  const by = (isQuiet: boolean) =>
    ask(
      made(trades, {
        funding,
        rates: new Map([['AAA', new Map([[START + 6 * HOUR, $('0.01')]])]]),
        rows: rowsOf((hour) => (hour === 5 ? (isQuiet ? null : '200') : hour < 5 ? '100' : '200')),
      }),
    );
  const quiet = await by(true);
  expect(quiet).toMatchObject({ verdict: 'cannot', cannot: 'no_funding' });
  expect(quiet.between.least).toBeLessThan($('995'));
  expect(await by(false)).toMatchObject({ verdict: 'less', follower: { lines: { funding: $('-20') } } });
});

// Catches: the days after somebody took out what they had won, dropped because the record made their money less than nothing.
it('money taken out between two points of the record never makes a trade disappear', async () => {
  const trades: readonly At[] = [
    [25, '1000', '100'],
    [27, '-1000', '120'],
    [49, '100', '100'],
    [53, '-100', '20'],
  ];
  const rows = rowsOf((hour) => (hour >= 26 && hour < 48 ? '120' : hour >= 52 ? '20' : '100'));
  const moves = [{ atMs: START + 29 * HOUR, worth: $('-20000') }];
  const worth: Worth[] = [
    { atMs: START, worth: $('10000'), made: ZERO },
    { atMs: START + 7 * DAY, worth: $('2000'), made: $('12000') },
    { atMs: END, worth: $('2000'), made: $('12000') },
  ];
  const wide = { mostPerMarket: $('10'), mostLeverage: $('10') };
  const got = await ask(made(trades, { rows, moves, worth }), wide);
  // Won a fifth on ten times their money, then lost four fifths of what was there.
  expect(got).toMatchObject({ verdict: 'less', unsure: [], follower: { left: $('600') } });
  // Where the list says nothing of the money that left, there are two amounts, and none of them is nothing.
  const silent = await ask(made(trades, { rows, moves: [], worth }), wide);
  expect(silent.unsure).toContain('their_money');
  expect(silent.verdict).not.toBe('more');
});

/** Ten times the money behind their futures, down an eighth inside an hour and up a tenth at the end. */
const BOLD: readonly At[] = [
  [2, '1000', '100'],
  [10, '-1000', '110'],
];
const DIP = rowsOf((hour) => (hour < 5 ? '100' : hour === 5 ? { at: '100', low: '88', high: '110' } : '110'));
const WIDE = { mostPerMarket: $('10'), mostLeverage: $('10') };
const record = (worth: string, won = '10000'): Worth[] => [
  { atMs: START - DAY, worth: $(worth), made: ZERO },
  { atMs: END, worth: $(worth) + $(won), made: $(won) },
];

// Catches: somebody who holds nine tenths of their money in something else, copied as if all of it stood behind their futures.
it('is sized by the money behind their futures, and tells both ends where the rest of the account may belong to it', async () => {
  const purse: Purse = { kept: 'apart', dollars: null, futures: record('10000'), moves: [] };
  const beside = await ask(made(BOLD, { rows: DIP, worth: record('100000'), purse }), WIDE);
  expect(beside.verdict).toBe('unclear');
  expect(beside.unsure).toEqual(expect.arrayContaining(['forced', 'their_money']));
  // By the futures alone the exchange closes everything at the dip. By all they have it is a tenth of that size, and a gain of a tenth.
  expect(beside.between.least).toBeLessThan($('500'));
  expect(beside.between.most).toBeGreaterThanOrEqual($('1100'));
  // The control: with all of it behind their futures there is one amount, and it holds.
  const all = await ask(made(BOLD, { rows: DIP, worth: record('100000') }), WIDE);
  expect(all).toMatchObject({ unsure: ['few_trades'], between: { least: $('1100') }, follower: { left: $('1100') } });
});

// Catches: an account that keeps all its dollars together, sized by the little that is set aside for what is open.
it('where all dollars are kept together, what the exchange sets aside is not what stands behind them', async () => {
  const trades: readonly At[] = [
    [2, '100', '100'],
    [700, '-100', '120'],
  ];
  const rows = rowsOf((hour) => (hour < 400 ? '100' : '120'));
  // What is set aside comes and goes with what is open, without anything that was moved.
  const futures: Worth[] = [
    { atMs: START - DAY, worth: ZERO, made: ZERO },
    { atMs: START + DAY, worth: $('500'), made: ZERO },
    { atMs: START + 20 * DAY, worth: $('600'), made: $('2000') },
    { atMs: END, worth: ZERO, made: $('2000') },
  ];
  const worth = [
    { atMs: START - DAY, worth: $('10000'), made: ZERO },
    ...futures.slice(1).map((one) => ({ ...one, worth: $('10000') + one.made })),
  ];
  const by = (purse: Partial<Purse>) =>
    ask(made(trades, { rows, worth, purse: { kept: 'together', dollars: $('12000'), futures, moves: [], ...purse } }));
  expect(await by({})).toMatchObject({ verdict: 'more', unsure: [], follower: { left: $('1200') } });
  // Nobody says how it is kept: then it may be either.
  const unknown = await by({ kept: null });
  expect(unknown.unsure).toContain('their_money');
  expect(unknown.verdict).toBe('unclear');
});

// Catches: a wipe-out left out without weight, because somebody who trades a lot has it all in a tenth of what they traded.
it('what is missing is measured by the money they had, and by nothing they traded', async () => {
  const busy = Array.from({ length: 25 }, (_, n): readonly At[] => [
    [n * 4 + 1, '182', '100'],
    [n * 4 + 2, '-182', '100.4'],
  ]).flat();
  const rows = rowsOf(() => ({ at: '100.2', low: '100', high: '100.4' }));
  const lost = (size: string): readonly At[] => [
    [120, size, '100', 'GONE'],
    [121, `-${size}`, '10', 'GONE'],
  ];
  const by = (size: string) => {
    const tape = made([...busy, ...lost(size)], { rows });
    const markets = new Map([...tape.markets].filter(([coin]) => coin !== 'GONE'));
    return ask({ ...tape, markets, gone: new Set(['GONE']) });
  };
  expect(await by('900')).toMatchObject({ verdict: 'cannot', cannot: 'market_gone' });
  expect((await by('5')).unsure).toContain('market_gone');
});

// Catches: a loss told as certain where the hours nobody knows of can have brought more than it.
it('what an unknown hour cost can have gone either way', async () => {
  const trades: readonly At[] = [
    [1, '-100', '100'],
    [101, '100', '101'],
  ];
  const paid = hourly((hour) => (hour >= 2 && hour < 11 ? '50' : '0')).map((row) => ({ ...row, size: $('-100') }));
  const rows = rowsOf((hour) => (hour < 100 ? '100' : '101'));
  const tape = made(trades, { rows, funding: paid });
  expect(await ask(tape)).toMatchObject({ verdict: 'more', unsure: [] });
  const nine = paid.filter((_, hour) => hour < 2 || hour >= 11);
  const untold = await ask({ ...tape, funding: nine });
  expect(untold.verdict).toBe('unclear');
  expect(untold.unsure).toContain('funding');
  expect(untold.between.least).toBeLessThan($('990'));
  expect(untold.between.most).toBeGreaterThan($('1035'));
});

// Catches: "thirty seconds later" with a better worst than "ten seconds later": a worse price made an order too small to be sent, and it was a losing one.
it('at worst counts every moment up to a delay, so a longer one never ends better', async () => {
  const rows = rowsOf((hour) => (hour < 5 ? '100' : hour === 5 ? { at: '98', low: '98', high: '100' } : '150'));
  const sold = (seconds: number) =>
    made(
      [
        [5 - seconds / 3600, '-1', '100'],
        [8, '1', '150'],
      ],
      { rows },
    );
  const least = async (seconds: number) =>
    (await ask(sold(seconds), { delayMs: 10_000 }, [0, 5_000, 10_000, 30_000, 300_000])).delays.map((one) => one.least);
  // Ten seconds later it is still sent and loses five dollars. Thirty seconds later it isn't.
  expect(await least(20)).toEqual(['995', '995', '995', '995', '995'].map($));
  expect(await least(1200)).toEqual(['995', '995', '995', '995', '995'].map($));
});

// Catches: a loss limit that is looked at once an hour, and a lower end that knows only the hour in which it was reached.
it('where the loss limit ends it, both ends count what one more hour can have done', async () => {
  const by = (next: string, best = '49') =>
    ask(
      made(
        [
          [2, '100', '100'],
          [40, '-100', '40'],
        ],
        { rows: rowsOf((hour) => (hour < 5 ? '100' : hour === 5 ? '49' : hour === 6 ? { at: '49', low: next, high: best } : '40')) },
      ),
    );
  // At 49 the limit of a half is reached. Somebody who held a hair less would still have been in it at the next look.
  expect(await by('49')).toMatchObject({ verdict: 'less', between: { least: $('490'), most: $('500') }, follower: { left: $('490') } });
  expect(await by('45')).toMatchObject({ verdict: 'less', between: { least: $('450'), most: $('500') }, follower: { left: $('490') } });
  expect(await by('45', '51')).toMatchObject({
    verdict: 'less',
    between: { least: $('450'), most: $('510') },
    follower: { left: $('490') },
  });
});
