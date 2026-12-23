// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import { useVenueRead } from '../../venue/shared-read';
import { useBookState } from './depth-reads';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MARKET: Pick<VenueMarket, 'status'> = { status: 'trading' };

describe('useBookState', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  // Catches: unchanged book figures advancing only the read clock, then stopping: re-renders must not reset the quiet age back to Live.
  it('stays stale after identical figures advance only the read clock and the feed then stops', async () => {
    let stamp = 0;
    let stop = false;
    const book = { symbol: 'BTC-PERP', bids: [{ price: '100', amount: '1' }], asks: [{ price: '101', amount: '1' }] };
    const loadBook = vi.fn(async () => {
      if (stop) return { ok: false as const, reason: 'unreachable' as const, message: 'stopped' };
      stamp += 2_000;
      return { ok: true as const, data: { venueId: 'sim', asOf: new Date(stamp).toISOString(), test: true, value: book } };
    });
    function Probe() {
      const read = useVenueRead(loadBook, 'venue-book-20:BTC-PERP', 2_000);
      const state = useBookState(read, MARKET);
      return <output data-testid="book-state">{state.words}</output>;
    }
    await act(async () => root.render(<Probe />));
    await act(async () => void (await Promise.resolve()));
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(host.querySelector('[data-testid="book-state"]')?.textContent).toBe('Read every 2 s');

    stop = true;
    await act(async () => void (await vi.advanceTimersByTimeAsync(12_000)));
    expect(host.querySelector('[data-testid="book-state"]')?.textContent).toBe('No update for 12 s');
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(host.querySelector('[data-testid="book-state"]')?.textContent).toBe('No update for 14 s');
  });
});
