// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { apply, getWorld } from './store';
import { closeBox, getUi, openBox, push, setQuery, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function seed() {
  const w = getWorld();
  w.ready = true;
  w.coins = [{ coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.025', volume: '5000000' }];
  w.positions = [
    {
      symbol: 'BTC-PERP',
      coin: 'BTC',
      side: 'long',
      size: '0.5',
      entryPrice: '58000',
      markPrice: '60000',
      unrealisedPnl: '1000',
      margin: '3000',
      leverageBps: 100000,
    },
  ];
  w.orders = [];
  w.cash = { spot: '2500', futures: '1500' };
  w.held = { BTC: '0.2' };
  w.feeBps = { spot: '10', perp: '5' };
}

describe('a selected market, position or order row that vanishes', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    seed();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
  });
  afterEach(() => {
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  // Catches: a neighbour inheriting the selection of a position row that closed, so Enter acts on something never chosen
  it('is lost, not passed to a neighbour: Enter opens no form or review', () => {
    act(() => openBox());
    act(() => setQuery('btc'));
    const options = () => [...host.ownerDocument.querySelectorAll<HTMLElement>('.bx [role="option"]')];
    const position = options().findIndex((o) => /long/i.test(o.textContent ?? ''));
    expect(position).toBeGreaterThan(-1);
    act(() => setUi({ at: position }));
    expect(options()[position]?.getAttribute('aria-selected')).toBe('true');

    act(() => apply.close('BTC-PERP', 'all', 0n, 0n));
    expect(getWorld().positions).toEqual([]);
    expect(options().some((o) => o.getAttribute('aria-selected') === 'true')).toBe(false);

    const input = host.ownerDocument.querySelector<HTMLInputElement>('.bx input')!;
    for (const key of [{ key: 'Enter' }, { key: 'Enter', ctrlKey: true }, { key: 'k', ctrlKey: true }])
      act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true })));
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    expect(getUi().menu).toBeNull();

    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })));
    expect(options().some((o) => o.getAttribute('aria-selected') === 'true')).toBe(true);
  });

  // Catches: a review whose position closed drawing nothing, or still offering to send
  it('draws a plain refusal when the review is drawn after its position is gone', () => {
    act(() => openBox());
    act(() => push({ v: 'review', spec: { form: 'close', symbol: 'BTC-PERP', part: 'all' } }, false));
    expect(host.ownerDocument.querySelector('.bx-review')?.textContent).toMatch(/Close/);
    act(() => apply.close('BTC-PERP', 'all', 0n, 0n));
    const review = host.ownerDocument.querySelector('.bx-review');
    expect(review?.querySelector('[role="alert"]')?.textContent).toBe('This position is no longer open. Nothing was sent.');
    expect(review?.querySelector('button')).toBeNull();
  });
});
