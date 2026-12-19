// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { keyOf, actionById } from './actions';
import { getMine, setMine } from './mine';
import { getWorld, READ_AGAIN_MS } from './store';
import {
  beginWait,
  closeBox,
  doAction,
  dropToast,
  getUi,
  messages,
  openBox,
  openMenu,
  push,
  refreshPrices,
  runInlineAction,
  say,
  sayWorking,
  setQuery,
  setUi,
  REVIEW_ARM_MS,
} from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ETH = { kind: 'coin', coin: 'ETH' } as const;
const WORD = { do: 'keep-word', word: { action: 'buy', thing: 'coin:ETH', word: 'be' } } as const;
const READ = { do: 'read-prices' } as const;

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
  w.held = { ETH: '2' };
  w.feeBps = { spot: '10', perp: '5' };
  w.readAt = 1e12;
  w.refreshFailed = false;
}

describe('messages, waiting and recording a key', () => {
  let host: HTMLDivElement;
  let root: Root;
  let sent: string[];
  let answer: (url: string) => Promise<Response>;
  let unanswered: ((r: Response) => void)[];
  const failing = () => Promise.resolve(new Response('', { status: 503 }));
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    sent = [];
    unanswered = [];
    answer = () => new Promise((done) => unanswered.push(done));
    vi.stubGlobal('fetch', (url: string) => {
      sent.push(url);
      return answer(url);
    });
    setMine({ recent: [], words: [], done: {}, offered: [], watched: [], keys: {}, pins: [] });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
    seed();
    sent.length = 0;
  });
  afterEach(async () => {
    act(() => setUi({ menu: null, toasts: [], note: null, busy: false }));
    act(() => setQuery(''));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    answer = failing;
    for (const done of unanswered) done(new Response('', { status: 503 }));
    await vi.advanceTimersByTimeAsync(20_000);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const open = (typed = 'eth') => act(() => openBox(typed));
  const inBar = () => document.querySelector<HTMLElement>('.bx-box .bx-told .bx-toast');
  const onScreen = () => [...document.querySelectorAll<HTMLElement>('.bx-toasts:not(.bx-told) .bx-toast')];
  const where = () => document.querySelector<HTMLElement>('.bx-box .bx-where');
  const field = () => document.querySelector<HTMLInputElement>('.bx-in input')!;
  const press = (key: string, more: KeyboardEventInit = {}, at: Element = document.activeElement ?? document.body) =>
    act(() => void at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })));
  const note = () => document.querySelector<HTMLElement>('.bx-note');
  const pointer = (type: 'over' | 'out', el: Element) =>
    act(() => void el.dispatchEvent(new PointerEvent(`pointer${type}`, { bubbles: true, relatedTarget: document.body })));
  const orders = () => sent.filter((u) => u.includes('/__demo/'));
  const review = () => push({ v: 'review', spec: { form: 'trade', side: 'buy', coin: 'ETH', amount: '50', unit: 'usdc' } });

  describe('where a message stands', () => {
    // Catches: a message at the edge of the page while the box is open, or the name staying beside it
    it('takes the place of the name in the bar, and the name comes back', async () => {
      open();
      expect(where()?.textContent).toContain('Results');
      act(() => say('Done'));
      expect(inBar()?.textContent).toContain('Done');
      expect(where()).toBeNull();
      expect(onScreen()).toHaveLength(0);
      await pass(3_000);
      expect(inBar()).toBeNull();
      expect(where()?.textContent).toContain('Results');
      expect(where()?.dataset.back).toBe('true');
    });

    // Catches: a message nobody sees because the bar it belongs to isn't there
    it('stands on the screen while the box is closed, and while the small box has no bar', () => {
      act(() => say('Done'));
      expect(onScreen()).toHaveLength(1);
      open('');
      act(() => setUi({ bar: false }));
      expect(onScreen()).toHaveLength(1);
    });

    // Catches: a review's own bar losing its message to the hidden list behind it
    it('shows one message, in the bar of the page in view', () => {
      open();
      act(review);
      act(() => say('Done'));
      expect(document.querySelectorAll('.bx-told')).toHaveLength(1);
      expect(inBar()?.closest('.bx-review')).not.toBeNull();
    });
  });

  describe('how long it stands', () => {
    // Catches: a message standing too long, or a plain one on the page kept as long as one with an action
    it.each([
      ['a success in the bar', true, () => say('Done'), 3_000],
      ['a plain one on the screen', false, () => say('Done'), 1_200],
      ['one with an action on the screen', false, () => say('Done', undefined, [WORD]), 3_000],
    ])('%s', async (_, boxOpen, tell, ms) => {
      if (boxOpen) open();
      act(tell);
      await pass(ms - 10);
      expect(getUi().toasts).toHaveLength(1);
      await pass(10);
      expect(getUi().toasts).toHaveLength(0);
    });

    // Catches: a failed money action whose message goes away before anybody read it
    it('a failed money action stays until it is closed', async () => {
      open();
      act(() => void messages.tell({ title: 'Buy Ethereum', sub: 'Refused', tone: 'error', sticky: true }, () => true));
      await pass(60_000);
      expect(inBar()?.textContent).toContain('Refused');
      act(() => closeBox(false));
      await pass(60_000);
      expect(onScreen()).toHaveLength(1);
      act(() => onScreen()[0]!.querySelector<HTMLElement>('[data-bx="x"]')!.click());
      expect(getUi().toasts).toHaveLength(0);
    });

    // Catches: a later message hiding a money failure for good
    it('a money failure comes back after a later message is gone', async () => {
      open();
      act(() => void messages.tell({ title: 'Failed', tone: 'error', sticky: true }, () => true));
      act(() => say('Done'));
      expect(inBar()?.textContent).toContain('Done');
      await pass(3_000);
      expect(inBar()?.textContent).toContain('Failed');
    });

    // Catches: a message vanishing under the pointer, or going at once when the pointer leaves
    it.each([true, false])('the pointer stops the clock, then the full time runs again (box open: %s)', async (boxOpen) => {
      if (boxOpen) open();
      act(() => say('Done'));
      const ms = boxOpen ? 3_000 : 1_200;
      const el = () => (boxOpen ? inBar() : onScreen()[0]);
      await pass(ms - 200);
      pointer('over', el()!);
      await pass(7_000);
      expect(el()).toBeTruthy();
      pointer('out', el()!);
      await pass(ms - 10);
      expect(el()).toBeTruthy();
      await pass(10);
      expect(getUi().toasts).toHaveLength(0);
    });

    // Catches: a message held for good because the bar under the pointer was swapped for the menu's
    it('does not stay held when the bar under the pointer goes away', async () => {
      open();
      act(() => say('Done'));
      pointer('over', inBar()!);
      act(() => openMenu(ETH));
      await pass(3_000);
      expect(getUi().toasts).toHaveLength(0);
    });

    // Catches: an old message jumping onto the page when the box closes
    it('a young message moves to the screen when the box closes; an older one goes', async () => {
      open();
      act(() => say('Young'));
      await pass(500);
      act(() => closeBox(false));
      expect(onScreen()).toHaveLength(1);
      await pass(1_200);
      open();
      act(() => say('Old'));
      await pass(1_300);
      act(() => closeBox(false));
      expect(onScreen()).toHaveLength(0);
    });
  });

  describe('running work', () => {
    // Catches: work that ends redrawing its message, or a message of running work timing out while the work still runs
    it('has a turning sign and no clock; its words change in place, then the clock runs', async () => {
      open();
      let work!: ReturnType<typeof sayWorking>;
      act(() => void (work = sayWorking('Working')));
      await pass(20_000);
      const el = inBar()!;
      expect(el.querySelector('.bx-turning')).not.toBeNull();
      expect(el.dataset.tone).toBe('work');
      act(() => void work.done({ title: 'Worked' }));
      expect(inBar()).toBe(el);
      expect(el.textContent).toContain('Worked');
      expect(el.dataset.tone).toBe('ok');
      expect(el.querySelector('.bx-turning')).toBeNull();
      await pass(3_000);
      expect(inBar()).toBeNull();
    });

    // Catches: a message the person closed coming back when the work ends
    it('says nothing when its message was closed before it ended', () => {
      open();
      let work!: ReturnType<typeof sayWorking>;
      act(() => void (work = sayWorking('Working')));
      act(() => dropToast(getUi().toasts[0]!.id));
      act(() => void work.done({ title: 'Worked' }));
      expect(getUi().toasts).toHaveLength(0);
    });
  });

  describe('its menu and its keys', () => {
    // Catches: the message timing out while its menu is read, or the cursor lost when the menu closes
    it('⌘T opens and closes the menu, holds the clock, and gives the cursor back to the field', async () => {
      open();
      field().focus();
      act(() => say('Done', undefined, [WORD]));
      press('t', { metaKey: true });
      expect(note()).not.toBeNull();
      expect(document.activeElement).toBe(note());
      await pass(10_000);
      expect(note()).not.toBeNull();
      press('t', { metaKey: true });
      expect(note()).toBeNull();
      expect(document.activeElement).toBe(field());
      await pass(3_000);
      expect(getUi().toasts).toHaveLength(0);
    });

    // Catches: one Esc on the message's menu also clearing the search or closing the box
    it('Esc closes only the menu', () => {
      open();
      field().focus();
      act(() => say('Done', undefined, [WORD]));
      press('t', { metaKey: true });
      press('Escape');
      expect(note()).toBeNull();
      expect(getUi()).toMatchObject({ open: true, query: 'eth' });
    });

    // Catches: an empty menu on a short message, or no way to read one that is cut off
    it('⌘T does nothing on a short message without an action, and opens one that is cut off', () => {
      open();
      field().focus();
      act(() => say('Done', 'with more to say'));
      press('t', { metaKey: true });
      expect(note()).toBeNull();
      const words = inBar()!.querySelector('[data-words] .bx-q')!;
      Object.defineProperty(words, 'scrollWidth', { value: 400 });
      Object.defineProperty(words, 'clientWidth', { value: 100 });
      press('t', { metaKey: true });
      expect(note()?.textContent).toContain('with more to say');
    });

    // Catches: an action only the mouse can reach, or its message staying after it ran
    it('its action has a key that works with no menu open, and running it closes the message', () => {
      open();
      field().focus();
      act(() => say('Offer', undefined, [WORD]));
      press('U', { metaKey: true, shiftKey: true });
      expect(getMine().words).toEqual([WORD.word]);
      expect(getUi().toasts.map((t) => t.title)).toEqual(['“be” is yours']);
    });

    // Catches: a message's key running over the key of the row in hand
    it('a key the row takes first does not run the message’s action', () => {
      open();
      act(() => say('Offer', undefined, [WORD]));
      const taken = (e: KeyboardEvent) => e.preventDefault();
      field().addEventListener('keydown', taken);
      press('U', { metaKey: true, shiftKey: true }, field());
      field().removeEventListener('keydown', taken);
      expect(getMine().words).toEqual([]);
      expect(getUi().toasts).toHaveLength(1);
    });

    // Catches: the second action of a message with no way to reach it
    it('one action is a button, two are a small menu', () => {
      act(() => say('One', undefined, [WORD]));
      expect(onScreen()[0]!.querySelector('[data-bx="use"]')?.textContent).toBe('Use “be”');
      act(() => say('Two', undefined, [WORD, READ]));
      expect(onScreen()[0]!.querySelector('[data-bx="use"]')).toBeNull();
      act(() => onScreen()[0]!.querySelector<HTMLElement>('[data-bx="more"]')!.click());
      expect([...note()!.querySelectorAll('[role="menuitem"] b')].map((x) => x.textContent)).toEqual(['Use “be”', 'Try again']);
      press('ArrowDown');
      press('ArrowUp');
      press('Enter');
      expect(getMine().words).toEqual([WORD.word]);
      expect(note()).toBeNull();
    });

    // Catches: a browser that keeps ⌘T leaving the action out of reach, or the row gone while the menu is read
    it('the ⌘K menu lists the action too, and keeps the message while it is open', async () => {
      open();
      act(() => say('Offer', undefined, [WORD]));
      act(() => openMenu(ETH));
      await pass(10_000);
      const row = [...document.querySelectorAll<HTMLElement>('#bx-actlist [role="option"]')].find((x) =>
        x.textContent?.includes('Use “be”'),
      )!;
      act(() => void row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
      act(() => void row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 })));
      expect(getMine().words).toEqual([WORD.word]);
      expect(getUi().menu).toBeNull();
    });
  });

  describe('must not', () => {
    // Catches: a key pressed over a review acting on something other than the review
    it('a message’s key does not run while a review is open', () => {
      open();
      act(review);
      act(() => say('Offer', undefined, [WORD, READ]));
      for (const key of ['U', 'R', 't']) press(key, { metaKey: true, shiftKey: key !== 't' }, document.querySelector('.bx-review')!);
      expect(getMine().words).toEqual([]);
      expect(sent.filter((x) => !x.includes('/chart-candles?'))).toEqual([]);
      expect(note()).toBeNull();
      expect(getUi().toasts).toHaveLength(1);
    });

    // Catches: ⌘↵ or Enter typed in the message's menu reaching the review underneath
    it('nothing typed in a message’s menu over a review sends money', () => {
      open();
      act(review);
      act(() => say('Offer', undefined, [WORD]));
      const cash = getWorld().cash.spot;
      act(() => inBar()!.querySelector<HTMLElement>('[data-bx="note"]')!.click());
      const reached = vi.fn();
      host.addEventListener('keydown', reached);
      press('Enter', { metaKey: true }, note()!);
      press('Enter', { ctrlKey: true }, note()!);
      expect(getMine().words).toEqual([]);
      expect(getUi().host.phase).toBe('idle');
      expect(getUi().stack.at(-1)!.v).toBe('review');
      expect([getWorld().cash.spot, orders()]).toEqual([cash, []]);
    });

    // Catches: a message action that places an order or changes a balance
    it('no action of a message sends money', async () => {
      const before = JSON.stringify([getWorld().cash, getWorld().held, getWorld().version]);
      for (const action of [WORD, READ]) {
        open();
        act(() => say('Offer', undefined, [action]));
        act(() => openMenu(ETH));
        const name = action === WORD ? 'Use “be”' : 'Try again';
        const row = [...document.querySelectorAll<HTMLElement>('#bx-actlist [role="option"]')].find((x) => x.textContent?.includes(name))!;
        act(() => void row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
        act(() => void row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 })));
        await pass(10_000);
      }
      expect(orders()).toEqual([]);
      expect(JSON.stringify([getWorld().cash, getWorld().held, getWorld().version])).toBe(before);
    });
  });

  describe('the offer of a short word', () => {
    const offer = () => getUi().toasts.find((t) => t.actions?.some((a) => a.do === 'keep-word'));
    // Catches: "Watching Ethereum" taking the place of the offer at once
    it.each([
      ['from the menu', () => doAction('watch', ETH)],
      ['inline', () => runInlineAction('watch', ETH)],
    ])('is still there after the third Watch, %s', (_, watch) => {
      for (let i = 0; i < 3; i += 1) {
        open();
        act(watch);
      }
      expect(offer()?.title).toBe('Watching Ethereum');
      expect(offer()?.sub).toMatch(/You do this often.*type “/);
    });

    // Catches: the pin's own message taking the place of the offer at once
    it('is still there after the third Pin', () => {
      for (let i = 0; i < 3; i += 1) {
        act(() => setMine({ pins: [] }));
        open();
        act(() => doAction('pin', ETH));
      }
      expect(offer()?.title).toBe('Ethereum is on your Home');
    });
  });

  describe('waiting for an answer', () => {
    const light = () => document.querySelector('.bx-box [data-busy]');

    // Catches: a sign flashing on a quick answer, or a slow one with no sign
    it('shows nothing for 0.3 s, then the light and no word in the bar', async () => {
      open();
      let end!: () => void;
      act(() => void (end = beginWait()));
      await pass(299);
      expect(light()).toBeNull();
      await pass(1);
      expect(light()).not.toBeNull();
      expect(document.querySelector('.bx-foot')?.textContent).not.toMatch(/updating/);
      act(() => end());
      expect(light()).toBeNull();
    });

    // Catches: the patience of 0.3 s also applied to prices on the start screen
    it('on the start screen, reading the prices shows the light at once', () => {
      open('');
      act(() => void refreshPrices());
      expect(light()).not.toBeNull();
    });

    // Catches: one failed answer leaving old prices, or a failing service asked without end
    it('a failed read is tried again after 1, 2 and 4 s, and no more', async () => {
      const { readPrices } = await import('./store');
      await pass(0);
      answer = failing;
      let done = false;
      act(() => void readPrices().then(() => (done = true)));
      const asked = () => sent.filter((u) => u.includes('tickers')).length;
      await pass(0);
      expect(asked()).toBe(1);
      expect(getWorld().refreshFailed).toBe(true);
      let want = 1;
      for (const ms of READ_AGAIN_MS) {
        await pass(ms - 10);
        expect(asked()).toBe(want);
        await pass(10);
        expect(asked()).toBe((want += 1));
      }
      expect(READ_AGAIN_MS).toEqual([1_000, 2_000, 4_000]);
      expect(done).toBe(true);
      await pass(5_000);
      expect(asked()).toBe(4);
    });

    // Catches: the retry of a read spreading to what is sent
    it('nothing that sends is tried again', async () => {
      answer = failing;
      const { submitReview, registerReviewHost, getReviewPaintedAt } = await import('./ui');
      const { planOf } = await import('./plan');
      open();
      act(review);
      registerReviewHost(null);
      registerReviewHost(document.querySelector('.bx-review'));
      await pass(100);
      const { spec } = getUi().stack.at(-1) as { spec: Parameters<typeof planOf>[0] };
      let ok = false;
      act(() => void (ok = submitReview(spec, planOf(spec)!, getReviewPaintedAt()! + REVIEW_ARM_MS)));
      expect(ok).toBe(true);
      await pass(20_000);
      expect(orders()).toHaveLength(1);
    });
  });

  describe('recording a letter', () => {
    const input = () => document.querySelector<HTMLInputElement>('.bx-act input')!;
    const type = (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), text);
        input().dispatchEvent(new Event('input', { bubbles: true }));
      });
    const record = () => {
      open();
      act(() => openMenu(ETH));
      act(() => setUi({ menu: { ...getUi().menu!, set: 'key', action: 'buy' } }));
    };
    const example = () => document.querySelector('.bx-eg')?.textContent;

    // Catches: a pressed letter lost because Enter was not pressed as well
    it('keeps a free letter at once, with no Enter, and shows it saved for 0.2 s', async () => {
      record();
      type('z');
      expect(keyOf(actionById('buy')!)).toBe('Z');
      expect(document.querySelector('.bx-press')?.hasAttribute('data-saved')).toBe(true);
      await pass(200);
      expect(document.querySelector('.bx-press')).toBeNull();
    });

    // Catches: two actions on one letter, so a key runs the wrong one
    it('never takes a letter from another action, with or without Enter', () => {
      record();
      type('s');
      expect(document.querySelector('.bx-press')?.hasAttribute('data-taken')).toBe(true);
      expect(document.querySelector('.bx-press [role="alert"]')?.textContent).toContain('already');
      press('Enter', {}, input());
      expect(keyOf(actionById('buy')!)).toBe('B');
      expect(keyOf(actionById('sell')!)).toBe('S');
    });

    // Catches: the example standing still, or naming a letter that is taken
    it('shows an example letter, another every 1.8 s', async () => {
      record();
      const first = example();
      expect(first).toMatch(/^e\.g\. [A-Z]$/);
      await pass(1_790);
      expect(example()).toBe(first);
      await pass(10);
      const second = example();
      expect(second).not.toBe(first);
      await pass(1_800);
      expect(new Set([first, second, example()]).size).toBe(3);
    });
  });
});
