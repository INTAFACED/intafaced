import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../shared/api';
import type { Known, Plug } from '../../plug.ts';
import { cell } from '../cell.ts';
import { createRealTrades } from './real-trades.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const ADDRESS = `0x${'ab'.repeat(20)}`;
const OTHER = `0x${'cd'.repeat(20)}`;
const one = {
  symbol: 'BTC-PERP',
  side: 'long' as const,
  openedAt: '2026-12-01T10:00:00.000Z',
  closedAt: '2026-12-01T12:00:00.000Z',
  size: '1',
  entry: '50000',
  exit: '50100',
  made: '100',
  fees: '45.5',
  funding: null as string | null,
  fundingWhole: false,
  liquidated: false,
};
const past = (more: object = {}) => ({
  address: ADDRESS,
  byKey: false,
  others: [],
  state: 'here',
  failure: null,
  version: 1,
  coming: 'funding',
  from: '2026-12-01T10:00:00.000Z',
  trades: [one],
  cut: 0,
  open: 0,
  apart: '0',
  fundingApart: null,
  coinFills: 0,
  olderUnread: false,
  ...more,
});
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: 0 });

function world(answers: (input: { address: string | null; seen: number | null; visitor: string }, n: number) => object | null | 'lost') {
  const asked: { address: string | null; seen: number | null; visitor: string }[] = [];
  const who = cell<string | null>(known('first' as string | null));
  const last = cell<string>(known(''));
  const call = async (_: unknown, input: (typeof asked)[number]) => {
    asked.push(input);
    const answer = answers(input, asked.length);
    return answer === 'lost' ? { ok: false } : { ok: true, data: { past: answer } };
  };
  const real = createRealTrades({
    api: () => partial<ApiClient>({ call: call as ApiClient['call'] }),
    who: { read: () => (who.read() as { value: string | null }).value, watch: who.watch },
    last: { read: last.read, watch: last.watch, set: (next) => last.set(known(next)) },
  });
  const now = () => (real.now.read() as { value: import('../../plug/real-trades.ts').RealNow }).value;
  return { real, now, asked, who, kept: () => (last.read() as { value: string }).value };
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('reading the trades of a public address', () => {
  // Catches: funding that came later left out of the result, or an unchanged answer that empties the list.
  it('shows the trades first and puts the funding in when it comes', async () => {
    const { real, now, asked } = world((_, n) =>
      n === 1
        ? past({ state: 'reading', trades: [], version: 0 })
        : n === 2
          ? past()
          : n === 3
            ? past({ trades: null })
            : past({ version: 2, coming: null, fundingApart: '0', trades: [{ ...one, funding: '-4.5', fundingWhole: true }] }),
    );
    real.read(` ${ADDRESS} `);
    expect(now()).toEqual({ at: 'reading', address: ADDRESS });
    await vi.advanceTimersByTimeAsync(400);
    expect(now()).toMatchObject({
      at: 'here',
      past: { coming: 'funding', trades: [{ market: 'BTC-PERP', result: '54.5', funding: null }] },
    });
    await vi.advanceTimersByTimeAsync(4_000);
    expect(now()).toMatchObject({ at: 'here', past: { coming: null, trades: [{ result: '50', fundingWhole: true }] } });
    // The address goes to our service once. After that the name this page made up is enough.
    expect(asked.map(({ address, seen }) => [address, seen])).toEqual([
      [ADDRESS, null],
      [null, null],
      [null, 1],
      [null, 1],
    ]);
  });

  // Catches: an earlier address's trades under the later one.
  it('shows only the address asked for last, each under a name of its own', async () => {
    const { real, now, asked } = world(({ address }) => past({ address: address ?? OTHER, coming: null }));
    real.read(ADDRESS);
    real.read(OTHER);
    await vi.advanceTimersByTimeAsync(10);
    expect(now()).toMatchObject({ at: 'here', past: { address: OTHER } });
    expect(new Set(asked.map(({ visitor }) => visitor)).size).toBe(2);
  });

  it('sends nothing that isn’t an address, and keeps none', () => {
    const { real, now, asked, kept } = world(() => null);
    real.read('twelve words that nobody may see');
    expect(now()).toMatchObject({ at: 'failed', address: '' });
    expect([asked.length, kept()]).toEqual([0, '']);
  });

  it('is gone when somebody else signs in, and when it is forgotten', async () => {
    const { real, now, who, kept } = world(() => past({ coming: null }));
    real.read(ADDRESS);
    await vi.advanceTimersByTimeAsync(10);
    who.set(known('second' as string | null));
    expect(now()).toEqual({ at: 'none' });
    real.read(ADDRESS);
    real.forget();
    await vi.advanceTimersByTimeAsync(10);
    expect([now().at, kept()]).toEqual(['none', '']);
  });

  it('asks again when an answer is lost, and says so when none comes', async () => {
    const { real, now } = world((_, n) => (n < 3 ? 'lost' : past({ coming: null })));
    real.read(ADDRESS);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(now().at).toBe('here');
    // Catches: the newest trades told as the whole history, because the connection went before the older ones came.
    const half = world((_, n) => (n === 1 ? past({ coming: 'older' }) : 'lost'));
    half.real.read(ADDRESS);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(half.now()).toMatchObject({ at: 'here', past: { coming: null, olderUnread: true } });
    const never = world(() => 'lost');
    never.real.read(ADDRESS);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(never.now()).toMatchObject({ at: 'failed' });
  });
});

describe('the engine of the window', () => {
  // Catches: the person's own account, money or notes shown beside somebody's public trades, or an order sent from here.
  it('has nothing of the person’s own account, and sends nothing', async () => {
    const { real } = world(() => null);
    const send = vi.fn();
    const mine = { who: 1, markets: 2, quotes: 3, money: {}, notes: {}, measured: {}, trades: {}, send, review: send, person: {} };
    const desk = real.desk(Object.assign(partial<Plug>({}), mine), ADDRESS);
    for (const part of ['money', 'notes', 'measured', 'trades', 'person', 'copy', 'look'] as const) expect(desk[part]).toBeUndefined();
    expect(desk.mode).toBe('watching');
    expect(await desk.send({} as never, {} as never)).toMatchObject({ result: 'refused' });
    expect(await desk.review({} as never)).toMatchObject({ refused: expect.any(String) });
    expect(send).not.toHaveBeenCalled();
    // Back from the chart, the list stands as it was left. Another address begins anew.
    desk.kept?.('desk:realSort', '').set('Worst first');
    const sort = (of: string) =>
      real
        .desk(Object.assign(partial<Plug>({}), mine), of)
        .kept?.('desk:realSort', '')
        .read();
    expect(sort(ADDRESS)).toMatchObject({ value: 'Worst first' });
    expect(sort(`0x${'9'.repeat(40)}`)).toMatchObject({ value: '' });
  });
});
