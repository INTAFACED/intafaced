import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Account, Candle, Holding, Known, Live, Market, Order, Plug, Point, Position, Quote } from '../../plug.ts';
import { Times } from './times.tsx';

const partial = <T>(some: Partial<T>): T => some as T;

function makeLive<T>(initial: T): Live<T> & { push(next: T): void; readonly watchers: number } {
  let value: Known<T> = { is: 'known', value: initial, at: Date.now() };
  const subs = new Set<() => void>();
  return {
    read: () => value,
    watch: (f) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    push(next: T) {
      value = { is: 'known', value: next, at: Date.now() };
      for (const f of subs) f();
    },
    get watchers() {
      return subs.size;
    },
  };
}

describe('Times open/close lifecycle across <Activity> hide/show', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // Catches: returning Desk -> Home reusing a closed Times/Engine whose subscriptions, observers, and rAF slot were permanently torn down.
  it('tears down watchers on close() and resumes live price updates and drawing on open()', () => {
    vi.useFakeTimers();
    class FakeIO {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('IntersectionObserver', FakeIO);
    let nextRaf = 1;
    const rafs = new Map<number, FrameRequestCallback>();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextRaf++;
      rafs.set(id, cb);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafs.delete(id);
    });
    // All that it asks of the page while it draws nothing, so no browser is made for it.
    vi.stubGlobal('document', Object.assign(new EventTarget(), { fonts: { load: () => Promise.resolve([]) } }));
    vi.stubGlobal('window', globalThis);

    const quotes = makeLive<Readonly<Record<string, Quote>>>({ 'BTC-PERP': partial<Quote>({ mark: '60000' }) });
    const account = makeLive<Account>(partial<Account>({ equity: '1000', free: '1000', marginUsed: '0', openProfit: '0' }));
    const plug = partial<Plug>({
      quotes,
      positions: makeLive<readonly Position[]>([]),
      holdings: makeLive<readonly Holding[]>([]),
      orders: makeLive<readonly Order[]>([]),
      fills: makeLive([]),
      events: makeLive([]),
      account,
      markets: makeLive<readonly Market[]>([]),
      worth: () => makeLive<readonly Point[]>([]),
      candles: () => Object.assign(makeLive<readonly Candle[]>([]), { older: () => Promise.resolve(false) }),
    });

    const times = new Times(plug);
    const drawn = vi.fn();
    const stopWatch = times.watch(drawn);
    expect(quotes.watchers).toBe(1);

    // Hide Home (e.g. open Desk): close() cancels pending rAF, resets frame slot, and drops all subscriptions.
    times.close();
    expect(quotes.watchers).toBe(0);
    expect(rafs.size).toBe(0);

    // Return to Home: open() re-attaches subscriptions and redraws on new price changes.
    times.open();
    expect(quotes.watchers).toBe(1);
    drawn.mockClear();
    quotes.push({ 'BTC-PERP': partial<Quote>({ mark: '61000' }) });
    vi.advanceTimersByTime(200);
    for (const [id, cb] of Array.from(rafs)) {
      rafs.delete(id);
      cb(performance.now());
    }
    expect(drawn).toHaveBeenCalled();

    stopWatch();
    times.close();
  });
});
