// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { setMine } from './mine';
import { getWorld } from './store';
import { closeBox, getUi, openBox, setQuery, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function seed() {
  const w = getWorld();
  w.ready = true;
  w.coins = [
    { coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.025', volume: '5000000' },
    { coin: 'ETH', name: 'Ethereum', perp: 'ETH-PERP', spot: 'ETH-USDC', last: '3000', change: '0.01', volume: '4000000' },
  ];
  w.positions = [];
  w.orders = [];
  w.cash = { spot: '2500', futures: '1500' };
  w.held = { BTC: '0.2' };
  w.feeBps = { spot: '10', perp: '5' };
}

describe('the empty box lists recent searches and suggestions', () => {
  let host: HTMLDivElement;
  let root: Root;
  const sent: string[] = [];
  const setWidth = (width: number) =>
    (window as { happyDOM?: { setViewport: (v: { width: number; height: number }) => void } }).happyDOM!.setViewport({
      width,
      height: 800,
    });
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal('fetch', (url: string) => {
      sent.push(url);
      return new Promise(() => undefined);
    });
    seed();
    setWidth(1280);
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
  });

  const doc = () => host.ownerDocument;
  const input = () => doc().querySelector<HTMLInputElement>('.bx input')!;
  const press = (key: string, more: KeyboardEventInit = {}, at: Element = doc().activeElement ?? input()) =>
    act(() => void at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })));
  const rows = () => [...doc().querySelectorAll<HTMLElement>('.bx-body .bx-row')];
  const selected = () => doc().querySelector<HTMLElement>('.bx-body [aria-selected="true"]');
  const sends = () => sent.filter((u) => u.includes('/__demo/'));

  // Catches: the empty box opening with nothing selected, so Enter does nothing at once
  it('selects the first row under the cards', () => {
    setMine({ recent: ['eth', 'deposit 50'] });
    act(() => openBox());
    expect(rows().length).toBeGreaterThan(0);
    expect(selected()?.classList.contains('bx-row')).toBe(true);
    expect(selected()).toBe(rows()[0]);
    expect(selected()?.textContent).toMatch(/^eth/);
  });

  // Catches: a recent search row acting on what it once found instead of only filling the field
  it('Enter on a recent search fills the field and opens nothing', () => {
    setMine({ recent: ['deposit 50'] });
    act(() => openBox());
    press('Enter', {}, input());
    expect(getUi().query).toBe('deposit 50');
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    expect(sends()).toEqual([]);
  });

  // Catches: a money suggestion sending on Enter, or a held Enter going on past the form or review
  it('Enter on a money row opens its form or review only, and a held Enter does nothing more', () => {
    act(() => openBox());
    const deposit = rows().findIndex((r) => (r.textContent ?? '').startsWith('Deposit'));
    expect(deposit).toBeGreaterThan(-1);
    const id = rows()[deposit]!.id;
    act(() => setUi({ at: Number(id.replace('bx-o-', '')) }));
    press('Enter', {}, input());
    const opened = getUi().stack.at(-1)!;
    expect(['form', 'review']).toContain(opened.v);
    for (let i = 0; i < 5; i += 1) press('Enter', { repeat: true });
    expect(getUi().stack.at(-1)).toEqual(opened);
    expect(getUi().stack).toHaveLength(2);
    expect(sends()).toEqual([]);
  });

  // Catches: a half-done order the person left being offered again as a suggestion
  it('takes no row from a restored half-done order', () => {
    act(() => setUi({ left: { form: 'trade', side: 'buy', coin: 'BTC', amount: '25', unit: 'usdc' } }));
    act(() => openBox());
    expect(rows().length).toBeGreaterThan(0);
    expect(doc().querySelector('#bx-list [aria-label="You left this open"]')).toBeNull();
    expect(rows().some((r) => /BTC/.test(r.textContent ?? '') && /25/.test(r.textContent ?? ''))).toBe(false);
  });

  // Catches: the list outgrowing its room: up to 6 rows on a laptop, 4 on a phone, and no lone ⋯ in it
  it('lists at most 6 rows on a laptop and 4 on a phone, with no ⋯ buttons', () => {
    setMine({ recent: ['a1', 'a2', 'a3', 'a4'] });
    act(() => openBox());
    expect(rows().length).toBeLessThanOrEqual(6);
    expect(rows().filter((r) => (r.textContent ?? '').endsWith('Search'))).toHaveLength(3);
    expect(doc().querySelector('.bx-body [data-bx="dots"]')).toBeNull();
    act(() => closeBox(false));
    act(() => setQuery(''));
    setWidth(390);
    act(() => root.render(<Box key="phone" />));
    act(() => openBox());
    expect(rows().length).toBeLessThanOrEqual(4);
    expect(input().placeholder).toBe('Find or do anything');
  });
});
