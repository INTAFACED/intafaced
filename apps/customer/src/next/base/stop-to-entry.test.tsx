// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { Plug, Position } from '../plug.ts';
import { still } from './known.ts';
import { canGoToEntry, useEntryOffer, type EntryOffer } from './stop-to-entry.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const trade = (more: Partial<Position> = {}, stop = '2940'): Position =>
  ({
    market: 'ETH-PERP',
    side: 'long',
    size: '1',
    entry: '3000',
    mark: '3060',
    breakEven: '3003',
    openedAt: 1,
    guardsRead: 'known',
    stop: { orderId: '1', trigger: stop, result: '-63', open: '-61.5', ahead: '-121.5' },
    ...more,
  }) as Position;

// Catches: a stop sent to the entry that would fire at once, and an offer built on a stop nobody read, that covers a part, or that follows the price already.
it('fits only a whole stop that was read, stands at a loss, and has the price past the entry with its fees', () => {
  expect(canGoToEntry(trade())).toBe(true);
  expect(canGoToEntry(trade({ side: 'short', mark: '2940', breakEven: '2997' }, '3060'))).toBe(true);
  const { stop } = trade();
  for (const no of [
    trade({ mark: '3003' }),
    trade({ breakEven: null }),
    trade({}, '3003'),
    trade({}, '3000'),
    trade({ stop: null }),
    trade({ guardsRead: 'old' }),
    trade({ guardsRead: 'unknown' }),
    trade({ stop: { ...stop!, covers: '0.5' } }),
    trade({ stop: { ...stop!, unsure: 'limit' } }),
    trade({ stop: { ...stop!, trail: {} as never } }),
  ])
    expect(canGoToEntry(no), JSON.stringify(no)).toBe(false);
});

// Catches: an offer that comes and goes with every tick, several at once, and one that comes back after "Leave it".
it('comes once a trade is ahead by what it risked, for one trade, and stays away once it was left', async () => {
  const plug = { mode: 'practice', positions: still({ is: 'loading' }) } as Plug;
  let now: EntryOffer | null = null;
  const Shows = ({ all }: { all: readonly Position[] }): JSX.Element => {
    now = useEntryOffer(plug, all);
    return <i />;
  };
  const root = createRoot(document.createElement('div')),
    show = async (...all: Position[]) => {
      await act(async () => root.render(<Shows all={all} />));
      return now?.market ?? null;
    };
  expect(await show(trade({ mark: '3059.9' }))).toBe(null);
  expect(await show(trade({ mark: '3060' }))).toBe('ETH-PERP');
  expect(now!.draft).toEqual({ do: 'protect', market: 'ETH-PERP', stop: 'entry', target: 'keep' });
  // Part of it was closed at a profit, so it breaks even below its entry. The stop goes to the entry, and that is the price it names.
  expect(await show(trade({ breakEven: '2950', openedAt: 3 }))).toBe('ETH-PERP');
  expect(now!.at).toBe('3000');
  expect(await show(trade({ breakEven: '2950', openedAt: 3, mark: '2990' }))).toBe(null);
  expect(await show(trade())).toBe('ETH-PERP');
  expect(now!.at).toBe('3003');
  // A little back, and it stands. Back at the entry it can't be had.
  expect(await show(trade({ mark: '3040' }))).toBe('ETH-PERP');
  expect(await show(trade({ mark: '3002' }))).toBe(null);
  // Of two the one whose stop costs more, and it doesn't change places.
  const sol = trade({ market: 'SOL-PERP', stop: { ...trade().stop!, ahead: '-500' } });
  expect(await show(trade(), sol)).toBe('SOL-PERP');
  expect(await show(trade({ stop: { ...trade().stop!, ahead: '-900' } }), sol)).toBe('SOL-PERP');
  await act(async () => now!.leave());
  expect(now!.market).toBe('ETH-PERP');
  await act(async () => now!.leave());
  expect(now).toBe(null);
  // Another trade in the same coin is another moment.
  expect(await show(trade({ openedAt: 2 }))).toBe('ETH-PERP');
});
