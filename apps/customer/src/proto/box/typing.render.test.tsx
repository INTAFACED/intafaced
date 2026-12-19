// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { getMine, keepSearch, keepWord, setMine, wordProblem } from './mine';
import { search } from './search';
import { getWorld } from './store';
import { boxClock, closeBox, getUi, openBox, openForm, openMenu, push, setQuery } from './ui';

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

describe('typing in the box', () => {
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

  const input = () =>
    host.ownerDocument.querySelector<HTMLInputElement>('.bx-act input') ?? host.ownerDocument.querySelector<HTMLInputElement>('.bx input')!;
  const press = (key: string, more: KeyboardEventInit = {}, at: Element = input()) =>
    act(() => void at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })));
  const options = (scope = '.bx [role="option"]') => [...host.ownerDocument.querySelectorAll<HTMLElement>(scope)];
  const selectedAt = (scope?: string) => options(scope).findIndex((o) => o.getAttribute('aria-selected') === 'true');

  // Catches: Up in an empty box doing nothing, or recall reaching further than a filled field
  it('Up in an empty box recalls earlier searches, newest first; Down goes forward and then empties the box', () => {
    for (const q of ['btc', 'bitcoin', 'eth']) keepSearch(q);
    act(() => openBox());
    press('ArrowUp');
    expect(getUi().query).toBe('eth');
    press('ArrowUp');
    press('ArrowUp');
    expect(getUi().query).toBe('btc');
    press('ArrowUp');
    expect(getUi().query).toBe('btc');
    press('ArrowDown');
    expect(getUi().query).toBe('bitcoin');
    press('ArrowDown');
    press('ArrowDown');
    expect(getUi().query).toBe('');
  });

  // Catches: Up replacing what the person is typing
  it('never recalls while text is in the field: Up moves the selection only', () => {
    keepSearch('eth');
    act(() => openBox());
    act(() => setQuery('bit'));
    press('ArrowUp');
    expect(getUi().query).toBe('bit');
    act(() => setQuery(''));
    act(() => setQuery('b'));
    press('ArrowDown');
    expect(getUi().query).toBe('b');
  });

  // Catches: an empty history taking the Up key from the cards
  it('with no earlier searches, Up keeps its old job in the empty box', () => {
    act(() => openBox());
    const before = getUi().at;
    press('ArrowUp');
    expect(getUi().query).toBe('');
    expect(getUi().at).not.toBe(before);
  });

  // Catches: a recalled money search sending anything on Enter
  it('a recalled money search opens at most a review, and sends nothing', () => {
    keepSearch('deposit 50');
    act(() => openBox());
    press('ArrowUp');
    expect(getUi().query).toBe('deposit 50');
    press('Enter');
    expect(['form', 'review']).toContain(getUi().stack.at(-1)?.v);
    expect(sent.filter((u) => u.includes('/__demo/'))).toEqual([]);
  });

  // Catches: a search left in the box past its 90 s being lost instead of kept for Up, or its recall sending anything
  it('a search that runs out is cleared but kept: Up brings it back, and it opens nothing by itself', () => {
    const realNow = boxClock.now;
    let now = 1_000_000;
    boxClock.now = () => now;
    try {
      act(() => openBox());
      act(() => setQuery('buy bitcoin'));
      act(() => closeBox());
      now += 95_000;
      act(() => openBox());
      expect(getUi().query).toBe('');
      press('ArrowUp');
      expect(getUi().query).toBe('buy bitcoin');
      expect(getUi().stack).toHaveLength(1);
      expect(getUi().stack.map((v) => v.v)).not.toContain('review');
      expect(sent.filter((u) => u.includes('/__demo/'))).toEqual([]);
    } finally {
      boxClock.now = realNow;
    }
  });

  // Catches: searches that led somewhere never being kept, or the list growing without end
  it('keeps the search that led somewhere, the last 64 only, without repeats', () => {
    act(() => openBox());
    act(() => setQuery('deposit 50'));
    press('Enter');
    expect(getMine().recent[0]).toBe('deposit 50');
    for (let i = 0; i < 70; i += 1) keepSearch(`coin ${i}`);
    keepSearch('coin 3');
    expect(getMine().recent).toHaveLength(64);
    expect(getMine().recent[0]).toBe('coin 3');
    expect(getMine().recent.filter((x) => x === 'coin 3')).toHaveLength(1);
  });

  // Catches: Control-N or Control-P typing a letter, or moving nothing
  it('Control-N and Control-P move the selection down and up, in the list and in the action menu', () => {
    act(() => openBox());
    act(() => setQuery('e'));
    const start = selectedAt();
    press('n', { ctrlKey: true });
    expect(selectedAt()).toBe(start + 1);
    press('p', { ctrlKey: true });
    expect(selectedAt()).toBe(start);
    expect(getUi().query).toBe('e');

    act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
    expect(getUi().menu?.at).toBe(0);
    press('n', { ctrlKey: true });
    expect(getUi().menu?.at).toBe(1);
    press('p', { ctrlKey: true });
    expect(getUi().menu?.at).toBe(0);
    expect(getUi().menu?.typed).toBe('');
  });

  // Catches: Backspace dropping out of a pushed list while letters remain, or missing the step back
  it('Backspace in an empty field goes back one level from the action menu, and not while letters remain', () => {
    act(() => openBox());
    act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
    press('Backspace');
    expect(getUi().menu).toBeNull();
    expect(getUi().open).toBe(true);
    expect(getUi().stack).toEqual([{ v: 'list' }]);
  });

  // Catches: Backspace closing the action menu while it still deletes letters, so a half-typed filter throws the menu away
  it('Backspace with letters in the action menu field keeps the menu open', () => {
    act(() => openBox());
    act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
    const field = input();
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(field, 'al');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(getUi().menu?.typed).toBe('al');
    press('Backspace', {}, field);
    expect(getUi().menu).not.toBeNull();
  });

  // Catches: Backspace leaving a form or a review, or dropping what was typed in it
  it('Backspace never leaves a form or a review, and keeps typed values', () => {
    act(() => openBox());
    act(() => openForm({ form: 'deposit', amount: '' }));
    expect(getUi().stack.at(-1)?.v).toBe('form');
    const field = host.ownerDocument.querySelector<HTMLInputElement>('.bx-review input')!;
    press('Backspace', {}, field);
    expect(getUi().stack.at(-1)?.v).toBe('form');
    act(() => push({ v: 'review', spec: { form: 'deposit', amount: '50' } }, false));
    press('Backspace', {}, host.ownerDocument.querySelector('.bx-review')!);
    expect(getUi().stack.at(-1)).toEqual({ v: 'review', spec: { form: 'deposit', amount: '50' } });
  });

  // Catches: a short word saved or typed with capitals not meeting its other spelling
  it('short words ignore capitals, typed and saved', () => {
    expect(wordProblem('Moon', getWorld().coins)).toBeNull();
    keepWord('Moon', 'buy', 'coin:BTC');
    expect(getMine().words.map((w) => w.word)).toEqual(['moon']);
    expect(wordProblem('MOON', getWorld().coins)).toBe('“moon” is already one of your words.');
    for (const typed of ['moon 100', 'MOON 100', 'Moon 100'])
      expect(search(typed, null).some((r) => r.kind === 'form' && r.spec.form === 'trade' && r.spec.coin === 'BTC')).toBe(true);
    setMine({ words: [{ word: 'Sun', action: 'sell', thing: 'coin:BTC' }] });
    expect(getMine().words[0]!.word).toBe('sun');
    act(() => openBox());
    act(() => setQuery('SUN '));
    expect(getUi().stack.at(-1)?.v).toBe('form');
  });

  // Catches: futures rows replacing ordinary results, so a query that is not an order dead-ends
  it('futures rows join the results and never replace them', () => {
    const perp = (q: string) => search(q, null).filter((r) => r.id.startsWith('perp:'));
    expect(search('short', null).some((r) => r.id === 'g:words')).toBe(true);
    expect(perp('short').length).toBeGreaterThan(0);
    expect(search('short word', null).map((r) => r.id)).toEqual(['nowords']);
    for (const q of ['long term', 'short eth word']) {
      expect(perp(q)).toEqual([]);
      expect(search(q, null)).toEqual(search(`"${q}"`, null));
    }
    expect(search('long 0.1 btc', null)[0]).toMatchObject({ id: 'perp:buy:BTC', off: false });
  });
});
