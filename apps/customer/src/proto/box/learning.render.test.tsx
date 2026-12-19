// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { getMine, keepSearch, keepWord, resetRanking, setClock, setMine, used, usesOf } from './mine';
import { areaOf, often, rowById, search } from './search';
import { getWorld, type Coin } from './store';
import { closeBox, doAction, getUi, openBox, openMenu, pick, setQuery, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DAY = 86_400_000;
const coin = (ticker: string, name: string): Coin => ({
  coin: ticker,
  name,
  perp: `${ticker}-PERP`,
  spot: `${ticker}-USDC`,
  last: '100',
  change: '0.01',
  volume: '1',
});
const ids = (typed: string) => search(typed, null).map((r) => r.id);
const BTC = { kind: 'coin', coin: 'BTC' } as const;

describe('short words, earlier searches and learning', () => {
  let host: HTMLDivElement;
  let root: Root;
  let now = 1_800_000_000_000;
  const sent: string[] = [];
  beforeEach(() => {
    now = 1_800_000_000_000;
    setClock(() => now);
    sent.length = 0;
    vi.stubGlobal('fetch', (url: string) => {
      sent.push(url);
      return new Promise(() => undefined);
    });
    Object.assign(getWorld(), {
      ready: true,
      coins: [coin('BTC', 'Bitcoin'), coin('ETH', 'Ethereum'), coin('SOL', 'Solana'), coin('DOGE', 'Dogecoin')],
      positions: [],
      orders: [],
      cash: { spot: '2500', futures: '1500' },
      held: { BTC: '2' },
      feeBps: { spot: '10', perp: '5' },
    });
    setMine({ words: [], uses: {}, recent: [] });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
    act(() => openBox());
  });
  afterEach(() => {
    act(() => setUi({ menu: null }));
    act(() => setQuery(''));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    setClock(null);
    vi.unstubAllGlobals();
  });

  const doc = () => host.ownerDocument;
  const find = (css: string) => doc().querySelector<HTMLElement>(css)!;
  const press = (key: string, at: Element, more: KeyboardEventInit = {}) =>
    act(() => void at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })));
  const main = () => find('.bx-in input');
  const panel = () => find('.bx-act input') as HTMLInputElement;
  const labels = () => [...doc().querySelectorAll('#bx-list [role="option"] b')].map((x) => x.textContent);
  const openWith = (typed: string, id: string) => {
    act(() => openBox());
    act(() => setQuery(typed));
    act(() => pick(search(typed, null).find((r) => r.id === id)!));
    act(() => closeBox(false));
  };
  const wordPanel = () => {
    keepWord('gc', 'buy', 'coin:BTC');
    act(() => openMenu(BTC));
    act(() => setUi({ menu: { ...getUi().menu!, set: 'word', action: 'buy', typed: '' } }));
  };

  // Catches: the space after a short word opening something for a row that has no form of its own
  it('opens at the space only for a short word whose row has a form', () => {
    keepWord('dz', 'desk', 'coin:BTC');
    keepWord('gc', 'buy', 'coin:BTC');
    act(() => setQuery('dz '));
    expect([getUi().query, getUi().stack.length]).toEqual(['dz ', 1]);
    act(() => setQuery('gc '));
    expect(getUi().stack.at(-1)!.v).toBe('form');
  });

  // Catches: a space typed first being dropped, so a short word is found or opened by text that is not it
  it('does not match a short word typed after a space', () => {
    keepWord('gz', 'buy', 'coin:BTC');
    expect(ids('gz')).toContain('buy|coin:BTC');
    expect(ids(' gz')).not.toContain('buy|coin:BTC');
    act(() => setQuery(' gz '));
    expect(getUi().stack).toHaveLength(1);
    expect(ids(' bitcoin')[0]).toBe('coin:BTC');
  });

  // Catches: the button that removes a short word being out of reach of the keyboard, or Tab falling into the search line behind
  it('reaches the remove button with Tab and stays in the short-word panel', () => {
    wordPanel();
    press('Tab', panel());
    expect(doc().activeElement?.textContent).toContain('Remove it');
    press('Tab', doc().activeElement!);
    expect(doc().activeElement).toBe(panel());
    press('Tab', panel(), { shiftKey: true });
    press('Tab', doc().activeElement!, { shiftKey: true });
    expect(doc().activeElement).toBe(panel());
  });

  // Catches: one Esc in the short-word panel throwing away the panel with the letters
  it('empties the short-word panel at the first Esc and leaves it at the second', () => {
    wordPanel();
    act(() => setUi({ menu: { ...getUi().menu!, typed: 'xy' } }));
    press('Escape', panel());
    expect([getUi().menu?.action, getUi().menu?.typed]).toEqual(['buy', '']);
    press('Escape', panel());
    expect(getUi().menu?.action).toBeUndefined();
  });

  // Catches: the beginning of a short word standing above the row that is named exactly that
  it('puts an exact name above a begun short word, and the begun word above begun names', () => {
    keepWord('helpx', 'sell', 'coin:BTC');
    expect(ids('help').slice(0, 2)).toEqual(['page:/help', 'sell|coin:BTC']);
    keepWord('bitx', 'sell', 'coin:BTC');
    expect(ids('bit').slice(0, 2)).toEqual(['sell|coin:BTC', 'coin:BTC']);
    expect(ids('bitx')[0]).toBe('sell|coin:BTC');
  });

  // Catches: no quick way to remove a short word, or that row showing for things without one
  it('offers a red action that removes a short word at once, only where there is one', () => {
    const red = () =>
      [...doc().querySelectorAll('.bx-act [data-danger="true"]')].filter((x) => x.textContent?.includes('Remove short word'));
    act(() => openMenu(BTC));
    expect(red()).toHaveLength(0);
    act(() => setUi({ menu: null }));
    keepWord('gc', 'buy', 'coin:BTC');
    act(() => openMenu(BTC));
    act(() => setUi({ menu: { ...getUi().menu!, typed: 'remove short' } }));
    expect(red()).toHaveLength(1);
    press('Enter', panel());
    expect(getMine().words).toEqual([]);
    expect(red()).toHaveLength(0);
    expect(sent.filter((x) => x.includes('/__demo/'))).toEqual([]);
  });

  // Catches: Enter with nothing typed in the short-word panel saving, removing or doing nothing a person can see
  it('shakes the window on Enter with an empty short-word panel and keeps the word', () => {
    wordPanel();
    const moves: unknown[] = [];
    Object.assign(find('.bx-box'), { animate: (...x: unknown[]) => void moves.push(x) });
    press('Enter', panel());
    act(() => setUi({ menu: { ...getUi().menu!, typed: '  ' } }));
    press('Enter', panel());
    expect(moves).toHaveLength(2);
    expect(moves[0]).toEqual([
      [0, -7, 7, -5, 6, 0].map((x) => ({ transform: `translateX(${x}px)` })),
      expect.objectContaining({ duration: 250 }),
    ]);
    expect(getMine().words).toHaveLength(1);
    expect(getUi().menu?.action).toBe('buy');
  });

  // Catches: earlier searches cut off before the newest 64, or not written where a restart reads them
  it('keeps the newest 64 earlier searches in the page storage', () => {
    for (let i = 1; i <= 66; i += 1) keepSearch(`text ${i}`);
    const saved = JSON.parse(localStorage.getItem('intafaced.trial.box.v1')!) as { recent: string[] };
    expect([saved.recent.length, saved.recent[0], saved.recent.at(-1)]).toEqual([64, 'text 66', 'text 3']);
  });

  // Catches: a held up key running past the first row into the earlier searches, or an earlier search being sent by itself
  it('stops a held up key at the first row; a new press brings the earlier search and sends nothing', () => {
    setMine({ recent: ['buy 100 btc', 'sol'] });
    act(() => setUi({ grown: true, at: null }));
    press('ArrowUp', main(), { repeat: true });
    expect(getUi().query).toBe('');
    press('ArrowUp', main());
    expect(getUi().query).toBe('buy 100 btc');
    expect(getUi().stack).toHaveLength(1);
    expect(sent.filter((x) => x.includes('/__demo/'))).toEqual([]);
  });

  // Catches: a "use it with" row repeating a row that already stands above it
  it('shows no row twice when a fallback already stands above', () => {
    act(() => setQuery('help'));
    expect(labels().filter((x) => x === 'Help')).toHaveLength(1);
    expect(labels()).toContain('Search markets');
  });

  // Catches: what a text was opened with being forgotten, so a row used more with another text stays first
  it('puts the row first that was opened with this text, its beginning or up to three letters less', () => {
    for (let i = 0; i < 5; i += 1) openWith('btc', 'coin:BTC');
    expect(ids('coin')[0]).toBe('coin:BTC');
    openWith('coin', 'coin:DOGE');
    for (const typed of ['coin', 'coi', 'co']) expect(ids(typed)[0]).toBe('coin:DOGE');
    openWith('do', 'alert|coin:DOGE');
    expect(ids('doge')[0]).toBe('coin:DOGE');
    expect(ids('dogec')[0]).toBe('alert|coin:DOGE');
    expect(ids('dogeco')[0]).toBe('coin:DOGE');
  });

  // Catches: an exact name beating the row a person opens with that text, or a nearly learned text beating an exact name
  it('lets an exactly learned text beat an exact name, and only that', () => {
    openWith('sol', 'alert|coin:SOL');
    expect(ids('sol')[0]).toBe('alert|coin:SOL');
    expect(ids('solana')[0]).toBe('coin:SOL');
  });

  // Catches: every text a row was ever opened with counting, instead of the three newest different ones
  it('remembers only the three newest different texts', () => {
    for (const text of ['sol', 'sola', 'solan', 'solana', 'solana']) used('alert|coin:SOL', text);
    expect(getMine().uses['alert|coin:SOL']!.texts).toEqual(['solana', 'solan', 'sola']);
  });

  // Catches: a learned text lifting its row forever
  it('forgets a learned text 17 days after the last opening', () => {
    openWith('sol', 'alert|coin:SOL');
    now += 16.9 * DAY;
    expect(ids('sol')[0]).toBe('alert|coin:SOL');
    now += 0.2 * DAY;
    expect(ids('sol')[0]).toBe('coin:SOL');
  });

  // Catches: old use weighing as much as new use, or fading below one, or the counts saved before dates existed being lost
  it('halves the use of a row every 10 days and never below one', () => {
    setMine({ uses: { 'coin:BTC': { points: 100, at: now, texts: [] }, 'coin:DOGE': { points: 60, at: now + 10 * DAY, texts: [] } } });
    expect(ids('coin')[0]).toBe('coin:BTC');
    now += 10 * DAY;
    expect(usesOf('coin:BTC')).toBe(50);
    expect(ids('coin')[0]).toBe('coin:DOGE');
    now += 500 * DAY;
    expect(usesOf('coin:BTC')).toBe(1);
  });

  // Catches: a row opened long ago staying above its equals for ever, or an opening a month ago weighing as much as one today
  it('lets old use fade away until the usual order decides again', () => {
    expect(ids('coin')[0]).toBe('coin:BTC');
    for (let i = 0; i < 3; i += 1) openWith('doge', 'coin:DOGE');
    expect(ids('coin')[0]).toBe('coin:DOGE');
    now += 30 * DAY;
    expect(ids('coin')[0]).toBe('coin:DOGE');
    now += 70 * DAY;
    expect(usesOf('coin:DOGE')).toBe(usesOf('coin:BTC'));
    expect(ids('coin')[0]).toBe('coin:BTC');

    used('coin:BTC');
    now += 30 * DAY;
    used('coin:DOGE');
    expect(usesOf('coin:DOGE')).toBeGreaterThan(usesOf('coin:BTC'));
    expect(ids('coin')[0]).toBe('coin:DOGE');
  });

  // Catches: use counts saved at one per opening being lost, or growing a hundredfold again each time the page opens
  it('raises use saved on the old scale once, however often the page opens', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now });
    const key = 'intafaced.trial.box.v1';
    const fresh = async () => {
      vi.resetModules();
      const next = await import('./mine');
      next.setClock(() => now);
      return next;
    };
    localStorage.setItem(key, JSON.stringify({ uses: { 'coin:BTC': { points: 3, at: now, texts: ['bit'] }, 'coin:ETH': 2 } }));
    for (let opened = 0; opened < 3; opened += 1) {
      const next = await fresh();
      expect(next.usesOf('coin:BTC')).toBe(300);
      expect(next.learnedTexts('coin:BTC')).toEqual(['bit']);
      expect(next.getMine().uses['coin:ETH']!.points).toBe(200);
      next.setMine({});
    }
    vi.useRealTimers();
  });

  // Catches: a habit turning 10 USDC of Bitcoin into 10 whole bitcoin, or a move from Spot into one from Futures, under the same key
  it('never lets learning change the order of the readings of one amount', () => {
    getWorld().cash = { spot: '900000', futures: '400000' };
    for (const [typed, learned] of [
      ['buy 10 btc', 'trade:buy:BTC:coin'],
      ['sell 1 btc', 'trade:sell:BTC:usdc'],
      ['10 btc', 'trade:buy:BTC:coin'],
      ['move 100', 'move:futures'],
    ] as const) {
      const before = ids(typed);
      const row = search(typed, null).find((r) => r.id === learned)!;
      expect(before.indexOf(learned)).toBeGreaterThan(0);
      if (typed !== 'sell 1 btc') expect(row.off).toBeFalsy();
      openWith(typed, learned);
      used(learned, typed);
      expect(ids(typed)).toEqual(before);
    }
  });

  // Catches: a habit putting a futures order for another coin first under the same text
  it('never lets learning change the order of the futures orders one text can mean', () => {
    getWorld().coins = [...getWorld().coins, coin('BTCB', 'Bitcoin B')];
    for (const typed of ['long 0.1 btc 5x', 'short 0.1 btc 5x']) {
      const side = typed.startsWith('long') ? 'buy' : 'sell';
      const before = ids(typed);
      expect(before.slice(0, 2)).toEqual([`perp:${side}:BTC`, `perp:${side}:BTCB`]);
      openWith(typed, `perp:${side}:BTCB`);
      expect(getMine().uses[`perp:${side}:BTCB`]!.texts).toEqual([typed]);
      expect(ids(typed)).toEqual(before);
    }
  });

  // Catches: a habit turning a convert around, or changing which coins it is between
  it('never lets learning or use change what a convert means', () => {
    getWorld().coins = [...getWorld().coins, coin('BTCB', 'Bitcoin B')];
    const meant = (typed: string) => search(typed, null).map((r) => (r.kind === 'form' ? r.spec : r.id));
    const typed = ['convert 100 usdc to btc', 'convert 100 bt', 'convert 100', 'convert'];
    const before = typed.map(meant);
    expect(before[0]).toEqual([{ form: 'convert', from: 'USDC', to: 'BTC', amount: '100' }]);
    expect(before[1]).toContainEqual({ form: 'convert', from: 'BTC', to: 'BTCB', amount: '100' });
    openWith('convert 100 usdc to btc', 'form:convert:USDC:BTC');
    for (let i = 0; i < 3; i += 1) openWith('btcb', 'coin:BTCB');
    expect(typed.map(meant)).toEqual(before);
  });

  // Catches: "You often do this here" counting only what was opened from its own rows
  it('counts an action opened by typing, by a short word or from a menu for "You often do this here"', () => {
    const here = () => often(location.pathname).map((r) => r.id);
    expect(here()).not.toContain('g:convert');
    for (let i = 0; i < 3; i += 1) openWith('convert', 'form:convert:BTC:ETH');
    expect(here()[0]).toBe('g:convert');
    const times = (row: string) => Math.floor(usesOf(`${areaOf(location.pathname)}/${row}`) / 100);
    act(() => openBox());
    act(() => doAction('alert', BTC));
    act(() => closeBox(false));
    expect(times('g:alert')).toBe(1);
    keepWord('gc', 'buy', 'coin:BTC');
    act(() => openBox());
    act(() => setQuery('gc '));
    act(() => closeBox(false));
    expect(times('g:trade')).toBe(1);
    act(() => openBox());
    act(() => pick(rowById('g:trade')!));
    act(() => pick(search('buy ', null)[0]!));
    act(() => closeBox(false));
    expect(times('g:trade')).toBe(2);
  });

  // Catches: learning sending a money row by itself, or lifting one that can't be afforded
  // Enter on a row still missing a field puts the cursor in that field; it opens no form and no review
  it('lets a money row rise by learning, but Enter on it only asks for its first missing field', () => {
    expect(ids('buy')[0]).toBe('buy|coin:BTC');
    openWith('buy', 'buy|coin:DOGE');
    act(() => openBox());
    act(() => setQuery('buy'));
    expect(ids('buy')[0]).toBe('buy|coin:DOGE');
    expect(getUi().stack).toHaveLength(1);
    press('Enter', main());
    expect(getUi().stack).toHaveLength(1);
    expect(getUi().stack.map((v) => v.v)).not.toContain('form');
    expect(getUi().stack.map((v) => v.v)).not.toContain('review');
    expect((doc().activeElement as HTMLElement | null)?.dataset.field).toBe('amount');
    expect(sent.filter((x) => x.includes('/__demo/'))).toEqual([]);

    const dear = search('buy 100000', null).find((r) => r.off)!;
    used(dear.id, 'buy 100000');
    expect(ids('buy 100000')[0]).not.toBe(dear.id);
  });

  // Catches: Command+K doing nothing on a suggestion that has no coin, position or balance behind it
  it('opens an action menu on Buy or sell in the empty box, and nothing in it sends', () => {
    act(() => setUi({ grown: true, at: null }));
    const options = () => [...doc().querySelectorAll('#bx-list [role="option"]')];
    const open = () => {
      act(() => setUi({ grown: true, at: null, query: '' }));
      const at = options().findIndex((x) => x.querySelector('b')?.textContent === 'Buy or sell');
      act(() => setUi({ at }));
      act(() => void document.dispatchEvent(new Event('bx:menu')));
    };
    const names = () => [...doc().querySelectorAll('#bx-actlist b')].map((x) => x.textContent);
    open();
    expect(names()).toEqual(['Run it', 'Give it a short word…']);

    press('ArrowDown', panel());
    press('Enter', panel());
    act(() => setUi({ menu: { ...getUi().menu!, typed: 'bs' } }));
    press('Enter', panel());
    expect(names()).toEqual(['Run it', 'Give it a short word…', 'Remove short word “bs”']);
    expect(ids('bs')[0]).toBe('g:trade');

    press('ArrowUp', panel());
    press('Enter', panel());
    expect([getUi().menu, getUi().query, getUi().stack.length]).toEqual([null, 'buy ', 1]);

    open();
    press('ArrowDown', panel());
    press('ArrowDown', panel());
    press('Enter', panel());
    expect(getMine().words).toEqual([]);
    expect(names()).toEqual(['Run it', 'Give it a short word…', 'Reset ranking']);
    expect(sent.filter((x) => x.includes('/__demo/'))).toEqual([]);
  });

  // Catches: learning that can't be undone, a reset that reaches other rows or comes back after a reload, or one that moves ⌘↵ and ⌥↵
  it('resets the ranking of the chosen row only, and offers it only where something was learned', () => {
    const names = () => [...doc().querySelectorAll('#bx-actlist b')].map((x) => x.textContent);
    const openOn = (typed: string, id: string) => {
      act(() => openBox());
      act(() => setQuery(typed));
      act(() => setUi({ at: ids(typed).indexOf(id) }));
      act(() => void document.dispatchEvent(new Event('bx:menu')));
    };
    const signs = () => [...doc().querySelectorAll('#bx-actlist .bx-row')].slice(0, 3).map((x) => x.textContent);

    openOn('coin', 'coin:DOGE');
    expect(names()).not.toContain('Reset ranking');
    const before = signs();
    act(() => setUi({ menu: null }));

    for (let i = 0; i < 3; i += 1) openWith('coin', 'coin:DOGE');
    openWith('doge', 'alert|coin:DOGE');
    openWith('btc', 'coin:BTC');
    expect(ids('coin')[0]).toBe('coin:DOGE');
    const { 'coin:DOGE': _reset, ...others } = getMine().uses;
    expect(Object.keys(others)).toEqual(expect.arrayContaining(['alert|coin:DOGE', 'coin:BTC']));

    openOn('coin', 'coin:DOGE');
    expect(signs()).toEqual(before);
    expect(names().indexOf('Reset ranking')).toBeGreaterThan(2);
    act(() => setUi({ menu: { ...getUi().menu!, typed: 'reset' } }));
    press('Enter', panel());
    expect(getUi().menu).toBeNull();
    expect(getUi().toasts.at(-1)?.title).toBe('Ranking reset');
    expect(getMine().uses).toEqual(others);
    expect(ids('coin')[0]).toBe('coin:BTC');

    const kept = JSON.parse(localStorage.getItem('intafaced.trial.box.v1')!) as ReturnType<typeof getMine>;
    expect(kept.uses).toEqual(others);
    expect(kept.usesPerOpening).toBe(100);

    openOn('coin', 'coin:DOGE');
    expect(names()).not.toContain('Reset ranking');
    expect(sent.filter((x) => x.includes('/__demo/'))).toEqual([]);
  });

  // Catches: a found page such as Mining having no action menu, so what it learned can't be reset, or its short word leading nowhere
  it('a page row has its own menu, with Open, a short word and Reset ranking', () => {
    const names = () => [...doc().querySelectorAll('#bx-actlist b')].map((x) => x.textContent);
    const row = ids('mining').find((id) => id.startsWith('room:'))!;
    const path = row.slice('room:'.length);
    const openOn = () => {
      act(() => openBox());
      act(() => setQuery('mining'));
      act(() => setUi({ at: ids('mining').indexOf(row) }));
      act(() => void document.dispatchEvent(new Event('bx:menu')));
    };
    openOn();
    expect(names()[0]).toBe('Open');
    expect(names()).not.toContain('Reset ranking');
    act(() => setUi({ menu: null }));
    openWith('mining', row);
    expect(location.pathname).toBe(path);
    expect(usesOf(row)).toBeGreaterThan(1);
    openOn();
    act(() => setUi({ menu: { ...getUi().menu!, typed: 'reset ranking' } }));
    press('Enter', panel());
    expect(getMine().uses[row]).toBeUndefined();
    expect(getUi().open).toBe(true);

    keepWord('mm', 'open', `page:${path}`);
    history.replaceState(null, '', '/home');
    openWith('mm', ids('mm')[0]!);
    expect(location.pathname).toBe(path);
  });

  // Catches: a suggestion keeping its place under "You often do this here" after its ranking was reset
  it('a reset suggestion goes back to its usual place on every page', () => {
    used('g:convert');
    used('home/g:convert');
    used('money/g:convert');
    used('home/g:move');
    expect(often('/home')[0]!.id).not.toBe('g:trade');
    resetRanking('g:convert');
    expect(Object.keys(getMine().uses)).toEqual(['home/g:move']);
    expect(often('/money').map((r) => r.id)).toEqual(['g:deposit', 'g:move', 'g:withdraw']);
  });
});
