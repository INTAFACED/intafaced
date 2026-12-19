// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormSpec } from './actions';
import { Box } from './Box';
import { setMine } from './mine';
import { planOf } from './plan';
import { savePreferences } from '../../shared/preferences';
import { getWorld } from './store';
import { closeBox, editForm, getReviewPaintedAt, getUi, openBox, openForm, openMenu, setQuery, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function seed() {
  const w = getWorld();
  w.ready = true;
  w.coins = [
    { coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.025', volume: '5000000' },
    { coin: 'ETH', name: 'Ethereum', perp: 'ETH-PERP', spot: 'ETH-USDC', last: '3000', change: '0.01', volume: '4000000' },
  ];
  w.positions = [
    {
      id: 'p1',
      symbol: 'BTC-PERP',
      coin: 'BTC',
      side: 'long',
      size: '0.1',
      entryPrice: '59000',
      markPrice: '60000',
      leverageBps: 100000,
      unrealisedPnl: '100',
      margin: '600',
    },
  ];
  w.orders = [];
  w.protections = {};
  w.cash = { spot: '2500', futures: '1500' };
  w.held = { BTC: '0.2' };
  w.feeBps = { spot: '10', perp: '5' };
}

const FORMS: FormSpec[] = [
  { form: 'trade', side: 'buy', coin: 'BTC', amount: '50' },
  { form: 'move', from: 'spot', amount: '50' },
  { form: 'deposit', amount: '50', method: 'bank' },
  { form: 'withdraw', amount: '50', method: 'bank' },
  { form: 'convert', from: 'USDC', to: 'BTC', amount: '50' },
  { form: 'alert', coin: 'BTC', amount: '50' },
  { form: 'protect', symbol: 'BTC-PERP', takeProfit: '70000', stopLoss: '50000' },
];

describe('forms and reviews in the box', () => {
  let host: HTMLDivElement;
  let root: Root;
  const sent: string[] = [];
  const shakes = vi.fn();
  let clock = 0;
  const pass = (ms: number) => {
    clock += ms;
    act(() => void vi.advanceTimersByTime(ms));
  };
  beforeEach(() => {
    sent.length = 0;
    shakes.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    clock = 0;
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: shakes });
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
    act(() => setUi({ left: null, toasts: [] }));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    vi.useRealTimers();
  });

  const doc = () => host.ownerDocument;
  const $ = <T extends HTMLElement = HTMLElement>(css: string) => doc().querySelector<T>(css);
  const at = () => doc().activeElement as HTMLElement;
  const key = (kind: 'keydown' | 'keyup', name: string, more: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent(kind, { key: name, bubbles: true, cancelable: true, ...more });
    Object.defineProperty(e, 'timeStamp', { value: clock });
    act(() => void at().dispatchEvent(e));
    return e;
  };
  const press = (name: string, more: KeyboardEventInit = {}) => key('keydown', name, more);
  const show = (spec: FormSpec, review = false) => {
    act(() => openBox());
    act(() => openForm(spec, review));
  };
  const type = (text: string) =>
    act(() => {
      const field = at() as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const top = () => getUi().stack.at(-1)!;
  const nothingSent = () => {
    expect(sent.filter((u) => u.includes('/__demo/'))).toEqual([]);
    expect(getUi().toasts).toEqual([]);
    expect(getWorld().cash).toEqual({ spot: '2500', futures: '1500' });
  };
  const painted = () => {
    pass(100);
    expect(getReviewPaintedAt()).not.toBeNull();
    pass(1_100);
  };

  // Catches: Enter in a one-line field going on to the review
  it('Enter in a field does nothing and the cursor stays, in every form', () => {
    for (const spec of FORMS) {
      show(spec);
      const field = at();
      expect(field.tagName, spec.form).toBe('INPUT');
      press('Enter');
      press('Enter', { shiftKey: true });
      expect(top().v, spec.form).toBe('form');
      expect(at()).toBe(field);
      act(() => closeBox(false));
    }
    nothingSent();
  });

  // Catches: ⌘↵ doing nothing in a form, or sending instead of only reaching the review
  it('⌘↵ in a form reaches the review from every field, and a held or repeated ⌘↵ goes no further', () => {
    for (const spec of FORMS) {
      show(spec);
      press('Tab');
      press('Enter', { metaKey: true });
      expect(top().v, spec.form).toBe('review');
      painted();
      for (let i = 0; i < 3; i += 1) press('Enter', { metaKey: true, repeat: true });
      press('Enter', { metaKey: true });
      expect(top().v, spec.form).toBe('review');
      expect(getUi().open).toBe(true);
      act(() => closeBox(false));
    }
    nothingSent();
  });

  // Catches: a Mac, which never reports Enter let go while ⌘ is down, leaving the review's button off for good
  it('letting go of ⌘ after ⌘↵ makes the review ready, and its own ⌘↵ is the one send', () => {
    show({ form: 'deposit', amount: '50', method: 'bank' });
    press('Enter', { metaKey: true });
    painted();
    expect($<HTMLButtonElement>('[data-bx="next"]')!.disabled).toBe(true);
    key('keyup', 'Meta');
    expect($<HTMLButtonElement>('[data-bx="next"]')!.disabled).toBe(false);
    nothingSent();
    press('Enter', { metaKey: true });
    expect(getUi().open).toBe(false);
    expect(sent.filter((u) => u.includes('/__demo/'))).toHaveLength(1);
  });

  // Catches: a double tap or a held ⌘↵ on a row that opens its review directly, confirming that review unseen
  it('a review opened by ⌘↵ ignores ⌘↵ at 16, 100 and 250 ms and while held, and a later fresh one sends once', () => {
    const half = { form: 'close', symbol: 'BTC-PERP', part: 'half' } as const;
    const orders = () => sent.filter((u) => u.includes('/__demo/'));
    show(half, true);
    for (const ms of [16, 84, 150]) {
      pass(ms);
      press('Enter', { metaKey: true });
      expect(top().v).toBe('review');
    }
    for (let i = 0; i < 30; i += 1) {
      pass(30);
      press('Enter', { metaKey: true, repeat: true });
    }
    expect(orders()).toEqual([]);
    expect(getWorld().positions[0]!.size).toBe('0.1');
    key('keyup', 'Enter');
    press('Enter', { metaKey: true });
    press('Enter', { metaKey: true });
    expect(orders()).toHaveLength(1);
    expect(getUi().open).toBe(false);
  });

  // Catches: Tab handing the keyboard to a button of the review, or Space, Enter or ⌥↵ pressing it
  it('in a review Tab, Space, Enter and ⌥↵ do nothing, and no button takes the keyboard', () => {
    show({ form: 'close', symbol: 'BTC-PERP', part: 'all' }, true);
    painted();
    const review = $('.bx-review[data-main]')!;
    expect(at()).toBe(review);
    for (const [name, more] of [
      ['Tab', {}],
      ['Tab', { shiftKey: true }],
      [' ', {}],
      ['Enter', {}],
      ['Enter', { altKey: true }],
      ['Enter', { shiftKey: true }],
      ['Enter', { metaKey: true, altKey: true }],
      ['Enter', { metaKey: true, shiftKey: true }],
    ] as [string, KeyboardEventInit][]) {
      expect(press(name, more).defaultPrevented, name).toBe(true);
      expect(at(), name).toBe(review);
    }
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => void $('[data-bx="next"]')!.dispatchEvent(down));
    expect(down.defaultPrevented).toBe(true);
    expect(top().v).toBe('review');
    nothingSent();
    press('Escape');
    expect(top().v).toBe('list');
  });

  // Catches: Tab in a form walking into the back button, Review or Actions, or not wrapping
  it('Tab and Shift+Tab go round the fields of the form and wrap', () => {
    show({ form: 'protect', symbol: 'BTC-PERP' });
    const seen = [at().id];
    for (let i = 0; i < 4; i += 1) {
      press('Tab');
      seen.push(at().id);
    }
    expect(seen).toEqual(['bx-tp', 'bx-sl', 'bx-tp', 'bx-sl', 'bx-tp']);
    press('Tab', { shiftKey: true });
    expect(at().id).toBe('bx-sl');
    act(() => closeBox(false));

    show({ form: 'convert', from: 'USDC', to: 'BTC', amount: '50' });
    const names = () => at().closest('[role="group"].bx-choice')?.getAttribute('aria-label') ?? at().id;
    const round = [names()];
    for (let i = 0; i < 3; i += 1) {
      press('Tab');
      round.push(names());
    }
    expect(round).toEqual(['bx-amount', 'From asset', 'To asset', 'bx-amount']);
    press('Tab', { shiftKey: true });
    expect(at().textContent).toBe('BTC');
  });

  // Catches: the options of a choice being out of reach now that Tab stops once at it
  it('the arrow keys reach every option of a choice without choosing it', () => {
    show({ form: 'deposit', amount: '50', method: 'bank' });
    press('Tab');
    expect(at().textContent).toBe('Bank transfer');
    press('ArrowRight');
    expect(at().textContent).toBe('Crypto wallet');
    press('ArrowRight');
    expect(at().textContent).toBe('Crypto wallet');
    expect(top()).toMatchObject({ spec: { method: 'bank' } });
    act(() => at().click());
    expect(top()).toMatchObject({ v: 'form', spec: { method: 'crypto', amount: '50' } });
  });

  // Catches: a form opened with text having it marked, so the next digit replaces the amount
  it('opens with the cursor at the end of text that is already there, nothing marked', () => {
    for (const spec of FORMS) {
      show(spec);
      const field = at() as HTMLInputElement;
      expect(field.value.length, spec.form).toBeGreaterThan(0);
      expect([field.selectionStart, field.selectionEnd], spec.form).toEqual([field.value.length, field.value.length]);
      act(() => closeBox(false));
    }
  });

  // Catches: an error standing under the form, or both protection errors at one field
  it('puts each error beside its own field', () => {
    show({ form: 'withdraw', amount: '99999999', method: 'bank' });
    expect($('#bx-amount')!.closest('.bx-at')!.querySelector('[role="alert"]')!.textContent).toBe('Spot has 2,500.00 USDC');
    act(() => closeBox(false));
    show({ form: 'protect', symbol: 'BTC-PERP', takeProfit: '70000', stopLoss: '65000' });
    const beside = (id: string) => $(id)!.closest('.bx-at')!.querySelector('[role="alert"]')!.textContent;
    expect(beside('#bx-tp')).toBe('');
    expect(beside('#bx-sl')).toMatch(/^Stop loss must be below/);
    expect($('#bx-form-error')!.textContent).toMatch(/^Stop loss/);
    expect($('#bx-tp')!.getAttribute('aria-invalid')).toBeNull();
    press('Enter', { metaKey: true });
    expect(top().v).toBe('form');
    expect(at().id).toBe('bx-sl');
    act(() => at().focus());
    press('Tab');
    type('1');
    expect(beside('#bx-tp')).toMatch(/^Take profit must be above/);
    expect(beside('#bx-sl')).toMatch(/^Stop loss must be below/);
    act(() => closeBox(false));
    show({ form: 'convert', from: 'BTC', to: 'BTC', amount: '1' });
    expect($('#bx-to [role="alert"]')!.textContent).toBe('Pick two different assets.');
    expect($('#bx-amount')!.closest('.bx-at')!.querySelector('[role="alert"]')!.textContent).toBe('');
  });

  // Catches: a balance shown beside the field while balances are hidden, or the short text drifting from the card's full sentence
  it('says the limit in short beside the field, in full on the card, and hides the figure with the balances', () => {
    const cases: [FormSpec, string, string][] = [
      [{ form: 'withdraw', amount: '9999', method: 'bank' }, 'Spot has 2,500.00 USDC', 'More than Spot has'],
      [{ form: 'trade', side: 'buy', coin: 'BTC', amount: '9999' }, 'Spot has 2,500.00 USDC', 'More than Spot has'],
      [{ form: 'trade', side: 'sell', coin: 'BTC', amount: '5' }, 'You have 0.2 BTC', 'More than you have'],
      [{ form: 'move', from: 'futures', amount: '9999' }, 'Futures has 1,500.00 USDC', 'More than Futures has'],
      [{ form: 'convert', from: 'BTC', to: 'USDC', amount: '5' }, 'You have 0.2 BTC', 'More than you have'],
    ];
    const said = () => $('#bx-form-error')!.textContent;
    try {
      for (const [spec, short, hidden] of cases) {
        act(() => void savePreferences({ hideBalances: false }));
        show(spec);
        expect(said()).toBe(short);
        const figure = short.split(/ ha(?:s|ve) /)[1]!;
        expect(planOf(spec)!.problem).toMatch(new RegExp(`^That is more than .*: ${figure.replaceAll('.', '\\.')}\\.$`));
        act(() => void savePreferences({ hideBalances: true }));
        expect(said()).toBe(hidden);
        act(() => closeBox(false));
      }
    } finally {
      act(() => void savePreferences({ hideBalances: false }));
    }
  });

  // Catches: a form's facts showing a balance while balances are hidden, or the review losing the lines a money decision needs
  it('hides balances in the facts of a form with the balances, and keeps every line of the review', () => {
    const cases: [FormSpec, string[]][] = [
      [{ form: 'trade', side: 'buy', coin: 'BTC', amount: '50' }, ['2,500.00 USDC']],
      [{ form: 'trade', side: 'sell', coin: 'BTC', amount: '0.1' }, ['0.2 BTC']],
      [{ form: 'move', from: 'spot', amount: '50' }, ['2,500.00 USDC', '1,500.00 USDC']],
      [{ form: 'deposit', amount: '50', method: 'bank' }, ['2,500.00 USDC']],
      [{ form: 'withdraw', amount: '50', method: 'bank' }, ['2,500.00 USDC']],
      [{ form: 'convert', from: 'USDC', to: 'BTC', amount: '50' }, ['2,500.00 USDC']],
      [{ form: 'convert', from: 'BTC', to: 'USDC', amount: '0.1' }, ['0.2 BTC']],
    ];
    const facts = () => [...doc().querySelectorAll('.bx-fact')].map((x) => x.textContent!);
    const read = (hideBalances: boolean, spec: FormSpec) => {
      act(() => void savePreferences({ hideBalances }));
      show(spec);
      const inForm = facts();
      press('Enter', { metaKey: true });
      expect(top().v).toBe('review');
      const review = [$('.bx-swap')!.textContent, $('.bx-kvs')!.textContent];
      act(() => closeBox(false));
      return { inForm, review };
    };
    try {
      for (const [spec, balances] of cases) {
        const open = read(false, spec);
        const hidden = read(true, spec);
        for (const figure of balances) expect(open.inForm).toContain(figure);
        expect(hidden.inForm).toEqual(open.inForm.map((x) => (balances.includes(x) ? '••••' : x)));
        expect(hidden.review).toEqual(open.review);
      }
      expect(read(true, { form: 'withdraw', amount: '50', method: 'bank' }).review.join()).toContain('2,500.00');
    } finally {
      act(() => void savePreferences({ hideBalances: false }));
    }
  });

  // Catches: the way out naming the missing amount while balances are hidden, which gives the balance away, or it no longer working
  it('names the missing amount in the way out only while balances are shown, and opens the same form both ways', () => {
    const cases: FormSpec[] = [
      { form: 'withdraw', amount: '3000', method: 'bank' },
      { form: 'trade', side: 'buy', coin: 'BTC', amount: '3000' },
    ];
    const wayOut = () => [...doc().querySelectorAll<HTMLButtonElement>('.bx-form .bx-problem button')].at(-1)!;
    const take = (hideBalances: boolean, spec: FormSpec) => {
      act(() => void savePreferences({ hideBalances }));
      show(spec);
      const said = wayOut().textContent!;
      act(() => wayOut().click());
      const opened = top();
      act(() => closeBox(false));
      return { said, opened };
    };
    try {
      for (const spec of cases) {
        const open = take(false, spec);
        const hidden = take(true, spec);
        expect(open.said).toMatch(/^Move 50\d\.00 USDC from Futures first/);
        expect(hidden.said).toMatch(/^Move the rest from Futures first/);
        expect(hidden.said).not.toMatch(/\d/);
        expect(open.opened).toMatchObject({ v: 'form', spec: { form: 'move', from: 'futures' } });
        expect(hidden.opened).toEqual(open.opened);
      }
    } finally {
      act(() => void savePreferences({ hideBalances: false }));
    }
    nothingSent();
  });

  // Catches: ⌘↵ with something wrong passing in silence, shaking on every repeat, or going on
  it('shakes the window once when something is wrong, and stays in the form at the wrong field', () => {
    show({ form: 'alert', coin: 'BTC' });
    press('Enter', { metaKey: true });
    press('Enter', { metaKey: true, repeat: true });
    expect(shakes).toHaveBeenCalledTimes(1);
    expect((shakes.mock.contexts[0] as HTMLElement).className).toBe('bx-box');
    expect(shakes.mock.calls[0]![1]).toMatchObject({ duration: 250 });
    expect(top().v).toBe('form');
    expect(at().id).toBe('bx-amount');
    expect($('#bx-form-error')!.textContent).toBe('Type a price first.');
    type('9000');
    expect($('#bx-form-error')!.textContent).toBe('');
    nothingSent();
  });

  // Catches: a form's main button offering to go on before its field is accepted
  it('keeps the main button off until the field is accepted', () => {
    const off = () => $<HTMLButtonElement>('[data-bx="next"]')!.disabled;
    show({ form: 'alert', coin: 'ETH' });
    expect(off()).toBe(true);
    press('Enter', { metaKey: true });
    expect(off()).toBe(true);
    type('9000');
    expect(off()).toBe(false);
    act(() => closeBox(false));
    show({ form: 'protect', symbol: 'BTC-PERP' });
    act(() => editForm({ form: 'protect', symbol: 'BTC-PERP', takeProfit: '', stopLoss: '' }));
    expect(off()).toBe(true);
    type('70000');
    expect(off()).toBe(false);
  });

  // Catches: ⌥↵ doing nothing where the form offers a second thing, or sending where it offers none
  it('⌥↵ opens the way out a form offers, and does nothing in a form without one', () => {
    show({ form: 'withdraw', amount: '3000', method: 'bank' });
    press('Enter', { altKey: true });
    expect(top()).toEqual({ v: 'form', spec: { form: 'move', from: 'futures', amount: '500' } });
    press('Enter', { altKey: true });
    expect(top()).toMatchObject({ v: 'form', spec: { form: 'move' } });
    expect(getUi().stack).toHaveLength(3);
    nothingSent();
  });

  // Catches: in a low window, Tab leaving a field at the edge, or the form stopping short of its top at the first field
  it('Tab brings a field to the middle of a low form, and the first field brings the form to its very top', () => {
    show({ form: 'protect', symbol: 'BTC-PERP' });
    const form = $('.bx-form')!;
    const box = (top: number, height: number) => () => ({ top, height }) as DOMRect;
    form.getBoundingClientRect = box(100, 80);
    $('#bx-sl')!.getBoundingClientRect = box(200, 40);
    press('Tab');
    expect(form.scrollTop).toBe(80);
    form.scrollTop = 92;
    press('Tab', { shiftKey: true });
    expect(form.scrollTop).toBe(0);
  });

  // Catches: a question with a field offering its button before the text is accepted
  it('a short word can only be kept once its text is accepted', () => {
    act(() => openBox());
    act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
    act(() => setUi({ menu: { ...getUi().menu!, set: 'word', action: 'buy', typed: '', at: 0 } }));
    const keep = () => [...doc().querySelectorAll<HTMLButtonElement>('.bx-foot button')].find((b) => b.textContent?.startsWith('Keep it'))!;
    expect(keep().disabled).toBe(true);
    act(() => setUi({ menu: { ...getUi().menu!, typed: 'btc' } }));
    expect(keep().disabled).toBe(true);
    act(() => setUi({ menu: { ...getUi().menu!, typed: 'bb' } }));
    expect(keep().disabled).toBe(false);
  });
});
