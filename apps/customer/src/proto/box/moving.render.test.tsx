// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { setMine } from './mine';
import { getWorld } from './store';
import { closeBox, getUi, openBox, setQuery, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const coin = (c: string, name: string, change: string) => ({
  coin: c,
  name,
  perp: `${c}-PERP`,
  spot: `${c}-USDC`,
  last: '100',
  change,
  volume: '1000',
});

function seed() {
  const w = getWorld();
  w.ready = true;
  w.coins = [
    coin('BTC', 'Bitcoin', '0.03'),
    coin('ETH', 'Ethereum', '0.02'),
    coin('SOL', 'Solana', '0.01'),
    coin('AVAX', 'Avalanche', '0.04'),
    coin('ADA', 'Cardano', '0.05'),
    coin('DOGE', 'Dogecoin', '0.06'),
  ];
  w.positions = [];
  w.orders = [];
  w.cash = { spot: '2500', futures: '1500' };
  w.held = {};
  w.feeBps = { spot: '10', perp: '5' };
}

describe('moving through the box', () => {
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
    act(() => setQuery(''));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const doc = () => host.ownerDocument;
  const input = () => doc().querySelector<HTMLInputElement>('.bx input')!;
  const press = (key: string, more: KeyboardEventInit = {}) =>
    act(() => void input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })));
  const options = () => [...doc().querySelectorAll<HTMLElement>('#bx-list [role="option"]')];
  const cards = () => doc().querySelectorAll('.bx-gl > [role="option"]').length;
  const selected = () => doc().querySelector('#bx-list [role="option"][aria-selected="true"] b')?.textContent ?? null;
  const sends = () => sent.filter((u) => u.includes('/__demo/'));

  // Catches: Option+arrows moving one row, wrapping, or acting on what they land on
  it('Option+Down and Option+Up move five rows, stop at the ends, and never open or send anything', () => {
    act(() => openBox());
    act(() => setQuery('a'));
    const count = options().length;
    expect(count).toBeGreaterThan(6);
    expect(getUi().at).toBeNull();
    press('ArrowDown');
    expect(getUi().at).toBe(1);
    press('ArrowDown', { altKey: true });
    expect(getUi().at).toBe(Math.min(count - 1, 6));
    for (let i = 0; i < 5; i += 1) press('ArrowDown', { altKey: true });
    expect(getUi().at).toBe(count - 1);
    press('ArrowUp', { altKey: true });
    expect(getUi().at).toBe(Math.max(0, count - 6));
    for (let i = 0; i < 5; i += 1) press('ArrowUp', { altKey: true });
    expect(getUi().at).toBe(0);
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    expect(sends()).toEqual([]);
  });

  // Catches: Page Down jumping instead of gliding
  it('Page Down and Page Up glide', () => {
    act(() => openBox());
    act(() => setQuery('a'));
    const asked: ScrollToOptions[] = [];
    const list = doc().getElementById('bx-list')!;
    list.scrollBy = ((o: ScrollToOptions) => void asked.push(o)) as typeof list.scrollBy;
    press('PageDown');
    press('PageUp');
    expect(asked.map((o) => o.behavior)).toEqual(['smooth', 'smooth']);
    expect(Math.sign(asked[0]!.top!)).toBe(1);
    expect(Math.sign(asked[1]!.top!)).toBe(-1);
  });

  // Catches: the cards wrapping round from the last to the first, or the other way
  it('the cards stop at both ends', () => {
    act(() => openBox());
    const last = cards() - 1;
    expect(last).toBeGreaterThan(0);
    act(() => setUi({ at: 0 }));
    press('ArrowLeft');
    expect(getUi().at).toBe(0);
    act(() => setUi({ at: last }));
    press('ArrowRight');
    expect(getUi().at).toBe(last);
    press('ArrowLeft');
    expect(getUi().at).toBe(last - 1);
  });

  // Catches: Up in an empty box with no earlier searches always landing on card 1 instead of the card chosen last
  it('with no earlier searches, Up from the first row of the empty box returns to the card chosen last', () => {
    act(() => openBox());
    const first = cards();
    act(() => setUi({ at: 2 }));
    press('ArrowDown');
    expect(getUi().at).toBe(first);
    press('ArrowUp');
    expect(getUi().at).toBe(2);
  });

  // Catches: the card chosen last being kept after the box closed, so Up goes to it instead of to the first card
  it('Up from the first row goes to the first card again once the box was closed', () => {
    act(() => openBox());
    press('ArrowUp');
    press('ArrowRight');
    expect(getUi().at).toBe(1);
    press('ArrowDown');
    act(() => closeBox(false));
    act(() => openBox());
    act(() => setUi({ at: null, grown: false }));
    press('ArrowUp');
    expect(getUi().at).toBe(0);
  });

  // Catches: Up on the first row of the empty box going to a card when there are earlier searches to recall
  it('with earlier searches, one Up on the first row of the empty box recalls the last search', () => {
    setMine({ recent: ['eth', 'btc'] });
    act(() => openBox());
    act(() => setUi({ at: 2 }));
    act(() => setUi({ at: cards() }));
    press('ArrowUp');
    expect(getUi().query).toBe('eth');
  });

  // Catches: Up on the first typed result jumping to a card or replacing the typed text
  it('with text in the field, Up on the first result stays there and keeps the text', () => {
    setMine({ recent: ['eth'] });
    act(() => openBox());
    act(() => setQuery('bit'));
    expect(cards()).toBe(0);
    press('ArrowDown');
    press('ArrowUp');
    press('ArrowUp');
    expect(getUi().at).toBe(0);
    expect(getUi().query).toBe('bit');
  });

  // Catches: the small box dead-ending at its last row, or growing into an open form
  it('Down past the small list grows it to the full list with a result selected, and opens nothing', () => {
    act(() => openBox());
    const first = cards();
    expect(getUi().grown).toBe(false);
    for (let i = 0; i < options().length - first - 1; i += 1) press('ArrowDown');
    expect(getUi().grown).toBe(false);
    press('ArrowDown');
    expect(getUi().grown).toBe(true);
    expect(getUi().at).toBe(first);
    expect(doc().querySelector('#bx-list .bx-row[aria-selected="true"]')).not.toBeNull();
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    expect(sends()).toEqual([]);
  });

  // Catches: an index of the small list used in the grown one, whose rows stand elsewhere
  it('growing the list lands on the row that was asked for, also when its searches go away', () => {
    setMine({ recent: ['eth', 'btc'] });
    act(() => openBox());
    expect(selected()).toBe('eth');
    press('ArrowDown', { metaKey: true });
    expect(getUi().grown).toBe(true);
    expect(selected()).toBe('Buy or sell');
    press('ArrowDown');
    expect(selected()).toBe('Deposit');
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    expect(sends()).toEqual([]);
  });

  // Catches: an arrow or a click doing nothing, or moving two rows, after rows arrived above the selected one
  it('keeps the selected row when rows arrive above it, and the next arrow or click moves from there', () => {
    const arrive = () => {
      act(() => setMine({ recent: [] }));
      act(() => openBox());
      press('ArrowDown');
      expect(selected()).toBe('Deposit');
      act(() => setMine({ recent: ['eth'] }));
      expect(selected()).toBe('Deposit');
    };
    const leave = () => {
      act(() => setUi({ at: null }));
      act(() => closeBox(false));
    };
    arrive();
    press('ArrowUp');
    expect(selected()).toBe('Buy or sell');
    press('ArrowDown');
    expect(selected()).toBe('Deposit');
    leave();
    arrive();
    press('ArrowDown');
    expect(selected()).toBe('Move between your accounts');
    leave();
    arrive();
    act(() =>
      options()
        .find((o) => o.textContent?.startsWith('Buy or sell'))!
        .click(),
    );
    expect(selected()).toBe('Buy or sell');
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    expect(sends()).toEqual([]);
  });

  // Catches: the kept keys changing: Control+Up on a card still goes to card 1
  it('keeps Control+Up on a card going to card 1', () => {
    act(() => openBox());
    act(() => setUi({ at: 2 }));
    press('ArrowUp', { ctrlKey: true });
    expect(getUi().at).toBe(0);
  });

  // Catches: the last row stopping short, leaving list padding under the bottom bar
  it('selecting the last row scrolls the list to its very end', () => {
    act(() => openBox());
    act(() => setQuery('a'));
    const list = doc().getElementById('bx-list')!;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 900 });
    let top = 0;
    Object.defineProperty(list, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
      },
    });
    act(() => setUi({ at: options().length - 1 }));
    expect(top).toBe(900);
  });
});
