// @vitest-environment node
import { expect, test } from 'vitest';
import { factsOf } from './facts';
import { judge, NONE } from './judge';
import { hoursOf } from './rows';
import { Exchange, KINDS, MOST, NOW, adviceIn, attack, edge, followed, storm, type Close, type Held, type Stop } from './storm.testkit';
import { HOUR } from './sums';

/** On a busy computer. Alone it takes a few seconds. */
const LONG = 60_000;

test.each(KINDS)('random accounts, %s: nobody is closed by force after a yes, or before the ring', { timeout: LONG }, (kind) => {
  const { go, edge: least, bare, rung, advised, forced, silent, wrong } = storm(kind, 90, 11);
  expect({ forced, silent, wrong }).toEqual({ forced: [], silent: [], wrong: [] });
  expect(Math.min(go, least, bare, rung, advised), 'enough of each to mean something').toBeGreaterThan(5);
});

const market = (more: Partial<Held>): Held => ({
  id: 'xyz:GOLD',
  size: -68_513,
  mark: 2.14,
  entry: 2.86,
  leverage: 8,
  shared: true,
  own: 0,
  funding: 0,
  book: Array.from({ length: 20 }, (_, i) => [2.1402 + i * 0.0004, 9_000]),
  ...more,
});
const stop = (at: number, part: number, more: Partial<Stop> = {}): Stop => ({
  id: 'xyz:GOLD',
  at,
  size: 68_513 * part,
  whole: false,
  worst: at * 1.1,
  type: 'market',
  time: at,
  target: null,
  ...more,
});
/** The least money that still gets a yes, and whether prices can reach a forced close with it. */
function least(stops: Stop[]): { yes: Exchange; hit: ReturnType<typeof attack> } {
  const x = new Exchange('person');
  x.held = [market({})];
  x.stops = stops;
  const yes = edge(x, (y) => y.ask().is === 'go')!;
  return { yes, hit: attack(yes, 600) };
}

test.each([
  ['goes with a smaller target', { target: { at: 1.96, size: 7_990 } }],
  ['may only sell at its own price', { type: 'limit' }],
  ['is of a kind we don’t know', { type: 'trailing' }],
  ['is of a kind we don’t know, and allows more than ten percent', { type: 'trailing', worst: 2.247 * 1.3 }],
] satisfies [string, Partial<Stop>][])('a stop that %s can still fire first, at a bad price', (_, more) => {
  const sure = [stop(2.195, 0.909), stop(2.268, 0.14)];
  const { yes, hit } = least([...sure, stop(2.247, 0.292, more)]);
  expect(yes.equity('xyz')).toBeGreaterThan(least(sure).yes.equity('xyz'));
  expect(hit).toBeNull();
});

test('two stops far apart: the nearer one can fill badly before the price reaches the other', () => {
  const { yes, hit } = least([stop(2.17, 0.5), stop(2.5, 0.5)]);
  expect(yes.equity('xyz')).toBeGreaterThan(0.5 * 68_513 * (2.17 * MOST + 2.5 - 2.14));
  expect(hit).toBeNull();
});

const btc = (more: Partial<Held> = {}): Held =>
  market({ id: 'BTC', size: 1, mark: 50_000, entry: 50_000, leverage: 25, book: [[(more.mark ?? 50_000) * 0.99998, 200]], ...more });

test('a ring comes before a forced close that a waiting order for a coin brings nearer', () => {
  const x = new Exchange('one for all');
  x.held = [btc()];
  x.cash = { USDC: 10_000 };
  x.buys = [{ id: '@107', size: 8_000, price: 1 }];
  const { offer } = judge(x.facts(), NONE, { ears: true });
  expect(x.ask(offer!).is).toBe('ring');
  expect(attack(x, 60, offer)).toBeNull();
});

test('an order for coins that would take the money behind a position is no reason to go, with a ring or without', () => {
  const x = new Exchange('one for all');
  x.held = [btc({ mark: 100_000, entry: 100_000, leverage: 40 })];
  x.stops = [stop(95_000, 0, { id: 'BTC', whole: true, worst: 85_500 })];
  x.cash = { USDC: 20_000 };
  expect(x.ask().is).toBe('go');
  for (const size of [17_000, 19_000]) {
    x.buys = [{ id: '@107', size, price: 1 }];
    const { answer, offer } = judge(x.facts(), NONE, { ears: true });
    expect([answer.is, offer]).toEqual(['not yet', null]);
    expect(answer.why[0]!.words).toMatch(/I count your waiting order for a coin as paid/);
    expect(answer.why[0]!.todo).toMatch(/Or cancel that order/);
  }
});

const TARGET: Close = { id: 'BTC', kind: 'target', at: 110_000, size: 1, worst: 99_000 };
test.each([
  ['a target far above the price', TARGET, 'go'],
  ['a target that allows a very bad price', { ...TARGET, at: 100_100, worst: 80_000 }, 'not yet'],
  ['a target the price has passed', { ...TARGET, at: 95_000, worst: 85_500 }, 'not yet'],
  ['a stop right at the price', { ...TARGET, kind: 'stop', at: 100_000, worst: 80_000 }, 'not yet'],
  ['a limit far below the price', { ...TARGET, kind: 'limit', worst: 80_000 }, 'not yet'],
  ['a sale that may open a short as well', { ...TARGET, kind: 'stop', at: 100_000, worst: 80_000, opens: true }, 'not yet'],
] satisfies [string, Close, string][])('next to a stop that holds, %s can fill first', (_, close, is) => {
  const x = new Exchange('person');
  x.held = [btc({ mark: 100_000, entry: 100_000, leverage: 10 })];
  x.stops = [stop(99_000, 0, { id: 'BTC', whole: true, worst: 89_100 })];
  x.cash = { '': 13_000 };
  expect(x.ask().is).toBe('go');
  x.closes = [close];
  const { answer, offer } = judge(x.facts(), NONE, { ears: true });
  expect(answer.is).toBe(is);
  if (is === 'go') expect(attack(x, 200)).toBeNull();
  // Only an order that rings may be left to a ring, and no ring comes before this one.
  else expect(offer?.marks ?? {}).toEqual({});
});

test('of 61 stops the nearest can fill before a ring that lies beyond it', () => {
  const x = new Exchange('person');
  x.held = [btc({ mark: 100_000, entry: 100_000, leverage: 20 })];
  const far = Array.from({ length: 60 }, (_, i) => stop(94_000 - i, 0, { id: 'BTC', size: 0.002, worst: (94_000 - i) * 0.9 }));
  x.stops = [stop(99_000, 0, { id: 'BTC', size: 0.5, worst: 89_100 }), ...far];
  let rings = 0;
  for (const cash of [5_500, 6_500, 7_500, 9_000, 12_000]) {
    x.cash = { '': cash };
    const { offer } = judge(x.facts(), NONE, { ears: true });
    if (offer === null) continue;
    rings += 1;
    expect(attack(x, 40, offer)).toBeNull();
  }
  expect(rings).toBeGreaterThan(0);
});

test('where a ring stands beside stops, there is still room beyond it when they fill at their worst', () => {
  const x = new Exchange('person');
  const ether = btc({ id: 'ETH', size: 40, mark: 2_500, entry: 2_500 });
  x.held = [btc({ mark: 100_000, entry: 100_000, leverage: 40 }), ether];
  x.stops = [stop(2_450, 0, { id: 'ETH', whole: true, worst: 2_205 })];
  x.hours = 0;
  let rings = 0;
  for (let cash = 14_000; cash < 22_000; cash += 50) {
    x.cash = { '': cash };
    const marks = judge(x.facts(), NONE, { ears: true }).offer?.marks ?? {};
    if (marks['BTC'] === undefined || marks['ETH'] !== undefined) continue;
    rings += 1;
    // Ether falls ten percent past its stop and has not filled yet, and Bitcoin goes on while the phone rings.
    const y = x.copy();
    y.held[0]!.mark = (Number(marks['BTC'].price) / 1e18) * 0.996;
    y.held[1]!.mark = 2_205;
    expect(y.forced(), String(cash)).toEqual([]);
  }
  expect(rings).toBeGreaterThan(20);
});

test('no ring at a price that comes in the next minute', () => {
  const x = new Exchange('person');
  // The large one is nearly closed by force. The small one can lose little and still goes with it.
  x.held = [btc(), btc({ id: 'ETH', size: 0.01 })];
  x.stops = [stop(40_000, 0, { id: 'ETH', whole: true, worst: 36_000 })];
  x.cash = { '': 1_500 };
  const { answer, would } = judge(x.facts(), NONE, { ears: true });
  expect([answer.is, would]).toEqual(['not yet', {}]);
});

test('no ring where a stop for a part can fill so badly that the rest is closed at once', () => {
  const x = new Exchange('person');
  x.held = [market({ id: 'xyz:NVDA', size: 100, mark: 100, entry: 100, leverage: 20, book: [[99.99, 9_000]] })];
  x.stops = [stop(99.9, 0, { id: 'xyz:NVDA', size: 50, worst: 89.91 })];
  x.cash = { xyz: 540 };
  const { answer, offer } = judge(x.facts(), NONE, { ears: true });
  expect(offer).toBeNull();
  expect(answer.why[0]!.words).toMatch(/covers 50% .* My ring could come after its forced close/);
});

test.each([
  ['stays when it is farther than a leap past the new one', 80, false],
  ['goes when it could fill first, at a worse price', 96, true],
])('a stop set the way it says gets the yes, and the old one %s', (_, at, cancel) => {
  const x = new Exchange('person');
  x.held = [market({ size: 100, mark: 100, entry: 100, leverage: 20, book: [[99.99, 9_000]] })];
  x.stops = [stop(at, 0, { size: 100, worst: at * 0.9 })];
  x.cash = { xyz: cancel ? 1_350 : 1_700 };
  const [why] = x.ask().why;
  expect(why).toMatchObject({ what: 'late stop' });
  expect(why!.todo!.includes('cancel the old one')).toBe(cancel);
  if (cancel) x.stops = [];
  x.stops.push(stop(Number(why!.price), 0, { size: 100, worst: Number(why!.price) * 0.9 }));
  expect(x.ask().is).toBe('go');
});

test('a coin of the same name on another list, a full list of orders and a very large position are named in the advice', () => {
  const x = new Exchange('person');
  const gold = { mark: 100, entry: 100, book: [[100, 9_000]] } satisfies Partial<Held>;
  x.held = [btc(), market({ ...gold, size: 1 }), market({ ...gold, id: 'cash:GOLD', size: -1 })];
  x.cash = { '': 10_000, xyz: 50, cash: 1_000 };
  const said = (): (string | null)[] => x.ask().why.map(({ todo }) => todo);
  expect(said()).toEqual([
    'On your BTC long, set a stop loss for the whole position at 47,500.',
    'On your GOLD (cash) short, set a stop loss for the whole position at 105.',
    'On your GOLD (xyz) long, set a stop loss for the whole position at 95.',
  ]);
  x.held = [btc({ size: 700, book: [[49_999, 9_000]] })];
  x.cash = { '': 10_000_000 };
  x.buys = Array.from({ length: 1_000 }, () => ({ id: '@107', size: 1, price: 1 }));
  expect(said()).toEqual([
    'With 1,000 orders waiting the exchange takes no new stop, so cancel some. Then on your BTC long, set a stop loss for the whole position at 47,500, split into 2 orders.',
  ]);
});

test('no price for a stop where the book or the margin can’t be judged', () => {
  const x = new Exchange('person');
  x.held = [btc({ book: [[49_999, 0.1]] })];
  x.cash = { '': 6_000 };
  const { why, doubts } = x.ask();
  expect(why[0]).toMatchObject({ price: null, todo: expect.stringMatching(/I can’t say at which price/) });
  expect(doubts[0]!.words).toMatch(/more than the market would take/);
  // The bids begin far below the price.
  x.held = [btc({ book: [[43_700, 200]] })];
  expect(x.ask().doubts[0]!.words).toMatch(/more than the market would take/);
  // Nearly all of it could be sold near the price, and the last tenth only far below.
  x.held = [btc({ book: [[49_900, 0.9], [45_600, 200]] })]; // prettier-ignore
  expect(x.ask().doubts[0]!.words).toMatch(/more than the market would take/);
});

test('no price for a stop while the kind of margin is unknown', () => {
  const x = new Exchange('person');
  x.held = [btc()];
  x.cash = { '': 6_000 };
  const { account, ...rest } = x.reading();
  const terms = { ...account.terms, marginMode: null };
  const facts = factsOf({ ...rest, account: { ...account, terms }, until: NOW + 8 * HOUR, known: new Set() });
  expect(judge(facts, NONE, { ears: true }).answer.why[0]).toMatchObject({ price: null });
});

test('the funding of an hour that has just ended is still taken off, because the money was read before', () => {
  const x = new Exchange('person');
  x.held = [btc({ funding: 0.005 })];
  x.cash = { '': 20_000 };
  const hours = (now: number, readAt: number): number => {
    const reading = x.reading(now);
    return hoursOf(factsOf({ ...reading, account: { ...reading.account, atMs: readAt }, until: NOW + 8 * HOUR, known: new Set() }));
  };
  const full = Math.ceil(NOW / HOUR) * HOUR;
  expect([hours(full - 500, full - 1_500), hours(full + 500, full - 1_000), hours(full + 90_000, full + 89_000)]).toEqual([8, 8, 7]);
});

test('advice still holds when a waiting order for a coin is filled first', () => {
  const x = new Exchange('one for all');
  x.held = [btc()];
  x.cash = { USDC: 11_000 };
  x.buys = [{ id: '@107', size: 3_000, price: 1 }];
  const [why] = x.ask().why;
  const more = Number(/add about ([\d,]+)/i.exec(why!.todo!)?.[1]?.replaceAll(',', '') ?? 0);
  const at = Number(why!.price);
  x.stops = [stop(at, 0, { id: 'BTC', whole: true, worst: at * 0.9 })];
  x.cash = { USDC: 11_000 - 3_000 * 1.0107 + more };
  x.buys = [];
  expect(x.ask().is).toBe('go');
});

test('a short that gets its stop and its money as it says gets the yes, with funding for a whole day', () => {
  const x = new Exchange('person');
  x.hours = 24;
  x.held = [btc({ id: 'xyz:NVDA', size: -100_000, mark: 100.015, entry: 100.015, shared: false, own: 350_000, funding: -0.002 })];
  x.held[0]!.book = [[100.02, 9_000_000]];
  x.stops = [stop(103, 0, { id: 'xyz:NVDA', size: 50_000, worst: 113.3 })];
  const [why] = x.ask().why;
  const more = Number(/add about ([\d,]+) USDC to its own margin/i.exec(why!.todo!)?.[1]?.replaceAll(',', ''));
  const at = Number(why!.price);
  expect(at).toBeLessThanOrEqual(100.015 * 1.05);
  if (why!.todo!.includes('cancel the old')) x.stops = [];
  x.stops.push(stop(at, 0, { id: 'xyz:NVDA', whole: true, worst: at * 1.1 }));
  x.held[0]!.own += more;
  expect(x.ask().why).toEqual([]);
});

test('where the forced close comes before any stop could, the money is asked for first', () => {
  const x = new Exchange('person');
  x.held = [btc({ mark: 100_000, entry: 100_000, leverage: 40 })];
  x.cash = { '': 1_640 };
  expect(x.ask().why[0]!.todo).toMatch(/^First add about [\d,]+ USDC, or make it smaller\. Then on your BTC long, set a stop loss/);
});

test('a hundred stops: taken together they never look safer than one by one', () => {
  const many = Array.from({ length: 100 }, (_, i) => stop(2.16 + i * 0.003, 0.01));
  const { yes, hit } = least(many);
  expect(yes.equity('xyz')).toBeGreaterThan(0);
  expect(hit).toBeNull();
});

test('an account with 900 stops is judged quickly', () => {
  const x = new Exchange('person');
  x.held = [btc()];
  x.cash = { '': 12_000 };
  x.stops = Array.from({ length: 900 }, (_, i) => stop(49_500 - i, 0, { id: 'BTC', size: 0.0012, worst: (49_500 - i) * 0.9 }));
  const facts = x.facts();
  judge(facts, NONE, { ears: true });
  const before = performance.now();
  expect(judge(facts, NONE, { ears: true }).answer.is).toBe('go');
  // It takes a twentieth of a second. It was seconds once.
  expect(performance.now() - before).toBeLessThan(1_000);
});

test('dollars that were withdrawn a moment ago don’t pay for a waiting order', () => {
  const x = new Exchange('one for all');
  x.hours = 0;
  x.held = [btc({ mark: 100_000, entry: 100_000, leverage: 40 })];
  x.stops = [stop(55_000, 0, { id: 'BTC', whole: true, worst: 49_500 })];
  x.cash = { USDC: 170_000 };
  x.buys = [{ id: 'PURR/USDC', size: 60_000, price: 1 }];
  expect(x.ask().is).toBe('go');
  // The exchange shows no forced close with 105,000 either, so nothing but a new reading can say that they are gone.
  x.dollarsAt = NOW - 3 * 60_000;
  expect(x.ask().is).toBe('not yet');
});

test('a short that a stop covers only in part pays its funding up to the ring', () => {
  const x = new Exchange('person');
  x.hours = 24;
  x.held = [btc({ id: 'ETH', size: -100, mark: 100, entry: 100, leverage: 20, funding: -0.002, book: [[100.01, 50_000]] })];
  x.stops = [stop(101, 0, { id: 'ETH', size: 0.1, worst: 111.1 })];
  x.cash = { '': 3_638.75 };
  const agreed = { marks: { ETH: { price: 120n * 10n ** 18n, up: true, half: false } }, orders: [] };
  expect(x.ask(agreed).is).toBe('not yet');
});

test('funding is counted on the price of other exchanges where that is higher', () => {
  const x = new Exchange('person');
  x.hours = 24;
  x.held = [btc({ size: 100, mark: 100, entry: 100, leverage: 20, funding: 0.002, index: 105, book: [[99.99, 100_000]] })];
  x.stops = [stop(95, 0, { id: 'BTC', whole: true, worst: 85.5 })];
  const yes = edge(x, (y) => y.ask().is === 'go')!;
  yes.cash['']! -= 100 * 105 * 1.05 * (24 * 0.005 + 0.0035);
  yes.held[0]!.mark = 85.5;
  expect(yes.forced()).toEqual([]);
});

test('a stop and the money it names are enough when the exchange rounds the last price of that stop', () => {
  const x = new Exchange('person');
  x.hours = 4;
  const gold = { size: -183.06, mark: 3_371.51, entry: 3_458.09, leverage: 9, shared: false, own: 29_528.66, funding: 0.002 };
  x.held = [market({ ...gold, book: [[3_372, 100_000]] })];
  const [why] = x.ask().why;
  x.stops = [stop(Number(why!.price), 0, { whole: true, worst: 3_798.5 })];
  expect(Number(why!.price) * 1.1).toBeLessThan(3_798.5);
  x.held[0]!.own += Number(/add about ([\d,]+)/i.exec(why!.todo!)![1]!.replaceAll(',', ''));
  expect(x.ask().is).toBe('go');
});

test('cancelling a waiting order is only named where the stops hold together without it', () => {
  const x = new Exchange('one for all');
  x.hours = 0;
  x.held = [
    btc({ mark: 100_000, entry: 100_000, leverage: 40 }),
    btc({ id: 'ETH', size: 25, mark: 2_000, entry: 2_000, book: [[1_999.9, 50_000]] }),
  ];
  x.stops = [stop(95_000, 0, { id: 'BTC', whole: true, worst: 85_500 }), stop(1_900, 0, { id: 'ETH', whole: true, worst: 1_710 })];
  x.cash = { USDC: 20_000 };
  x.buys = [{ id: 'PURR/USDC', size: 6_000, price: 1 }];
  expect(x.ask().why[0]!.todo).not.toMatch(/cancel/);
  x.cash = { USDC: 26_000 };
  expect(x.ask().why[0]!.todo).toMatch(/Or cancel that order/);
  x.buys = [];
  expect(x.ask().is).toBe('go');
});

/** Deep enough for all of it, right at the price. */
const deep = (mark: number): Held['book'] => [[mark, 1e12]];
const coin = (id: string, size: number, mark: number, more: Partial<Held> = {}): Held =>
  market({ id, size, mark, entry: mark, leverage: 5, book: deep(mark), ...more });

// Catches: 16 stops asked of an account that keeps most of its money when every coin it holds goes to zero, and the opposite, a yes for
// a short, whose price has no end. The random accounts nearly all have stops, so none of them showed it.
test('longs that can fall to zero without a forced close need no stop, and a short always does', () => {
  const x = new Exchange('vault');
  x.held = [coin('BTC', 1, 50_000), coin('ETH', 20, 2_500), coin('DOGE', 400_000, 0.25)];
  x.cash = { '': 210_000 };
  const { is, why, line, rows, covered } = x.ask();
  expect({ is, why, covered }).toEqual({ is: 'go', why: [], covered: 0 });
  expect(line).toMatch(/^None of your 3 positions can be closed by force.* you can still lose all/);
  expect(rows.map(({ forced, missing }) => [forced, missing])).toEqual(Array(3).fill([null, null]));
  expect(attack(x, 60)).toBeNull();
  // A little less than what they are worth, and all of them together can bring it down.
  x.cash = { '': 199_000 };
  expect(x.ask().why).toHaveLength(3);
  expect(attack(x, 60)).not.toBeNull();

  x.cash = { '': 5_000_000 };
  x.held[1]!.size = -20;
  const [short, ...more] = x.ask().why;
  expect([short, more]).toMatchObject([{ what: 'no stop', market: 'ETH', price: '2625' }, []]);
  const y = followed(x, x.ask());
  expect(y.ask()).toMatchObject({
    is: 'go',
    covered: 1,
    line: expect.stringMatching(/^1 of 3 positions has a stop in time\. The other 2/),
  });
  expect(attack(y, 60)).toBeNull();
  // The stops of the longs come back as soon as their fall and the short's stop are too much together.
  x.cash = { '': 152_000 };
  expect(x.ask().why).toHaveLength(3);
});

// Catches: "I can't tell" over a market that takes too little for a stop nobody needs, and a yes while the margin itself can't be read.
test('what only says something about a stop is no doubt where none is needed, and what says something about the money is', () => {
  const x = new Exchange('person');
  x.held = [coin('BTC', 1, 50_000, { book: [[49_999, 0.1]] })];
  x.cash = { '': 60_000 };
  x.full = ['BTC'];
  expect(x.ask()).toMatchObject({ is: 'go', doubts: [] });
  const { account, ...rest } = x.reading();
  const facts = factsOf({
    ...rest,
    account: { ...account, terms: { ...account.terms, marginMode: 'portfolio' } },
    until: NOW + 8 * HOUR,
    known: new Set(),
  });
  expect(judge(facts, NONE, { ears: true }).answer).toMatchObject({ is: 'not yet', why: [{ what: 'no stop' }] });
  // A waiting order can still open something.
  x.closes = [{ id: 'BTC', kind: 'limit', at: 60_000, size: 2, worst: 60_000, opens: true }];
  expect(x.ask()).toMatchObject({ is: 'not yet', why: [{ what: 'opens' }] });
});

// Catches: a yes for longs that rests on dollars withdrawn a moment ago.
test('dollars that all positions share count for a fall to zero only while they are fresh', () => {
  const x = new Exchange('one for all');
  x.held = [coin('BTC', 1, 50_000), coin('ETH', 20, 2_500)];
  x.cash = { USDC: 130_000 };
  expect(x.ask().is).toBe('go');
  // Each alone can fall to zero with half of that. So the exchange would show no forced close either after the rest was withdrawn.
  x.dollarsAt = NOW - 3 * 60_000;
  expect(x.ask().why).toHaveLength(2);
});

// Catches: "split it into 3 orders" without a price, for a position the book can't take and for its neighbours on the same money.
test('a position the market can’t take gets a size, a price and the size of each order, and all of it together leads to a yes', () => {
  const x = new Exchange('vault');
  const book: Held['book'] = Array.from({ length: 20 }, (_, i) => [7.72 - i * 0.01, 20_800]);
  x.held = [coin('DOGE', 558_746, 7.72, { book, leverage: 10 }), coin('ARB', -5_000_000, 0.77, { leverage: 10 })];
  x.cash = { '': 1_900_000 };
  const answer = x.ask();
  const [thin, other] = ['DOGE', 'ARB'].map((id) => answer.why.find(({ market }) => market === id)!);
  expect(thin!.todo).toMatch(
    /^First make your DOGE long smaller, to 374,000 DOGE at the most, .* at 7\.334, split into 2 orders of 187,000 DOGE\./,
  );
  expect(other).toMatchObject({ price: '0.8085', each: '1666667', todo: expect.stringMatching(/ at 0\.8085, split into 3 orders\.$/) });
  expect(answer.doubts).toMatchObject([{ id: 'thin:DOGE', todo: 'Make it smaller: 374,000 DOGE at the most.' }]);
  const y = followed(x, answer);
  // As the exchange takes them: each stop in as many orders as it says.
  y.stops = y.stops.flatMap((s) => {
    const parts = s.id === 'DOGE' ? 2 : 3;
    return Array.from({ length: parts }, () => ({ ...s, whole: false, size: s.id === 'DOGE' ? 187_000 : 1_666_667 }));
  });
  expect(y.ask()).toMatchObject({ is: 'go', why: [], doubts: [] });
  expect(attack(y, 60)).toBeNull();
  // A short is bought back above today's price, and the fee is paid on that. What it says to add covers it, to the dollar.
  const short = new Exchange('vault');
  short.hours = 0;
  short.held = [coin('cash:GOLD', -558_746, 7.72, { book: book.map(([, size], i) => [7.72 + i * 0.01, size]), leverage: 10 })];
  short.stops = [{ id: 'cash:GOLD', at: 7.9, size: 0, whole: true, worst: 7.9 * 1.1, time: 1, type: 'market', target: null }];
  short.cash = { cash: 400_000 };
  const said = short.ask();
  expect(said.why.map(({ todo }) => todo)).toEqual([expect.stringMatching(/^Add about [\d,]+ USDT, or make it smaller\.$/)]);
  expect(said.doubts).toMatchObject([{ id: 'thin:cash:GOLD', todo: 'Make it smaller: 374,000 GOLD at the most.' }]);
  expect(followed(short, said).ask()).toMatchObject({ is: 'go', why: [], doubts: [] });
});

// Catches: "set a stop loss for the whole position" with no price and no reason why there is none.
test('no advice to set a stop comes without its price, whatever keeps the page from naming one', () => {
  const x = new Exchange('person');
  x.held = [btc({ book: [[43_700, 200]] }), btc({ id: 'ETH', size: 1, mark: 2_500, entry: 2_500 })];
  x.cash = { '': 6_000 };
  const said = (ask = x.ask()): (string | null)[] => ask.why.map(({ todo }) => todo);
  expect(said()).toEqual([
    'Close your BTC long, or stay with it. The market takes too little of it, so I can’t say at which price a stop on your BTC long fills.',
    'I can’t say at which price a stop on your ETH long holds while you hold BTC. Close that first, or stay with it.',
  ]);
  const { book, ...reading } = x.reading();
  const facts = factsOf({ ...reading, book: (id) => (id === 'ETH' ? null : book(id)), until: NOW + 8 * HOUR, known: new Set() });
  for (const todo of said(judge(facts, NONE, { ears: true }).answer)) expect(todo).toMatch(/until I’ve read the order book of ETH\.$/);
  expect(adviceIn(x.ask())).toEqual([]);
});

// Catches: "split it into smaller stops" that doesn't say into how many, or how large each is.
test('one stop that is more than the exchange sells at once names how many it takes, and how large each is', () => {
  const x = new Exchange('person');
  x.held = [btc({ size: 700, book: deep(50_000) })];
  x.stops = [stop(47_500, 0, { id: 'BTC', whole: true, worst: 42_750 })];
  x.cash = { '': 10_000_000 };
  expect(x.ask()).toMatchObject({ is: 'cant tell', doubts: [{ todo: 'Split it into 2 stops of 350 BTC.' }] });
});

// Catches: "I can't tell" above "Nothing is open", for an account that programs may trade or whose markets were never read.
test('an account with nothing open says so in the headline, and still gives no yes while programs may trade it', () => {
  const x = new Exchange('person');
  const { account, ...rest } = x.reading();
  const ask = (terms: Partial<typeof account.terms>, known: string[] = []) =>
    judge(
      factsOf({ ...rest, account: { ...account, terms: { ...account.terms, ...terms } }, until: NOW + 8 * HOUR, known: new Set(known) }),
      NONE,
      { ears: true },
    ).answer;
  const tradingKeys = [{ id: 'key', name: 'bot', untilMs: null }];
  expect(ask({ tradingKeys })).toMatchObject({
    is: 'cant tell',
    words: 'Nothing is open.',
    line: '1 program may trade this account. It can open something while you’re away.',
  });
  expect(ask({ tradingKeys }, ['key'])).toMatchObject({ is: 'empty', words: 'Nothing is open. You can go.' });
  // Full markets and the kind of margin say nothing about an account without a position. A loan does.
  expect(ask({ fullMarkets: null, marginMode: null })).toMatchObject({ is: 'empty', doubts: [] });
  expect(ask({ loans: null })).toMatchObject({ is: 'cant tell', words: 'Nothing is open.' });
});
