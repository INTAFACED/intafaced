// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { getMine, keepSearch, keepWord, setMine } from './mine';
import { getWorld } from './store';
import {
  backToRoot,
  boxClock,
  CLEAR_AFTER_ACTION_MS,
  closeBox,
  doAction,
  getUi,
  KEEP_SEARCH_MS,
  openBox,
  openForm,
  openMenu,
  push,
  runInlineAction,
  setQuery,
  setUi,
} from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realClock = { ...boxClock };
const BTC = { kind: 'coin', coin: 'BTC' } as const;
const DEPOSIT = { form: 'deposit', amount: '50', method: 'bank' } as const;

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

describe('going back, Tab and the unusable card', () => {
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
    act(() => backToRoot());
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    Object.assign(boxClock, realClock);
    vi.unstubAllGlobals();
    expect(sent.filter((u) => u.includes('/__demo/'))).toEqual([]);
  });

  const find = <T extends Element>(selector: string) => document.querySelector<T>(selector);
  const main = () => find<HTMLInputElement>('.bx-in input')!;
  const menuInput = () => find<HTMLInputElement>('.bx-act input')!;
  const top = () => getUi().stack.at(-1)!;
  const press = (key: string, more: KeyboardEventInit = {}, at: Element = document.activeElement!) =>
    act(() => void at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })));
  const selection = () => [main().selectionStart, main().selectionEnd];

  // Catches: the search text coming back from a view unselected, so the next letter adds to it instead of replacing it
  it('Esc from a form or a review brings the search text back selected as a whole', () => {
    for (const v of ['form', 'review'] as const) {
      act(() => openBox('deposit 50'));
      expect(selection()).toEqual([10, 10]);
      act(() => push({ v, spec: DEPOSIT }));
      press('Escape');
      expect(getUi().stack).toEqual([{ v: 'list' }]);
      expect(getUi().query).toBe('deposit 50');
      expect(document.activeElement).toBe(main());
      expect(selection()).toEqual([0, 10]);
    }
  });

  // Catches: Command+Esc keeping the search text, or closing the box
  it('Command+Esc goes to the empty root from any depth, and the box stays open', () => {
    const deep = [
      () => undefined,
      () => openForm(DEPOSIT),
      () => (openForm(DEPOSIT), push({ v: 'review', spec: DEPOSIT })),
      () => openMenu(BTC),
    ];
    for (const go of deep) {
      act(() => openBox('btc'));
      act(() => void go());
      press('Escape', { metaKey: true });
      expect(getUi()).toMatchObject({ open: true, stack: [{ v: 'list' }], query: '', at: null, menu: null });
      expect(document.activeElement).toBe(main());
    }
    press('Escape', { metaKey: true });
    expect(getUi().open).toBe(true);
  });

  // Catches: a form opened by its letter key throwing the kept search away, or a kept search bringing a review back
  it('a letter key keeps the kept search for the next opening, and only within the keep time', () => {
    let now = 1_000_000;
    boxClock.now = () => now;
    act(() => openBox());
    act(() => setQuery('deposit 50'));
    act(() => closeBox(false));
    now += 1_000;
    act(() => doAction('buy', BTC));
    expect(getUi().stack).toMatchObject([{ v: 'form', spec: { form: 'trade', coin: 'BTC' } }]);
    expect(getUi().query).toBe('deposit 50');
    act(() => closeBox(false));
    now += 1_000;
    act(() => openBox());
    expect(getUi().query).toBe('deposit 50');
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    act(() => closeBox(false));
    now += KEEP_SEARCH_MS;
    act(() => doAction('buy', BTC));
    expect(getUi().query).toBe('');
  });

  // Catches: the search text an action ran from outliving 15 seconds, or the clearing hitting newer text, a form or a review
  it('clears the search text 15 seconds after an action ran, and never an open form, review or newer text', () => {
    let now = 1_000_000;
    let due: (() => void)[] = [];
    boxClock.now = () => now;
    boxClock.later = (run, ms) => {
      expect(ms).toBe(CLEAR_AFTER_ACTION_MS);
      due.push(run);
    };
    const pass = (ms: number) =>
      act(() => {
        now += ms;
        for (const run of due) run();
      });
    const run = (query: string) => {
      due = [];
      act(() => openBox(query));
      act(() => runInlineAction('watch', BTC));
      expect(due).toHaveLength(1);
      expect(getUi()).toMatchObject({ open: true, query });
    };
    expect(CLEAR_AFTER_ACTION_MS).toBe(15_000);

    run('btc');
    pass(14_999);
    expect(getUi().query).toBe('btc');
    pass(1);
    expect(getUi().query).toBe('');
    expect(getMine().recent[0]).toBe('btc');

    run('btc');
    act(() => closeBox(false));
    now += 15_000;
    act(() => openBox());
    expect(getUi().query).toBe('');

    run('btc');
    act(() => setQuery('eth'));
    pass(15_000);
    expect(getUi().query).toBe('eth');

    for (const v of ['form', 'review'] as const) {
      run('btc');
      act(() => push({ v, spec: DEPOSIT }));
      const before = getUi();
      pass(15_000);
      expect(getUi()).toBe(before);
      act(() => backToRoot());
    }

    due = [];
    act(() => openBox('deposit 50'));
    act(() => openForm(DEPOSIT));
    expect(due).toEqual([]);
  });

  // Catches: a held Backspace running on after the field is empty and closing the menu
  it('a held Backspace stops at the empty menu field; a new press goes back', () => {
    act(() => openBox('btc'));
    act(() => openMenu(BTC));
    press('Backspace', { repeat: true }, menuInput());
    expect(getUi().menu).not.toBeNull();
    press('Backspace', {}, menuInput());
    expect(getUi().menu).toBeNull();
    expect(getUi().stack).toEqual([{ v: 'list' }]);
  });

  // Catches: a held Backspace in the short-word field removing the saved word once the letters are gone
  it('a held Backspace never removes a saved short word', () => {
    keepWord('bb', 'buy', 'coin:BTC');
    act(() => openBox('btc'));
    act(() => setUi({ menu: { thing: BTC, typed: '', at: 0, set: 'word', action: 'buy' } }));
    press('Backspace', { repeat: true }, menuInput());
    expect(getMine().words).toHaveLength(1);
    press('Backspace', {}, menuInput());
    expect(getMine().words).toHaveLength(0);
  });

  // Catches: text cleared with Esc being lost, or recalled money text sending or opening a review
  it('text cleared with Esc comes back with Up, and recalled money text never goes past its form', () => {
    for (const enter of [{}, { metaKey: true }]) {
      act(() => openBox('deposit 50'));
      press('Escape');
      expect(getUi().query).toBe('');
      expect(getMine().recent[0]).toBe('deposit 50');
      act(() => setUi({ at: null }));
      press('ArrowUp');
      expect(getUi().query).toBe('deposit 50');
      press('Enter', enter);
      expect(top().v).not.toBe('review');
      act(() => backToRoot());
    }
  });

  // Catches: Tab only moving the focus in the list, or going further than Enter does
  it('Tab runs the selected row exactly like Enter, once per press', () => {
    const after = (key: string, query: string) => {
      act(() => openBox(query));
      press(key, { repeat: true }, main());
      expect(getUi().stack).toEqual([{ v: 'list' }]);
      press(key, {}, main());
      const stack = getUi().stack;
      act(() => backToRoot());
      return stack;
    };
    for (const query of ['deposit 50', 'buy 50 btc', 'buy 999999 btc']) {
      const tab = after('Tab', query);
      expect(tab).toEqual(after('Enter', query));
      expect(tab.at(-1)?.v).toBe('form');
    }
  });

  // Catches: Tab no longer moving between the fields of a form
  it('Tab inside a form still moves to the next field and opens no review', () => {
    act(() => openBox());
    act(() => openForm(DEPOSIT));
    for (const el of document.querySelectorAll('.bx-review input, .bx-review button'))
      Object.defineProperty(el, 'getClientRects', { value: () => [{}] });
    const before = document.activeElement;
    expect(before?.id).toBe('bx-amount');
    press('Tab');
    expect(document.activeElement).not.toBe(before);
    expect(top().v).toBe('form');
  });

  // Catches: a top card that can't be used looking usable, or its Enter reaching a review
  it('an unusable top card says why, and Enter opens the form with the amount and the same words', () => {
    const cases = [
      ['buy 1000000 usdc btc', '1000000', 'That is more than your Spot account has: '],
      ['buy 3000 usdc btc', '3000', 'That is more than your Spot account has: '],
      ['sell 5 btc', '5', 'That is more than you have: '],
      ['buy 5 usdc btc', '5', 'The least you can trade is 10 USDC.'],
    ] as const;
    for (const [query, amount, why] of cases) {
      act(() => openBox(query));
      const card = find('.bx-answer')!;
      expect(card.getAttribute('aria-selected')).toBe('true');
      const words = card.querySelector('.bx-warn')!.textContent!;
      expect(words).toContain(why);
      press('Enter');
      expect(top()).toMatchObject({ v: 'form', spec: { form: 'trade', amount } });
      expect(find<HTMLInputElement>('#bx-amount')!.value).toBe(amount);
      expect(find('#bx-form-error')!.textContent).toContain(words);
      press('Enter');
      press('Enter', { metaKey: true });
      expect(top().v).toBe('form');
      act(() => backToRoot());
    }
    act(() => openBox('buy 50 usdc btc'));
    expect(find('.bx-answer .bx-warn')).toBeNull();
  });

  // Catches: an earlier money search, recalled after an unusable card, skipping the form
  it('a recalled unusable amount opens its form, never a review', () => {
    keepSearch('buy 1000000 usdc btc');
    act(() => openBox());
    press('ArrowUp');
    press('Tab');
    expect(top()).toMatchObject({ v: 'form', spec: { amount: '1000000' } });
  });
});
