// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigate } from '../../app/location';
import { Box } from './Box';
import { setMine } from './mine';
import { getWorld } from './store';
import { closeBox, closePageMenu, getUi, openBox, openMenu, openPageMenu, setQuery, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LONG = {
  symbol: 'BTC-PERP',
  coin: 'BTC',
  side: 'long',
  size: '0.5',
  entryPrice: '50000',
  markPrice: '60000',
  leverageBps: 100_000,
  margin: '5',
  unrealisedPnl: '5',
};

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

const BTC = { kind: 'coin', coin: 'BTC' } as const;

describe('the action menu', () => {
  let host: HTMLDivElement;
  let root: Root;
  const sent: string[] = [];
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal('fetch', (url: string) => {
      sent.push(url);
      return new Promise(() => undefined);
    });
    seed();
    setMine({ recent: [], words: [] });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
  });
  afterEach(() => {
    act(() => setUi({ menu: null }));
    act(() => setQuery(''));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const doc = () => host.ownerDocument;
  const menuInput = () => doc().querySelector<HTMLInputElement>('.bx-act input')!;
  const mainInput = () => doc().querySelector<HTMLInputElement>('.bx-in input')!;
  const press = (key: string, more: KeyboardEventInit = {}, at: Element = menuInput()) =>
    act(() => void at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })));
  const escape = () => press('Escape');
  const type = (text: string) =>
    act(() => {
      const field = menuInput();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const rows = () => [...doc().querySelectorAll<HTMLElement>('#bx-actlist [role="option"]')];
  const names = () => rows().map((r) => r.querySelector('b')?.textContent ?? '');
  const pointer = (type: string, el: Element, more: PointerEventInit = {}) =>
    act(() => void el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 1, clientY: 1, button: 0, ...more })));
  const sends = () => sent.filter((u) => u.includes('/__demo/'));
  const top = () => getUi().stack.at(-1)!;

  // Catches: one Esc throwing away the menu and its text together
  it('Esc with text clears the text first, and a second Esc closes the menu', () => {
    act(() => openBox());
    act(() => openMenu(BTC));
    type('buy');
    escape();
    expect(getUi().menu?.typed).toBe('');
    expect(rows().length).toBeGreaterThan(1);
    escape();
    expect(getUi().menu).toBeNull();
    expect(getUi().open).toBe(true);
  });

  // Catches: the search text coming back unmarked, so the next letter is added to it
  it('after Esc closes the menu, the search text comes back selected', () => {
    act(() => openBox());
    act(() => setQuery('btc'));
    act(() => openMenu(BTC));
    escape();
    expect(doc().activeElement).toBe(mainInput());
    expect([mainInput().selectionStart, mainInput().selectionEnd]).toEqual([0, 3]);
  });

  // Catches: the menu keeping its old height around a filtered or empty list
  it('shrinks to fit when filtered or when nothing matches', () => {
    act(() => openBox());
    act(() => openMenu(BTC));
    const panel = doc().querySelector<HTMLElement>('.bx-act')!;
    panel.style.minBlockSize = '400px';
    type('qqzz');
    expect(rows()).toHaveLength(0);
    expect(panel.style.minBlockSize).toBe('');
  });

  // Catches: an accent hiding an action
  it('ignores accents: "bûy" finds Buy', () => {
    act(() => openBox());
    act(() => openMenu(BTC));
    type('bûy');
    expect(names()[0]).toMatch(/^Buy/);
  });

  // Catches: plain hover moving the selection, or a moved pointer not moving it
  it('a moved pointer moves the selection; a resting one does not', () => {
    act(() => openBox());
    act(() => openMenu(BTC));
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })));
    pointer('pointermove', rows()[2]!, { clientX: 7, clientY: 7 });
    expect(getUi().menu?.at).toBe(2);
    press('ArrowDown');
    expect(getUi().menu?.at).toBe(3);
    pointer('pointermove', rows()[2]!, { clientX: 7, clientY: 7 });
    expect(getUi().menu?.at).toBe(3);
  });

  // Catches: a release running the pressed action, a right or Control release running anything, or a release sending money
  it('runs the action under the pointer at release, opening a money action only up to its review', () => {
    act(() => openBox());
    act(() => openMenu(BTC));
    const buy = rows().findIndex((r) => (r.textContent ?? '').startsWith('Buy'));
    const other = buy === 0 ? 1 : 0;
    pointer('pointerdown', rows()[other]!, { button: 2 });
    pointer('pointerup', rows()[buy]!, { button: 2 });
    pointer('pointerdown', rows()[other]!);
    pointer('pointerup', rows()[buy]!, { button: 2 });
    pointer('pointerdown', rows()[other]!);
    pointer('pointerup', rows()[buy]!, { ctrlKey: true });
    expect(getUi().menu).not.toBeNull();
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    pointer('pointerdown', rows()[other]!);
    pointer('pointerup', rows()[buy]!);
    expect(['form', 'review']).toContain(top().v);
    expect(top().v === 'form' || top().v === 'review' ? top() : null).toMatchObject({ spec: { form: 'trade', coin: 'BTC' } });
    expect(sends()).toEqual([]);
  });

  // Catches: a chosen menu row redrawing under the selection before the box closes, so an Enter then runs the row that moved up
  it('once a row is chosen, the menu holds still and ignores Enter, Command+K and arrows until it closes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    const page = location.pathname;
    act(() => openBox());
    act(() => openMenu(BTC));
    const before = names();
    const open = rows().findIndex((r) => (r.textContent ?? '').startsWith('Open Bitcoin'));
    expect(open).toBeGreaterThan(-1);
    pointer('pointerdown', rows()[open]!);
    pointer('pointerup', rows()[open]!);
    const input = menuInput();
    if (getUi().open) expect(names()).toEqual(before);
    press('Enter', {}, input);
    press('ArrowDown', {}, input);
    press('k', { metaKey: true }, input);
    await act(() => vi.advanceTimersByTimeAsync(16));
    press('Enter', {}, input);
    if (getUi().open) expect(names()).toEqual(before);
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(getUi().open).toBe(false);
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    expect(sends()).toEqual([]);
    act(() => navigate(page));
  });

  // Catches: the menu keeping its selection by place, so when a row above leaves, the next action slides under it
  it('keeps the selected action itself when a row above it leaves the menu', () => {
    getWorld().positions = [LONG as never];
    act(() => openBox());
    act(() => openMenu(BTC));
    const above = names().findIndex((x) => x.startsWith('Close half'));
    expect(above).toBeGreaterThan(0);
    const below = names().indexOf('Tell me at a price');
    expect(below).toBeGreaterThan(above);
    for (let i = 0; i < below; i += 1) press('ArrowDown');
    const picked = names()[getUi().menu!.at];
    getWorld().positions = [];
    act(() => setUi({ menu: { ...getUi().menu! } }));
    expect(names().some((x) => x.startsWith('Close half'))).toBe(false);
    const selected = rows()
      .find((r) => r.getAttribute('aria-selected') === 'true')
      ?.querySelector('b')?.textContent;
    expect(selected).toBe(picked);
    expect(names()[getUi().menu!.at]).toBe(picked);
  });

  // Catches: the menu starting with Buy on the coin's own page, where Enter on the row still opens the page
  it('starts with Open on the coin’s own page too, and the page’s own menu leaves it out', async () => {
    const page = location.pathname;
    act(() => navigate('/coin/BTC'));
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    press('k', { ctrlKey: true }, mainInput());
    expect(names().slice(0, 2)).toEqual(['Open Bitcoin', 'Buy']);
    press('Enter');
    await act(() => vi.waitFor(() => expect(getUi().open).toBe(false)));
    expect(location.pathname).toBe('/coin/BTC');
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    press('Enter', { ctrlKey: true }, mainInput());
    expect(top()).toMatchObject({ v: 'form', spec: { form: 'trade', side: 'buy', coin: 'BTC' } });
    act(() => closeBox(false));
    act(() => openPageMenu(BTC, 10, 10));
    expect(doc().querySelector('.bx-menu')!.textContent).not.toContain('Open Bitcoin');
    act(() => closePageMenu());
    expect(sends()).toEqual([]);
    act(() => navigate(page));
  });

  // Catches: Tab leaving the menu
  it('keeps Tab inside the menu', () => {
    act(() => openBox());
    act(() => openMenu(BTC));
    const field = menuInput();
    press('Tab');
    expect(doc().activeElement).toBe(field);
    press('Tab', { shiftKey: true });
    expect(doc().activeElement).toBe(field);
    expect(getUi().menu).not.toBeNull();
  });

  // Catches: the left key or Backspace leaving a sub-list
  it('the left key and Backspace do not leave a sub-list', () => {
    act(() => openBox());
    act(() => openMenu(BTC));
    type('short word');
    press('Enter');
    expect(getUi().menu?.set).toBe('word');
    const listed = names();
    press('ArrowLeft');
    expect(getUi().menu?.set).toBe('word');
    press('Backspace');
    expect(getUi().menu?.set).toBe('word');
    expect(names()).toEqual(listed);
  });

  // Catches: Esc from a sub-list dropping the text and the action it was opened from
  it('Esc from a sub-list returns to the text and the action left', () => {
    act(() => openBox());
    act(() => openMenu(BTC));
    type('short');
    const at = names().findIndex((n) => n.startsWith('Give one a short word'));
    act(() => setUi({ menu: { ...getUi().menu!, at } }));
    press('Enter');
    expect(getUi().menu?.set).toBe('word');
    escape();
    expect(getUi().menu?.set).toBeUndefined();
    expect(getUi().menu?.typed).toBe('short');
    expect(getUi().menu?.at).toBe(at);
  });

  // Catches: Command+number running a hidden action, running twice, or sending money
  it('Command+number runs that visible action, a money one only up to its review', () => {
    act(() => openBox());
    act(() => openMenu(BTC));
    type('buy');
    expect(names()[0]).toMatch(/^Buy/);
    press('1', { ctrlKey: true, repeat: false });
    expect(['form', 'review']).toContain(top().v);
    const opened = top();
    press('1', { ctrlKey: true, repeat: true }, doc().activeElement ?? doc().body);
    expect(top()).toEqual(opened);
    expect(sends()).toEqual([]);
  });

  // Catches: the menu's first action differing from what Enter does on the row
  it("the menu's first action is what Enter does on that row", () => {
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    const row = getUi().at ?? 0;
    expect(row).toBe(0);
    press('k', { ctrlKey: true }, mainInput());
    expect(names()[0]).toBe('Open Bitcoin');
    act(() => setUi({ menu: null }));
    act(() => openMenu(BTC, 'sell'));
    expect(names()[0]).toMatch(/^Sell/);
  });

  // Catches: Command+K closing the empty box instead of opening the selected row's menu; Control+Command+K too
  it('Command+K in the empty box opens the menu for the selected row; Control+Command+K too', () => {
    act(() => openBox());
    act(() => setUi({ at: 0 }));
    press('k', { metaKey: true }, mainInput());
    expect(getUi().open).toBe(true);
    expect(getUi().menu?.thing).toBeTruthy();
    act(() => setUi({ menu: null }));
    press('k', { metaKey: true, ctrlKey: true }, mainInput());
    expect(getUi().menu).not.toBeNull();
    expect(sends()).toEqual([]);
  });
});
