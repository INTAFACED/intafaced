// @vitest-environment node
import { expect, test } from 'vitest';
import { factsOf } from './facts';
import { judge } from './judge';
import { hoursOf } from './rows';
import { Exchange, KINDS, MOST, NOW, adviceIn, attack, edge, followed, storm, type Close, type Held, type Stop } from './storm.testkit';
import { HOUR } from './sums';

/** On a busy computer. Alone it takes a few seconds. */
const LONG = 60_000;

test.each(KINDS)('random accounts, %s: nobody is closed by force after a yes', { timeout: LONG }, (kind) => {
  const { go, edge: least, advised, forced, wrong } = storm(kind, 90, 11);
  expect({ forced, wrong }).toEqual({ forced: [], wrong: [] });
  expect(Math.min(go, least, advised), 'enough of each to mean something').toBeGreaterThan(5);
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

test('an order for coins that would take the money behind a position is no reason to go', () => {
  const x = new Exchange('one for all');
  x.held = [btc({ mark: 100_000, entry: 100_000, leverage: 40 })];
  x.stops = [stop(95_000, 0, { id: 'BTC', whole: true, worst: 85_500 })];
  x.cash = { USDC: 20_000 };
  expect(x.ask().is).toBe('go');
  for (const size of [17_000, 19_000]) {
    x.buys = [{ id: '@107', size, price: 1 }];
    const answer = x.ask();
    expect(answer.is).toBe('not yet');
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
  expect(x.ask().is).toBe(is);
  if (is === 'go') expect(attack(x, 200)).toBeNull();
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
  expect(judge(facts).answer.why[0]).toMatchObject({ price: null });
});

// Catches: "You can go" on sums about money that nobody could read, to somebody who did set every stop.
test.each([
  ['portfolio margin', 'portfolio', /portfolio margin\. I can’t judge that/],
  ['a kind of margin we don’t know', 'unknown', /don’t know this kind of margin/],
  ['a kind of margin that couldn’t be read', null, /couldn’t read how this account counts its margin/],
] as const)('%s is no yes, also where every trade has a stop for all of it', (_, marginMode, words) => {
  const x = new Exchange('person');
  x.held = [btc(), coin('ETH', 20, 2_500)];
  x.stops = [stop(48_000, 0, { id: 'BTC', whole: true, worst: 43_200 }), stop(2_400, 0, { id: 'ETH', whole: true, worst: 2_160 })];
  x.cash = { '': 60_000 };
  const { account, ...rest } = x.reading();
  const ask = (terms: Partial<typeof account.terms>) =>
    judge(factsOf({ ...rest, account: { ...account, terms: { ...account.terms, ...terms } }, until: NOW + 8 * HOUR, known: new Set() }))
      .answer;
  // The same account is a yes as soon as its margin can be read, so nothing else holds it back.
  expect(ask({})).toMatchObject({ is: 'go', why: [], doubts: [], covered: 2 });
  const { is, why, doubts, rows } = ask({ marginMode });
  expect({ is, why, stops: rows.map(({ missing, covers }) => [missing, covers]) }).toEqual({ is: 'cant tell', why: [], stops: [[null, '1'], [null, '1']] }); // prettier-ignore
  expect(doubts.map((one) => one.words)).toEqual([expect.stringMatching(words)]);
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

/** Deep enough for all of it, right at the price. */
const deep = (mark: number): Held['book'] => [[mark, 1e12]];
const coin = (id: string, size: number, mark: number, more: Partial<Held> = {}): Held =>
  market({ id, size, mark, entry: mark, leverage: 5, book: deep(mark), ...more });

// Catches: "You can go" to somebody whose trades can fall to zero without a stop, only because the exchange would never have to close them by force.
// The command line said "No" about the same account.
test('a long without a stop is no yes, also where it can fall to zero without a forced close, and is named with what a bad day costs', () => {
  const x = new Exchange('vault');
  x.held = [coin('BTC', 1, 50_000), coin('ETH', 20, 2_500), coin('DOGE', 400_000, 0.25)];
  for (const money of [210_000, 199_000, 5_000_000]) {
    x.cash = { '': money };
    const { is, why, line, rows, covered } = x.ask();
    expect({ is, covered }).toEqual({ is: 'not yet', covered: 0 });
    expect(why.map(({ what, market }) => [what, market])).toEqual([['no stop', 'DOGE'], ['no stop', 'BTC'], ['no stop', 'ETH']]); // prettier-ignore
    expect(why.every(({ price }) => price != null)).toBe(true);
    // 10% of 200,000, because this reading has no days of the past year
    expect(line).toBe('DOGE, BTC and ETH have no auto-sell; a 10% move against each would cost $20,000 together.');
    expect(rows.map(({ missing }) => missing)).toEqual(Array(3).fill('no stop'));
  }
  const worstDay = { BTC: { down: '0.2', up: null }, ETH: { down: '0.3', up: null }, DOGE: { down: '0.4', up: null } };
  // 0.2 × 50,000 + 0.3 × 50,000 + 0.4 × 100,000
  expect(judge(x.facts(), { worstDay }).answer.line).toBe(
    'DOGE, ETH and BTC have no auto-sell; each one’s worst day this year would cost $65,000 together.',
  );
  const y = followed(x, x.ask());
  expect(y.ask()).toMatchObject({ is: 'go', why: [], covered: 3 });
  expect(attack(y, 60)).toBeNull();
  // With one of them gone the yes goes with it.
  y.stops = y.stops.slice(1);
  expect(y.ask()).toMatchObject({ is: 'not yet', why: [{ what: 'no stop' }], covered: 2 });
});

// Catches: a loss that is more than there is, for trades that share one account.
test('what a bad day costs is never more than the money behind the trades', () => {
  const x = new Exchange('vault');
  x.held = [coin('BTC', 1, 50_000, { leverage: 20 }), coin('ETH', 20, 2_500, { leverage: 20 })];
  x.cash = { '': 8_000 };
  expect(x.ask().line).toBe('BTC and ETH have no auto-sell; a 10% move against each would cost up to $8,000 together.');
});

// Catches: a market that takes too little for a stop, or takes none now, left unsaid beside a trade that needs one.
test('what is known about the stop a trade needs is said beside it', () => {
  const x = new Exchange('person');
  x.held = [coin('BTC', 1, 50_000, { book: [[49_999, 0.1]] })];
  x.cash = { '': 60_000 };
  x.full = ['BTC'];
  const { is, why, doubts } = x.ask();
  expect({ is, why }).toMatchObject({ is: 'not yet', why: [{ what: 'no stop', price: null }] });
  expect(doubts.map(({ id }) => id)).toEqual(expect.arrayContaining(['full:BTC', 'thin:BTC']));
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
    'Close your BTC long, or stay with it. The market takes too little of it, so I can’t say at which price an auto-sell on your BTC long fills.',
    'I can’t say at which price an auto-sell on your ETH long holds while you hold BTC. Close that first, or stay with it.',
  ]);
  const { book, ...reading } = x.reading();
  const facts = factsOf({ ...reading, book: (id) => (id === 'ETH' ? null : book(id)), until: NOW + 8 * HOUR, known: new Set() });
  for (const todo of said(judge(facts).answer)) expect(todo).toMatch(/until I’ve read the order book of ETH\.$/);
  expect(adviceIn(x.ask())).toEqual([]);
});

// Catches: "split it into smaller stops" that doesn't say into how many, or how large each is.
test('one stop that is more than the exchange sells at once names how many it takes, and how large each is', () => {
  const x = new Exchange('person');
  x.held = [btc({ size: 700, book: deep(50_000) })];
  x.stops = [stop(47_500, 0, { id: 'BTC', whole: true, worst: 42_750 })];
  x.cash = { '': 10_000_000 };
  expect(x.ask()).toMatchObject({ is: 'cant tell', doubts: [{ todo: 'Split it into 2 auto-sells of 350 BTC.' }] });
});

// Catches: "I can't tell" above "Nothing is open", for an account that programs may trade or whose markets were never read.
test('an account with nothing open says so in the headline, and still gives no yes while programs may trade it', () => {
  const x = new Exchange('person');
  const { account, ...rest } = x.reading();
  const ask = (terms: Partial<typeof account.terms>, known: string[] = []) =>
    judge(
      factsOf({ ...rest, account: { ...account, terms: { ...account.terms, ...terms } }, until: NOW + 8 * HOUR, known: new Set(known) }),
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
