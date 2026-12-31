import { expect, it } from 'vitest';
import type { Amount } from '@intafaced/ledger-client/money';
import { answer, madeOf } from './answer.js';
import { HOUR_MS as HOUR, DAY_MS as DAY, ready, run } from './run.js';
import { Counted } from './their-money.js';
import type { Bar, Fill, Move, Order, Tape, Terms, Worth } from './types.js';
import { $, apart, STEPS_20, TERMS } from './world.testkit.js';

const { fromMs: START, untilMs: END } = TERMS;
const NOW: Terms = { ...TERMS, delayMs: 0 };
const point = (atMs: number, worth: string, made = '0'): Worth => ({ atMs, worth: $(worth), made: $(made) });
const fill = (atMs: number, side: 'buy' | 'sell', size: string, price: string): Fill => ({
  id: String(atMs),
  coin: 'AAA',
  side,
  price: $(price),
  size: $(size),
  before: side === 'buy' ? 0n : $(size),
  fee: 0n,
  atMs,
});
interface Made {
  readonly fills: readonly Fill[];
  readonly price?: string;
  readonly low?: string;
  readonly lotDecimals?: number;
  readonly worth?: readonly Worth[];
  readonly moves?: readonly Move[];
}
/** One market whose price stands still, but for what each bar says it fell to on the way. */
const tape = ({
  fills,
  price = '100',
  low = price,
  lotDecimals = 3,
  worth = [point(START, '2000'), point(END, '2000')],
  moves = [],
}: Made): Tape => ({
  fills,
  knownFromMs: null,
  open: [],
  openAtMs: END,
  funding: [],
  worth,
  moves,
  purse: apart(worth, moves),
  markets: new Map([['AAA', { coin: 'AAA', lotDecimals, exchangeFeeBps: $('4.5'), gapBps: 0n, steps: STEPS_20, margin: 'shared' }]]),
  rates: new Map(),
  gone: new Set(),
  bars: new Map([
    [
      'AAA',
      [
        {
          barMs: HOUR,
          rows: Array.from({ length: (END - START) / HOUR + 1 }, (_, n): Bar => {
            const [flat, deep] = [$(price), $(low)];
            return { openMs: START + (n - 1) * HOUR, open: flat, high: flat, low: deep, close: flat };
          }),
        },
      ],
    ],
  ]),
});
const orders = (made: Made, terms = NOW, theirs: 'most' | 'least' = 'most'): Order[] => {
  const all: Order[] = [];
  run(ready(tape(made)), terms, { tell: (order) => all.push(order), theirs });
  return all;
};
const between = (value: Amount, least: string, most: string) => {
  expect(value).toBeGreaterThanOrEqual($(least));
  expect(value).toBeLessThanOrEqual($(most));
};

// Catches: a tenth of the money lost and won back inside an hour, told as a fall of one percent.
it('a fall counts whenever it happened, and not only when it was still there at the full hour', () => {
  const lossThenWin = (gapMs: number) => [
    fill(START + 60_000, 'buy', '8', '100'),
    fill(START + 120_000, 'sell', '8', '75'),
    fill(START + gapMs + 300_000, 'buy', '8', '75'),
    fill(START + gapMs + 360_000, 'sell', '8', '100'),
  ];
  const [same, next] = [0, HOUR].map((gapMs) => run(ready(tape({ fills: lossThenWin(gapMs) })), NOW));
  between(same!.worstFall, '0.1', '0.102');
  expect(same!.worstFall).toBe(next!.worstFall);
  expect(same!.left).toBe(next!.left);
});

// Catches: a price that fell by 40 percent within an hour and came back, of which the answer says nothing.
it('tells how deep it was inside the bars while something was open, and only then', () => {
  const held = [fill(START + 60_000, 'buy', '8', '100'), fill(START + 5 * HOUR, 'sell', '8', '100')];
  const { worstFall, worstFallInside } = run(ready(tape({ fills: held, low: '60' })), NOW);
  between(worstFall, '0', '0.002');
  // 400 dollars of 1,000 are in it, and they lose 40 of 100.
  between(worstFallInside, '0.16', '0.162');
  const before = run(ready(tape({ fills: [fill(END - 10 * HOUR, 'buy', '8', '100')], low: '100' })), NOW);
  expect(before.worstFallInside).toBe(before.worstFall);
});

// Catches: money that came days later making an earlier copy a quarter of what it would have been.
it('money that came later does not shrink what was copied before it, however few points the record has', () => {
  const fills = [fill(START + 60_000, 'buy', '4', '100'), fill(START + 600_000, 'sell', '4', '100')];
  const later = [point(START, '2000'), point(START + 5 * DAY, '8000'), point(END, '8000')];
  const moves = [{ atMs: START + 4 * DAY, worth: $('6000') }];
  const size = (made: Partial<Made>, theirs?: 'most' | 'least') => orders({ fills, ...made }, NOW, theirs)[0]?.size;
  expect(size({})).toBe($('2'));
  expect(size({ worth: later, moves })).toBe($('2'));
  // It came before the trade: then the copy is the smaller one.
  expect(size({ worth: later, moves: [{ atMs: START + 30_000, worth: $('6000') }] })).toBe($('0.5'));
  // Nobody says when: both are possible, and the answer has to say so.
  expect([size({ worth: later }), size({ worth: later }, 'least')]).toEqual([$('0.5'), $('2')]);
});

it('says how many copies rest on a guess, and what the other size would have left', async () => {
  const fills = [fill(START + 60_000, 'buy', '4', '100'), fill(START + 600_000, 'sell', '4', '130')];
  const later = [point(START, '2000'), point(START + 5 * DAY, '8000'), point(END, '8000')];
  const told = await answer(tape({ fills, worth: later }), NOW, { delaysMs: [] });
  expect(told.guessed?.positions).toBe(1);
  // Told first is the copy by the least money that can have stood behind their trade, and beside it the one by the most. The two ends hold both.
  const by = (theirs: 'most' | 'least') => run(ready(tape({ fills, worth: later })), NOW, { theirs }).left;
  expect([told.follower.left, told.guessed!.otherLeft]).toEqual([by('least'), by('most')]);
  expect([told.between.least <= by('most'), told.between.most >= by('least')]).toEqual([true, true]);
  expect(by('least')).toBeGreaterThan(by('most'));
  expect(told.unsure).toContain('their_money');
  const known = await answer(tape({ fills, worth: later, moves: [{ atMs: START + 4 * DAY, worth: $('6000') }] }), NOW, { delaysMs: [] });
  expect(known.guessed).toBeNull();
  expect(known.follower.left).toBe(by('least'));
});

// Catches: "$481 to $55,313" on the page of a real trader, where only a guess about their money makes the second figure.
it('an end that more than doubles the money by one guess alone is no answer', async () => {
  const fills = [fill(START + 60_000, 'buy', '60', '100'), fill(START + 600_000, 'sell', '60', '200')];
  // They win 6,000, and 6,000 more came from somewhere.
  const later = [point(START, '2000'), point(START + 5 * DAY, '14000', '6000'), point(END, '14000', '6000')];
  const wide = { ...NOW, mostPerMarket: $('10'), mostLeverage: $('10') };
  const told = await answer(tape({ fills, worth: later }), wide, { delaysMs: [] });
  expect(told.follower.left).toBeGreaterThan($('2') * 1_000n);
  expect([told.verdict, told.cannot]).toEqual(['cannot', 'no_worth']);
  // The control: once somebody knows which money it was, the same gain is told however large it is.
  const known = await answer(tape({ fills, worth: later, moves: [{ atMs: START + 4 * DAY, worth: $('6000') }] }), wide, { delaysMs: [] });
  expect(known.follower.left).toBe(told.follower.left);
  expect([known.cannot, known.guessed]).toEqual([null, null]);
});

// Catches: "$474 to $371,444" on the page of a real trader. Neither size alone made that figure: stops that were perhaps not met made it larger still.
it('nobody can say either where a guess about their money and a stop that was perhaps met make the range together', async () => {
  // All of their 2,000 and the price four times as high: with nothing borrowed a copy of all of it makes 4,000 of 1,000. Or it was a small part of 62,000.
  const fills = [fill(START + 60_000, 'buy', '20', '100'), fill(START + 600_000, 'sell', '20', '400')];
  const later = [point(START, '2000'), point(START + 5 * DAY, '68000', '6000'), point(END, '68000', '6000')];
  const wide = { ...NOW, mostPerMarket: $('1'), mostLeverage: $('1'), stop: $('0.1') };
  const told = await answer(tape({ fills, worth: later, low: '70' }), wide, { delaysMs: [] });
  expect([told.verdict, told.cannot]).toEqual(['cannot', 'no_worth']);
  // The control: with the same range and their money known it is told, both ends of it.
  const moves = [{ atMs: START + 4 * DAY, worth: $('60000') }];
  const known = await answer(tape({ fills, worth: later, low: '70', moves }), wide, { delaysMs: [] });
  expect([known.verdict, known.cannot, known.guessed]).toEqual(['unclear', null, null]);
  expect([known.between.least < $('1000'), known.between.most]).toEqual([true, told.between.most]);
});

// Catches: "ten seconds later: $820" between "five seconds later: $1,040" and "thirty seconds later: $1,030", because only one of them knew of the guess.
it('the least of every delay and of every beginning counts both sizes, as the answer itself does', async () => {
  const fills = [fill(START + 60_000, 'buy', '4', '100'), fill(START + 600_000, 'sell', '4', '70')];
  const later = [point(START, '2000'), point(START + 5 * DAY, '8000'), point(END, '8000')];
  const { guessed, between, delays, starts } = await answer(tape({ fills, worth: later }), NOW, { delaysMs: [NOW.delayMs] });
  expect(guessed?.positions).toBe(1);
  expect([delays[0]?.least, starts[0]?.least]).toEqual([between.least, between.least]);
});

// Catches: an amount that is said to be enough while the whole lots of the market let nothing through.
it('says an amount is enough only when nine of ten trades are really copied with it', async () => {
  const twenty = Array.from({ length: 20 }, (_, n) => [
    fill(START + n * HOUR + 60_000, 'buy', '3', '20'),
    fill(START + n * HOUR + 120_000, 'sell', '3', '20'),
  ]).flat();
  for (const lotDecimals of [3, 1, 0]) {
    const made = { fills: twenty, price: '20', lotDecimals };
    const { enough } = await answer(tape(made), NOW, { delaysMs: [] });
    expect(enough, `lots of 10^-${lotDecimals}`).not.toBeNull();
    expect(orders(made, { ...NOW, money: enough! }).filter(({ side }) => side === 'buy').length).toBeGreaterThanOrEqual(18);
  }
  // A limit stops every one of them, whatever the amount.
  const none = await answer(tape({ fills: twenty, price: '20' }), { ...NOW, mostPerMarket: $('0.000001') }, { delaysMs: [] });
  expect(none.enough).toBeNull();
});

// Catches: a gain after the end, or from before the beginning, told as theirs in this time.
it('nothing after the end counts toward what they made, and of the days before the beginning only the time itself', () => {
  const steady = [point(START, '1000'), point(END - HOUR, '1000')];
  const after = point(END + HOUR / 2, '1200', '200');
  expect(madeOf({ worth: [...steady, after], moves: [] }, START, END)).toBe(0n);
  // 100 made evenly over ten days of which one belongs to it.
  const long = [point(START - 9 * DAY, '1000'), point(START + DAY, '1100', '100'), point(END, '1100', '100')];
  between(madeOf({ worth: long, moves: [] }, START, END)!, '0.0091', '0.0092');
  // A record that ends weeks before says nothing.
  expect(madeOf({ worth: [point(START, '1000'), point(START + DAY, '1100', '100')], moves: [] }, START, END)).toBeNull();
});

it('knows how much they had between two points of the record', () => {
  const worth = [point(0, '1000'), point(10 * DAY, '3100', '100'), point(20 * DAY, '3100', '100')];
  const money = new Counted(worth, [
    { atMs: 5 * DAY, worth: $('2000') },
    { atMs: 21 * DAY, worth: $('-3000') },
  ]);
  const one = (text: string) => ({ least: $(text), most: $(text), sure: true });
  expect([0, 4, 5, 20, 21].map((day) => money.at(day * DAY))).toEqual(['1000', '1040', '3050', '3100', '100'].map(one));
  expect(new Counted(worth, []).at(5 * DAY)).toEqual({ least: $('1050'), most: $('3050'), sure: false });
});

// Catches: 13,799,996 percent (a real trader, 30 Dec 2026), out of a gain divided by the cents that stayed behind between two points of the record.
it('somebody who takes everything out between their trades made what they made on the money that was there', () => {
  const worth = [point(START, '0.14', '0'), point(START + 7 * DAY, '0.11', '293'), point(END, '50000', '293')];
  const moves = [
    { atMs: START + 2 * DAY, worth: $('64065') },
    { atMs: START + 3 * DAY, worth: $('-64358') },
  ];
  between(madeOf({ worth, moves }, START, END)!, '0.0045', '0.0046');
  // Without the two lines nobody knows, and nothing is said.
  expect(madeOf({ worth, moves: [] }, START, END)).toBeNull();
  expect(madeOf({ worth: [worth[0]!, point(START + 7 * DAY, '0.11', '-293'), worth[2]!], moves: [] }, START, END)).toBeNull();
});

// Catches: a copy as large as the limits allow, because the trader's position was divided by the cents the record says they had.
it('a position nobody can hold with so little is not copied by guess, and the answer says so', async () => {
  const fills = [fill(START + 60_000, 'buy', '40', '100'), fill(START + 600_000, 'sell', '40', '130')];
  const made = { fills, worth: [point(START, '0.14'), point(END, '0.14')] };
  expect(orders(made)).toEqual([]);
  expect(orders(made, NOW, 'least')).toHaveLength(2);
  const told = await answer(tape({ ...made, fills: [...fills, fill(END - DAY, 'buy', '0.0001', '100')] }), NOW, { delaysMs: [] });
  expect(told.unsure).toContain('their_money');
  expect(told.guessed?.positions).toBeGreaterThan(0);
  // By the most money nothing is copied at all, and all of it is still there.
  expect(told.guessed!.otherLeft).toBe(NOW.money);
});
