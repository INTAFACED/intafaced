import { expect, it } from 'vitest';
import { mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { answer, untoldDays, type Answer } from './answer.js';
import { DAY_MS as DAY, HOUR_MS as HOUR, ready, run } from './run.js';
import type { Bar, Fill, Funding, Tape, Terms } from './types.js';
import { $, apart, dice, STEPS_20, TERMS } from './world.testkit.js';

const MINUTE = 60_000;
const { fromMs: START, untilMs: END } = TERMS;
const NOW: Terms = { ...TERMS, delayMs: 0, appFeeBps: ZERO };
type Side = Fill['side'];
interface Trade {
  readonly atMs: number;
  readonly side: Side;
  readonly size: string;
  readonly price: string;
  readonly before?: string;
  readonly coin?: string;
}
const fill = ({ atMs, side, size, price, before = side === 'buy' ? '0' : size, coin = 'AAA' }: Trade, n: number): Fill => ({
  id: String(n),
  coin,
  side,
  price: $(price),
  size: $(size),
  before: $(before),
  fee: ZERO,
  atMs,
});
/** Hours in which the price stands still at what `at` says, but for the hours that say something else themselves. */
const hours = (at: (hourMs: number) => string | Partial<Record<'open' | 'high' | 'low' | 'close', string>>, untilMs = END): Bar[] =>
  Array.from({ length: (untilMs - START) / HOUR + 3 }, (_, n) => {
    const openMs = START + (n - 3) * HOUR;
    const told = at(openMs);
    const { open = '100', close = open, high, low } = typeof told === 'string' ? { open: told } : told;
    const [first, last] = [$(open), $(close)];
    return {
      openMs,
      open: first,
      close: last,
      high: high ? $(high) : first > last ? first : last,
      low: low ? $(low) : first < last ? first : last,
    };
  });
interface World extends Partial<Omit<Tape, 'fills' | 'bars'>> {
  readonly trades: readonly Trade[];
  readonly rows?: readonly Bar[];
  readonly coins?: readonly string[];
  /** What they had before the time began. */
  readonly had?: string;
}
/** Twenty small trades in the first hour that bring and cost nothing, so that no answer here is only about luck. */
const MANY: readonly Trade[] = Array.from({ length: 40 }, (_, n) => ({
  coin: 'QQQ',
  atMs: START + (n + 1) * MINUTE,
  side: n % 2 === 0 ? 'buy' : 'sell',
  size: '2',
  price: '100',
}));
/** What the exchange counts for somebody who began with so much, made these trades and paid that for holding them. */
function counted(had: string, fills: readonly Fill[], rows: readonly Bar[], funding: readonly Funding[]): Tape['worth'] {
  const last = rows.at(-1)?.close ?? ZERO;
  const paid = funding.reduce((all, { amount }) => all + amount, ZERO);
  const made = fills.reduce((all, { side, size, price }) => all + mul(side === 'buy' ? size : -size, last - price), paid);
  return [
    { atMs: START - DAY, worth: $(had), made: ZERO },
    { atMs: END, worth: $(had) + made, made },
  ];
}
/** Somebody with 10,000 dollars, of whom everything is known. What holding costs is told for every hour, and it is nothing. */
function tape({ trades, rows = hours(() => '100'), coins = ['AAA'], had = '10000', ...more }: World): Tape {
  const free = coins.flatMap((coin) =>
    Array.from({ length: (END - START) / HOUR + 1 }, (_, n): Funding => ({
      coin,
      size: SCALE,
      amount: ZERO,
      atMs: START + n * HOUR,
      hours: 1,
    })),
  );
  const all = [...coins, 'QQQ'];
  const fills = [...MANY, ...trades].sort((a, b) => a.atMs - b.atMs).map(fill);
  const worth = more.worth ?? counted(had, fills, rows, more.funding ?? []);
  return {
    fills,
    knownFromMs: null,
    open: [],
    openAtMs: END,
    funding: free,
    worth,
    moves: [],
    purse: apart(worth, more.moves),
    rates: new Map(),
    markets: new Map(
      all.map((coin) => [coin, { coin, lotDecimals: 4, exchangeFeeBps: ZERO, gapBps: ZERO, steps: STEPS_20, margin: 'shared' }]),
    ),
    gone: new Set(),
    bars: new Map(all.map((coin) => [coin, [{ barMs: HOUR, rows: coin === 'QQQ' ? hours(() => '100') : rows }]])),
    ...more,
  };
}
const ask = (world: World, terms: Partial<Terms> = {}, isWhole = true): Promise<Answer> =>
  answer(tape(world), { ...NOW, ...terms }, { delaysMs: [], isWhole });
/** Bought at 100 and sold at 120, so the follower wins a fifth. */
const WON: readonly Trade[] = [
  { atMs: START + 2 * HOUR + 1, side: 'buy', size: '100', price: '100' },
  { atMs: END - 10 * HOUR + 1, side: 'sell', size: '100', price: '120' },
];

it('the world of these tests gives a sure gain, so that whatever takes it away is what a test says', async () => {
  expect(await ask({ trades: WON })).toMatchObject({ verdict: 'more', unsure: [], follower: { left: $('1200') } });
});

// Catches: somebody with three times their money in it, whom the exchange closed out at the low of an hour, and who is told that they won 14 percent.
it('whoever may have been closed out by force inside an hour is told no sure gain, and the least is nothing', async () => {
  const coins = ['AAA', 'BBB', 'CCC'];
  const crash = START + 5 * HOUR;
  const trades = [2, 10].flatMap((hour) =>
    coins.map((coin, n): Trade => ({
      coin,
      atMs: START + hour * HOUR + n,
      side: hour === 2 ? 'buy' : 'sell',
      size: '100',
      price: hour === 2 ? '100' : '105',
    })),
  );
  const fell = (low: string, close = '105') =>
    ask({ trades, coins, rows: hours((atMs) => (atMs < crash ? '100' : atMs > crash ? '105' : { low, close })) });
  const maybe = await fell('60');
  expect(maybe).toMatchObject({ verdict: 'unclear', unsure: ['forced'], between: { least: ZERO }, follower: { forcedAtMs: null } });
  expect(maybe.follower.forcedPerhapsAtMs).toBe(crash + HOUR);
  expect(maybe.follower.worstFallInside).toBe(SCALE);
  // The control: with half of that fall there was enough left all the time.
  expect(await fell('80')).toMatchObject({ verdict: 'more', unsure: [], follower: { forcedPerhapsAtMs: null } });
  // It was still there at the full hour, so nobody has to guess.
  const surely = await fell('60', '60');
  expect(surely).toMatchObject({
    verdict: 'less',
    unsure: ['forced'],
    between: { least: ZERO },
    follower: { forcedAtMs: crash + HOUR, stoppedAtMs: null },
  });
  // By the margin of 2.5 percent about 57 dollars stand behind the three when it begins, and nobody is left with more than that.
  expect(surely.follower.left).toBeGreaterThan($('50'));
  expect(surely.follower.left).toBeLessThan($('60'));
  expect(surely.between.most).toBeLessThan($('60'));
});

// Catches: a guess about something that is certain: with one position alone the low of an hour was surely reached.
it('with one position alone the low of a whole hour settles it', async () => {
  const crash = START + 5 * HOUR;
  const rows = (low: string) => hours((atMs) => (atMs === crash ? { low } : '100'));
  const terms = { mostLeverage: $('10'), mostPerMarket: $('10'), mostLoss: $('1') };
  const trades: Trade[] = [
    { atMs: START + 2 * HOUR + 1, side: 'buy', size: '1000', price: '100' },
    { atMs: END - HOUR + 1, side: 'sell', size: '1000', price: '120' },
  ];
  expect((await ask({ trades, rows: rows('91') }, terms)).follower.forcedAtMs).toBe(crash + HOUR);
  expect((await ask({ trades, rows: rows('94') }, terms)).follower).toMatchObject({ forcedAtMs: null, forcedPerhapsAtMs: null });
  // Bought in the middle of that hour: the low may have been before.
  const later = trades.map((trade, n) => (n === 0 ? { ...trade, atMs: crash + 30 * MINUTE } : trade));
  expect((await ask({ trades: later, rows: rows('91') }, terms)).follower).toMatchObject({
    forcedAtMs: null,
    forcedPerhapsAtMs: crash + HOUR,
  });
});

// Catches: a position of ten times their money in a market in which the exchange lets nobody hold more than three times.
it('nobody holds more in a market than the exchange lets them', () => {
  const most = (mostLeverage: string): Amount => {
    let size = ZERO;
    const market = { coin: 'AAA', lotDecimals: 4, exchangeFeeBps: ZERO, gapBps: ZERO, margin: 'shared' as const };
    const steps = [{ from: ZERO, mostLeverage: $(mostLeverage), keep: $('0.01'), less: ZERO }];
    const trades: Trade[] = [{ atMs: START + 2 * HOUR + 1, side: 'buy', size: '1000', price: '100' }];
    const world = tape({ trades, open: [{ coin: 'AAA', size: $('1000') }], markets: new Map([['AAA', { ...market, steps }]]) });
    run(
      ready(world),
      { ...NOW, mostLeverage: $('10'), mostPerMarket: $('10') },
      { tell: ({ after }) => (size = after > size ? after : size) },
    );
    return size;
  };
  expect([most('3'), most('20')]).toEqual([$('30'), $('100')]);
});

// Catches: a range out of hourly prices that the same path, told minute by minute, falls out of. Whoever buys what is just breaking out gets the worst of it.
it('what really happened by the minutes lies between the two ends that the hours tell', async () => {
  let outside = 0;
  for (let seed = 1; seed <= 8; seed += 1) {
    const roll = dice(seed * 7_919);
    const minutes: Bar[] = [];
    let price = $('1000');
    for (let atMs = START - 3 * HOUR; atMs < END; atMs += MINUTE) {
      // Quiet for the most part, and now and then a jump.
      const step = roll(200) === 0 ? 120 : 6;
      const close = (price * BigInt(10_000 - step + roll(2 * step + 1))) / 10_000n;
      minutes.push({ openMs: atMs, open: price, close, high: price > close ? price : close, low: price < close ? price : close });
      price = close;
    }
    const rows: Bar[] = [];
    for (let at = 0; at < minutes.length; at += 60) {
      const inside = minutes.slice(at, at + 60);
      const [first, last] = [inside[0]!, inside.at(-1)!];
      const by = (one: 'high' | 'low', isMore: boolean) => inside.map((bar) => bar[one]).reduce((a, b) => (a > b === isMore ? a : b));
      rows.push({ openMs: first.openMs, open: first.open, close: last.close, high: by('high', true), low: by('low', false) });
    }
    // They buy right before the largest jumps up and sell right before the largest ones down: the worst that can be copied.
    const fills: Fill[] = [];
    let held = ZERO;
    for (const { openMs, open, close } of minutes) {
      const jump = ((close - open) * 10_000n) / open;
      if (openMs < START || (held === ZERO ? jump < 60n : jump > -60n)) continue;
      const side = held === ZERO ? 'buy' : 'sell';
      fills.push({ id: String(fills.length), coin: 'AAA', side, price: open, size: $('8'), before: held, fee: ZERO, atMs: openMs });
      held = held === ZERO ? $('8') : ZERO;
    }
    const world = { ...tape({ trades: [], open: [{ coin: 'AAA', size: held }] }), fills };
    const terms = { ...NOW, delayMs: 30_000 };
    const by = (bars: Tape['bars'] extends ReadonlyMap<string, infer T> ? T : never) =>
      answer({ ...world, bars: new Map([['AAA', bars]]) }, terms, { delaysMs: [] });
    const coarse = await by([{ barMs: HOUR, rows }]);
    const fine = await by([
      { barMs: MINUTE, rows: minutes },
      { barMs: HOUR, rows },
    ]);
    expect(fine.follower.orders, `path ${seed}`).toBeGreaterThan(20);
    if (fine.follower.left < coarse.between.least || fine.follower.left > coarse.between.most) outside += 1;
    expect(fine.between.most - fine.between.least, 'the finer the prices, the closer the ends').toBeLessThan(
      coarse.between.most - coarse.between.least,
    );
  }
  expect(outside).toBe(0);
});

// Catches: "five minutes later" with a better worst than "five seconds later", because their order fell into the next hour and forgot this one's peak.
it('nobody ends better at worst by being later', async () => {
  const first = Math.ceil(START / (2 * HOUR)) * 2 * HOUR + 4 * HOUR;
  const trades = Array.from({ length: 24 }, (_, n): Trade => {
    const isIn = n % 2 === 0;
    return { atMs: first + (2 * n + 1) * HOUR - 60_000, side: isIn ? 'buy' : 'sell', size: '100', price: '100' };
  });
  // The hour of every trade reaches far, and the one after it doesn't.
  const rows = hours((atMs) => ((atMs / HOUR) % 2 === 0 ? { open: '100', high: '101', low: '99' } : '100'));
  const { delays, between } = await answer(tape({ trades, rows }), { ...NOW, delayMs: 10_000 }, { delaysMs: [0, 5_000, 30_000, 300_000] });
  const least = delays.map((one) => one.least);
  expect(least).toEqual([...least].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)));
  expect(least[0]).toBeGreaterThan(least[1]!);
  expect(least[1]).toBe(between.least);
});

// Catches: nothing said about holding costs, taken for nothing paid.
it('what holding cost is never taken for nothing where it is not known', async () => {
  const all = tape({ trades: WON }).funding ?? [];
  const without = (n: number) => ask({ trades: WON, funding: all.filter((_, at) => at < 100 || at >= 100 + n) });
  expect(await without(1)).toMatchObject({ verdict: 'unclear', unsure: ['funding'], cannot: null });
  // More than a tenth of 708 hours.
  expect(await without(80)).toMatchObject({ verdict: 'cannot', cannot: 'no_funding' });
  expect(await ask({ trades: WON, funding: null })).toMatchObject({ verdict: 'cannot', cannot: 'no_funding' });
});

// Catches: 99 percent of what they traded left out without a word, because the exchange has closed that market since.
it('a market the exchange has closed since is no market that nobody could have followed', async () => {
  const lost = (size: string): Trade[] => [
    { coin: 'GONE', atMs: START + 3 * HOUR, side: 'buy', size, price: '100' },
    { coin: 'GONE', atMs: START + 4 * HOUR, side: 'sell', size, price: '20' },
  ];
  const by = (size: string, gone: readonly string[]) =>
    ask({ trades: [...WON, ...lost(size)].sort((a, b) => a.atMs - b.atMs), gone: new Set(gone) });
  expect(await by('5', ['GONE'])).toMatchObject({ verdict: 'unclear', unsure: ['market_gone'], gone: { coins: 1, trades: 2 } });
  expect(await by('50', ['GONE'])).toMatchObject({ verdict: 'cannot', cannot: 'market_gone' });
  // One that can't be followed here couldn't have been followed then either. Still nobody knows what these trades were a part of.
  expect(await by('50', [])).toMatchObject({ verdict: 'unclear', unsure: ['left_out'], leftOut: { trades: 2 }, gone: { trades: 0 } });
  // Only there, or there but for a crumb that is too small to copy: that is an answer, and no missing one.
  const markets = new Map([...tape({ trades: [] }).markets].filter(([coin]) => coin === 'AAA'));
  const crumb = { coin: 'AAA', atMs: START + 5 * HOUR, side: 'buy', size: '0.01', price: '100' } as const;
  expect(await ask({ trades: lost('5'), markets })).toMatchObject({ verdict: 'cannot', cannot: 'not_here' });
  expect(await ask({ trades: [...lost('5'), crumb], markets })).toMatchObject({ verdict: 'cannot', cannot: 'not_here' });
  // One that the exchange has closed since is another reason than one that was never here.
  expect(await ask({ trades: lost('5'), markets, gone: new Set(['GONE']) })).not.toMatchObject({ cannot: 'not_here' });
  // The control: a twentieth of it is here, and with so little money no part of that can be copied. More money may change it.
  expect(await ask({ trades: [...lost('5'), { ...crumb, size: '5' }], markets }, { money: $('10') })).toMatchObject({
    cannot: 'too_few_followed',
  });
  // A fiftieth of their money is small enough.
  expect(await by('1', [])).toMatchObject({ verdict: 'more', unsure: [], leftOut: { trades: 2 } });
});

// Catches: a position that the trader closed long ago, held to the end because its last trade is missing, and a gain made of it.
it('notices when the last trade is missing, by what they hold now', async () => {
  const [bought] = WON;
  const still = (size: string, more: Partial<Trade> = {}) =>
    ask({
      trades: [{ ...bought!, ...more }],
      open: size === '0' ? [] : [{ coin: 'AAA', size: $(size) }],
      rows: hours((atMs) => (atMs > START + DAY ? '150' : '100')),
    });
  expect(await still('100')).toMatchObject({ verdict: 'more', unsure: [], holes: 0 });
  expect(await still('0')).toMatchObject({ verdict: 'cannot', cannot: 'missing_trades', holes: 1 });
  // Small beside what they had: what is known still says something, and never surely.
  expect(await still('99')).toMatchObject({ verdict: 'unclear', unsure: ['missing_trades'], holes: 1 });
});

// Catches: 25 days without any price, bridged by the last one there was.
it('says so when the prices end early', async () => {
  const until = (endMs: number) =>
    ask({
      trades: WON.slice(0, 1),
      open: [{ coin: 'AAA', size: $('100') }],
      rows: hours((atMs) => (atMs > START + DAY ? '150' : '100'), endMs),
    });
  expect(await until(END)).toMatchObject({ verdict: 'more', unsure: [] });
  // A quiet market has no bar for some hours, and its last price still stands.
  expect(await until(END - 2 * HOUR)).toMatchObject({ verdict: 'more', unsure: [] });
  expect(await until(END - DAY)).toMatchObject({
    verdict: 'unclear',
    unsure: ['no_price', 'prices_end'],
    follower: { closedUnpriced: 1 },
  });
  expect(await until(START + 5 * DAY)).toMatchObject({ verdict: 'cannot', cannot: 'no_prices' });
});

it('one of several accounts of the same person is told as such, and a loss stays a loss', async () => {
  expect(await ask({ trades: WON }, {}, false)).toMatchObject({ verdict: 'unclear', unsure: ['other_accounts'] });
  const lost = WON.map((trade, n) => (n === 1 ? { ...trade, price: '80' } : trade));
  expect(await ask({ trades: lost }, {}, false)).toMatchObject({ verdict: 'less', unsure: ['other_accounts'] });
});

/** What holding brought the follower, and the hours of which nobody knows. */
function told(world: Tape, terms: Partial<Terms> = {}): [Amount, number] {
  const { lines, fundingUnknown } = run(ready(world), { ...NOW, ...terms });
  return [lines.funding, fundingUnknown];
}

// Catches: somebody who was paid for a short and is charged for the long that the trader had before, because a whole day is told in one line.
it('a day told in one line is shared out by which side each of them was on', () => {
  const midnight = Math.ceil(START / DAY) * DAY + DAY;
  const line = (amount: string, hours: number, atMs = midnight): Funding => ({ coin: 'AAA', size: SCALE, amount: $(amount), atMs, hours });
  const each = Array.from({ length: 24 }, (_, n): Funding => ({
    coin: 'AAA',
    size: $(n < 20 ? '10' : '-10'),
    amount: $(n < 20 ? '-10' : '10'),
    atMs: midnight + n * HOUR,
    hours: 1,
  }));
  const turned: Trade[] = [
    { atMs: START - HOUR, side: 'buy', size: '10', price: '100' },
    { atMs: midnight + 19.5 * HOUR, side: 'sell', size: '20', price: '100', before: '10' },
    { atMs: midnight + 23.5 * HOUR, side: 'buy', size: '10', price: '100', before: '-10' },
  ];
  const paid = (trades: readonly Trade[], funding: readonly Funding[], had = '10000') => told(tape({ trades, funding, had }));
  // Two hundred of it are paid when they turn, and ten thousand are left: a tenth of theirs is one.
  expect(paid(turned, each, '10200')).toEqual([$('4'), 0]);
  // One line for a day on which the follower held for four hours of another side than most of the day: it says nothing about those four.
  expect(paid(turned, [line('-160', 24)])).toEqual([ZERO, 4]);
  // Whoever held the same part of it all the time paid the same part, however the size and the rate changed on the way.
  const own = turned.map((trade, n) => (n === 0 ? { ...trade, atMs: midnight - HOUR } : trade));
  expect(paid(own, each)).toEqual([$('-16'), 0]);
  // In one line nothing says that two hundred were gone when they turned. By an even day it is 133.33 of 10,000, and the second half comes out 0.0135
  // larger: four hours of it less than sixteen.
  expect(paid(own, [line('-160', 24)])).toEqual([$('-15.946'), 0]);

  // The last day ends at eight in the morning, and its line tells of eight hours and the one at midnight.
  const untilMs = Math.floor(END / DAY) * DAY - DAY + 8 * HOUR;
  const last = Array.from({ length: 30 }, (_, n) => START + n * HOUR).filter((atMs) => atMs < Math.floor(START / DAY) * DAY + DAY);
  expect(last.length).toBeGreaterThan(0);
  const held: Trade[] = [{ atMs: untilMs - 9.5 * HOUR, side: 'buy', size: '10', price: '100' }];
  const now = { coin: 'AAA', size: $('10') };
  const [paidThen, unknownThen] = told(
    tape({
      trades: held,
      open: [now],
      funding: [{ ...line('-1', 1, untilMs - 9 * HOUR), size: $('10') }, line('-90', 9, untilMs - 8 * HOUR)],
    }),
    { untilMs },
  );
  expect([paidThen, unknownThen]).toEqual([$('-9.1'), 0]);
});

// Catches: hours told as unknown, and with them every honest gain as unsure, though the exchange wrote down for everybody what they cost.
it('where the trader’s own payments don’t tell an hour, the exchange’s rate for everybody does, and only there', async () => {
  const midnight = Math.ceil(START / DAY) * DAY + DAY;
  const trades: Trade[] = [
    { atMs: START - HOUR, side: 'buy', size: '10', price: '100' },
    { atMs: midnight + 13.5 * HOUR, side: 'sell', size: '20', price: '100', before: '10' },
    { atMs: midnight + 23.5 * HOUR, side: 'buy', size: '10', price: '100', before: '-10' },
  ];
  const paidBy = (funding: readonly Funding[], rates: Tape['rates'] = new Map(), had = '10014') =>
    told(tape({ trades, funding, rates, had }));
  // A dollar an hour. Fourteen are paid when they turn, and ten thousand are left: a tenth of theirs is one.
  const line: Funding = { coin: 'AAA', size: SCALE, amount: $('-24'), atMs: midnight, hours: 24 };
  // A tenth of a percent an hour of the 100 dollars they are short, for the ten hours from 14 to 23 o'clock. A short gets it.
  const rates = (from: number, to: number, rate = '0.001') =>
    new Map([['AAA', new Map(Array.from({ length: to - from + 1 }, (_, n) => [midnight + (from + n) * HOUR, $(rate)]))]]);
  expect(paidBy([line])).toEqual([ZERO, 10]);
  expect(paidBy([line], rates(14, 23))).toEqual([$('1'), 0]);
  expect(paidBy([line], rates(14, 23, '-0.001'))).toEqual([$('-1'), 0]);
  // One hour without a rate, and the whole day stays unknown: half of it would look like all of it.
  expect(paidBy([line], rates(14, 22))).toEqual([ZERO, 10]);
  // What they really paid goes first: twice of it here for five of the ten hours.
  const own = Array.from({ length: 5 }, (_, n): Funding => ({
    coin: 'AAA',
    size: $('-10'),
    amount: $('2'),
    atMs: midnight + (14 + n) * HOUR + 40,
    hours: 1,
  }));
  expect(paidBy(own, rates(14, 23), '10000')).toEqual([$('1.5'), 0]);

  // Asked for are only the days on which somebody here needs it.
  const untold = async (funding: readonly Funding[], by: Tape['rates'] = new Map()) =>
    (await untoldDays(tape({ trades, funding, rates: by }), NOW, { delaysMs: [] })).filter(({ dayMs }) => dayMs === midnight);
  expect(await untold([line])).toEqual([{ coin: 'AAA', dayMs: midnight, hours: 10 }]);
  expect(await untold([line], rates(0, 23))).toEqual([]);
  const mine = trades.map((trade, n) => (n === 0 ? { ...trade, atMs: midnight - HOUR } : trade));
  const { lines, untold: none } = run(ready(tape({ trades: mine, funding: [line] })), NOW);
  // With one the whole day it were 2.4. Fourteen dollars were gone when they turned, so for the last ten hours, which bring something, it is 1.0014.
  expect([none, lines.funding]).toEqual([[], $('-2.3916')]);
});

// Catches: the one hour of a day told as midnight's, at which they held nothing, and the hour itself told as unknown.
it('a line for a day in which they held for one hour only is that hour’s, though it is dated at midnight', () => {
  const midnight = Math.ceil(START / DAY) * DAY + DAY;
  const trades: Trade[] = [
    { atMs: midnight + 14.5 * HOUR, side: 'buy', size: '10', price: '100' },
    { atMs: midnight + 15.5 * HOUR, side: 'sell', size: '10', price: '100' },
  ];
  const funding: Funding[] = [{ coin: 'AAA', size: $('10'), amount: $('-5'), atMs: midnight, hours: 1 }];
  expect(told(tape({ trades, funding, had: '10005' }))).toEqual([$('-0.5'), 0]);
  // Whoever held it at midnight paid at midnight.
  const early: Trade[] = [
    { atMs: midnight - 0.5 * HOUR, side: 'buy', size: '10', price: '100' },
    { atMs: midnight + 0.5 * HOUR, side: 'sell', size: '10', price: '100' },
  ];
  expect(told(tape({ trades: early, funding }))).toEqual([$('-0.5'), 0]);
});

// Catches: a trader who is out ten seconds before the full hour, and a payment that the follower still has to make told as unknown or as nothing.
it('whoever is a few seconds late pays one hour more, by the last payment that is known and never in their favour', () => {
  const hour = START + 5 * HOUR;
  const trades: Trade[] = [
    { atMs: START + 2 * HOUR + 1, side: 'buy', size: '10', price: '100' },
    { atMs: hour - 5_000, side: 'sell', size: '10', price: '100' },
  ];
  const funding = [3, 4].map((n): Funding => ({ coin: 'AAA', size: $('10'), amount: $('5'), atMs: START + n * HOUR, hours: 1 }));
  const by = (delayMs: number) => run(ready(tape({ trades, funding })), { ...NOW, delayMs });
  expect([by(1_000).lines.funding, by(1_000).fundingUnknown]).toEqual([$('1'), 0]);
  expect([by(10_000).lines.funding, by(10_000).fundingUnknown]).toEqual([$('0.5'), 0]);
});

// Catches: a trade that won told as one that lost, because the fee of the large position opened by the same order was charged to it.
it('on a turn each of the two positions carries its own part of the fee', () => {
  const market = { coin: 'AAA', lotDecimals: 4, exchangeFeeBps: $('4.5'), gapBps: ZERO, steps: STEPS_20, margin: 'shared' as const };
  const trades: Trade[] = [
    { atMs: START + 2 * HOUR, side: 'buy', size: '1', price: '100' },
    { atMs: START + 3 * HOUR, side: 'sell', size: '51', price: '101', before: '1' },
    { atMs: START + 4 * HOUR, side: 'buy', size: '50', price: '100.5', before: '-50' },
  ];
  const { closed, closedWithGain } = run(ready(tape({ trades, markets: new Map([['AAA', market]]) })), NOW);
  // The long won 0.10 and paid 0.009 for itself, and 0.23 went for the short that the same order opened. That one won 2.50.
  expect([closed, closedWithGain]).toEqual([2, 2]);
});

// Catches: a copy of ten times the trader's own part, because money came to them while the position was open.
it('what they add after money came is a part of all they have then', () => {
  const size = (moves: Tape['moves']) => {
    const got: Amount[] = [];
    const trades: Trade[] = [
      { atMs: START + 2 * HOUR, side: 'buy', size: '10', price: '100' },
      { atMs: START + 5 * HOUR, side: 'buy', size: '90', price: '100', before: '10' },
      { atMs: START + 6 * HOUR, side: 'buy', size: '100', price: '100', before: '100' },
      { atMs: START + 7 * HOUR, side: 'sell', size: '100', price: '100', before: '200' },
    ];
    const worth = [
      { atMs: START, worth: $('10000'), made: ZERO },
      { atMs: END, worth: $('100000'), made: ZERO },
    ];
    const world = tape({ trades, moves, worth, open: [{ coin: 'AAA', size: $('100') }] });
    run(
      ready(world),
      { ...NOW, mostLeverage: $('20'), mostPerMarket: $('20') },
      { tell: ({ coin, after }) => coin === 'AAA' && got.push(after) },
    );
    return got.slice(0, 4);
  };
  const came = [{ atMs: START + 4 * HOUR, worth: $('90000') }];
  // A tenth of their money, then what they add is a hundredth part of ten times as much, and what they sell is half of all of it.
  expect(size(came)).toEqual([$('1'), $('1.9'), $('2.9'), $('1.45')]);
  // The control: it came before all of them, so each is the same part.
  expect(size([{ atMs: START + HOUR, worth: $('90000') }])).toEqual([$('0.1'), $('1'), $('2'), $('1')]);
});
