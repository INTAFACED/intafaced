import { DAY_MS, HOUR_MS } from '@intafaced/follow-sum';
import { expect, it } from 'vitest';
import type { AccountReading } from './source.js';
import { barsFor, coinsOf } from './tape.js';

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
  fills,
  open,
  funding: [],
  worth: [],
  moves: [],
});

// Catches: a trader with a hundred tiny markets who takes the readers half an hour, and a large one that is left out for it.
it('takes the markets that count, the largest first, and leaves the crumbs', () => {
  const crumbs = Array.from({ length: 60 }, (_, n) => fill(`C${n}`, 1));
  expect(coinsOf(reading([...crumbs, fill('ETH', 4_000), fill('BTC', 6_000)]), { ...WINDOW, atStart: 'leave' })).toEqual(['BTC', 'ETH']);
  const equal = Array.from({ length: 60 }, (_, n) => fill(`C${n}`, 1));
  expect(coinsOf(reading(equal), { ...WINDOW, atStart: 'leave' })).toHaveLength(25);
});

// Catches: a position that somebody asked to join and that never appears in the answer.
it('a position nobody touched in this time counts only for whoever joins it', () => {
  const held = reading([fill('BTC', 100)], [{ coin: 'SOL', size: '3' }]);
  expect(coinsOf(held, { ...WINDOW, atStart: 'leave' })).toEqual(['BTC']);
  expect(coinsOf(held, { ...WINDOW, atStart: 'join' })).toEqual(['BTC', 'SOL']);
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
