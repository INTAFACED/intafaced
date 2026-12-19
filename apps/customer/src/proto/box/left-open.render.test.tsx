// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { setMine } from './mine';
import { getWorld } from './store';
import { closeBox, getUi, LEFT_OPEN_MS, openBox, openForm, setQuery, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function seed() {
  const w = getWorld();
  w.ready = true;
  w.coins = [{ coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.025', volume: '5000000' }];
  w.positions = [];
  w.orders = [];
  w.cash = { spot: '2500', futures: '1500' };
  w.held = { BTC: '0.2' };
  w.feeBps = { spot: '10', perp: '5' };
}

describe('a half-filled money form left open', () => {
  let host: HTMLDivElement;
  let root: Root;
  const sent: string[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    sent.length = 0;
    vi.stubGlobal('fetch', (url: string) => {
      sent.push(url);
      return new Promise(() => undefined);
    });
    seed();
    setMine({ recent: [], words: [] });
    setUi({ left: null });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
  });
  afterEach(() => {
    act(() => setQuery(''));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const doc = () => host.ownerDocument;
  const leftRow = () => doc().querySelector('#bx-list [aria-label="You left this open"] [role="option"]');
  const leaveDeposit = () => {
    act(() => openBox());
    act(() => openForm({ form: 'deposit', amount: '50' }));
    expect(getUi().stack.at(-1)?.v).toBe('form');
    act(() => closeBox(false));
  };
  const reopenGrown = () => {
    act(() => openBox());
    act(() => setUi({ grown: true, at: null }));
  };

  // Catches: an abandoned money form being offered back long after it was left
  it('is offered back until 10 minutes after it was left, and not at 10 minutes', () => {
    leaveDeposit();
    act(() => void vi.advanceTimersByTime(LEFT_OPEN_MS - 1_000));
    reopenGrown();
    expect(leftRow()).not.toBeNull();
    act(() => closeBox(false));
    act(() => void vi.advanceTimersByTime(1_000));
    reopenGrown();
    expect(leftRow()).toBeNull();
    expect(doc().querySelector('[data-bx="more-of-it"]')?.textContent ?? '').not.toMatch(/^Go on/);
  });

  // Catches: the left form surviving a reload through storage
  it('is never kept across a reload', async () => {
    leaveDeposit();
    const stored = [...Object.values(localStorage), ...Object.values(sessionStorage)].join('\n');
    expect(stored).not.toMatch(/deposit/);
    vi.resetModules();
    const fresh = await import('./ui');
    expect(fresh.getUi().left).toBeNull();
    expect(fresh.leftOpen()).toBeNull();
  });

  // Catches: reopening the left form landing on its review, a step from sending
  it('reopening it opens the form, never the review, and sends nothing', () => {
    leaveDeposit();
    reopenGrown();
    const row = leftRow() as HTMLElement | null;
    expect(row).not.toBeNull();
    act(() => setUi({ at: Number(row!.id.replace('bx-o-', '')) }));
    const input = doc().querySelector<HTMLInputElement>('.bx-in input')!;
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(getUi().stack.at(-1)).toMatchObject({ v: 'form', spec: { form: 'deposit', amount: '50' } });
    expect(sent.filter((u) => u.includes('/__demo/'))).toEqual([]);
  });
});
