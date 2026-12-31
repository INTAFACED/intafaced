import { expect, it } from 'vitest';
import { abs, mul, SCALE, ZERO } from '@intafaced/ledger-client/money';
import { answer, BEARS_MOST } from './answer.js';
import { HOUR_MS as HOUR, ready, run } from './run.js';
import { ALL, type Bar, type Fill, type Tape, type Terms } from './types.js';
import { $, apart, STEPS_20, TERMS, world } from './world.testkit.js';

const MINUTE = 60_000;
const { fromMs: START, untilMs: END } = TERMS;
/** One order of theirs: when, on which side, how much, at which price. */
type Row = readonly [atMs: number, side: 'buy' | 'sell', size: string, price: string];
interface Made {
  readonly rows: readonly Row[];
  readonly bars?: Tape['bars'];
  readonly feeBps?: string;
  readonly gapBps?: string;
  /** What they have at the end. More than 10,000: some came, and nothing tells when. */
  readonly endsWith?: string;
}
/** Somebody with 10,000 dollars on one market whose price stands still between their trades. */
function trader({ rows, bars, feeBps = '0', gapBps = '0', endsWith = '10000' }: Made): Tape {
  let held = ZERO;
  const fills = rows.map(([atMs, side, size, price], n): Fill => {
    const before = held;
    held += side === 'buy' ? $(size) : -$(size);
    return { id: String(n), coin: 'AAA', side, price: $(price), size: $(size), before, fee: ZERO, atMs };
  });
  const flat: Bar[] = Array.from({ length: (END - START) / HOUR + 3 }, (_, n) => {
    const openMs = START + (n - 3) * HOUR;
    const price = fills.findLast(({ atMs }) => atMs < openMs + HOUR)?.price ?? $('100');
    return { openMs, open: price, high: price, low: price, close: price };
  });
  const worth = [
    { atMs: START - HOUR, worth: $('10000'), made: ZERO },
    { atMs: END, worth: $(endsWith), made: ZERO },
  ];
  return {
    fills,
    knownFromMs: null,
    open: [],
    openAtMs: END,
    // Holding cost them nothing, and that is known for every hour.
    funding: Array.from({ length: (END - START) / HOUR + 1 }, (_, n) => ({
      coin: 'AAA',
      size: SCALE,
      amount: ZERO,
      atMs: START + n * HOUR,
      hours: 1,
    })),
    rates: new Map(),
    worth,
    moves: [],
    purse: apart(worth),
    markets: new Map([
      ['AAA', { coin: 'AAA', lotDecimals: 6, exchangeFeeBps: $(feeBps), gapBps: $(gapBps), steps: STEPS_20, margin: 'shared' as const }],
    ]),
    gone: new Set(),
    bars: bars ?? new Map([['AAA', [{ barMs: HOUR, rows: flat }]]]),
  };
}
const NOTHING_ELSE: Terms = { ...TERMS, appFeeBps: ZERO, mostLoss: SCALE };
const ask = (tape: Tape, terms: Partial<Terms> = {}) => answer(tape, { ...NOTHING_ELSE, ...terms }, { delaysMs: [0], isWhole: true });
const near = (bps: bigint | null, by: number): void => expect(Number(bps) / Number(SCALE)).toBeCloseTo(by, 0);
const once = (price: string, size = '50'): Row[] => [
  [START + 2 * HOUR + 1, 'buy', size, '100'],
  [START + 9 * HOUR + 1, 'sell', size, price],
];

// Catches: a trader who seems to bear ten times as much lateness as they do, or half of it because only the way in was counted.
it('says how much worse each order may come in, as it is worked out by hand', async () => {
  // Half of their money, so $500: 5 bought at 100 and sold at 101. That is $5 on $1,005 traded, and 5 / 1,005 is 49.75 basis points.
  const plain = await ask(trader({ rows: once('101') }));
  expect(plain.atTheirs.least).toBeGreaterThanOrEqual($('1004.99'));
  // To a hundredth of a cent.
  expect(abs(plain.atTheirs.most - $('1005'))).toBeLessThan($('0.001'));
  near(plain.atTheirs.bearsBps, 49.75);
  // The other way round it is the same: sold at 100 and bought back at 99, $5 on $995, which is 50.25.
  const short: Row[] = [
    [START + 2 * HOUR + 1, 'sell', '50', '100'],
    [START + 9 * HOUR + 1, 'buy', '50', '99'],
  ];
  near((await ask(trader({ rows: short }))).atTheirs.bearsBps, 50.25);
  // A fee of 10 basis points on both ways is $1.005 less, and leaves 39.75. A gap of 10 as well leaves about 29.75.
  near((await ask(trader({ rows: once('101'), feeBps: '10' }))).atTheirs.bearsBps, 39.75);
  near((await ask(trader({ rows: once('101'), feeBps: '10', gapBps: '10' }))).atTheirs.bearsBps, 29.75);
  // Ten times there and back with the same gain in all: ten times the dollars, and a tenth of what each may lose.
  const often = Array.from({ length: 10 }, (_, n): Row[] => [
    [START + (2 + 2 * n) * HOUR + 1, 'buy', '50', '100'],
    [START + (3 + 2 * n) * HOUR + 1, 'sell', '50', '100.1'],
  ]).flat();
  near((await ask(trader({ rows: often }))).atTheirs.bearsBps, 5);
});

// Catches: a loss with a figure beside it that reads as if better prices would have saved it, and a figure without end.
it('tells no such figure for a loss, and none beyond a twentieth', async () => {
  for (const price of ['99', '100']) expect((await ask(trader({ rows: once(price) }))).atTheirs.bearsBps).toBeNull();
  expect((await ask(trader({ rows: once('200') }))).atTheirs.bearsBps).toBe(BEARS_MOST);
});

// Catches: "at least" that only looked at the largest and the smallest size there can have been. One in between can leave less than both of them.
it('counts the sizes in between as well where nobody knows how much money they had', async () => {
  // Their $120 gained a tenth, and only the largest part of it is worth the smallest order. Of the $170 that lost 3% the middle one is worth it too.
  const rows: Row[] = [
    [START + 2 * HOUR + 1, 'buy', '1.2', '100'],
    [START + 5 * HOUR + 1, 'sell', '1.2', '110'],
    [START + 9 * HOUR + 1, 'buy', '1.7', '100'],
    [START + 12 * HOUR + 1, 'sell', '1.7', '97'],
  ];
  const { atTheirs, between, guessed } = await ask(trader({ rows, endsWith: '20000' }));
  expect(guessed?.positions).toBe(2);
  // Two thirds of a tenth of $170 at a loss of 3%: 34 cents. The largest part gains 69 cents, and the smallest is never sent.
  for (const { least, most } of [atTheirs, between!]) {
    expect(abs(least - $('999.66'))).toBeLessThan($('0.001'));
    expect(abs(most - $('1000.69'))).toBeLessThan($('0.001'));
  }
  expect(atTheirs.bearsBps).toBeNull();
});

// Catches: a figure that comes from the shape of the search and not from the trader: checked by following them again with worse prices.
it('with a little less than that a gain is left, and with a little more none', async () => {
  let gains = 0;
  for (let seed = 1; seed <= 6; seed += 1) {
    const tape = world(seed, 40);
    const terms = { ...TERMS, delayMs: 0 };
    const { atTheirs } = await answer(tape, terms, { delaysMs: [0], isWhole: true });
    const left = (worseBps: bigint) => run(ready(tape), { ...terms, worseBps }, { counts: { ...ALL, price: 'bad' } }).left;
    expect(atTheirs.least).toBeLessThanOrEqual(left(ZERO));
    expect(atTheirs.most).toBeGreaterThanOrEqual(run(ready(tape), terms).left);
    if (atTheirs.bearsBps === null) {
      expect(atTheirs.least).toBeLessThanOrEqual(terms.money);
      continue;
    }
    gains += 1;
    expect(left(atTheirs.bearsBps)).toBeGreaterThanOrEqual(terms.money);
    if (atTheirs.bearsBps < BEARS_MOST) expect(left(atTheirs.bearsBps + 10n * SCALE)).toBeLessThan(terms.money + $('20'));
  }
  expect(gains).toBeGreaterThan(0);
}, 120_000);

const minutes = (moves: (minute: number) => string): Bar[] =>
  Array.from({ length: 24 * 60 }, (_, n) => {
    const [open, close] = [$('100'), $(moves(n))];
    const [low, high] = open < close ? [open, close] : [close, open];
    return { openMs: START + HOUR + n * MINUTE, open, close, high, low };
  });
const busy = (count: number): Row[] =>
  Array.from({ length: count }, (_, n): Row => [START + (62 + 2 * n) * MINUTE + 15_000, n % 2 === 0 ? 'buy' : 'sell', '50', '100']);

// Catches: a cost with the wrong sign, one that counts minutes in which nobody traded, and "ten seconds cost" for what is told of 45.
it('measures what a little later cost, by the ends of the minutes they traded in', async () => {
  // They buy at 100 and the minute ends at 100.10; they sell at 100 and it ends at 99.95. That is 10 and 5 basis points, 7.5 on average.
  const bars = new Map([['AAA', [{ barMs: MINUTE, rows: minutes((n) => (n % 4 === 2 ? '100.1' : n % 4 === 0 ? '99.95' : '500')) }]]]);
  const { later } = await ask(trader({ rows: busy(40), bars }));
  expect(later).toMatchObject({ orders: 40, seconds: 45, fromMs: START + 62 * MINUTE + 15_000 });
  near(later?.worseBps ?? null, 7.5);
  // The other way round whoever comes later is better off, and that is said as well.
  const kind = new Map([['AAA', [{ barMs: MINUTE, rows: minutes((n) => (n % 4 === 2 ? '99.9' : n % 4 === 0 ? '100.05' : '500')) }]]]);
  near((await ask(trader({ rows: busy(40), bars: kind }))).later?.worseBps ?? null, -7.5);
  // Too few of them, or only hours: then nothing is said.
  expect((await ask(trader({ rows: busy(18), bars }))).later).toBeNull();
  expect((await ask(trader({ rows: busy(40) }))).later).toBeNull();
});

it('the example by hand holds for whoever begins with other money', async () => {
  for (const money of ['100', '25000']) {
    const { atTheirs } = await ask(trader({ rows: once('101') }), { money: $(money) });
    near(atTheirs.bearsBps, 49.75);
    expect(abs(atTheirs.most - mul($(money), $('1.005')))).toBeLessThan($('0.01'));
  }
});
