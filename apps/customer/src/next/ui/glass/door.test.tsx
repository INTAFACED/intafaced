// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Account, Known, Live, Market, Plug, Quote } from '../../plug.ts';
import { Door } from './door.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const still = <T,>(value: T): Live<T> => ({
  read: () => ({ is: 'known', value, at: 0 }) as Known<T>,
  watch: () => () => undefined,
});

describe('Door press-only book warm', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  // Catches: abandoned hover or keyboard focus on Door emitting a live WebSocket book subscription while idle on Home.
  it('never subscribes to the book on hover or focus, warms only on primary pointerdown, and releases automatically', () => {
    vi.useFakeTimers();
    let active = 0;
    const watched: Array<{ market: string; beside: boolean | undefined }> = [];
    const plug = partial<Plug>({
      markets: still<readonly Market[]>([partial<Market>({ id: 'BTC-PERP', open: true, kind: 'perp', group: 'crypto' })]),
      quotes: still<Readonly<Record<string, Quote>>>({ 'BTC-PERP': partial<Quote>({ mark: '60000', volume24h: '1000000' }) }),
      positions: still([]),
      account: still(partial<Account>({ openProfit: '0' })),
      book: (market: string, _group?: string, beside?: boolean) => ({
        read: () => ({ is: 'loading' as const }),
        watch: () => {
          active += 1;
          watched.push({ market, beside });
          return () => {
            active -= 1;
          };
        },
      }),
    });

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const near = vi.fn();
    const go = vi.fn();

    act(() => root.render(<Door plug={plug} go={go} near={near} />));
    const btn = host.querySelector<HTMLButtonElement>('button.door')!;

    // Hover and leave without clicking: 0 book watches.
    act(() => {
      btn.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
      btn.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
    });
    expect(watched).toEqual([]);
    expect(active).toBe(0);

    // Focus and blur without clicking: 0 book watches.
    act(() => {
      btn.focus();
      btn.blur();
    });
    expect(watched).toEqual([]);
    expect(active).toBe(0);

    // Right-click pointerdown: 0 book watches.
    act(() => {
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 }));
    });
    expect(watched).toEqual([]);

    // Primary pointerdown: starts short-lived beside=true book watch and releases after 1.5s.
    act(() => {
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    });
    expect(watched).toEqual([{ market: 'BTC-PERP', beside: true }]);
    expect(active).toBe(1);

    act(() => {
      vi.advanceTimersByTime(1600);
    });
    expect(active).toBe(0);

    act(() => root.unmount());
  });
});
