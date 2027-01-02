/** "Fed meeting" and its likes in Search. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Account, Known, Live, Market, Plug, Quote } from '../../plug.ts';
import type { BigDate, BigDates } from '../../plug/big-dates.ts';
import { Command } from './command.ts';

const NOW = Date.parse('2027-01-13T04:00:00Z'),
  HOUR = 3_600_000;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const partial = <T>(one: Partial<T>): T => one as T;
const ETH = partial<Market>({
  id: 'ETH-PERP',
  base: 'ETH',
  quote: 'USDC',
  name: 'Ethereum',
  kind: 'perp',
  group: 'crypto',
  open: true,
  sizeStep: '0.01',
  priceStep: () => '0.1',
});
const cpi: BigDate = { kind: 'cpi', at: NOW + 2 * HOUR, source: 'omb', was: null, gone: false },
  fed: BigDate = { kind: 'fed', at: NOW + 14 * 24 * HOUR, source: 'fed', was: NOW + 13 * 24 * HOUR, gone: false };
const all: BigDates = {
  dates: [cpi, fed],
  sources: [{ id: 'fed', name: 'Federal Reserve', url: 'https://fed.example', state: 'read', readAt: NOW, yearly: false, until: NOW }],
};
const box = (dates: Live<BigDates | null>, line: string): Command => {
  const plug = partial<Plug>({
    mode: 'test',
    markets: live([ETH]),
    positions: live([]),
    holdings: live([]),
    orders: live([]),
    dangers: live([]),
    watchlist: { ...live([]), set: () => undefined },
    quotes: live({}),
    account: live(partial<Account>({})),
    who: live({ as: 'person', name: null, blocked: null }),
    quote: () => live(partial<Quote>({ mark: '1500' })),
    book: () => live({ bids: [], asks: [] }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    dates,
  });
  const made = new Command(plug, { here: () => ETH.id, open: () => undefined });
  made.open();
  made.type(line);
  return made;
};
const said = (line: string, dates: Live<BigDates | null> = live(all)) =>
  box(dates, line)
    .read()
    .rows.map(({ title, note }) => `${title} | ${note}`);
beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

it.each(['fed meeting', 'when is the next fomc', 'reunión de la Fed'])('%s: when it is, that it was moved, and who says so', (line) => {
  const rows = said(line);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatch(/^Fed rate decision: Wed 27 Jan, \d\d:00 \| in 14 days · Federal Reserve · Moved from Tue 26 Jan, \d\d:00$/);
});
it('today has its own, and a day without one names the next', () => {
  expect(said('what’s today')).toEqual([
    expect.stringMatching(/^US inflation \(CPI\): Wed 13 Jan, \d\d:00 \| in 2 h · US Bureau of Labor Statistics$/),
  ]);
  expect(said('qué hay hoy', live({ ...all, dates: [fed] }))).toEqual([
    expect.stringMatching(/^No rate decision, inflation or jobs report today \| Next: Fed rate decision, Wed 27 Jan at \d\d:00$/),
  ]);
});
it('a kind nobody lists any more is said, and so are dates that can’t be read', () => {
  expect(said('jobs report')).toEqual(['US jobs report: no next date published yet | ']);
  expect(said('cpi', { ...live(null), read: () => ({ is: 'unknown', why: 'Big dates can’t be read right now.' }) })).toEqual([
    'Big dates can’t be read right now. | ',
  ]);
});
// Catches: "Reading the dates…" that stays, struck out, above the answer that came a moment later.
it('the row that was reading becomes the answer', async () => {
  let now: Known<BigDates> = { is: 'loading' },
    tell = (): void => undefined;
  const made = box(
    {
      read: () => now,
      watch: (hear) => {
        tell = hear;
        return () => undefined;
      },
    },
    'cpi',
  );
  expect(made.read().rows.map(({ title }) => title)).toEqual(['Reading the dates…']);
  now = { is: 'known', value: all, at: NOW };
  tell();
  await vi.advanceTimersByTimeAsync(2_000);
  const [row, ...more] = made.read().rows;
  expect(more).toEqual([]);
  expect(row?.title).toMatch(/^US inflation \(CPI\): Wed 13 Jan/);
  expect(row?.gone).toBeFalsy();
});
it('news are still said to be missing', () => expect(said('news').join()).not.toMatch(/Fed rate|CPI/));
