import { createServer } from 'node:http';
import { DAY_MS, HOUR_MS } from '@intafaced/follow-sum';
import { parseAmount as $ } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { Source, type AccountReading } from './source.js';
import { gapsIn } from './store.js';
import { barsFor, coinsOf, piecesOf, ratesFor } from './tape.js';

const UNTIL = 500 * DAY_MS;
const WINDOW = { fromMs: UNTIL - 90 * DAY_MS, untilMs: UNTIL };
const fill = (coin: string, dollars: number, atMs = UNTIL - DAY_MS) => ({
  id: coin,
  coin,
  side: 'buy' as const,
  price: '1',
  size: String(dollars),
  before: '0',
  fee: '0',
  atMs,
});
const reading = (fills: AccountReading['fills'], open: AccountReading['open'] = []): AccountReading => ({
  knownFromMs: null,
  role: 'account',
  others: 0,
  fills,
  open,
  openAtMs: UNTIL,
  funding: [],
  rates: [],
  worth: [],
  moves: [],
});

// Catches: a trader with a hundred tiny markets who takes the readers half an hour, and markets left out that turn 499 dollars into 989.
it('leaves out only what is small beside the money the trader had, however much they traded elsewhere', () => {
  const crumbs = Array.from({ length: 60 }, (_, n) => fill(`C${n}`, 1));
  const terms = { ...WINDOW, atStart: 'leave' as const, share: $('1') };
  const having = (worth: string, fills: AccountReading['fills'], open?: AccountReading['open']) =>
    coinsOf({ ...reading(fills, open), worth: [{ atMs: UNTIL - DAY_MS, worth, made: '0' }] }, terms);
  const large = [fill('ETH', 4_000_000), fill('BTC', 6_000_000)];
  expect(having('6000', [...crumbs, ...large])).toEqual(['BTC', 'ETH']);
  // The same crumbs are a tenth of what this one had.
  expect(having('600', [...crumbs, ...large])).toHaveLength(2 + 54);
  // What is still open can become worth more than was ever traded.
  expect(having('6000', [...crumbs, ...large], [{ coin: 'C7', size: '1' }])).toEqual(['BTC', 'ETH', 'C7']);
});

// Catches: a position that somebody asked to join and that never appears in the answer.
it('a position nobody touched in this time counts only for whoever joins it', () => {
  const held = reading([fill('BTC', 100)], [{ coin: 'SOL', size: '3' }]);
  expect(coinsOf(held, { ...WINDOW, atStart: 'leave', share: $('1') })).toEqual(['BTC']);
  expect(coinsOf(held, { ...WINDOW, atStart: 'join', share: $('1') })).toEqual(['BTC', 'SOL']);
});

// Catches: a trade priced by the hour while the exchange still has its minutes, and bars asked for that the exchange has dropped.
it('asks for the shortest bars the exchange still has around each trade', () => {
  const hoursAgo = (n: number) => UNTIL - n * HOUR_MS + 1;
  const wanted = barsFor(
    reading([fill('BTC', 1, hoursAgo(60 * 24)), fill('BTC', 1, hoursAgo(10 * 24)), fill('BTC', 1, hoursAgo(5))]),
    ['BTC'],
    WINDOW,
  );
  expect(wanted.map(({ bar }) => bar)).toEqual(['1h', '1m', '5m']);
  const [, minutes, five] = wanted;
  expect(minutes?.fromMs).toBeLessThan(hoursAgo(5));
  expect(minutes?.fromMs).toBeGreaterThan(UNTIL - 4 * DAY_MS);
  expect(five?.fromMs).toBeLessThan(hoursAgo(10 * 24));
  expect(five?.untilMs).toBeLessThan(hoursAgo(9 * 24));
});

// Catches: ninety days of hours read for a market that somebody held for one afternoon, and a position that has no price while it is held.
it('asks for the hours in which something was held, and for all of them while it still is', () => {
  const at = (hours: number) => UNTIL - hours * HOUR_MS;
  const bought = fill('BTC', 2, at(100) + 5);
  const sold = { ...fill('BTC', 2, at(50) + 5), side: 'sell' as const, before: '2' };
  const hours = (fills: AccountReading['fills']) => barsFor(reading(fills), ['BTC'], WINDOW)[0];
  expect(hours([bought, sold])).toMatchObject({ bar: '1h', fromMs: at(103), untilMs: at(46) });
  expect(hours([bought])).toMatchObject({ fromMs: at(103), untilMs: UNTIL });
  expect(hours([sold])).toMatchObject({ fromMs: WINDOW.fromMs - 3 * HOUR_MS, untilMs: at(46) });
});

it('joins two stretches of hours, and begins anew where the hole between them is too long for one read', () => {
  const kept = { fromMs: 0, untilMs: 10 * HOUR_MS };
  expect(gapsIn(kept, { fromMs: 20 * HOUR_MS, untilMs: 30 * HOUR_MS }, '1h')).toEqual({
    ask: [{ fromMs: 10 * HOUR_MS, untilMs: 30 * HOUR_MS }],
    restart: false,
  });
  expect(gapsIn(kept, { fromMs: 20 * HOUR_MS, untilMs: 30 * HOUR_MS }, '1m').restart).toBe(true);
  expect(gapsIn(kept, { fromMs: 9_000 * HOUR_MS, untilMs: 9_010 * HOUR_MS }, '1h').restart).toBe(true);
});

// Catches: a reading that is given up before its time, or never.
it('waits for a slow answer up to its own limit', async () => {
  const server = createServer((_req, res) => void setTimeout(() => res.end('[]'), 300));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = server.address();
  const url = `http://127.0.0.1:${typeof at === 'object' && at ? at.port : 0}`;
  const never = new AbortController().signal;
  expect(await new Source(url).markets(['BTC'], never)).toEqual([]);
  await expect(new Source(url, 50).markets(['BTC'], never)).rejects.toMatchObject({ code: 'down' });
  server.close();
});

// Catches: a piece with more lines than the reader reads, of which nothing is known then, for somebody who holds a hundred markets.
it('whoever holds many markets has shorter pieces, and the reader reads all of each', () => {
  const span = { fromMs: UNTIL - 90 * DAY_MS, untilMs: UNTIL };
  for (const [markets, most] of [
    [3, 10],
    [20, 10],
    [40, 5],
    [100, 2],
    [250, 1],
  ] as const) {
    const pieces = piecesOf(reading(Array.from({ length: markets }, (_, n) => fill(`C${n}`, 1))), span);
    const longest = Math.max(...pieces.map(({ startMs, endMs }) => endMs - startMs));
    expect(Math.round(longest / DAY_MS), `${markets} markets`).toBe(most);
    if (most > 1) expect(most * 24 * markets).toBeLessThan(6_000);
  }
});

// Catches: the hourly payment that falls on the end itself, or on the seam between two pieces, left out or counted twice.
it.each([0, 1, 13, 23])('every whole hour of the time lies in exactly one piece, when it ends %i hours after midnight', (hours) => {
  const [fromMs, untilMs] = [UNTIL + hours * HOUR_MS - 90 * DAY_MS, UNTIL + hours * HOUR_MS];
  const pieces = piecesOf(reading([fill('BTC', 1)]), { fromMs, untilMs });
  // They are told some milliseconds after the hour.
  for (let at = fromMs + 40; at <= untilMs + 40; at += HOUR_MS)
    expect(pieces.filter(({ startMs, endMs }) => at >= startMs && at <= endMs)).toHaveLength(1);
  for (const { startMs, endMs } of pieces) {
    expect(startMs % DAY_MS).toBe(0);
    expect(endMs).toBeGreaterThan(startMs);
  }
  expect(pieces.at(-1)?.endMs).toBeLessThan(untilMs + HOUR_MS);
});

// Catches: a trader with a hundred markets who costs a hundred more reads, and coins that cost nothing to hold asked for at all.
it('asks for the rates of those days only which their own payments don’t tell, the most hours first and never too many', () => {
  const held = [{ ...fill('BTC', 1, UNTIL - 60 * DAY_MS), size: '1' }];
  const paid = (days: readonly number[]): AccountReading['funding'] =>
    days.map((day) => ({ coin: 'BTC', size: '1', amount: '0', atMs: UNTIL - day * DAY_MS, hours: 24 }));
  const told = Array.from({ length: 61 }, (_, day) => day);
  const reads = (funding: AccountReading['funding'], fills = held) =>
    ratesFor({ ...reading(fills, fills.map(({ coin }) => ({ coin, size: '1' }))), funding }, WINDOW); // prettier-ignore
  expect(reads(paid(told))).toEqual([]);
  expect(reads(null)).toEqual([]);
  expect(reads(paid(told.filter((day) => day !== 30 && day !== 29 && day !== 5)))).toEqual([
    { coin: 'BTC', startMs: UNTIL - 30 * DAY_MS, endMs: UNTIL - 28 * DAY_MS - 1 },
    { coin: 'BTC', startMs: UNTIL - 5 * DAY_MS, endMs: UNTIL - 4 * DAY_MS - 1 },
  ]);
  for (const { startMs, endMs } of reads([])) expect(endMs - startMs).toBeLessThan(500 * HOUR_MS);
  // The payment of the last hour comes some moments after it.
  expect(Math.max(...reads([]).map(({ endMs }) => endMs))).toBeGreaterThan(UNTIL + 60_000);
  expect(reads([], [{ ...held[0]!, coin: '@142' }, { ...held[0]!, coin: 'PURR/USDC' }])).toEqual([]); // prettier-ignore
  const many = Array.from({ length: 40 }, (_, n) => fill(`C${n}`, 1, UNTIL - (n + 1) * DAY_MS));
  expect(reads([], many)).toHaveLength(12);
});
