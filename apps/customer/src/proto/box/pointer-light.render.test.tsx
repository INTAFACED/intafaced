// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { setMine } from './mine';
import { getWorld } from './store';
import { closeBox, getUi, openBox, setQuery, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TALL = 40;

describe('the pointer highlight', () => {
  let host: HTMLDivElement;
  let root: Root;
  let asked: number[];
  beforeEach(() => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    const w = getWorld();
    w.ready = true;
    w.coins = ['BTC', 'ETH', 'SOL', 'AVAX', 'ADA', 'DOGE'].map((coin) => ({
      coin,
      name: `${coin} coin`,
      perp: `${coin}-PERP`,
      spot: `${coin}-USDC`,
      last: '100',
      change: '0.01',
      volume: '1000',
    }));
    w.positions = [];
    w.orders = [];
    setMine({ recent: [], words: [] });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
    act(() => openBox('coin'));
    expect(rows().length).toBeGreaterThan(6);
    asked = [];
    document.elementFromPoint = (_x: number, y: number) => {
      asked.push(y);
      return rows()[Math.floor(y / TALL)] ?? null;
    };
    key('Shift');
    clear();
  });
  afterEach(() => {
    act(() => setQuery(''));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const rows = () => [...document.querySelectorAll<HTMLElement>('#bx-list .bx-row')];
  const at = (state: string) => rows().flatMap((r, i) => (r.dataset.pointed === state ? [i] : []));
  const key = (k: string) =>
    act(() => void document.querySelector('.bx-in input')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
  const move = (y: number, to: Element = rows()[Math.floor(y / TALL)]!) =>
    act(() => void to.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 5, clientY: y })));
  const middle = (i: number) => i * TALL + TALL / 2;
  const clear = () => {
    move(1, document.body);
    act(() => void window.dispatchEvent(new Event('blur')));
    move(2, document.body);
  };
  const settle = () => {
    for (const r of rows()) r.dispatchEvent(new Event('animationend', { bubbles: true }));
  };

  // Catches: a row the pointer leaves going dark at once, or the selected row fading
  it('lights the row under the pointer, and the row it leaves fades out, except the selected one', () => {
    move(middle(2));
    expect(at('on')).toEqual([2]);
    move(middle(3));
    expect(at('on')).toEqual([3]);
    expect(at('left')).toEqual([2]);
    settle();
    expect(at('left')).toEqual([]);
    act(() => setUi({ at: 3 }));
    settle();
    move(middle(3) + 1);
    move(middle(4));
    expect(rows()[3]!.getAttribute('aria-selected')).toBe('true');
    expect(at('left')).toEqual([]);
  });

  // Catches: the last row staying lit, or going dark at once, when the pointer leaves the list or the window
  it('fades the last row when the pointer leaves the list or the window', () => {
    move(middle(2));
    move(900, document.body);
    expect([at('on'), at('left')]).toEqual([[], [2]]);
    settle();
    move(middle(4));
    act(() => void rows()[4]!.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null })));
    expect([at('on'), at('left')]).toEqual([[], [4]]);
  });

  // Catches: a fast pointer skipping the rows between two reports, or sampling without an end
  it('a jump lights and fades every row on its path, at most 48 places', () => {
    move(middle(1));
    settle();
    asked = [];
    move(middle(5));
    expect(at('on')).toEqual([5]);
    expect(at('left')).toEqual([1, 2, 3, 4]);
    const steps = asked.map((y, i) => y - (asked[i - 1] ?? middle(1)));
    expect(Math.max(...steps)).toBeLessThanOrEqual(18);
    asked = [];
    move(100_000, rows()[6]);
    expect(asked.length).toBeGreaterThan(40);
    expect(asked.length).toBeLessThanOrEqual(48);
  });

  // Catches: a highlight staying after a key or a scroll, a lone modifier clearing it, or a resting pointer lighting again
  it('a key or a scroll clears it at once until the pointer really moves; a lone modifier does not', () => {
    const off = [() => key('ArrowDown'), () => act(() => void document.getElementById('bx-list')!.dispatchEvent(new Event('scroll')))];
    for (const [i, clearIt] of off.entries()) {
      const y = middle(3) + i * 3;
      move(y);
      for (const modifier of ['Shift', 'Control', 'Alt', 'Meta']) key(modifier);
      expect(at('on')).toEqual([3]);
      clearIt();
      expect([at('on'), at('left')]).toEqual([[], []]);
      move(y);
      expect(at('on')).toEqual([]);
      move(y + 1);
      expect(at('on')).toEqual([3]);
    }
    expect(getUi().stack).toEqual([{ v: 'list' }]);
  });

  // Catches: the first pointer report after the window gets focus back lighting a row
  it('losing the focus clears it, the first report after that only records, the second lights', () => {
    move(middle(3));
    act(() => void window.dispatchEvent(new Event('blur')));
    expect([at('on'), at('left')]).toEqual([[], []]);
    move(middle(4));
    expect([at('on'), at('left')]).toEqual([[], []]);
    move(middle(4) + 2);
    expect(at('on')).toEqual([4]);
  });

  // Catches: rows that appear or change under a resting pointer lighting up
  it('rows that change under a resting pointer do not light', () => {
    move(middle(2));
    act(() => setQuery('btc'));
    expect([at('on'), at('left')]).toEqual([[], []]);
    move(middle(2), rows()[0]);
    expect(at('on')).toEqual([]);
    move(middle(0), rows()[0]);
    expect(at('on')).toEqual([0]);
  });
});
