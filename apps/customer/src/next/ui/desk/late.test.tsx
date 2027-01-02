// @vitest-environment happy-dom
/** The desk's review where every answer takes its time: it is read again in its place, and stays something to press. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { sleep } from '@intafaced/contracts/sleep';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, beforeEach, expect, test, vi } from 'vitest';
import type {
  Draft,
  Hold,
  Known,
  Live,
  Market,
  Order,
  OrderRecord,
  Outcome,
  Plug,
  Position,
  Refused,
  Reviewed,
  Told,
  Trade,
} from '../../plug';
import { still } from '../../base/known';
import { cell } from '../../live/cell';
import { keeper } from '../../live/kept';
import { fill } from '../../live/money/month.testkit';
import { recordsOf } from '../../live/orders/record';
import { SEEN } from '../columns/meant';
import { leftFor } from '../columns/left';
import { Engine, Shell } from './core';
import { Edit, PastReceipt, Review } from './Review';

vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T, is: 'known' | 'old' = 'known'): Live<T> => {
  const known: Known<T> = { is, value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const position = partial<Position>({
  market: 'BTC-PERP',
  side: 'long',
  size: '0.001',
  entry: '50000',
  openedAt: 1,
  guards: [],
  guardsRead: 'old',
});
let price: Known<never> = { is: 'loading' };
const fresh = () => (price = { is: 'known', value: {} as never, at: Date.now() });
const quote: Live<never> = { read: () => price, watch: () => () => {} };
/** How long a review takes, and what it says when it isn't one. */
let takes = 0;
let refuses: Refused | null = null;
let asked = 0;
/** The stop that stands until then, as the review read it. */
let stood: { stop: string; makes: string } | null | undefined = null;
const sent: string[] = [];
/** How long the exchange takes to answer what was sent. Until then the engine holds the market, with words for whoever comes back later. */
let answers = 0;
/** What the account says once it was read after the answer, and how long that takes. Null: it says what it said before. */
let reads: { after: number; shows: Partial<Position> } | null = null;
let kept: Known<readonly Position[]>;
const readers = new Set<() => void>();
const read = (is: 'known' | 'old', some: Partial<Position> = {}) => {
  kept = { is, value: [{ ...position, ...some }], at: is === 'known' ? Date.now() : 0 };
  for (const tell of readers) tell();
};
let held: Known<readonly Hold[]> = { is: 'known', value: [], at: 0 };
const watching = new Set<() => void>();
const holds = (value: readonly Hold[]) => {
  held = { is: 'known', value, at: 0 };
  for (const tell of watching) tell();
};
const plug = partial<Plug>({
  noticeScope: live('late'),
  mode: 'test',
  // A slow exchange makes what the page knows old, and the engine reads it again for each review and before each send.
  account: live({}, 'old') as never,
  positions: { read: () => kept, watch: (tell) => (readers.add(tell), () => readers.delete(tell)) },
  orders: live([], 'old'),
  markets: live([]),
  holds: { read: () => held, watch: (tell) => (watching.add(tell), () => watching.delete(tell)) },
  who: live({ as: 'person', name: null, blocked: null }) as never,
  quote: () => quote,
  preview: () => ({ problems: [] }) as never,
  whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }),
  async review(draft) {
    asked += 1;
    const id = `review ${asked}`;
    await sleep(takes);
    if (refuses) return refuses;
    const free = { equity: '1000', free: '900', marginUsed: '100' };
    return partial<Reviewed>({
      id,
      draft,
      words: `TEST ${id}`,
      until: Date.now() + 30_000,
      ...(draft.do === 'close' ? { goesUntil: Date.now() + 60_000 } : {}),
      preview: {
        size: '0.001',
        effect: draft.do === 'close' ? 'closes' : 'same',
        problems: [],
        price: '50000',
        worst: '45000',
        fee: '0.03',
        liquidation: { before: null, after: null },
        before: free,
        after: free,
        ...(draft.do === 'protect' ? { stood, ifStop: '-1' } : {}),
      } as never,
    });
  },
  send: async (reviewed): Promise<Outcome> => {
    sent.push(reviewed.id);
    if (answers) {
      holds([{ market: 'BTC-PERP', since: Date.now(), words: 'TEST sent, no answer yet' }]);
      await sleep(answers);
      holds([]);
    }
    if (reads) setTimeout(read, reads.after, 'known', reads.shows);
    return { result: 'accepted', filled: '0.001', price: '50000', orders: ['a'], protected: !!reads };
  },
});
const close: Draft = { do: 'close', kind: 'market', market: 'BTC-PERP', share: '1' };
const stop = { do: 'protect', market: 'BTC-PERP', stop: '49000', target: 'keep' } as Draft;
const buy = { do: 'open', kind: 'market', market: 'BTC-PERP', side: 'long', size: { in: 'base', amount: '0.001' }, stop: 'none' } as Draft;

let root: Root;
const popup = vi.fn();
const show = (draft: Draft, account = plug, dismiss = () => {}, review: (draft: Draft) => void = () => {}) =>
  act(async () =>
    root.render(
      <Engine.Provider value={account}>
        <Shell.Provider value={{ review, popup, tell: () => {}, market: 'BTC-PERP' } as never}>
          <Review draft={draft} close={dismiss} accepted={() => {}} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
beforeEach(() => {
  vi.useFakeTimers({
    now: 1_000_000,
    toFake: [
      'Date',
      'performance',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'requestAnimationFrame',
      'cancelAnimationFrame',
    ],
  });
  localStorage.clear();
  popup.mockClear();
  fresh();
  [takes, refuses, asked, sent.length, stood, answers, reads] = [0, null, 0, 0, null, 0, null];
  read('old');
  holds([]);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});
const pass = async (ms: number, each: () => void = () => {}) => {
  for (let gone = 0; gone < ms; gone += 100) {
    if (gone % 5_000 === 0) fresh();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    each();
  }
};
const said = () => document.querySelector('dialog')?.textContent ?? '';
const go = () => document.querySelector<HTMLButtonElement>('dialog button.primary')!;
const press = () => act(async () => go().click());

const withCopy = (now: Live<unknown>) => ({ ...plug, copy: partial<NonNullable<Plug['copy']>>({ now: now as never }) });
const withWallet = (wallets: Live<unknown>) => ({ ...plug, person: partial<NonNullable<Plug['person']>>({ wallets: wallets as never }) });
const copied = withCopy(live({ made: { copied: 1, address: 'TEST' } }));
const loading = still<never>({ is: 'loading' });
const unknown = still<never>({ is: 'unknown', why: 'Offline' });

// Catches: Close disappearing when a late read caught up or went away for a moment.
test.each([
  ['copy arriving', withCopy(loading), copied],
  ['copy temporarily unavailable', copied, withCopy(unknown)],
  ['wallet opening', withWallet(live({ used: null, made: { address: 'BUILT IN' } })), withWallet(live({ used: 'TEST' }))],
  ['wallet arriving', withWallet(loading), withWallet(live({ used: 'TEST' }))],
  ['wallet disconnecting', withWallet(live({ used: 'TEST' })), withWallet(live({ used: null, made: { address: 'OTHER' } }))],
  ['forgetting the address', copied, withCopy(live({ made: { copied: 1, address: null } }))],
] as const)('a late account read keeps Close available: %s', async (_, first, next) => {
  const dismiss = vi.fn();
  await show(close, first, dismiss);
  await pass(1000);
  await show(close, next, dismiss);
  await pass(1000);
  expect(dismiss).not.toHaveBeenCalled();
  expect(go().disabled).toBe(false);
  await press();
  await pass(500);
  expect(sent).toHaveLength(1);
});

const withWho = (who: Live<unknown>) => ({ ...plug, who: who as never });
const person = withWho(live({ as: 'person', name: null, blocked: null }));
const visitor = withWho(live({ as: 'visitor', name: null, blocked: 'Sign in to trade.' }));
// Catches: a review with what somebody has, still open after they signed out in another tab.
test('signing out takes an unsent review away, and a sign-in that is only being checked does not', async () => {
  const dismiss = vi.fn();
  await show(close, person, dismiss);
  await pass(1000);
  for (const next of [withWho(loading), withWho(unknown), person]) {
    await show(close, next, dismiss);
    await pass(500);
    expect(dismiss).not.toHaveBeenCalled();
  }
  await show(close, visitor, dismiss);
  expect(dismiss).toHaveBeenCalled();
  expect(sent).toHaveLength(0);
});
test('signing in keeps the review that was open', async () => {
  const dismiss = vi.fn();
  await show(close, visitor, dismiss);
  await pass(1000);
  await show(close, person, dismiss);
  await pass(500);
  expect(dismiss).not.toHaveBeenCalled();
});

test('a different account cannot take away an order receipt after submission', async () => {
  const dismiss = vi.fn();
  await show(close, withCopy(live({ at: 'none' })), dismiss);
  await pass(1000);
  await press();
  await pass(500);
  expect(sent).toHaveLength(1);
  await show(close, copied, dismiss);
  expect(dismiss).not.toHaveBeenCalled();
  expect(said()).toContain('Receipt');
});

// Catches: Ctrl K that does nothing over a review, so that the first space of what is typed next presses Confirm.
test('Ctrl K gives the page to the search before an order is sent, and never while one is on its way', async () => {
  const ctrlK = () =>
    act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })));
  await show(close);
  await pass(1000);
  await ctrlK();
  expect(popup).toHaveBeenCalledExactlyOnceWith('search');
  answers = 3_000;
  await press();
  await ctrlK();
  expect(popup).toHaveBeenCalledOnce();
  await pass(4_000);
  expect(said()).toContain('Receipt');
  await ctrlK();
  expect(popup).toHaveBeenCalledTimes(2);
  expect(sent).toHaveLength(1);
});

// Catches: a review renewing in the same window after a different account replaces the one that opened it.
test('an account switch retires the review before its next automatic price check', async () => {
  const dismiss = vi.fn();
  await show(close, withCopy(live({ at: 'none' })), dismiss);
  await pass(1000);
  expect(go()).toBeTruthy();
  await show(close, copied, dismiss);
  expect(dismiss).toHaveBeenCalledOnce();
  expect(go()).toBeNull();
  await pass(31_000);
  expect(asked).toBe(1);
  expect(sent).toEqual([]);
});

// Catches: a waiting stop becoming a live one under a stale confirmation, even if the next review races the orders feed.
test.each(['orders', 'renewal'])('a cancel review retires on a newly active stop via %s', async (source) => {
  const orders = cell<readonly Order[]>({ is: 'known', at: Date.now(), value: [partial<Order>({ id: 'exit', waitsFor: 'entry' })] });
  const account: Plug = {
    ...plug,
    orders,
    async review(draft) {
      const answer = await plug.review(draft, 'lasts');
      if ('refused' in answer || asked > 1) return answer;
      return { ...answer, preview: { ...answer.preview, waitingExits: ['exit'] } };
    },
  };
  await show({ do: 'cancel', market: 'BTC-PERP', orders: ['exit'] }, account);
  await pass(1000);
  expect(go().disabled).toBe(false);
  if (source === 'orders') {
    await act(async () => orders.set({ is: 'known', at: Date.now(), value: [partial<Order>({ id: 'exit' })] }));
  } else await pass(31000);
  expect(said()).toContain('Nothing was sent');
  expect(go().textContent).toBe('Go back');
  await pass(31000);
  expect(go().textContent).toBe('Go back');
  expect(sent).toEqual([]);
});

// Catches: the last button naming only the coin when the same ticker trades both ways.
test.each([
  ['BTC-PERP', 'perp', 'futures'],
  ['BTC-USDC', 'spot', 'spot'],
] as const)('the title and final button both name %s', async (market, kind, label) => {
  const markets = live([partial<Market>({ id: market, kind, base: 'BTC' })]);
  await show({ ...buy, market } as Draft, { ...plug, markets });
  await pass(1000);
  expect(said()).toContain('Review · Buy BTC ' + label);
  expect(go().textContent).toContain('Confirm buy BTC ' + label);
  expect(sent).toEqual([]);
});

// Catches: a confirmation that says all markets for one, or just "edit exits" when it will remove protection.
test.each([
  ['Confirm cancel BTC orders', { do: 'cancel', orders: 'all', market: 'BTC-PERP' }],
  ['Confirm cancel all orders', { do: 'cancel', orders: 'all' }],
  ['Remove BTC stop', { do: 'protect', market: 'BTC-PERP', stop: 'none', target: 'keep' }],
  ['Remove BTC take profit, set stop loss', { do: 'protect', market: 'BTC-PERP', stop: '49000', target: 'none' }],
  ['Set BTC stop to entry', { do: 'protect', market: 'BTC-PERP', stop: 'entry', target: 'keep' }],
] as const)('the last press names its scope: %s', async (label, draft) => {
  await show(draft);
  await pass(1_000);
  expect(go().textContent).toContain(label);
  expect(sent).toEqual([]);
});

// Catches: "Valid for 9s", then "This review is too old", then the whole way again, while the price falls (seen on the beta on 25 Dec 2026).
test.each([
  ['Close', 300, close],
  ['Close', 3_000, close],
  ['Close', 8_000, close],
  ['a stop', 8_000, stop],
  ['a trade', 8_000, buy],
] as const)('%s is read again in its place and stays pressable, when an answer takes %i ms', async (_, ms, draft) => {
  takes = ms;
  await show(draft);
  await pass(ms + 1_000);
  const button = go();
  expect(button.disabled).toBe(false);
  await pass(70_000, () => {
    expect(go()).toBe(button);
    expect(button.disabled).toBe(false);
    expect(said()).toMatch(/Valid for \d+s/);
  });
  expect(asked).toBeGreaterThan(2);
  const now = said().match(/review \d+/)![0];
  await press();
  await pass(500);
  expect(sent).toEqual([now]);
});

/** The page stands still: time goes by and nothing on it is told. */
const still40s = () => vi.setSystemTime(Date.now() + 40_000);
// Catches: a close pressed while the page stood still, which sent nothing and said nothing (seen on the beta on 31 Dec 2026).
test('a close pressed on a page that stood still goes out once, as it was read', async () => {
  await show(close);
  await pass(1_000);
  still40s();
  expect(go().disabled).toBe(false);
  await act(async () => {
    go().click();
    go().click();
  });
  await pass(500);
  expect(sent).toEqual(['review 1']);
});
test('an order that opens something never goes out late, and the press is told so at once', async () => {
  await show(buy);
  await pass(1_000);
  still40s();
  fresh();
  await press();
  await pass(1_000);
  expect(sent).toEqual([]);
  expect(said()).toContain('Not sent: this review was too old. Check it again.');
  expect(said()).toContain('review 2');
  await press();
  await pass(500);
  expect(sent).toEqual(['review 2']);
});
// Catches: the way out going off for as long as a slow account takes to be read again.
test('a close stays pressable while its newer review doesn’t come, and an order that opens doesn’t', async () => {
  for (const [draft, off] of [
    [close, false],
    [buy, true],
  ] as const) {
    takes = 0;
    await show(draft);
    await pass(1_000);
    takes = 600_000;
    await pass(35_000);
    expect(go().disabled).toBe(off);
    await pass(30_000);
    expect(go().disabled).toBe(true);
    await act(async () => root.render(null));
  }
  expect(sent).toEqual([]);
});

// Catches: a press on figures that changed under the hand, sent with the ones nobody has read.
test('a press right after that sends what was read, not what has just come', async () => {
  await show(close);
  await pass(1_000);
  let was = said().match(/review \d+/)![0];
  while (said().includes(was)) await pass(100);
  expect(said()).toContain('review 2');
  await press();
  await pass(500);
  expect(sent).toEqual([was]);
});

// Catches: first-use permission leaving the keyboard on the page, or the Enter that opened review granting permission.
test('a fresh Enter allows trading, then the desk asks separately for the order', async () => {
  const start = vi.fn(async () => {
    refuses = null;
  });
  refuses = { refused: 'trade.venue_session_needed', words: 'Trading needs permission.', next: { words: 'Allow trading', start } };
  takes = 200;
  await show(buy);
  await pass(200);
  expect(go().textContent).toBe('Allow trading');
  expect(document.activeElement).toBe(go());
  const enter = (repeat: boolean) =>
    act(async () => {
      const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat });
      const target = document.activeElement as HTMLElement;
      if (target.dispatchEvent(key)) target.click();
    });
  await enter(false);
  await pass(SEEN);
  await enter(true);
  expect(start).not.toHaveBeenCalled();
  await enter(false);
  await pass(1000);
  expect(start).toHaveBeenCalledTimes(1);
  expect(go().textContent).toContain('Confirm');
  expect(document.activeElement).toBe(go());
  await enter(true);
  expect(sent).toEqual([]);
});

// Catches: an Enter on its way to the review that ended another browser's permission unread.
test('a permission that ends the one of another device waits for a press on its own button', async () => {
  const start = vi.fn(async () => {});
  refuses = {
    refused: 'next.stops_not_allowed',
    words: 'Chrome on Linux has to be allowed again after this.',
    next: { words: 'Allow stops', ends: true, start },
  };
  await show(buy);
  await pass(1000);
  expect(go().textContent).toBe('Allow stops');
  expect(document.activeElement).not.toBe(go());
  await act(async () => go().click());
  expect(start).toHaveBeenCalledTimes(1);
});

test('permission arriving does not steal focus from Dismiss', async () => {
  takes = 300;
  refuses = {
    refused: 'trade.venue_session_needed',
    words: 'Trading needs permission.',
    next: { words: 'Allow trading', start: async () => {} },
  };
  await show(buy);
  const dismiss = document.querySelector<HTMLButtonElement>('dialog .title button')!;
  dismiss.focus();
  await pass(1000);
  expect(go().textContent).toBe('Allow trading');
  expect(document.activeElement).toBe(dismiss);
});

test('without an answer it says so, sends nothing, and comes back by itself', async () => {
  await show(close);
  await pass(1_000);
  refuses = { refused: 'next.exchange_away', words: 'TEST away', again: true };
  await pass(28_000, () => expect(said()).toContain('TEST review 1'));
  await pass(2_000);
  expect(said()).toContain('Checking the price again…');
  // The way out stays open for half a minute more, and then no longer.
  expect(go().disabled).toBe(false);
  await pass(30_000);
  expect(said()).toContain('Checking the price again…');
  expect(go().disabled).toBe(true);
  refuses = null;
  await pass(2_000);
  expect(said()).toMatch(/Valid for/);
  await press();
  await pass(500);
  expect(sent).toHaveLength(1);
});

// Catches: Enter doing nothing on a review that says Enter, after its price was away for a moment (seen on the beta on 26 Dec 2026).
test.each([
  ['back to its button', false],
  ['but never out of a field the person went to', true],
] as const)('once the price is back, so is the keyboard: %s', async (_, elsewhere) => {
  // A browser takes the keyboard from a button that is switched off. The test page doesn't, so this does.
  const browser = () => {
    if (!go().disabled || document.activeElement !== go()) return;
    const nowhere = document.body.appendChild(document.createElement('input'));
    nowhere.focus();
    nowhere.blur();
    nowhere.remove();
  };
  await show(close);
  await pass(1_000);
  expect(document.activeElement).toBe(go());
  refuses = { refused: 'next.exchange_away', words: 'TEST away', again: true };
  await pass(60_000, browser);
  expect(go().disabled).toBe(true);
  expect(document.activeElement).toBe(document.body);
  const field = document.body.appendChild(document.createElement('input'));
  if (elsewhere) field.focus();
  refuses = null;
  await pass(2_000, browser);
  expect(go().disabled).toBe(false);
  expect(document.activeElement).toBe(elsewhere ? field : go());
  expect(sent).toEqual([]);
});

test('a close with no answer yet offers no second one, and looks by itself what became of it', async () => {
  refuses = { refused: 'next.held', words: 'TEST no answer yet' };
  await show(close);
  await pass(500);
  expect(said()).toContain('TEST no answer yet');
  refuses = { refused: 'next.nothing_open', words: 'TEST nothing open' };
  await pass(2_000);
  expect(said()).toContain('TEST nothing open');
  const before = asked;
  await pass(5_000);
  expect(asked).toBe(before);
  expect(sent).toEqual([]);
});

// Catches: "no answer yet, don't send it again" flashing in every ordinary trade, for the second the exchange takes (beta, 25 Dec 2026).
test('an order on its way says that it was sent, and warns only when the answer stays away', async () => {
  answers = 12_000;
  await show(close);
  await pass(1_000);
  await press();
  await pass(4_000, () => expect(said()).not.toContain('TEST sent, no answer yet'));
  expect(go().disabled).toBe(true);
  await pass(3_000);
  expect(said()).toContain('TEST sent, no answer yet');
  expect(go().disabled).toBe(true);
  await pass(6_000);
  expect(said()).not.toContain('TEST sent, no answer yet');
  expect(sent).toHaveLength(1);
});

// Catches: the same news once more over the desk and on Home, after its own window has said it.
test('what became of an order counts as read once its own window has said it', async () => {
  const told = { market: 'BTC-PERP', at: Date.now() + 3_000, review: 'review 1', reached: false, words: 'TEST never reached the exchange' };
  const became = cell<readonly Told[]>({ is: 'known', value: [], at: 0 });
  await show(close, { ...plug, became, send: async (it) => ({ result: 'unanswered', words: 'TEST no answer yet', presses: [it.id] }) });
  await pass(1_000);
  await press();
  await pass(2_000);
  expect(leftFor(plug).isHeard(told)).toBe(false);
  await act(async () => became.set({ is: 'known', value: [told], at: 1 }));
  expect(said()).toContain(told.words);
  expect(leftFor(plug).isHeard(told)).toBe(true);
});

describe('a press without an answer hears only its own', () => {
  const cancelling = { do: 'cancel', orders: ['a'] } as Draft;
  const waits = 'TEST no answer yet';
  const order = (id: string, market: string) => partial<Order>({ id, market });
  /** Pressed, and no answer came. `presses`: the names that the engine gave. */
  async function lost(draft: Draft, presses: readonly string[] | undefined, atOnce?: string) {
    const became = cell<readonly Told[]>({ is: 'known', value: [], at: 0 });
    const orders = cell<readonly Order[]>({ is: 'known', value: [order('a', 'SOL-PERP'), order('b', 'BTC-PERP')], at: Date.now() });
    const scope = cell<string | null>({ is: 'known', value: 'one', at: 0 });
    const account = {
      ...plug,
      became,
      orders,
      noticeScope: scope,
      send: async () => ({ result: 'unanswered', words: waits, ...(presses ? { presses } : {}), ...(atOnce ? { atOnce } : {}) }) as Outcome,
    };
    await show(draft, account);
    await pass(1_000);
    await press();
    await pass(2_000);
    expect(said()).toContain(waits);
    const at = Date.now();
    return {
      at,
      hears: (...value: Told[]) => act(async () => became.set({ is: 'known', value, at: Date.now() })),
      reads: (...value: Order[]) => act(async () => orders.set({ is: 'known', value, at: Date.now() })),
      stands: (value: string | null) => act(async () => scope.set({ is: 'known', value, at: Date.now() })),
      loses: () => act(async () => scope.set({ is: 'loading' })),
    };
  }
  const one = (market: string, at: number, review: string | undefined, words: string, reached = true): Told => ({
    market,
    at,
    reached,
    words,
    ...(review === undefined ? {} : { review }),
  });
  const unknown = () => {
    expect(said()).toContain('Unconfirmed');
    expect(said()).toContain(waits);
    expect(said()).not.toMatch(/Exchange answered|Declined|go through|TEST other|no longer open/);
  };

  // Catches: "we are asking the exchange" for good on a cancel, long after the desk knew that it had arrived.
  test('a cancel hears what became of it, though it names only its order', async () => {
    const it = await lost(cancelling, ['p1']);
    await it.hears(one('SOL-PERP', it.at + 100, 'p1', 'TEST your cancel in SOL did arrive'));
    expect(said()).toContain('Exchange answered');
    expect(said()).toContain('TEST your cancel in SOL did arrive');
    expect(said()).not.toContain(waits);
  });

  // Catches: another cancel's answer, in the same market, read as this one's. The person then trusts a cancel that nobody confirmed.
  test.each([
    ['later', 5_000, 'p2'],
    ['at the same moment', 0, 'p2'],
    ['without a name', 0, undefined],
    ['before it', -60_000, 'p0'],
  ] as const)('an answer to another press in its market, %s, says nothing about it', async (_, after, review) => {
    const it = await lost({ ...cancelling, market: 'SOL-PERP' } as Draft, ['p1']);
    await it.hears(one('SOL-PERP', it.at + after, review, 'TEST other cancel arrived'));
    unknown();
    expect(leftFor({ ...plug, noticeScope: live('one') } as Plug).isHeard(one('SOL-PERP', it.at + after, review, ''))).toBe(false);
    await it.hears(
      one('SOL-PERP', it.at + after, review, 'TEST other cancel arrived'),
      one('SOL-PERP', it.at + after, 'p1', 'TEST never came', false),
    );
    expect(said()).toContain('TEST never came');
    expect(said(), 'nobody declined what never arrived').toContain('Didn’t go through');
    expect(said()).not.toMatch(/TEST other|Exchange answered|Declined/);
  });

  test('a press that nobody named stays unknown, whatever is heard', async () => {
    const it = await lost(cancelling, undefined);
    await it.hears(one('SOL-PERP', it.at + 100, undefined, 'TEST other one'), one('SOL-PERP', it.at + 100, 'p1', 'TEST other two'));
    unknown();
    expect(said()).toContain('Check Positions and Open orders.');
  });

  test('two answers under one name that say the opposite are none', async () => {
    const it = await lost(cancelling, ['p1']);
    await it.hears(one('SOL-PERP', it.at, 'p1', 'TEST other yes'), one('SOL-PERP', it.at, 'p1', 'TEST other no', false));
    unknown();
  });

  // Catches: one market of several answered, and all of it told as over.
  test('a press in several markets is known only when each of them is', async () => {
    const it = await lost({ do: 'cancel', orders: ['a', 'b'] } as Draft, ['p1.SOL-PERP', 'p1.BTC-PERP'], 'ETH: TEST refused');
    const sol = one('SOL-PERP', it.at + 100, 'p1.SOL-PERP', 'TEST SOL arrived');
    await it.hears(sol, one('BTC-PERP', it.at + 100, 'p2.BTC-PERP', 'TEST other BTC arrived'));
    unknown();
    await it.hears(sol, one('BTC-PERP', it.at + 200, 'p1.BTC-PERP', 'TEST BTC never came', false));
    expect(said()).toContain('TEST SOL arrived');
    expect(said()).toContain('TEST BTC never came');
    expect(said(), 'what the third market was told at once').toContain('ETH: TEST refused');
  });

  // Catches: "cancelled" for an order that filled before the cancel came. Only that it no longer waits is known.
  test('a cancel says of exactly its own orders whether they still wait, once they were read after the answer', async () => {
    const it = await lost({ do: 'cancel', orders: ['a', 'c'] } as Draft, ['p1']);
    await it.hears(one('SOL-PERP', it.at + 100, 'p1', 'TEST arrived'));
    expect(said(), 'the orders are from before the answer').toContain('Check Open orders');
    await pass(1_000);
    await it.reads(order('a', 'SOL-PERP'), order('b', 'BTC-PERP'));
    expect(said()).toContain('1 of these 2 orders is still open.');
    await it.reads({ ...order('z', 'SOL-PERP'), venueId: 'c' }, order('a', 'BTC-PERP'));
    expect(said()).toContain('2 of these 2 orders are still open.');
    await it.reads(order('z', 'SOL-PERP'), order('b', 'BTC-PERP'));
    expect(said()).toContain('These orders are no longer open. Check History → Fills to see whether any of them filled.');
  });
  test('a cancel of everything names no order, so it never says that nothing waits', async () => {
    const it = await lost({ do: 'cancel', orders: 'all' } as Draft, ['p1']);
    await pass(1_000);
    await it.hears(one('SOL-PERP', it.at, 'p1', 'TEST arrived'));
    await it.reads();
    expect(said()).toContain('Check Open orders to see what still waits.');
    expect(said()).not.toContain('no longer open');
  });

  // Catches: another account's orders and answers in the window of what this one sent.
  test('on another account, or while nobody knows which one stands there, it says neither yes nor no', async () => {
    const it = await lost(cancelling, ['p1']);
    const mine = one('SOL-PERP', it.at + 100, 'p1', 'TEST arrived');
    await it.stands('two');
    await it.hears(mine);
    await it.reads();
    expect(said()).toContain('Unconfirmed');
    expect(said()).toContain('Switch back to that account to see what became of it.');
    expect(said()).not.toMatch(/TEST arrived|no longer open/);
    await it.loses();
    expect(said()).not.toMatch(/TEST arrived|no longer open/);
    await it.stands('one');
    expect(said()).toContain('TEST arrived');
  });

  // Catches: "Review this first. Nothing was sent." of an order that did go out, from an engine that never sent it.
  test('only the engine that sent it is asked for its answer again', async () => {
    const send = async () => ({ result: 'unanswered', words: waits, presses: ['p1'] }) as Outcome;
    await show(cancelling, { ...plug, send });
    await pass(1_000);
    await press();
    await act(async () => holds([{ market: 'SOL-PERP', since: Date.now(), words: waits }]));
    const strange = vi.fn(async () => ({ result: 'refused', code: 'next.not_reviewed', words: 'TEST nothing was sent' }) as Outcome);
    await show(cancelling, { ...plug, send: strange });
    await act(async () => holds([]));
    await pass(500);
    expect(strange).not.toHaveBeenCalled();
    expect(said()).not.toContain('TEST nothing was sent');
  });

  test('a close of everything counts a market as answered only by its own press', async () => {
    const became = cell<readonly Told[]>({ is: 'known', value: [], at: 0 });
    kept = { is: 'known', value: [], at: Date.now() };
    await show({ do: 'close all' } as Draft, {
      ...plug,
      became,
      send: async () => ({
        result: 'accepted',
        filled: '10',
        price: null,
        orders: ['a'],
        protected: true,
        parts: [
          { market: 'BTC-PERP', state: 'done', words: 'BTC long 1 closed' },
          { market: 'ETH-PERP', state: 'unanswered', words: 'ETH: TEST no answer yet', press: 'p1.ETH-PERP' },
        ],
      }),
    });
    await pass(1_000);
    await press();
    const at = Date.now();
    await act(async () => became.set({ is: 'known', value: [one('ETH-PERP', at, 'p2', 'TEST other ETH')], at }));
    expect(said()).toContain('Unconfirmed');
    expect(said()).not.toContain('TEST other ETH');
    await act(async () => became.set({ is: 'known', value: [one('ETH-PERP', at, 'p1.ETH-PERP', 'TEST ETH arrived')], at }));
    expect(said()).toContain('TEST ETH arrived');
    expect(said(), 'the positions are from before the answer').toContain('Unconfirmed');
    await pass(200);
    await act(async () => {
      kept = { is: 'known', value: [], at: Date.now() };
      for (const tell of readers) tell();
    });
    expect(said()).not.toContain('Unconfirmed');
  });

  // Catches: a line that is gone for good once its tick is taken away, because the next review doesn't know it any more (#23128).
  test('a line taken out before walking away stays, and can be put back', async () => {
    const all = ['a', 'b'].map((id) => ({ id, market: 'ETH-PERP', side: 'buy', size: '1', price: '2800' }) as const);
    const review = async (one: Draft) => {
      const read = await plug.review(one);
      const left = one.do === 'leave' ? one.orders : [];
      return 'refused' in read ? read : { ...read, preview: { ...read.preview, cancels: all.filter(({ id }) => left.includes(id)) } };
    };
    await show({ do: 'leave', orders: ['a', 'b'], stops: [] }, { ...plug, review });
    await pass(1_000);
    const ticks = () => [...document.querySelectorAll<HTMLInputElement>('dialog .goes input')];
    for (const want of [
      [false, true],
      [true, true],
    ]) {
      await act(async () => ticks()[0]!.click());
      await pass(1_000);
      expect(ticks().map((one) => one.checked)).toEqual(want);
    }
  });

  // Catches: "no answer yet" for good about a stop that is there, or that never came, after one press for several trades.
  describe('a stop on every trade', () => {
    const says = (state: string) => ({ market: 'BTC-PERP', state, words: `BTC: TEST ${state}` });
    async function guarding() {
      const became = cell<readonly Told[]>({ is: 'known', value: [], at: 0 });
      const positions = cell<readonly Position[]>({ is: 'known', value: [], at: Date.now() });
      const send = async () =>
        ({
          result: 'accepted',
          filled: '0',
          price: null,
          orders: [],
          protected: false,
          parts: [says('refused'), { ...says('unanswered'), market: 'ETH-PERP', words: 'ETH: TEST no answer yet', press: 'p1.ETH-PERP' }],
        }) as Outcome;
      const draft = { do: 'protect all', stops: [] } as Draft;
      const guards = (['BTC-PERP', 'ETH-PERP'] as const).map((market) => ({
        market,
        side: 'long' as const,
        stop: '1000',
        was: null,
        makes: '-1',
      }));
      const review = async (one: Draft) => {
        const read = await plug.review(one);
        return 'refused' in read ? read : { ...read, preview: { ...read.preview, guards } };
      };
      await show(draft, { ...plug, became, positions, send, review });
      await pass(1_000);
      await press();
      return {
        at: Date.now(),
        hears: (...value: Told[]) => act(async () => became.set({ is: 'known', value, at: Date.now() })),
        holds: (...triggers: string[]) => {
          const guards = triggers.map((trigger) => ({ ...armed, trigger, covers: '2' }));
          const eth = { ...position, market: 'ETH-PERP', size: '2', liquidation: null, guards, guardsRead: 'known' as const };
          return act(async () => positions.set({ is: 'known', value: [eth as Position], at: Date.now() }));
        },
      };
    }
    test('hears what became of the one without an answer, and keeps what the other was told', async () => {
      const it = await guarding();
      expect(said()).toContain('ETH: TEST no answer yet');
      await it.hears(one('ETH-PERP', it.at, 'p2.ETH-PERP', 'TEST other stop arrived'));
      expect(said()).toContain('ETH: TEST no answer yet');
      expect(said()).not.toContain('TEST other');
      const never = one('ETH-PERP', it.at, 'p1.ETH-PERP', 'TEST ETH never came', false);
      await it.hears(never);
      expect(said()).toContain('TEST ETH never came');
      expect(said()).toContain('BTC: TEST refused');
      expect(said()).toContain('0 of 2 stop losses set');
      expect(said()).not.toContain('no answer yet');
      expect(leftFor(plug).isHeard(never)).toBe(true);
    });
    test('calls it set only once the account shows exactly that stop after the answer', async () => {
      const it = await guarding();
      await it.holds('1000');
      expect(said(), 'nobody has said yet whose stop that is').toContain('0 of 2 stop losses set');
      await it.hears(one('ETH-PERP', it.at + 50, 'p1.ETH-PERP', 'TEST ETH arrived'));
      expect(said()).toContain('TEST ETH arrived');
      expect(said(), 'the account was read before the answer').toContain('0 of 2 stop losses set');
      await pass(1_000);
      await it.holds('900');
      expect(said(), 'that is another stop').toContain('0 of 2 stop losses set');
      await it.holds('1000', '900');
      expect(said(), 'the old one still rests beside it, and the answer says so').toContain('TEST ETH arrived');
      await it.holds('1000');
      expect(said()).toContain('1 of 2 stop losses set');
      expect(said()).not.toContain('TEST ETH arrived');
      expect(said()).toContain('BTC: TEST refused');
    });
  });
});

describe('a close of everything whose answer to one market was lost', () => {
  const stays = 'Your order to buy 0.01 BTC at 45,000 still waits, and can open a new trade.';
  const late = 'Your order did reach the exchange: sold 0.001 of 0.001 BTC at 50,000. Your resting BTC order stays.';
  const resting = partial<Order>({ id: 'r', market: 'BTC-PERP', side: 'buy', kind: 'limit', price: '45000', size: '0.01', filled: '0' });
  const closed = (market: string, result: string) => partial<Trade>({ market, side: 'long', closedAt: Date.now(), result });
  /** Both are pressed, and only what became of ETH is answered. Then BTC is heard of, and the account is read again. */
  async function answered(eth: 'done' | 'refused', waits: Known<readonly Order[]>) {
    const became = cell<readonly Told[]>({ is: 'known', value: [], at: 0 }),
      trades = cell<readonly Trade[]>({ is: 'known', value: [], at: 0 }),
      orders = cell<readonly Order[]>(waits),
      review = vi.fn();
    const left = eth === 'done' ? [] : [{ ...position, market: 'ETH-PERP' }];
    const account = partial<Plug>({
      ...plug,
      became,
      trades,
      orders,
      markets: live([partial<Market>({ id: 'BTC-PERP', base: 'BTC', kind: 'perp', priceStep: () => '1' })]),
      send: async () => ({
        result: 'accepted',
        filled: '10',
        price: null,
        orders: ['e'],
        protected: true,
        parts: [
          { market: 'BTC-PERP', state: 'unanswered', words: 'BTC: TEST no answer yet', press: 'p1.BTC-PERP' },
          eth === 'done'
            ? { market: 'ETH-PERP', state: 'done', words: 'ETH long 1 closed', result: '2' }
            : { market: 'ETH-PERP', state: 'refused', words: 'ETH: TEST refused' },
        ],
      }),
    });
    await show({ do: 'close all' } as Draft, account, () => {}, review);
    await pass(1_000);
    await press();
    await pass(200);
    await act(async () => {
      became.set({
        is: 'known',
        value: [{ market: 'BTC-PERP', at: Date.now(), review: 'p1.BTC-PERP', reached: true, words: late }],
        at: Date.now(),
      });
    });
    await pass(200);
    await act(async () => {
      trades.set({ is: 'known', value: [closed('BTC-PERP', '-1')], at: Date.now() });
      kept = { is: 'known', value: left, at: Date.now() };
      for (const tell of readers) tell();
    });
    return { orders, review };
  }
  const known = (...value: Order[]): Known<readonly Order[]> => ({ is: 'known', value, at: Date.now() });

  // Catches: "2 positions closed" and Done over an order that the review called cancelled, and that still opens a position (#20582).
  test('the finished receipt says that the order still waits, and leads to cancelling exactly that one', async () => {
    // Its stop opens nothing, a coin is no trade, and what waited in ETH is cancelled by the close itself.
    const beside = [
      partial<Order>({ ...resting, id: 's', side: 'sell', role: 'stop', trigger: '44000', closesOnly: true, waitsFor: 'r' }),
      partial<Order>({ ...resting, id: 'c', market: 'BTC-USDC' }),
      partial<Order>({ ...resting, id: 'x', market: 'ETH-PERP' }),
    ];
    const { orders, review } = await answered('done', known(resting, ...beside));
    expect(said()).toContain('2 positions closed');
    expect(said()).toContain('BTC long');
    expect(said()).toContain(stays);
    const cancel = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel the BTC order')!;
    await act(async () => cancel.click());
    await pass(100);
    expect(review).toHaveBeenCalledExactlyOnceWith({ do: 'cancel', orders: ['r'], market: 'BTC-PERP' });
    await act(async () => orders.set(known()));
    expect(said()).toContain('No open positions or orders');
    expect(said()).not.toMatch(/still waits|Cancel the/);
  });
  test('it says so too while another position stayed open', async () => {
    await answered('refused', known(resting));
    expect(said()).toContain('ETH: TEST refused');
    expect(said()).toContain(stays);
  });
  test('while nobody could read the orders, what the engine said about them stays', async () => {
    await answered('done', { is: 'unknown', why: 'TEST' });
    expect(said()).toContain('Your resting BTC order stays.');
    expect(said()).not.toContain('positions closed');
  });
});

// Catches: "Stop loss · Unconfirmed" for good when the stop sold the part that filled while the rest of the entry still waited.
test('a partly filled entry whose stop went off says that the part closed and the rest still waits', async () => {
  const orders = cell<readonly Order[]>({ is: 'loading' });
  await show({ ...buy, kind: 'limit', price: '50000', stop: '49000' } as Draft, {
    ...plug,
    orders,
    send: async () => ({ result: 'accepted', filled: '0.0004', price: '50000', orders: ['a', 's'], protected: false }),
  });
  await pass(1_000);
  await press();
  const rest = partial<Order>({ id: 'a', market: 'BTC-PERP', side: 'buy', kind: 'limit', price: '50000', size: '0.001', filled: '0.0004' });
  const exit = partial<Order>({
    id: 's',
    market: 'BTC-PERP',
    side: 'sell',
    role: 'stop',
    trigger: '49000',
    size: '0.0006',
    filled: '0',
    waitsFor: 'a',
  });
  const account = (...value: Order[]) =>
    act(async () => {
      kept = { is: 'known', value: [], at: Date.now() };
      for (const tell of readers) tell();
      orders.set({ is: 'known', value, at: Date.now() });
    });
  await account(rest, exit);
  expect(said(), 'the first read may be from before the fill').not.toContain('no longer open');
  await pass(6_000);
  expect(said(), 'one look may have left before the fill').toContain('Unconfirmed');
  await account(rest, exit);
  expect(said()).toContain('Partially filled');
  expect(said()).toContain('What filled is no longer open. The rest still waits.');
  expect(said()).toContain('Stop lossAwaiting fill');
  expect(said()).not.toContain('Unconfirmed');
  // Without its stop behind it nothing is promised.
  await account(rest);
  expect(said()).toContain('Unconfirmed');
  // The rest fills: its own position is there again, with its stop.
  await act(async () => {
    orders.set({ is: 'known', value: [], at: Date.now() });
    read('known', { size: '0.0006', openedAt: Date.now(), guards: [{ ...armed, covers: '0.0006' }], guardsRead: 'known' });
  });
  expect(said()).toContain('Open position0.0006 BTC long');
  expect(said()).not.toContain('no longer open');
});

// Catches: a stop moved further away without a word, because the page's own look at the old one was seconds old.
test('a stop that moves further away is still accepted first, by the one that the review read', async () => {
  stood = { stop: '49500', makes: '-0.5' };
  await show(stop);
  await pass(1_000);
  expect(said()).toContain('$0.50 more at risk.');
  expect(go().disabled).toBe(true);
  await act(async () => document.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')!.click());
  expect(go().disabled).toBe(false);
  // It stays accepted when the review is read again.
  await pass(40_000);
  expect(go().disabled).toBe(false);
});
// Catches: a stream sending new but delayed quotes unlocking a trade before the price catches up.
test('a delayed price stays blocked and explains the device clock until the price catches up', async () => {
  let late: Known<never> = { is: 'known', value: {} as never, at: Date.now() - 30_000 };
  const subs = new Set<() => void>();
  const feed: Live<never> = { read: () => late, watch: (f) => (subs.add(f), () => void subs.delete(f)) };
  const arrive = (lag: number) =>
    act(async () => {
      late = { is: 'known', value: {} as never, at: Date.now() - lag };
      for (const f of subs) f();
    });
  await show(buy, { ...plug, quote: () => feed });
  await pass(1000);
  await arrive(30_000);
  await pass(1000);
  expect(go().disabled).toBe(true);
  await press();
  expect(sent).toEqual([]);
  expect(said()).toContain('Check your connection and device time');
  await arrive(0);
  await pass(1000);
  expect(said()).not.toContain('Check your connection and device time');
  expect(go().disabled).toBe(false);
  expect(sent).toEqual([]);
});

test('a stop is not sent where nobody can say what stood there before', async () => {
  stood = undefined;
  await show(stop);
  await pass(1_000);
  expect(said()).toContain('Waiting for fresh data');
  expect(go().disabled).toBe(true);
});

const armed = { orderId: 's', kind: 'stop', trigger: '49000', covers: '0.001', state: 'armed', rests: 'exchange' } as const;
// Catches a resting or partly filled limit still reporting the original answer after its last fill.
test.each(['0', '0.0002'])('an open limit receipt follows its own later fill from %s and checks the live stop', async (filled) => {
  const records = cell<readonly OrderRecord[]>();
  const account: Plug = {
    ...plug,
    records,
    send: async () => ({ result: 'accepted', filled, price: filled === '0' ? null : '50000', orders: ['a', 's'], protected: false }),
  };
  await show({ ...buy, kind: 'limit', price: '50000', stop: '49000' } as Draft, account);
  await pass(1000);
  await press();
  await pass(6000);
  const first = filled === '0' ? 'Can’t confirm the fill yet. Check open orders.' : 'Partially filled';
  expect(said()).toContain(first);
  const done = partial<OrderRecord>({
    id: 'a',
    market: 'BTC-PERP',
    side: 'buy',
    did: 'opened',
    size: '0.001',
    price: '49990',
    at: Date.now(),
  });
  await act(async () => {
    read('known', { guards: [armed], guardsRead: 'known' });
    records.set({
      is: 'known',
      at: Date.now(),
      value: [
        { ...done, id: 'other' },
        { ...done, id: 's', side: 'sell', did: 'closed' },
      ],
    });
  });
  expect(said()).toContain(first);
  await act(async () => records.set({ is: 'known', at: Date.now(), value: [done] }));
  expect(said()).toContain('Order filled');
  expect(said()).toContain('0.001 BTC at 49,990');
  expect(said()).toContain('49,000 · Active');
  expect(said()).not.toContain('Set stop loss');
  expect(said()).not.toContain('Remainder unconfirmed');
  await act(async () => read('known', { guards: [], guardsRead: 'old' }));
  expect(said()).not.toContain('Active');
});

// Catches: confusing an exit on a resting entry with a live stop or treating an unread stop as absent (#20110).
test.each(['long', 'short'] as const)('a resting %s follows only its fill and shows the exact uncovered size', async (side) => {
  const orders = cell<readonly Order[]>();
  const records = cell<readonly OrderRecord[]>();
  const trigger = side === 'long' ? '49000' : '51000';
  const direction = side === 'long' ? 'buy' : 'sell';
  const account: Plug = {
    ...plug,
    orders,
    records,
    send: async () => ({ result: 'accepted', filled: '0', price: null, orders: ['a', 's'], protected: false }),
  };
  await show({ ...buy, side, kind: 'limit', price: '50000', lasts: 'maker only', stop: trigger } as Draft, account);
  await pass(1000);
  await press();
  await pass(500);
  expect(said()).toContain('Checking fill…');
  expect(said()).toContain('Checking…');
  expect(said()).not.toMatch(/Active|Unconfirmed|Order placed|Order filled/);
  await pass(5500);
  expect(said()).toContain('Can’t confirm the fill yet. Check open orders.');
  const entry = partial<Order>({
    id: 'a',
    market: 'BTC-PERP',
    side: direction,
    kind: 'limit',
    role: 'entry',
    size: '0.001',
    filled: '0',
    price: '50000',
  });
  await act(async () => orders.set({ is: 'known', at: Date.now(), value: [entry] }));
  expect(said()).toContain('Order placed · Waiting to fill');
  expect(said()).toContain('Unconfirmed');
  await act(async () =>
    orders.set({ is: 'known', at: Date.now(), value: [entry, { ...entry, id: 's', waitsFor: 'a', role: 'stop', kind: 'stop', trigger }] }),
  );
  expect(said()).toContain('Awaiting fill');
  expect(said()).not.toContain('Active');
  await act(async () => {
    orders.set({ is: 'known', at: Date.now(), value: [] });
    records.set({
      is: 'known',
      at: Date.now(),
      value: [
        partial<OrderRecord>({
          id: 'a',
          side: direction,
          market: 'BTC-PERP',
          did: 'opened',
          size: '0.001',
          price: '50000',
          at: Date.now(),
        }),
      ],
    });
    read('known', { side, guardsRead: 'unknown' });
  });
  expect(said()).toContain('Order filled');
  expect(said()).not.toMatch(/Active|Set stop loss|has no stop loss/);
  await act(async () => read('known', { side, guardsRead: 'known', guards: [{ ...armed, trigger, covers: '0.0006' }] }));
  expect(said()).toContain('0.0004 BTC uncovered');
  expect(said()).not.toContain('Active');
});

// Catches: an amber "Stop · Unconfirmed" or "Check exits" for a moment on every order that went well, because the answer is there before the account was read again.
test.each([
  ['an order', { ...buy, stop: '49000' } as Draft, 'Order filled'],
  ['a changed stop', stop, 'Exit change accepted'],
])('until the account was read again the receipt of %s is calm, and says nothing about the stop', async (_, draft, title) => {
  reads = { after: 1500, shows: { guards: [armed], guardsRead: 'known' } };
  await show(draft);
  await pass(1000);
  await press();
  await pass(1000);
  expect(said()).toContain(title);
  expect(said()).toContain('Stop lossChecking');
  expect(document.querySelector('.receipt .warn')).toBeNull();
  expect(said()).not.toContain('Active');
  await pass(1000);
  expect(said()).toContain(title);
  expect(said()).toContain('49,000 · Active');
});
// Catches: "Stop loss 19.800 · Active" on the receipt for up to 1.7 seconds with the price at 18.70, while the stop was selling.
test('the receipt calls no stop active that the price has reached', async () => {
  reads = { after: 100, shows: { guards: [armed], guardsRead: 'known', mark: '49001' } };
  await show({ ...buy, stop: '49000' } as Draft);
  await pass(1000);
  await press();
  await pass(1000);
  expect(said()).toContain('49,000 · Active');
  await act(async () => read('known', { guards: [armed], guardsRead: 'known', mark: '49000' }));
  expect(said()).toContain('Stop lossChecking');
  expect(said()).not.toContain('Active');
});
// Catches: "Set stop loss" for good under an add whose stops cover everything, because the one look right after it failed (#20594).
describe('a receipt whose first look for the stop failed', () => {
  const more = { ...armed, orderId: 's2', covers: '0.001' };
  const both = { size: '0.002', guards: [armed, more], guardsRead: 'known' } as const;
  async function added(draft: Draft = { ...buy, stop: '49000' } as Draft) {
    const records = cell<readonly OrderRecord[]>();
    await show(draft, {
      ...plug,
      records,
      send: async () => ({ result: 'accepted', filled: '0.001', price: '50000', orders: ['a', 's2'], protected: false }),
    });
    await pass(1000);
    await press();
    const sentAt = Date.now();
    const fills = (filledAt = sentAt) =>
      act(async () =>
        records.set({
          is: 'known',
          at: Date.now(),
          value: [
            partial<OrderRecord>({
              id: 'a',
              market: 'BTC-PERP',
              side: 'buy',
              did: 'added',
              size: '0.001',
              price: '50000',
              at: filledAt,
            }),
          ],
        }),
      );
    return { records, fills };
  }
  test.each([
    ['whose start is known', 1],
    ['older than what was read', null],
  ])('shows the stops of a position %s once they are read again', async (_, openedAt) => {
    const { records, fills } = await added();
    await act(async () => read('known', { size: '0.002', openedAt, guards: [], guardsRead: 'unknown' }));
    await pass(6000);
    expect(said()).toContain('Unknown');
    expect(said()).not.toContain('Set stop loss');
    await fills();
    await act(async () => read('known', { ...both, openedAt }));
    expect(said()).toContain('49,000 · Active');
    expect(said()).toContain('Open position0.002 BTC long');
    expect(said()).not.toMatch(/Set stop loss|Unconfirmed/);
    // The list of fills goes away: what it proved stays.
    await act(async () => records.set({ is: 'unknown', why: 'Offline' }));
    expect(said()).toContain('49,000 · Active');
  });
  test('offers a stop only for the part that has none', async () => {
    const { fills } = await added();
    await pass(6000);
    await fills();
    await act(async () => read('known', { ...both, guards: [armed] }));
    expect(said()).toContain('0.001 BTC uncovered');
    expect(said()).toContain('Set stop loss');
    expect(said()).not.toContain('Active');
  });
  test('calls nothing active by a read from before the fill, and offers nothing while the stops cover it', async () => {
    const { fills } = await added();
    await pass(6000);
    await act(async () => read('known', { guards: [armed], guardsRead: 'known' }));
    expect(said()).toContain('Stop lossUnconfirmed');
    expect(said()).not.toMatch(/Active|Set stop loss/);
    await fills(Date.now() + 1);
    expect(said()).not.toMatch(/Active|Set stop loss/);
  });
  test('a changed stop is active once it is read at its new price, also under the name of the old one, and not before', async () => {
    await added(stop);
    await pass(6000);
    await act(async () => read('known', { guards: [{ ...armed, trigger: '48000' }], guardsRead: 'known' }));
    expect(said()).toContain('Stop lossUnconfirmed');
    expect(said()).not.toMatch(/Active|Set stop loss/);
    await act(async () => read('known', { guards: [armed], guardsRead: 'known' }));
    expect(said()).toContain('49,000 · Active');
    expect(said()).not.toMatch(/Set stop loss|Unconfirmed/);
  });
});
// Catches a receipt falling back to the first answer when order history lags or goes offline.
async function splitEntry() {
  const records = cell<readonly OrderRecord[]>();
  const noticeScope = cell<string | null>({ is: 'known', value: 'first', at: 0 });
  await show({ ...buy, kind: 'limit', price: '50000', stop: '49000' } as Draft, {
    ...plug,
    records,
    noticeScope,
    send: async () => ({ result: 'accepted', filled: '0.0002', price: '50000', orders: ['a', 's'], protected: false }),
  });
  await pass(1000);
  await press();
  await pass(6000);
  const report = (size: string, price: string) =>
    act(async () =>
      records.set({
        is: 'known',
        at: Date.now(),
        value: [partial<OrderRecord>({ id: 'a', side: 'buy', market: 'BTC-PERP', did: 'opened', size, price, at: Date.now() })],
      }),
    );
  return { records, noticeScope, report };
}
test('a later entry fill keeps its size and average price through a smaller read and an outage, but not its live stop', async () => {
  const { records, report } = await splitEntry();
  await report('0.0007', '49995');
  await report('0.0004', '49998');
  expect(said()).toContain('0.0007 of 0.001 BTC at 49,995');
  await report('0.001', '49990');
  await act(async () => read('known', { guards: [armed], guardsRead: 'known' }));
  expect(said()).toContain('49,000 · Active');
  await act(async () => {
    records.set({ is: 'unknown', why: 'Offline' });
    read('old', { guards: [armed], guardsRead: 'known' });
  });
  expect(said()).toContain('Order filled');
  expect(said()).toContain('0.001 BTC at 49,990');
  expect(said()).toContain('Stop lossUnconfirmed');
  expect(said()).not.toMatch(/Active|Remainder|Open position|Closed since/);
  await act(async () => read('known', { guards: [armed], guardsRead: 'known' }));
  expect(said()).toContain('49,000 · Active');
});
test('a flat position while a limit can still fill neither finishes the entry nor hides a later reopening', async () => {
  const { report } = await splitEntry();
  await act(async () => read('known', { size: '0.0002' }));
  const flat = () =>
    act(async () => {
      kept = { is: 'known', value: [], at: Date.now() };
      for (const tell of readers) tell();
    });
  await flat();
  expect(said()).toContain('Partially filled');
  expect(said()).toContain('Remainder unconfirmed');
  expect(said()).not.toMatch(/Order filled|Closed since|Active/);
  await pass(100);
  await report('0.001', '49990');
  expect(said()).not.toContain('Closed since');
  await act(async () => read('known', { size: '0.0008', guards: [{ ...armed, covers: '0.0008' }], guardsRead: 'known' }));
  expect(said()).toContain('Open position0.0008 BTC long');
  expect(said()).toContain('49,000 · Active');
  await flat();
  expect(said()).toContain('Order filled');
  expect(said()).toContain('PositionClosed since this order');
});
test('entry progress and position evidence stay with the account that sent the order', async () => {
  const { noticeScope, report } = await splitEntry();
  await report('0.001', '49990');
  await act(async () => read('known', { guards: [armed], guardsRead: 'known' }));
  expect(said()).toContain('Order filled');
  await act(async () => noticeScope.set({ is: 'loading' }));
  expect(said()).toContain('0.001 BTC at 49,990');
  expect(said()).toContain('Stop lossUnconfirmed');
  expect(said()).not.toMatch(/Open position|Active|Closed since/);
  await act(async () => noticeScope.set({ is: 'known', value: 'second', at: Date.now() }));
  expect(said()).toContain('Switch back');
  expect(said()).not.toMatch(/49,990|Order filled|Open position|Active|Closed since/);
  await act(async () => {
    read('old');
    noticeScope.set({ is: 'known', value: 'first', at: Date.now() });
  });
  expect(said()).toContain('Order filled');
});

// Catches an open receipt carrying an execution over when a different saved order takes its place.
test.each([
  ['BTC-PERP', 'b'],
  ['ETH-PERP', 'a'],
])('a saved receipt starts afresh for %s order %s', async (market, id) => {
  const records = cell<readonly OrderRecord[]>();
  const recall = (symbol: string, order: string) => {
    const sealed = partial<Reviewed>({
      id: 'review',
      draft: { ...buy, market: symbol, kind: 'limit', price: '50000' } as Draft,
      preview: { size: '0.001' } as Reviewed['preview'],
    });
    const out = { result: 'accepted' as const, filled: '0.0002', price: '50000', orders: [order], protected: false };
    return act(async () =>
      root.render(
        <Engine.Provider value={{ ...plug, records }}>
          <Shell.Provider value={{ market: symbol } as never}>
            <PastReceipt kept={{ at: Date.now(), out, sealed }} close={() => {}} />
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
  };
  await recall('BTC-PERP', 'a');
  await act(async () =>
    records.set({
      is: 'known',
      at: Date.now(),
      value: [
        partial<OrderRecord>({
          id: 'a',
          market: 'BTC-PERP',
          side: 'buy',
          did: 'opened',
          size: '0.001',
          price: '49990',
          at: Date.now(),
        }),
      ],
    }),
  );
  expect(said()).toContain('Order filled');
  await recall(market, id);
  expect(said()).toContain('Partially filled');
  expect(said()).not.toContain('49,990');
});

// Catches: the entry and its exit both filling between position reads. A flat account, another stop or a reduction proves no such close.
test('an entry receipt follows its own attached exit even when the position was never seen', async () => {
  const records = cell<readonly OrderRecord[]>();
  await show({ ...buy, kind: 'limit', price: '50000', stop: '49000' } as Draft, {
    ...plug,
    records,
    send: async () => ({ result: 'accepted', filled: '0.0002', price: '50000', orders: ['a', 's'], protected: false }),
  });
  await pass(1000);
  await press();
  await pass(6000);
  await act(async () => {
    kept = { is: 'known', value: [], at: Date.now() };
    for (const tell of readers) tell();
  });
  expect(said()).toContain('Partially filled');
  const part = (id: string, side: 'buy' | 'sell', amount: string, positionBefore: string) => ({
    ...fill('BTC-PERP', side, amount, side === 'buy' ? '49990' : '49000', 0, null, '0'),
    fillId: id,
    venueClientOrderId: side === 'buy' ? 'a' : 'S',
    filledAt: new Date(Date.now() - (side === 'buy' ? 1 : 0)).toISOString(),
    positionBefore,
  });
  const first = part('1', 'buy', '0.0002', '0'),
    rest = part('2', 'buy', '0.0008', '0.0002'),
    reduction = part('3', 'sell', '0.0004', '0.001'),
    last = part('4', 'sell', '0.0006', '0.0006');
  const stopOrder = partial<Order>({ id: 'S', kind: 'stop', trigger: '49000', closesOnly: true, size: '0.001' });
  const report = (...fills: (typeof first)[]) =>
    act(async () =>
      records.set({
        is: 'known',
        at: Date.now(),
        value: recordsOf(fills, [{ order: stopOrder, state: 'filled' }], () => null),
      }),
    );
  await report(first, part('partial', 'sell', '0.0002', '0.0002'));
  expect(said()).toContain('Unconfirmed');
  await report(first, rest);
  expect(said()).toContain('Order filled');
  expect(said()).toContain('Unconfirmed');
  await report(first, rest, reduction, { ...last, venueClientOrderId: 'other' });
  expect(said()).toContain('Unconfirmed');
  await report(first, rest, reduction, last);
  expect(said()).toContain('PositionClosed since this order');
  expect(said()).not.toContain('Unconfirmed');
  await act(async () => {
    records.set({ is: 'loading' });
    read('known', { openedAt: Date.now(), guards: [armed], guardsRead: 'known' });
  });
  expect(said()).toContain('Order filled');
  expect(said()).toContain('PositionClosed since this order');
  expect(said()).not.toMatch(/Open position|Active|Set stop loss/);
});

// Catches: "Stop loss · Unconfirmed" for good on the receipt of an order whose stop sold it a second later, while the desk says it was stopped.
test('the receipt says that the position closed since, once it was open and is gone', async () => {
  reads = { after: 100, shows: { guards: [armed], guardsRead: 'known' } };
  await show({ ...buy, stop: '49000' } as Draft);
  await pass(1000);
  await press();
  await pass(1000);
  expect(said()).toContain('49,000 · Active');
  await act(async () => {
    kept = { is: 'known', value: [], at: Date.now() };
    for (const tell of readers) tell();
  });
  await pass(6000);
  expect(said()).toContain('Order filled');
  expect(said()).toContain('PositionClosed since');
  // the line drops: what was read stays said
  await act(async () => {
    kept = { is: 'old', value: [], at: Date.now() };
    for (const tell of readers) tell();
  });
  await pass(6000);
  expect(said()).toContain('PositionClosed since');
  expect(document.querySelector('.receipt .warn')).toBeNull();
  await act(async () => read('known', { openedAt: Date.now(), guards: [armed], guardsRead: 'known' }));
  expect(said()).toContain('PositionClosed since this order');
  expect(said()).not.toContain('Active');
});
test('the live price reaches a short stop before the position refreshes', async () => {
  const guard = { ...armed, trigger: '51000' };
  reads = { after: 100, shows: { side: 'short', guards: [guard], guardsRead: 'known', mark: '50999' } };
  await show({ ...buy, side: 'short', stop: '51000' } as Draft);
  await pass(1000);
  await press();
  await pass(1000);
  expect(said()).toContain('51,000 · Active');
  price = { is: 'known', value: { mark: '51001' } as never, at: Date.now() };
  await act(async () => read('known', reads!.shows));
  expect(said()).toContain('Stop lossChecking');
  expect(said()).not.toContain('Active');
});
// Catches: reversing a long into a short (or protecting a short) showing "Stop loss" on the receipt before or after the fresh position read.
test.each([
  ['reversing a long into a short', 'long' as const, { do: 'flip', market: 'BTC-PERP' } as Draft, 'Short 0.001 BTC open'],
  [
    'protecting a short',
    'short' as const,
    { do: 'protect', market: 'BTC-PERP', stop: '51000', target: 'keep' } as Draft,
    'Exit change accepted',
  ],
])('the receipt of %s labels the exit Stop loss both before and after the fresh read', async (_, initialSide, draft, afterTitle) => {
  read('old', { side: initialSide });
  reads = { after: 1500, shows: { side: 'short', guards: [{ ...armed, trigger: '51000' }], guardsRead: 'known' } };
  await show(draft);
  await pass(1000);
  await press();
  await pass(1000);
  expect(said()).toContain('Stop lossChecking');
  expect(said()).not.toContain('Auto-sell');
  await pass(1000);
  expect(said()).toContain(afterTitle);
  expect(said()).toContain('Stop loss51,000 · Active');
  expect(said()).not.toContain('Auto-sell');
});
// Catches: "Stop loss · Unconfirmed" for good, for a short that never opened, after a reversal of which only the close went through (#20614).
describe('the receipt of a reversal', () => {
  const HALF = "TEST account unread. The new short wasn't opened.";
  const reversed = async (whole = false) => {
    read('old');
    await show(
      { do: 'flip', market: 'BTC-PERP' },
      {
        ...plug,
        send: async () => ({
          result: 'accepted',
          filled: '0.001',
          price: '50000',
          orders: ['a'],
          protected: false,
          parts: [
            { market: 'BTC-PERP', words: 'TEST closed the long.', state: 'done' },
            whole
              ? { market: 'BTC-PERP', words: 'TEST opened the short.', state: 'done' }
              : { market: 'BTC-PERP', words: HALF, state: 'refused' },
          ],
        }),
      },
    );
    await pass(1000);
    await press();
  };
  const nothing = (is: 'known' | 'old' = 'known') =>
    act(async () => {
      kept = { is, value: [], at: Date.now() };
      for (const tell of readers) tell();
    });
  const short = { side: 'short', guards: [{ ...armed, trigger: '51000' }], guardsRead: 'known' } as const;
  test('that stopped half way shows no stop once the account says that nothing is open', async () => {
    await reversed();
    await pass(6000);
    expect(said(), 'nothing is read yet').toContain('Stop lossUnconfirmed');
    await nothing();
    await pass(2000);
    await nothing();
    expect(said()).toContain('PositionNone open');
    expect(said()).not.toMatch(/Unconfirmed|Stop loss/);
    expect(said()).toContain(HALF);
    expect(said()).toContain('Check each result');
    // The line drops: what is open now isn't known any more.
    await nothing('old');
    expect(said()).not.toContain('None open');
  });
  test('stays unconfirmed while the position is merely not read yet', async () => {
    await reversed(true);
    await pass(6000);
    await nothing('old');
    await pass(2000);
    await nothing('old');
    expect(said()).toContain('Stop lossUnconfirmed');
    expect(said()).not.toContain('None open');
  });
  test('takes one look without a position for the moment between its two orders', async () => {
    await reversed(true);
    await pass(6000);
    await nothing();
    expect(said()).toContain('Stop lossUnconfirmed');
    await pass(2000);
    await act(async () => read('known', short));
    expect(said()).toContain('Short 0.001 BTC open');
    expect(said()).not.toMatch(/None open|Closed since/);
  });
  test('never takes the old position, read just before it closed, for the new one', async () => {
    await reversed(true);
    await act(async () => read('known', { guards: [armed], guardsRead: 'known' }));
    await pass(1000);
    await nothing();
    expect(said()).not.toContain('Closed since');
    await pass(1000);
    await act(async () => read('known', short));
    expect(said()).toContain('Short 0.001 BTC open');
    // Its own one closes: that is said as before.
    await nothing();
    expect(said()).toContain('PositionClosed since this order');
  });
});
// Catches: "Done" pressed with Enter just after the receipt left by itself, and the review of a new order opening instead (met on the beta).
test.each([
  ['another key', async (key: (name: string) => Promise<void>) => key('b'), [['b'], ['Enter']]],
  ['a moment', async () => pass(1500), [['Enter']]],
] as const)('an Enter meant for a receipt that just left opens nothing behind it, until %s', async (_, goOn, heard) => {
  reads = { after: 100, shows: { guards: [armed], guardsRead: 'known' } };
  const desk = vi.fn(),
    dismiss = vi.fn();
  const on = (e: KeyboardEvent) => void desk(e.key);
  const key = (name: string) =>
    act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })));
  window.addEventListener('keydown', on);
  try {
    await show(stop, plug, dismiss);
    await pass(1000);
    await press();
    for (let i = 0; i < 60 && dismiss.mock.calls.length === 0; i += 1) await pass(100);
    expect(dismiss).toHaveBeenCalledTimes(1);
    await key('Enter');
    await key('Enter');
    expect(desk).not.toHaveBeenCalled();
    await goOn(key);
    await key('Enter');
    expect(desk.mock.calls).toEqual(heard);
  } finally {
    window.removeEventListener('keydown', on);
  }
});
// Catches: that calm staying for good, so that nobody hears that the stop was never seen.
test('a stop that nobody can read is not left at "Checking"', async () => {
  await show(stop);
  await pass(1000);
  await press();
  await pass(6000);
  expect(said()).toContain('Check exits');
  expect(document.querySelector('.receipt .warn')?.textContent).toBe('Unconfirmed');
});
// Catches: a stop that isn't there waiting behind that calm.
test('a stop that was read and is gone is said at once', async () => {
  reads = { after: 100, shows: { guards: [], guardsRead: 'known' } };
  await show({ ...buy, stop: '49000' } as Draft);
  await pass(1000);
  await press();
  await pass(500);
  expect(document.querySelector('.receipt')?.textContent).toMatch(/no stop loss/i);
});

// Catches: the whole app loading itself again under "Your BTC has no stop loss", just as somebody leaves it or puts the stop back (#22212).
test.each(['Keep open', 'again'])('the receipt without a stop leaves quietly at "%s"', async (words) => {
  reads = { after: 100, shows: { guards: [], guardsRead: 'known' } };
  const dismiss = vi.fn(() => root.render(null)),
    again = vi.fn();
  // What the app itself keeps with, not one made for this test: what it gives back is what broke the page.
  await show({ ...buy, stop: '49000' } as Draft, { ...plug, kept: keeper({ read: () => 'ann', watch: () => () => {} }) }, dismiss, again);
  await pass(1000);
  await press();
  await pass(500);
  const button = [...document.querySelectorAll<HTMLButtonElement>('.receipt button')].find((one) => one.textContent?.includes(words))!;
  await act(async () => button.click());
  await pass(100);
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(again).toHaveBeenCalledTimes(words === 'again' ? 1 : 0);
});
// Catches: "Your BTC has no stop loss" on an order whose stop stands, because the account was read between the order and its stop (#22212).
test('a read from before the answer says nothing against a stop the exchange took', async () => {
  answers = 1000;
  const taken = { ...plug, send: async (...of: Parameters<Plug['send']>) => ({ ...(await plug.send(...of)), protected: true }) as Outcome };
  await show({ ...buy, stop: '49000' } as Draft, taken);
  await pass(1000);
  await press();
  await pass(500);
  await act(async () => read('known', { guards: [], guardsRead: 'known' }));
  await pass(1000);
  expect(said()).toContain('Order filled');
  expect(said()).toContain('Stop lossChecking');
  expect(said()).not.toMatch(/no stop loss/i);
  // A read from after the answer counts at once.
  await act(async () => read('known', { guards: [], guardsRead: 'known' }));
  expect(said()).toMatch(/no stop loss/i);
});
// Catches: editing just the size on the desk also putting back a price changed while the drawer was open.
test('the desk checks the displayed order again at the press and only changes the edited field', async () => {
  const item: Order = {
    id: 'a',
    market: 'BTC-PERP',
    side: 'buy',
    kind: 'limit',
    price: '50000',
    trigger: null,
    size: '2',
    filled: '0',
    closesOnly: false,
    at: 1,
  };
  let orders = live([item]).read();
  const review = vi.fn(),
    tell = vi.fn();
  await act(async () =>
    root.render(
      <Engine.Provider value={{ ...plug, orders: { ...live([]), read: () => orders } }}>
        <Shell.Provider value={{ review, tell, popup: () => {}, market: item.market } as never}>
          <Edit item={item} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const field = document.querySelector<HTMLInputElement>('[data-label="Size"] input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '1');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  orders = live([{ ...item, price: '51000' }]).read();
  await press();
  expect(review).not.toHaveBeenCalled();
  expect(tell).toHaveBeenCalledWith(expect.stringContaining('changed'));
  orders = live([item], 'old').read();
  await press();
  expect(review).not.toHaveBeenCalled();
  orders = live([{ ...item, filled: '0.25' }]).read();
  await press();
  expect(review.mock.calls).toEqual([[{ do: 'change order', orderId: 'a', size: '1' }]]);
});

// Catches: somebody who only looks around asks for a trade, and gets "Connect your trading wallet first" with nothing but the way back.
test('a visitor learns what the trade comes to, and gets the door', async () => {
  refuses = { refused: 'next.no_wallet', words: 'TEST wallet first' };
  const visitor = {
    ...plug,
    who: live({ as: 'visitor', name: null, blocked: null }) as never,
    markets: live([{ id: 'ETH-PERP', base: 'ETH', sizeStep: '0.0001', priceStep: () => '0.1' }]) as never,
    quote: () => live({ mark: '1538.4' }) as never,
  };
  const goes = vi.fn();
  const eth = { ...buy, market: 'ETH-PERP', size: { in: 'risk', amount: '100' }, stop: '1516', target: '1590' } as Draft;
  await act(async () =>
    root.render(
      <Engine.Provider value={visitor}>
        <Shell.Provider value={{ review: () => {}, popup, tell: () => {}, go: goes, market: 'ETH-PERP' } as never}>
          <Review draft={eth} close={() => {}} accepted={() => {}} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  await pass(500);
  expect(said()).toContain('About 4.4642 ETH. If the price falls to your stop at 1,516.0, that loses about $100.00, before fees.');
  await press();
  expect(goes).toHaveBeenCalledWith('door');
  expect(sent).toEqual([]);
});

// Catches: the unchanged stop's loss appearing above the new target after a partial close (#20122).
test('a target-only review leaves out the retained stop’s result', async () => {
  const account: Plug = {
    ...plug,
    async review(draft) {
      const reviewed = await plug.review(draft);
      if (!('preview' in reviewed)) return reviewed;
      return {
        ...reviewed,
        preview: {
          ...reviewed.preview,
          aheadIfStop: '-3',
          restIfStop: '-12.6',
          carriedByRest: '0.1',
          aheadIfTarget: '18.63',
          restIfTarget: '20',
        },
      };
    },
  };
  await show({ do: 'protect', market: 'BTC-PERP', stop: 'keep', target: '55000' }, account);
  await pass(1000);
  expect(said()).toContain('Take profit 55,000 · from now');
  expect(said()).toContain('+$18.63');
  expect(said()).not.toContain('−$12.70');
});
