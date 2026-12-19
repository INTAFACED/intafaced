// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { getMine, setMine } from './mine';
import { getWorld } from './store';
import { closeStudio } from './studio';
import { closeBox, dropToast, getUi, openBox, openForm, openMenu, push, setQuery, setUi } from './ui';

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
const LONG = {
  id: 'p1',
  symbol: 'BTC-PERP',
  coin: 'BTC',
  side: 'long' as const,
  size: '0.5',
  entryPrice: '90',
  markPrice: '100',
  leverageBps: 100_000,
  margin: '5',
  unrealisedPnl: '5',
  liquidationPrice: '50',
};

function seed() {
  const w = getWorld();
  w.ready = true;
  w.readAt = 1_000_000_000;
  w.coins = [
    coin('BTC', 'Bitcoin', '0.03'),
    coin('ETH', 'Ethereum', '0.02'),
    coin('SOL', 'Solana', '0.01'),
    coin('ADA', 'Cardano', '0.05'),
  ];
  w.positions = [];
  w.orders = [];
  w.cash = { spot: '2500', futures: '1500' };
  w.held = { BTC: '1' };
  w.feeBps = { spot: '10', perp: '5' };
}

describe('the shortcuts', () => {
  let host: HTMLDivElement;
  let root: Root;
  const sent: string[] = [];
  const copied: string[] = [];
  const draw = () => act(() => root.render(<Box />));
  beforeEach(() => {
    sent.length = 0;
    copied.length = 0;
    history.replaceState(null, '', '/home');
    vi.stubGlobal('fetch', (url: string) => {
      sent.push(url);
      return new Promise(() => undefined);
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (t: string) => (copied.push(t), Promise.resolve()) },
    });
    seed();
    setMine({ recent: [], words: [], watched: [], pins: [], keys: {} });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    draw();
  });
  afterEach(() => {
    act(() => {
      setUi({ menu: null });
      for (const t of getUi().toasts) dropToast(t.id);
      setQuery('');
      closeBox(false);
    });
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const doc = () => host.ownerDocument;
  const input = () => doc().querySelector<HTMLInputElement>('.bx-in input')!;
  const press = (key: string, more: KeyboardEventInit = {}, at: Element = doc().activeElement ?? doc().body) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
    act(() => void at.dispatchEvent(event));
    return event;
  };
  const top = () => getUi().stack.at(-1)!;
  const sends = () => sent.filter((u) => u.includes('/__demo/'));
  const cardNames = () => [...doc().querySelectorAll('.bx-gl > .bx-w > small:first-child .bx-cut')].map((x) => x.textContent);
  const selectedText = () => doc().querySelector('#bx-list [aria-selected="true"]')?.textContent ?? '';
  const titles = () => getUi().toasts.map((t) => t.title);

  // Catches: Command K only working where the key sends a Latin k, or working by the place of K on another layout
  it('Command K goes by the character, and by the place when the keyboard is not Latin', () => {
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    press('л', { code: 'KeyK', metaKey: true });
    expect(getUi().menu).not.toBeNull();
    act(() => setUi({ menu: null }));
    press('t', { code: 'KeyK', metaKey: true });
    expect(getUi().menu).toBeNull();
    press('k', { code: 'KeyV', metaKey: true });
    expect(getUi().menu).not.toBeNull();
  });

  // Catches: Command and a digit needing Shift on a French keyboard
  it('Command and a digit goes by the place, for the cards and for the action menu', () => {
    act(() => openBox());
    press('é', { code: 'Digit2', metaKey: true });
    expect(location.pathname).toBe('/coin/ADA');
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
    const third = doc().querySelectorAll('#bx-actlist .bx-row b')[2]!.textContent;
    expect(third).toBe('Sell');
    press('"', { code: 'Digit3', metaKey: true });
    expect(top()).toMatchObject({ v: 'form', spec: { side: 'sell' } });
    expect(sends()).toEqual([]);
  });

  // Catches: a card under an open form or review still being opened by its number
  it('card keys do nothing while a form or a menu is open', () => {
    act(() => openBox());
    act(() => openForm({ form: 'trade', side: 'buy', coin: 'BTC' }));
    const path = location.pathname;
    press('1', { code: 'Digit1', metaKey: true });
    press('¡', { code: 'Digit1', metaKey: true, altKey: true });
    expect(location.pathname).toBe(path);
    expect(top().v).toBe('form');
  });

  // Catches: Option Command and a digit doing nothing, or missing on a keyboard where Option changes the character
  it('Option Command and a digit opens that card; 0 is the tenth and does nothing here', () => {
    act(() => openBox());
    press('º', { code: 'Digit0', metaKey: true, altKey: true });
    expect(getUi().open).toBe(true);
    press('™', { code: 'Digit2', metaKey: true, altKey: true });
    expect(location.pathname).toBe('/coin/ADA');
    expect(sends()).toEqual([]);
  });

  // Catches: AltGr typing on Windows being read as Control and Option
  it('AltGr and a digit still types', () => {
    act(() => openBox());
    const event = new KeyboardEvent('keydown', { key: '@', code: 'Digit2', ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
    Object.defineProperty(event, 'getModifierState', { value: (k: string) => k === 'AltGraph' });
    act(() => void input().dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
  });

  // Catches: Shift Command F missing, silent, or opening "Close all positions" on a position
  it('Shift Command F adds and removes a favourite and says so; on a position it never opens a review', () => {
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    press('F', { code: 'KeyF', metaKey: true, shiftKey: true });
    expect(getMine().watched).toEqual(['BTC']);
    expect(titles()).toEqual(['Watching Bitcoin']);
    press('А', { code: 'KeyF', metaKey: true, shiftKey: true });
    expect(getMine().watched).toEqual([]);
    press('W', { code: 'KeyW', metaKey: true, shiftKey: true });
    expect(getMine().watched).toEqual(['BTC']);
    act(() => setQuery(''));
    getWorld().positions = [LONG as never];
    act(() => setUi({ grown: true, at: 0 }));
    act(() => openMenu({ kind: 'position', symbol: 'BTC-PERP' }));
    press('F', { code: 'KeyF', metaKey: true, shiftKey: true });
    expect(getMine().watched).toEqual([]);
    expect(top()).toEqual({ v: 'list' });
    expect(sends()).toEqual([]);
  });

  // Catches: the favourite key needing the closed menu, its action in view, or the menu's first level; or acting while a letter is being set
  it('Shift Command F works from the open menu, a filtered one and a sub-list, and closes it; not while a letter is being chosen', () => {
    const from = (menu: object) => {
      act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
      act(() => setUi({ menu: { ...getUi().menu!, ...menu } }));
      press('F', { code: 'KeyF', metaKey: true, shiftKey: true });
    };
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    from({});
    expect([getMine().watched, getUi().menu]).toEqual([['BTC'], null]);
    from({ typed: 'bu' });
    expect([getMine().watched, getUi().menu]).toEqual([[], null]);
    from({ set: 'word' });
    expect([getMine().watched, getUi().menu]).toEqual([['BTC'], null]);
    from({ set: 'key', action: 'buy' });
    expect(getMine().watched).toEqual(['BTC']);
    expect(getUi().menu?.action).toBe('buy');
    expect(top()).toEqual({ v: 'list' });
    expect(sends()).toEqual([]);
  });

  // Catches: a favourite not moving, moving past the end, or the choice staying behind on the old place
  it('Option Command Up and Down move a favourite one place, stop at the ends, and the choice goes with it', () => {
    setMine({ watched: ['SOL', 'ETH'] });
    act(() => openBox());
    const at = cardNames().indexOf('Solana');
    expect(cardNames().indexOf('Ethereum')).toBe(at + 1);
    act(() => setUi({ at }));
    press('ArrowUp', { metaKey: true, altKey: true });
    expect(getMine().watched).toEqual(['SOL', 'ETH']);
    press('ArrowDown', { metaKey: true, altKey: true });
    expect(getMine().watched).toEqual(['ETH', 'SOL']);
    expect(selectedText()).toContain('Solana');
    press('ArrowDown', { metaKey: true, altKey: true });
    expect(getMine().watched).toEqual(['ETH', 'SOL']);
    press('ArrowUp', { metaKey: true, altKey: true });
    expect(getMine().watched).toEqual(['SOL', 'ETH']);
    expect(sends()).toEqual([]);
  });

  // Catches: the order of what is pinned to Home not following the same keys
  it('Option Command Down moves a pinned thing and says where it is now', () => {
    setMine({
      pins: [
        { thing: 'coin:BTC', size: 1 },
        { thing: 'coin:GONE', size: 1 },
        { thing: 'coin:ETH', size: 1 },
      ],
    });
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    press('ArrowDown', { metaKey: true, altKey: true });
    expect(getMine().pins.map((p) => p.thing)).toEqual(['coin:GONE', 'coin:ETH', 'coin:BTC']);
    expect(titles()).toEqual(['Bitcoin is third on your Home']);
  });

  // Catches: Command [ missing, closing the box, or sending from a review
  it('Command [ goes one step back from a menu, a form and a review, and leaves the list alone', () => {
    act(() => openBox());
    expect(press('[', { code: 'BracketLeft', metaKey: true }).defaultPrevented).toBe(false);
    expect(getUi().open).toBe(true);
    const spec = { form: 'trade', side: 'buy', coin: 'BTC', amount: '10', unit: 'usdc' } as const;
    act(() => openForm(spec));
    act(() => push({ v: 'review', spec }));
    act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
    press('х', { code: 'BracketLeft', metaKey: true });
    expect(getUi().menu).toBeNull();
    expect(top().v).toBe('review');
    press('[', { code: 'BracketLeft', metaKey: true });
    expect(top().v).toBe('form');
    press('[', { code: 'BracketLeft', metaKey: true });
    expect(top().v).toBe('list');
    expect(getUi().open).toBe(true);
    expect(sends()).toEqual([]);
  });

  // Catches: Command comma doing nothing, or leaving the box open over the settings
  it('Command comma closes the box and opens the theme editor, also from a form, and sends nothing', () => {
    act(() => openBox());
    act(() => openForm({ form: 'trade', side: 'buy', coin: 'BTC' }));
    press('б', { code: 'Comma', metaKey: true });
    expect(getUi().open).toBe(false);
    expect(document.querySelector('[role="dialog"][aria-label="Themes"]')).not.toBeNull();
    act(() => closeStudio());
    expect(document.querySelector('[role="dialog"][aria-label="Themes"]')).toBeNull();
    act(() => openBox());
    press(',', { code: 'Comma', metaKey: true });
    expect(getUi().open).toBe(false);
    expect(document.querySelector('[role="dialog"][aria-label="Themes"]')).not.toBeNull();
    act(() => closeStudio());
    expect(sends()).toEqual([]);
  });

  // Catches: Command C copying nothing on a row, or taking the place of copying marked text
  it('Command C copies the row, says so, and copies a price row as its plain number, and leaves marked text alone', async () => {
    act(() => openBox());
    act(() => setQuery('activity'));
    act(() => input().setSelectionRange(0, 3));
    expect(press('c', { code: 'KeyC', metaKey: true }).defaultPrevented).toBe(false);
    act(() => input().setSelectionRange(3, 3));
    expect(press('c', { code: 'KeyC', metaKey: true }).defaultPrevented).toBe(true);
    await act(async () => undefined);
    expect(copied).toEqual(['Activity']);
    expect(titles()).toEqual(['Copied “Activity”']);
    expect(getUi().open).toBe(false);
    act(() => openBox());
    expect(getUi().query).toBe('activity');
    act(() => setQuery('bitcoin'));
    act(() => input().setSelectionRange(0, 3));
    expect(press('c', { code: 'KeyC', metaKey: true }).defaultPrevented).toBe(false);
    act(() => input().setSelectionRange(3, 3));
    expect(press('c', { code: 'KeyC', metaKey: true }).defaultPrevented).toBe(true);
    await act(async () => undefined);
    expect(copied).toEqual(['Activity', '100']);
    expect(titles().filter((x) => x.includes('100'))).toEqual(['Copied 100']);
    expect(sends()).toEqual([]);
  });

  const typeAccent = (composingFirst: boolean) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const write = () =>
      act(() => {
        if (!composingFirst) input().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        set.call(input(), 'bit˜coin');
        input().dispatchEvent(new InputEvent('input', { bubbles: true }));
      });
    const key = () => press('Dead', { code: 'KeyN', altKey: true });
    if (composingFirst) {
      act(() => void input().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
      write();
      key();
    } else {
      key();
      write();
    }
    act(() => void input().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  };

  // Catches: "bitcoin˜": a shortcut that begins an accent leaving the sign in the field, in either order of the browser's events
  it.each([true, false])('a shortcut that begins an accent leaves text and cursor as they were (composition first: %s)', (first) => {
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    act(() => input().setSelectionRange(3, 3));
    typeAccent(first);
    expect(input().value).toBe('bitcoin');
    expect(getUi().query).toBe('bitcoin');
    expect(input().selectionStart).toBe(3);
    expect(getMine().pins).toEqual([]);
    expect(sends()).toEqual([]);
  });

  // Catches: a letter key acting with Shift Command or Option held: Shift Command C opened "Close all" of a position
  it('letter keys do nothing with other keys held, in the list and in the menu', () => {
    getWorld().positions = [LONG as never];
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    const letters = () => {
      for (const k of ['B', 'C', 'D', 'H', 'N', 'O', 'R'])
        for (const more of [{ metaKey: true, shiftKey: true }, { ctrlKey: true, shiftKey: true }, { altKey: true }])
          press(k, { code: `Key${k}`, ...more });
    };
    letters();
    expect(top()).toEqual({ v: 'list' });
    act(() => openMenu({ kind: 'position', symbol: 'BTC-PERP' }));
    letters();
    expect(getUi().menu).not.toBeNull();
    expect(top()).toEqual({ v: 'list' });
    expect(getUi().open).toBe(true);
    expect(getMine().pins).toEqual([]);
  });

  // Catches: Command Enter and Option Enter not following the order the action menu shows, or sending
  it('Command Enter runs the second action and Option Enter the third, as the menu lists them; a page has none', () => {
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
    const names = [...doc().querySelectorAll('#bx-actlist .bx-row b')].map((x) => x.textContent);
    expect(names.slice(0, 3)).toEqual(['Open Bitcoin', 'Buy', 'Sell']);
    act(() => setUi({ menu: null }));
    press('Enter', { metaKey: true }, input());
    expect(top()).toMatchObject({ v: 'form', spec: { side: 'buy' } });
    press('[', { code: 'BracketLeft', metaKey: true });
    press('Enter', { altKey: true }, input());
    expect(getUi().menu).toBeNull();
    expect(top()).toMatchObject({ v: 'form', spec: { side: 'sell' } });
    press('[', { code: 'BracketLeft', metaKey: true });
    act(() => setQuery('activity'));
    press('Enter', { metaKey: true }, input());
    press('Enter', { altKey: true }, input());
    expect(getUi().open).toBe(true);
    expect(top()).toEqual({ v: 'list' });
    expect(sends()).toEqual([]);
  });

  // Catches: Command Enter on a position opening the coin's Buy form, through "Add to position", instead of its own Close half
  it.each([
    ['long', '/home'],
    ['short', '/home'],
    ['long', '/coin/BTC'],
    ['long', '/trade/futures'],
  ] as const)(
    'on a selected %s at %s, Command Enter reviews Close half and Option Enter opens Protect, and neither sends',
    (side, path) => {
      getWorld().positions = [{ ...LONG, side }];
      history.replaceState(null, '', path);
      for (const [key, spec] of [
        [{ metaKey: true }, { form: 'close', symbol: 'BTC-PERP', part: 'half' }],
        [{ altKey: true }, { form: 'protect', symbol: 'BTC-PERP' }],
      ] as const) {
        act(() => openBox());
        act(() => setQuery('btc'));
        for (let i = 0; i < 12 && !selectedText().includes(`Your Bitcoin ${side}`); i += 1) press('ArrowDown', {}, input());
        expect(selectedText()).toContain(`Your Bitcoin ${side}`);
        press('Enter', key, input());
        expect(top()).toMatchObject({ v: spec.form === 'close' ? 'review' : 'form', spec });
        press('Enter', { ...key, repeat: true });
        expect(top()).toMatchObject({ spec });
        act(() => closeBox(false));
        act(() => setQuery(''));
      }
      expect(sends()).toEqual([]);
    },
  );

  // Catches: any of these keys sending a review, or moving on from a form to its review
  it('none of the keys sends from a review or opens one from a form', () => {
    const spec = { form: 'trade', side: 'buy', coin: 'BTC', amount: '10', unit: 'usdc' } as const;
    act(() => openBox());
    act(() => openForm(spec));
    const all: [string, KeyboardEventInit][] = [
      ['c', { code: 'KeyC', metaKey: true }],
      [',', { code: 'Comma', metaKey: true, altKey: true }],
      ['F', { code: 'KeyF', metaKey: true, shiftKey: true }],
      ['1', { code: 'Digit1', metaKey: true }],
      ['!', { code: 'Digit1', ctrlKey: true, shiftKey: true }],
      ['¡', { code: 'Digit1', metaKey: true, altKey: true }],
      ['ArrowDown', { metaKey: true, altKey: true }],
      ['ArrowUp', { metaKey: true, altKey: true }],
      ['Dead', { code: 'KeyN', altKey: true }],
    ];
    for (const [key, more] of all) press(key, more);
    expect(top().v).toBe('form');
    act(() => push({ v: 'review', spec }));
    for (const [key, more] of all) press(key, more);
    expect(top().v).toBe('review');
    expect(getUi().host.phase).toBe('idle');
    expect(sends()).toEqual([]);
  });
});
