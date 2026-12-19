// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { getMine, keepSearch, keepWord, setMine } from './mine';
import { planOf } from './plan';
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
  submitReview,
  REVIEW_ARM_MS,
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
    vi.useRealTimers();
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

  // Catches: the search text outliving 15 seconds when an action ran just before closing, or the rule clearing an open box, a form or a review
  it('an action run just before closing keeps the search for 15 seconds only; an open box, form or review is never touched', () => {
    let now = 1_000_000;
    boxClock.now = () => now;
    const reopened = (ranBefore: number, closedFor: number) => {
      act(() => openBox('btc'));
      act(() => runInlineAction('watch', BTC));
      expect(getUi()).toMatchObject({ open: true, query: 'btc' });
      now += ranBefore;
      act(() => closeBox(false));
      now += closedFor;
      act(() => openBox());
      expect(getUi().stack).toEqual([{ v: 'list' }]);
      const { query } = getUi();
      act(() => backToRoot());
      act(() => closeBox(false));
      now += KEEP_SEARCH_MS;
      return query;
    };
    expect(CLEAR_AFTER_ACTION_MS).toBe(15_000);
    expect(reopened(1_500, 15_000)).toBe('');
    expect(reopened(4_000, 15_000)).toBe('btc');
    expect(reopened(1_999, 14_999)).toBe('btc');
    expect(reopened(1_999, 15_000)).toBe('');
    expect(reopened(2_000, 15_000)).toBe('btc');
    expect(reopened(2_000, KEEP_SEARCH_MS)).toBe('');

    act(() => openBox('deposit 50'));
    act(() => openForm(DEPOSIT));
    act(() => closeBox(false));
    now += 15_000;
    act(() => openBox());
    expect(getUi()).toMatchObject({ query: 'deposit 50', stack: [{ v: 'list' }] });

    for (const v of ['form', 'review'] as const) {
      act(() => openBox('btc'));
      act(() => runInlineAction('watch', BTC));
      act(() => push({ v, spec: DEPOSIT }));
      const before = getUi();
      now += 60_000;
      expect(getUi()).toBe(before);
      act(() => backToRoot());
    }
  });

  // Catches: a copy shortening the keep time to 15 seconds, or the rule for copies sparing other actions that close the box
  it('a copy keeps the search for the normal time; another action that closes the box keeps it for 15 seconds', async () => {
    let now = 1_000_000;
    boxClock.now = () => now;
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => (copied.push(text), Promise.resolve()) },
    });
    const closedBy = async (text: string, run: () => void, closedFor: number) => {
      act(() => openBox(text));
      await act(async () => run());
      expect(getUi().open).toBe(false);
      now += closedFor;
      act(() => openBox());
      expect(getUi().stack).toEqual([{ v: 'list' }]);
      const { query } = getUi();
      act(() => backToRoot());
      act(() => closeBox(false));
      now += KEEP_SEARCH_MS;
      return query;
    };
    const copyPrice = () => doAction('copy-price', BTC);
    const copyKey = () => press('c', { metaKey: true }, main());
    expect(await closedBy('btc', copyPrice, 20_000)).toBe('btc');
    expect(await closedBy('btc', copyKey, 20_000)).toBe('btc');
    expect(await closedBy('activity', copyKey, 20_000)).toBe('activity');
    expect(await closedBy('btc', copyPrice, KEEP_SEARCH_MS)).toBe('');
    expect(copied).toEqual(['60000', '60000', 'Activity', '60000']);
    expect(await closedBy('btc', () => doAction('watch', BTC), 20_000)).toBe('');
  });

  // Catches: the search text coming back after a row opened its page, or after a sent review
  it('opening a page or sending a review clears the search; an action that keeps the box open keeps it', () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    act(() => openBox('btc'));
    act(() => runInlineAction('watch', BTC));
    expect(getUi()).toMatchObject({ open: true, query: 'btc' });
    const home = location.pathname;
    press('Enter', {}, main());
    act(() => void vi.advanceTimersByTime(200));
    expect(getUi().open).toBe(false);
    expect(location.pathname).not.toBe(home);
    act(() => openBox());
    expect(getUi()).toMatchObject({ query: '', stack: [{ v: 'list' }] });
    expect(getMine().recent[0]).toBe('btc');
    history.replaceState(null, '', home);

    act(() => setQuery('deposit 50'));
    act(() => push({ v: 'review', spec: DEPOSIT }));
    act(() => void vi.advanceTimersByTime(100));
    act(() => void submitReview(DEPOSIT, planOf(DEPOSIT)!, boxClock.now() + REVIEW_ARM_MS));
    expect(getUi().open).toBe(false);
    expect(sent.filter((u) => u.includes('/__demo/'))).toHaveLength(1);
    sent.length = 0;
    act(() => openBox());
    expect(getUi()).toMatchObject({ query: '', stack: [{ v: 'list' }] });
  });

  // Catches: removing the selected short word leaving no row selected, or a row that went by itself passing its place on
  it('when an action takes the selected row away, the row that moves into its place is selected', () => {
    for (const [word, action] of [
      ['aa', 'buy'],
      ['bb', 'sell'],
      ['cc', 'alert'],
    ] as const)
      keepWord(word, action, 'coin:BTC');
    const chosen = () => find('#bx-list [aria-selected="true"]')?.textContent ?? null;
    act(() => openBox('words'));
    act(() => setUi({ at: 1 }));
    const names = [...document.querySelectorAll('#bx-list .bx-row b')].map((b) => b.textContent!);
    expect(chosen()).toContain(names[1]);
    act(() => setUi({ menu: { thing: BTC, typed: '', at: 0, set: 'word', action: 'sell' } }));
    press('Backspace', {}, menuInput());
    act(() => setUi({ menu: null }));
    expect(chosen()).toContain(names[2]);
    expect(getUi().stack).toEqual([{ v: 'list' }]);

    act(() => backToRoot());
    act(() => setQuery('words'));
    act(() => setUi({ at: 0 }));
    const late = boxClock.now() + 10_000;
    boxClock.now = () => late;
    act(() => setMine({ words: getMine().words.slice(1) }));
    expect(chosen()).toBeNull();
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

  // Catches: Shift+Tab on the list taking the keyboard off the field, or running the row
  it('Shift+Tab on the list does nothing: the field keeps the keyboard, the row and the text', () => {
    act(() => openBox('deposit 50'));
    const more = find<HTMLElement>('.bx-in button')!;
    Object.defineProperty(more, 'getClientRects', { value: () => [{}] });
    Object.defineProperty(main(), 'getClientRects', { value: () => [{}] });
    const before = getUi();
    press('Tab', { shiftKey: true }, main());
    expect(document.activeElement).toBe(main());
    expect(getUi()).toBe(before);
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
  it('an unusable top card says why, and Enter opens the form with the amount and the same limit in short', () => {
    const cases = [
      ['buy 1000000 usdc btc', '1000000', 'That is more than your Spot account has: ', 'Spot has '],
      ['buy 3000 usdc btc', '3000', 'That is more than your Spot account has: ', 'Spot has '],
      ['sell 5 btc', '5', 'That is more than you have: ', 'You have '],
      ['buy 5 usdc btc', '5', 'The least you can trade is 10 USDC.', 'The least you can trade is 10 USDC.'],
    ] as const;
    for (const [query, amount, why, short] of cases) {
      act(() => openBox(query));
      const card = find('.bx-answer')!;
      expect(card.getAttribute('aria-selected')).toBe('true');
      const words = card.querySelector('.bx-warn')!.textContent!;
      expect(words).toContain(why);
      press('Enter');
      expect(top()).toMatchObject({ v: 'form', spec: { form: 'trade', amount } });
      expect(find<HTMLInputElement>('#bx-amount')!.value).toBe(amount);
      const beside = find('#bx-form-error')!.textContent!;
      expect(beside.startsWith(short)).toBe(true);
      expect(words).toContain(`${why}${beside.slice(short.length)}`);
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
