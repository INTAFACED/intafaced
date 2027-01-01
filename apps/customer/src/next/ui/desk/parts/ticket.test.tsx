// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act, Activity, Profiler, type ReactNode, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NOT_YET } from '../../../base/known';
import { ONE_LINE_STORAGE_KEY } from '../../../base/one-line';
import type {
  Account,
  Draft,
  Known,
  Live,
  Market,
  Order,
  OrderRecord,
  Plug,
  Position,
  Preview,
  Quote,
  Setting,
  UsualKept,
  Who,
} from '../../../plug';
import type { Move } from '../../../plug/money';
import type { Standing } from '../../../plug/person';
import type { Rules } from '../../../plug/rest';
import { SEEN } from '../../columns/meant';
import { DeskEvents, type DeskEventState, Engine, Shell, useDeskEvents } from '../core';
import { TicketLink, useLink } from '../Link';
import { FirstSteps } from '../FirstTrade';
import { openVeil } from '../../../base/veil';
import { useAcceptedMargins } from '../margins';
import { DeskKeys } from '../Workspace';
import { TargetRow, TargetsLeft } from './Targets';
import { Ticket } from './Ticket';
import { ticket as LinkedTicket } from './Views';

// What stands beside the order: none of it is a figure of the order.
vi.mock('./Levels', () => ({ AtLevels: () => null, Profile: () => null }));
vi.mock('./DepthCost', () => ({ DepthCost: () => null }));
vi.mock('./Snapshot', () => ({ LastWeek: () => null, Snapshot: () => null }));
vi.mock('./PriceStudy', () => ({ StopHistory: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** The part of it that the ticket reads, each field checked. */
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const market: Market = {
  id: 'X-PERP',
  base: 'X',
  quote: 'USDC',
  name: null,
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 40,
  sizeStep: '0.01',
  priceStep: () => '0.01',
  minValue: '10',
};
const quote = partial<Quote>({ mark: '100', last: '100', bid: '99.95', ask: '100.05' });
const account = partial<Account>({ equity: '1234.79', free: '1000', marginUsed: '0' });
/** What `judgeOpen` answers to 500.55 USDC at three times (`live/orders/most.test.ts`), with a stop. */
const answer: Preview = {
  problems: [],
  effect: 'opens',
  size: '4.97',
  value: '497.2485',
  margin: '166.577833333333333335',
  price: '100.05',
  slippage: null,
  worst: '100.55',
  fee: '0.274853425',
  inAndOut: { total: '1.4349', spread: '0.497', slippage: '0.39', fees: '0.5479' },
  liquidation: { before: null, after: null },
  ifStop: '-12.7451',
  ifTarget: null,
  before: { equity: '1234.79', free: '1000', marginUsed: '0' },
  after: { equity: '1234.515146575', free: '833.147313241666666665', marginUsed: '166.577833333333333335' },
};
/** What a test's own answer says differently. */
let says: Partial<Preview> = {};
/** The drafts that the exchange doesn't take. */
let refuses: (draft: Draft) => boolean = () => false;
/** How many tickets stand beside each other. */
let copies = 1;
const asked: Draft[] = [];
const review = vi.fn();
const prepare = vi.fn();
const sendToExchange = vi.fn<Plug['send']>();
let root: Root;
beforeEach(() => {
  asked.length = 0;
  says = {};
  set = undefined;
  kept = new Map();
  rules = {};
  left = {};
  refuses = () => false;
  copies = 1;
  review.mockClear();
  prepare.mockClear();
  sendToExchange.mockClear();
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

// Catches: the desk rules out the name in an address before prices arrive (#17481).
test('a linked ticket waits for quotes before calling the market unavailable', () => {
  const markets = live([market]);
  const read = (quotes: Plug['quotes']) => {
    act(() =>
      root.render(
        <Engine.Provider value={partial<Plug>({ markets, quotes })}>
          <LinkedTicket id="ticket" market="bitcoin" show={vi.fn()} w={300} h={500} chosen={{}} choose={vi.fn()} />
        </Engine.Provider>,
      ),
    );
    return document.getElementById('root')!.textContent;
  };
  const pending = read(NOT_YET);
  expect(pending).toMatch(/^Loading/);
  expect(pending).not.toContain('Market unavailable');
  expect(read(live({ [market.id]: quote }))).toBe('Market unavailable');
});

/** How a test's own market is set, where the engine says it. */
let set: Live<Setting> | undefined;
/** What the browser keeps for the person, whichever ticket stands there. */
let kept = new Map<string, Live<unknown> & { set(next: unknown): void }>();
function keeps(name: string, first: unknown) {
  let now = live(first).read();
  const watchers = new Set<() => void>();
  const store = kept.get(name) ?? {
    read: () => now,
    watch(run: () => void) {
      watchers.add(run);
      return () => void watchers.delete(run);
    },
    set(next: unknown) {
      now = live(next).read();
      for (const run of watchers) run();
    },
  };
  kept.set(name, store);
  return store;
}
/** What the desk does around its tickets with what went through. */
function Accepts() {
  useAcceptedMargins(useDeskEvents().accepted);
  return null;
}
/** What a test's own market says differently. */
let rules: Partial<Market> = {};
/** The orders and the money moves that a test's own person has behind them. */
let left: Partial<Plug> = {};
async function showTicket(
  positions: Position[] = [],
  orders: Order[] = [],
  next?: Who['next'],
  previewChanges?: Live<number>,
  ownRules?: Live<Rules>,
  more?: Partial<Plug>,
) {
  const m = { ...market, ...rules };
  const now = set;
  const plug = partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: 'TEST', blocked: next ? 'Permission needed' : null, ...(next ? { next } : {}) }),
    markets: live([market]),
    quote: () => quotes,
    account: live(account),
    positions: live(positions),
    orders: live(orders),
    fills: live([]),
    holds: live([]),
    ...(previewChanges ? { previewChanges } : {}),
    ...(ownRules ? { rest: partial<NonNullable<Plug['rest']>>({ rules: ownRules }) } : {}),
    ...(now ? { setting: () => now } : {}),
    stopEntries: live(true),
    ...left,
    ...more,
    kept: keeps as NonNullable<Plug['kept']>,
    send: sendToExchange,
    preview: (draft: Draft) => {
      asked.push(draft);
      return refuses(draft)
        ? { ...answer, problems: [{ field: 'price', weight: 'stops', words: 'Not taken here' }] }
        : { ...answer, ...says };
    },
  });
  const quotes = live(quote);
  const shell = { market: market.id, limit: null, accepted: null, instruction: null, review, prepare, popup: () => {} };
  const render = (events: Partial<DeskEventState> = {}, children?: ReactNode) =>
    act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ ...shell, ...events } as never}>
            <TicketLink>
              <Accepts />
              {children ?? Array.from({ length: copies }, (_, i) => <Ticket key={copies > 1 ? i : m.id} m={m} />)}
            </TicketLink>
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
  await render();
  return render;
}

const box = () => document.querySelector<HTMLInputElement>('[data-label="Size"] input,[data-label="Risk $"] input')!;
const press = (words: string) =>
  act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === words)!.click());
const sizeIn = () => document.querySelector<HTMLButtonElement>('button[aria-label="Size in"]')!;
const units = () => [...document.querySelectorAll<HTMLElement>('[data-unit-menu] [role=option]')];
const unitNamed = (words: string) => units().find((one) => one.textContent === words)!;
const pointer = (type: string, on: Element, button = 0) =>
  act(async () => void on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, button })));
/** One press: down on the unit that stands, over to another one, and up there. Nothing is clicked. */
async function slideTo(words: string) {
  await pointer('pointerdown', sizeIn());
  await pointer('pointermove', unitNamed(words));
  expect(unitNamed(words).className).toBe('active');
  await pointer('pointerup', unitNamed(words));
}
const nextFrame = () => act(() => new Promise<void>((done) => void requestAnimationFrame(() => done())));
const send = () => act(async () => document.querySelector('form')!.requestSubmit());
const typeIntoFocus = (value: string) =>
  act(async () => {
    const field = document.activeElement!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });

// Catches: using the loss itself as the spread budget, or silently dropping its stop.
test.each(['12', ''])('a fresh ticket offers a spread under Details with loss "%s"', async (loss) => {
  document.getElementById('root')!.dataset.moneyMode = 'test';
  left = {
    mode: 'practice',
    book: () => NOT_YET,
    spreads: { orders: live([]), change: async () => true },
    quote: () => live({ ...quote, high24h: '104', low24h: '96' }),
    account: live({ ...account, hasPlacedOrder: false }),
  };
  await showTicket();
  expect(sizeIn().textContent).toBe('Loss');
  await press('Details');
  const field = document.querySelector<HTMLInputElement>('.field:has(.unitNow) input')!;
  act(() => field.focus());
  if (loss) await typeIntoFocus(loss);
  const prior = asked.at(-1);
  await act(async () => document.querySelector<HTMLInputElement>('.spreadField input')!.click());
  expect(sizeIn().textContent).toBe('USDC');
  expect(box().value).toBe(loss ? '499.7335' : '');
  if (loss)
    expect(asked.at(-1)).toMatchObject({
      do: 'open',
      size: { in: 'quote', amount: '499.7335' },
      spread: { minutes: 30 },
      stop: prior?.do === 'open' ? prior.stop : '',
    });
  expect(review).not.toHaveBeenCalled();
});

// Catches: an order that pays more to the book than in fees, with the one thing that helps hidden under Details, and a line that flickers with the book.
test('a ticket says what the whole order slips at once, beside the spread, where that is more than its fee', async () => {
  document.getElementById('root')!.dataset.moneyMode = 'test';
  left = {
    mode: 'practice',
    book: () => NOT_YET,
    spreads: { orders: live([]), change: async () => true },
    quote: () => live({ ...quote, high24h: '104', low24h: '96' }),
    account: live({ ...account, hasPlacedOrder: false }),
  };
  await showTicket();
  const field = document.querySelector<HTMLInputElement>('.field:has(.unitNow) input')!,
    said = () => document.querySelector('.spreadField')?.textContent;
  act(() => field.focus());
  const slips = async (slippage: string | null, loss: string) => {
    says = { slippage, fee: '20' };
    await typeIntoFocus(loss);
    return said();
  };
  // Not a cent more than the fee, unknown, and then it is.
  expect(await slips('20', '11')).toBeUndefined();
  expect(await slips(null, '12')).toBeUndefined();
  expect(await slips('38.191', '13')).toBe('Spread over timeEst. slippage $38.20');
  // It stays while the book moves a little, and goes when it is over.
  expect(await slips('12', '14')).toBe('Spread over timeEst. slippage $12.00');
  expect(await slips('10', '15')).toBeUndefined();
  await slips('38.191', '16');
  await act(async () => document.querySelector<HTMLInputElement>('.spreadField input')!.click());
  expect(said()).not.toContain('slippage');
  expect(review).not.toHaveBeenCalled();
});

// Catches: the key doing nothing where a price was taken out, so that nobody finds what the order still needs.
test('Review puts the cursor into the limit or the trigger price that is missing', async () => {
  await showTicket();
  const at = (label: string) => document.querySelector<HTMLInputElement>(`[data-label="${label}"] input`)!;
  act(() => box().focus());
  await typeIntoFocus('500');
  for (const [way, label] of [
    ['limit', 'Limit price'],
    ['stop entry', 'Trigger price'],
  ] as const) {
    await press(way);
    act(() => at(label).focus());
    await typeIntoFocus('');
    act(() => at(label).blur());
    await send();
    expect(document.activeElement).toBe(at(label));
    expect(review).not.toHaveBeenCalled();
  }
});

// Catches: a new ticket turning a loss budget into a reviewable order value. Both sizes are valid decimals and use different units.
test('a fresh practice ticket waits for a size after the first order and remembers only the chosen unit', async () => {
  document.getElementById('root')!.dataset.moneyMode = 'test';
  const page = async (placed: boolean) => {
    await act(async () => root.unmount());
    root = createRoot(document.getElementById('root')!);
    left = {
      mode: 'practice',
      book: () => NOT_YET,
      account: live({ ...account, free: '9950.21', equity: '10000', hasPlacedOrder: placed }),
    };
    return showTicket();
  };
  const field = () => document.querySelector<HTMLInputElement>('.field:has(.unitNow) input')!;
  const pair = () => [sizeIn().textContent, field().value];
  const type = async (value: string) => {
    act(() => field().focus());
    await typeIntoFocus(value);
  };
  const empty = async () => {
    act(() => field().blur());
    await send();
    // Review without an amount puts the cursor into Size, and never fills one in.
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe('');
    expect(document.querySelector('.orderAction small')!.textContent).toBe('');
    expect(review).not.toHaveBeenCalled();
  };
  await page(false);
  expect(pair()).toEqual(['Loss', '']);
  await type('2');
  const render = await page(false);
  expect(pair()).toEqual(['Loss', '']);
  await type('2');
  await render({
    accepted: {
      do: 'open',
      market: 'ETH-PERP',
      kind: 'market',
      side: 'long',
      size: { in: 'quote', amount: '50' },
      stop: 'none',
      target: 'none',
    },
  });
  expect(pair()).toEqual(['Loss', '2']);
  await page(true);
  expect(pair()).toEqual(['USDC', '']);
  await empty();
  await type('500');
  expect(pair()).toEqual(['USDC', '500']);
  expect(review).not.toHaveBeenCalled();
  await send();
  expect(review.mock.lastCall![0].size).toEqual({ in: 'quote', amount: '500' });
  review.mockClear();
  await slideTo('Loss');
  await type('2');
  await page(true);
  expect(pair()).toEqual(['Loss', '']);
  await empty();
  await slideTo('USDC');
  await type('37');
  await page(false);
  expect(pair()).toEqual(['USDC', '']);
  await empty();
  await type('37');
  await send();
  expect(review.mock.lastCall![0].size).toEqual({ in: 'quote', amount: '37' });
  await type('');
  expect(pair()).toEqual(['USDC', '']);
  await press('10%');
  expect(pair()).toEqual(['USDC', '995.02']);
  expect(sendToExchange).not.toHaveBeenCalled();
});

// The chart needs a valid proposal. What fits only needs the side of the ticket beside it.
test.each([false, true])('What fits keeps the chosen side through edits, permission pending = %s', async (blocked) => {
  left = {
    watchlist: Object.assign(live([market.id]), { set: vi.fn() }),
    quotes: live({}),
    ...(blocked ? { who: live(partial<Who>({ as: 'person', blocked: 'Permission needed' })) } : {}),
  };
  const render = await showTicket();
  let read!: ReturnType<typeof useLink>['read'];
  function Observe() {
    read = useLink().read;
    return null;
  }
  const panels = (first = true, second = false) =>
    render(
      {},
      <>
        <Activity mode={first ? 'visible' : 'hidden'}>
          <Ticket m={market} />
        </Activity>
        {second && <Ticket m={market} />}
        <Observe />
        <FirstSteps orders={false} />
      </>,
    );
  await panels();
  const how = () => document.querySelector('.fits .fitHow')?.textContent;
  const button = () => document.querySelector<HTMLButtonElement>('.fits button[aria-label]')!;
  expect(how()).toContain('1× long');
  await act(async () => box().focus());
  await typeIntoFocus('300');
  await press('Sell / Short');
  expect(how()).toContain('$500.00 · 1× short');
  expect(button().getAttribute('aria-label')).toBe('Try X short at 1×');
  if (blocked) expect(read()).toBeNull();
  else expect(read()?.draft).toMatchObject({ side: 'short', size: { amount: '300' } });
  await act(async () => button().click());
  expect(prepare).toHaveBeenCalledWith({
    market: market.id,
    action: 'Try trade',
    example: { side: 'short', amount: '500', unit: 'quote', leverage: '1', stop: '102' },
  });
  expect(box().value).toBe('300');
  asked.length = 0;
  await act(async () => box().focus());
  await typeIntoFocus('301');
  await typeIntoFocus('');
  expect(how()).toContain('1× short');
  expect(read()).toBeNull();
  expect(asked.some((d) => d.do === 'open' && d.size.amount === '500')).toBe(false);
  await panels(true, true);
  expect(button()).toBeNull();
  expect(document.body.textContent).toContain('Show a single X ticket');
  await panels(false, true);
  expect(how()).toContain('1× long');
  await panels();
  expect(how()).toContain('1× short');
  await press('Buy / Long');
  expect(how()).toContain('1× long');
  expect(review).not.toHaveBeenCalled();
  expect(sendToExchange).not.toHaveBeenCalled();
});

// Catches: the last permission arrives on a quiet market and the ticket waits for another tick to enable Review.
test('a preview update rechecks the ticket without a price change and never grants permission by itself', async () => {
  let snapshot = live(0).read();
  const watchers = new Set<() => void>();
  const update = (n: number) =>
    act(async () => {
      snapshot = live(n).read();
      for (const tell of watchers) tell();
    });
  says = { problems: [{ field: 'account', weight: 'stops', words: 'Checking permission' }] };
  await showTicket([], [], undefined, {
    read: () => snapshot,
    watch(tell) {
      watchers.add(tell);
      return () => void watchers.delete(tell);
    },
  });
  const action = () => document.querySelector<HTMLButtonElement>('.orderAction button[type=submit]')!;
  expect(action().disabled).toBe(true);
  await update(1);
  expect(action().disabled).toBe(true);
  await send();
  expect(review).not.toHaveBeenCalled();
  says = {};
  await update(2);
  expect(action().disabled).toBe(false);
  expect(watchers.size).toBe(0);
  expect(review).not.toHaveBeenCalled();
  await act(async () => action().click());
  expect(review).toHaveBeenCalledTimes(1);
});

// Catches: a personal day limit takes hold while Review is enabled on a quiet market and the ticket leaves Review clickable until another tick.
test('a personal rule taking hold disables an enabled Review immediately without a price change', async () => {
  const words = 'You lost $60.97 today. Your own limit is $50. New trades open again tomorrow 00:00.';
  let ruleState: Known<Rules> = live(partial<Rules>({ met: null })).read();
  const watchers = new Set<() => void>();
  const pushRule = (met: Rules['met']) =>
    act(async () => {
      ruleState = live(partial<Rules>({ met })).read();
      for (const tell of watchers) tell();
    });
  await showTicket([], [], undefined, undefined, {
    read: () => ruleState,
    watch(tell) {
      watchers.add(tell);
      return () => void watchers.delete(tell);
    },
  });
  const action = () => document.querySelector<HTMLButtonElement>('.orderAction button[type=submit]')!;
  const status = () => document.querySelector('.orderAction [role="status"]')!.textContent;
  expect(action().disabled).toBe(false);
  says = { problems: [{ field: 'account', weight: 'stops', words }] };
  await pushRule({ rule: 'dayLoss', holds: true, words, until: Date.now() + 86_400_000 });
  expect(action().disabled).toBe(true);
  expect(status()).toContain(words);
  await send();
  expect(review).not.toHaveBeenCalled();
});

// Catches: an order that their own limit holds back going to its review, and a press on it that nobody hears.
test('a button that their own day limit holds stays off and only takes note of the press', async () => {
  const tried = vi.fn();
  const code = 'trade.daily_loss_limit_reached';
  says = { problems: [{ field: 'account', weight: 'stops', words: 'Your own limit is $50.', code }] };
  await showTicket([], [], undefined, undefined, undefined, { tried });
  const action = document.querySelector<HTMLButtonElement>('.orderAction button[type=submit]')!;
  expect(action.getAttribute('aria-disabled')).toBe('true');
  await act(async () => action.click());
  expect(tried).toHaveBeenCalledTimes(1);
  expect(tried.mock.calls[0]![0]).toMatchObject({ do: 'open', market: market.id });
  expect(review).not.toHaveBeenCalled();
});

// Catches: showing resting orders on focus pushes Allow trading away between pointer down and click. A bare click skips focus.
test('a first press on Allow trading stays put and reveals the waiting size without reviewing an order', async () => {
  const start = vi.fn(async () => {});
  await showTicket(
    [],
    [
      {
        id: 'one',
        market: market.id,
        side: 'buy',
        kind: 'limit',
        size: '3',
        filled: '1',
        price: '90',
        trigger: null,
        closesOnly: false,
        at: 1,
      },
    ],
    { words: 'Allow trading', start },
  );
  const button = document.querySelector<HTMLButtonElement>('.orderAction .cta')!;
  expect(button.textContent).toBe('Allow trading');
  await act(async () => {
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    // happy-dom treats .focus() as keyboard focus (:focus-visible). Send the pointer focus event separately.
    button.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  });
  expect(document.querySelector('.exposure')).toBeNull();
  expect(start).not.toHaveBeenCalled();
  await act(async () => button.click());
  expect(start).toHaveBeenCalledTimes(1);
  expect(review).not.toHaveBeenCalled();
  expect(document.querySelector('.exposure')?.textContent).toContain('2 X already waiting');
});

// Catches: an old Review target or the Enter still held on it starting a new permission (#17918).
// The ticket swaps a form submitter for a regular button. Neither a pointerdown on the new button nor a bare click tests both paths.
test('the desk needs a new press for each permission that replaces Review', async () => {
  const current = () => document.querySelector<HTMLButtonElement>('.orderAction .cta')!,
    allow = vi.fn(async () => {}),
    fee = vi.fn(async () => {}),
    enter = (button: HTMLButtonElement, repeat: boolean) =>
      act(() => {
        const key = new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
        if (button.dispatchEvent(key)) button.click();
      });
  await showTicket();
  await act(async () => box().focus());
  await typeIntoFocus('100');
  const original = current();
  expect(original.disabled).toBe(false);
  act(() => original.focus());
  expect(document.activeElement).toBe(original);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await showTicket([], [], { words: 'Allow trading', start: allow });
    act(() => void vi.advanceTimersByTime(SEEN));
    const first = current();
    expect(document.activeElement).toBe(first);
    act(() => original.click());
    enter(first, true);
    expect(allow).not.toHaveBeenCalled();
    enter(first, false);
    expect(allow).toHaveBeenCalledOnce();

    await showTicket([], [], { words: 'Agree to the fee', start: fee });
    act(() => void vi.advanceTimersByTime(SEEN));
    act(() => first.click());
    expect(fee).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(current());
    enter(current(), false);
    expect(fee).toHaveBeenCalledOnce();
    expect(review).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

// Catches: typing 30 triggers the 30% shortcut when Size is selected but the button still has focus (#5686).
test.each([
  ['a book price', { limit: { market: market.id, price: '99.95' } }],
  ['Focus size', { instruction: { market: market.id, action: 'Focus size' } }],
] as const)('%s moves focus to Size and selects its whole value', async (_, events) => {
  const render = await showTicket();
  const tickets = (
    <>
      <Ticket m={{ ...market, id: 'Y-PERP', base: 'Y' }} />
      <Ticket m={market} />
    </>
  );
  await render({}, tickets);
  const button = document.body.appendChild(document.createElement('button'));
  button.focus();
  expect(document.activeElement).toBe(button);
  await render(events, tickets);
  const size = document.querySelector<HTMLInputElement>('.ticket[data-market="X-PERP"] [data-label="Size"] input')!;
  expect(document.activeElement).toBe(size);
  expect(size.value).not.toBe('');
  expect([size.selectionStart, size.selectionEnd]).toEqual([0, size.value.length]);
});

// Catches: 3 sizing an order at 30% of free balance. Checking focus after act misses both deferred price and focus updates.
test('typing 30 immediately after a book click replaces Size, even at the same price', async () => {
  const render = await showTicket();
  const price = '99.95';
  const layouts: { focused: boolean; selected: string }[] = [];
  // A parent Profiler sees even the nested price update, after the ticket's layout effects and before its passive effects.
  function committed() {
    if (document.querySelector<HTMLInputElement>('[data-label="Limit price"] input')?.value !== price) return;
    const size = box();
    layouts.push({ focused: document.activeElement === size, selected: size.value.slice(size.selectionStart!, size.selectionEnd!) });
  }
  function Book() {
    const [limit, choose] = useState<DeskEventState['limit']>(null);
    return (
      <DeskEvents.Provider value={{ limit, instruction: null, accepted: null }}>
        <DeskKeys />
        <button type="button" onClick={() => choose({ market: market.id, price })}>
          {price}
        </button>
        <Profiler id="ticket" onRender={committed}>
          <Ticket m={market} />
        </Profiler>
      </DeskEvents.Provider>
    );
  }
  await render({}, <Book />);
  const button = document.querySelector<HTMLButtonElement>('#root > button')!;
  expect(document.querySelector('[data-label="Limit price"]')).toBeNull();
  const digit = (key: string) =>
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  button.focus();
  expect(digit('3')).toBe(false);
  expect(prepare).toHaveBeenCalledWith({ market: market.id, action: 'Size 30%' });
  prepare.mockClear();
  for (const amount of ['30', '31']) {
    act(() => button.focus());
    const prefilled = box().value;
    expect(prefilled).not.toBe('');
    layouts.length = 0;
    act(() => {
      flushSync(() => button.click());
      expect(layouts[0]).toEqual({ focused: true, selected: prefilled });
    });
    for (const key of amount) {
      expect(digit(key)).toBe(true);
      const size = box();
      await typeIntoFocus(size.value.slice(0, size.selectionStart!) + key + size.value.slice(size.selectionEnd!));
    }
    expect(prepare).not.toHaveBeenCalled();
    await send();
    expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', price, size: { in: 'quote', amount } });
  }
});

// Catches: a unit change taking the next price keystrokes back into Size (#17985). Both fields accept decimal text.
test('switching size units leaves the next edit in Limit price, even before the next frame', async () => {
  await showTicket();
  await press('limit');
  const limit = document.querySelector<HTMLInputElement>('[data-label="Limit price"] input')!;
  vi.useFakeTimers({ toFake: ['requestAnimationFrame'] });
  try {
    await slideTo('X');
    expect(box().value).toBe('');
    await act(async () => box().focus());
    await typeIntoFocus('0.25');
    await act(async () => limit.focus());
    await act(async () => {
      vi.advanceTimersToNextFrame();
    });
    await typeIntoFocus('99');
    await send();
    expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', price: '99', size: { in: 'base', amount: '0.25' } });
  } finally {
    vi.useRealTimers();
  }
});

// Catches: a comma that is taken for nothing, so that "0,5" goes out as 05, ten times the order that was typed.
test('a comma is read as it was meant, and what can’t be read is no size', async () => {
  await showTicket();
  const type = async (value: string) => {
    await act(async () => box().focus());
    await typeIntoFocus(value);
    expect(box().value).toBe(value);
    review.mockClear();
    await send();
    return review.mock.lastCall?.[0].size.amount as string | undefined;
  };
  expect(await type('500,5')).toBe('500.5');
  expect(await type('0,5')).toBe('0.5');
  expect(await type('1,000')).toBe('1000');
  expect(await type('1,234.5')).toBe('1234.5');
  expect(await type('=1,000/4')).toBe('250');
  expect(await type('12.')).toBe('12');
  expect(await type('1,5,5')).toBeUndefined();
});

// Catches: an amount of the ticket that is rounded the wrong way on its way to the screen or from it (#17294). To a type each figure is
// only text, and the tests of the engine end before the ticket draws it.
test('the ticket shows the size, value, fee and total of the order to the cent', async () => {
  await showTicket();
  const shown = document.querySelector('.estimate')!.textContent;
  expect(shown).toContain('4.97 X');
  expect(shown).toContain('$497.25');
  // What something costs is rounded up, as in the review after it and on the Mac and the phone. The whole figure stands under it.
  expect(shown).toContain('$166.58 + $0.28');
  expect(document.querySelector('.estimate data')!.getAttribute('value')).toBe('0.274853425');
  expect(shown).toContain('Est. round trip$1.43');
  // Reconciled to displayed cents: $1,000.00 - $166.58 - $0.28 = $833.14.
  expect(shown).toContain('Available after$833.14');
  expect(shown).toContain('−$12.75');
});

// Catches: an add looks like it shows the cost from now (#18150). Both estimates are decimals and engine tests never see the labels.
test('adding to a position labels both whole-position estimates from entry', async () => {
  const held = partial<Position>({
    market: market.id,
    side: 'long',
    size: '1',
    entry: '102',
    mark: '100',
    stop: { orderId: 'stop', trigger: '98', result: '-4.10', open: '-4', ahead: '-2.05' },
    target: { orderId: 'target', trigger: '104', result: '1.90', open: '2', ahead: '3.95' },
  });
  says = {
    effect: 'adds',
    stops: { covers: '5.97', of: '5.97' },
    ifStop: '-16.85',
    ifTarget: '18.50',
    ownIfStop: '-12.75',
    ownIfTarget: '16.60',
  };
  await showTicket([held]);
  const shown = document.querySelector('.wholeRisk')!.textContent;
  expect(shown).toContain('Whole position');
  expect(shown).toContain('At stop loss from entry−$16.85');
  expect(shown).toContain('At take profit from entry+$18.50');
});

// Catches a label that follows the closing order instead of the position (#19688).
test.each([
  ['short', 'long', 'At stop loss from now−$4.05'],
  ['long', 'short', 'At stop loss from now−$4.05'],
] as const)('taking part of a %s off names its own protection, whichever way the order goes', async (held, order, words) => {
  const [stop, target] = held === 'short' ? ['102', '96'] : ['98', '104'];
  const position = partial<Position>({
    market: market.id,
    side: held,
    size: '1',
    guardsRead: 'known',
    entry: '100',
    mark: '100',
    stop: { orderId: 'stop', trigger: stop, result: '-4.05', open: '-4', ahead: '-4.05' },
    target: { orderId: 'target', trigger: target, result: '3.95', open: '4', ahead: '3.95' },
  });
  says = { effect: 'shrinks', ifStop: '-4.05', ifTarget: '3.95', aheadIfStop: '-4.05', aheadIfTarget: '3.95' };
  await showTicket([position]);
  await press('limit');
  await press(order === 'long' ? 'Buy / Long' : 'Sell / Short');
  await act(async () =>
    [...document.querySelectorAll('label')]
      .find((one) => one.textContent === 'Reduce only')!
      .querySelector('input')!
      .click(),
  );
  expect(asked.at(-1)).toMatchObject({ do: 'close', kind: 'limit', share: '0.5' });
  const form = document.querySelector('form')!;
  expect(form.querySelector('.wholeRisk')!.textContent).toContain(words);
  expect(form.textContent!.toLowerCase()).not.toContain(held === 'short' ? 'auto-sell' : 'auto-close');
});

// Catches: "Margin $6,737.19" for an order of $4,838.16, because what already waits keeps 1,900 more at its leverage.
test('what waiting orders keep more is a line of its own, and all of it adds up', async () => {
  says = {
    margin: '4838.16',
    waits: '1900',
    fee: '0.967632',
    before: { equity: '10539.828314', free: '6739.828314', marginUsed: '1900' },
    after: { equity: '10539.828314', free: '1.668314', marginUsed: '8638.16' },
  };
  await showTicket();
  await act(async () => box().focus());
  await typeIntoFocus('4838');
  const shown = document.querySelector('.estimate')!.textContent;
  expect(shown).toContain('Margin · fee on fill$4,838.16 · $0.97');
  expect(shown).toMatch(/Waiting orders at \d+×\+\$1,900\.00/);
  expect(shown).toContain('Available after$1.66');
  // 6,739.828314 is free: never "Now $6,739.83"
  expect(shown).toContain('Now $6,739.82');
});

// Catches: margin and what is left that don't add up, because the larger side that waits already holds a part of it.
test('what waiting orders on the other side keep already is a line of its own', async () => {
  says = {
    margin: '4838.16',
    shares: '4000',
    fee: '0.967632',
    before: { equity: '10539.83', free: '6539.83', marginUsed: '4000' },
    after: { equity: '10539.83', free: '5701.67', marginUsed: '4838.16' },
  };
  await showTicket();
  await act(async () => box().focus());
  await typeIntoFocus('4838');
  const shown = document.querySelector('.estimate')!.textContent;
  expect(shown).toContain('Margin · fee on fill$4,838.16 · $0.97');
  expect(shown).toMatch(/Kept for waiting (sales|purchases) already−\$4,000\.00/);
  expect(shown).toContain('Available after$5,701.67');
});

test('the ticket leads with the loss at the estimated fill and labels the loss at the worst entry', async () => {
  await showTicket();
  says = { filled: { ifStop: '-10.25', ifTarget: null } };
  await act(async () => box().focus());
  await typeIntoFocus('500');
  expect(document.querySelector('.resultScale b')?.textContent).toBe('−$10.25');
  expect(document.querySelector('.resultScale small')?.textContent).toBe('−$12.75 at worst entry 100.55');
});

// Catches: "−$2,597 if it only fills at 52,326" where the exchange closes the trade by force: the stop never fills there.
test.each([
  [{ price: '90', makes: '-55.471' }, '−$55.48 if it only fills at 90.00'],
  [{ price: '91.2', makes: '-166.577', forced: true }, '−$166.58 at worst, closed by the exchange near 91.20'],
  [{ price: '91.2', makes: null, forced: true }, 'At worst, closed by the exchange near 91.20'],
] as const)('says how far the stop reaches: %j', async (stopReach, words) => {
  await showTicket();
  says = { stopReach };
  await act(async () => box().focus());
  await typeIntoFocus('500');
  const lines = [...document.querySelectorAll('.resultScale small')].map((one) => one.textContent);
  expect(lines).toEqual([words]);
});

test.each(['USDC', 'X', '% max'])('the 50% button always sizes order value from available funds, even after %s', async (unit) => {
  left = { account: live({ ...account, free: '10004.88' }) };
  await showTicket();
  if (unit !== 'USDC') await slideTo(unit);
  expect(document.body.textContent).toContain('% of available USDC as order value');
  await press('50%');
  expect(sizeIn().textContent).toBe('USDC');
  expect(box().value).toBe('5002.44');
  await send();
  expect(review.mock.lastCall![0].size).toEqual({ in: 'quote', amount: '5002.44' });
  expect(sendToExchange).not.toHaveBeenCalled();
});

test('a typed percentage follows the chosen basis and Max always freezes the same quote amount', async () => {
  await showTicket();
  await act(async () => box().focus());
  await typeIntoFocus('50%');
  await send();
  expect(review.mock.lastCall![0].size).toEqual({ in: 'quote', amount: '500' });
  await slideTo('% max');
  await typeIntoFocus('50%');
  await send();
  expect(review.mock.lastCall![0].size).toEqual({ in: 'free', amount: '0.5' });
  await press('Max');
  expect(sizeIn().textContent).toBe('USDC');
  expect(box().value).toBe('497.24');
  await slideTo('Risk');
  await typeIntoFocus('1%');
  expect(box().value).toBe('12.34');
});
test('the ticket asks for exactly what was typed, and Max and a risk are never rounded up', async () => {
  await showTicket();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), '500.557');
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await send();
  expect(review.mock.lastCall![0].size).toEqual({ in: 'quote', amount: '500.557' });
  await press('Max');
  expect(asked.some((one) => one.do === 'open' && one.size.in === 'free' && one.size.amount === '1')).toBe(true);
  // Of 497.2485
  expect(box().value).toBe('497.24');
  await slideTo('Risk');
  // 12.3479
  await press('1%');
  expect(box().value).toBe('12.34');
});

test('pressing Cut to on an impact warning snaps Desk size to exact safe base without submitting and respects Hide my amounts', async () => {
  says = {
    impact: {
      status: 'danger',
      unknownReasons: [],
      withdrawableBefore: '2500',
      withdrawableAfter: '500',
      tradesInDanger: [],
      billsInDanger: [
        {
          id: 'rent',
          name: 'Rent on the 1st',
          amount: '2000',
          dueDays: 3,
          shortfallBefore: '0',
          shortfallAfter: '1500',
          beforeLiquidation: true,
        },
      ],
      smallestCut: {
        is: 'cut',
        maxSafeSize: '1.25',
        minCutBase: '3.72',
        minCutQuote: '372.19',
        belowMinOrder: false,
      },
    },
  };
  await showTicket();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), '500');
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const notice = document.querySelector('.orderAction small.draftImpact');
  expect(notice?.classList.contains('impact')).toBe(false);
  expect(notice?.textContent).toContain('Leaves $1,500 too little for Rent on the 1st.');
  expect(notice?.querySelector('.impactMark')?.textContent).toBe('$1,500');
  const cutBtn = notice?.querySelector<HTMLButtonElement>('button.impactCut');
  expect(cutBtn?.textContent).toBe('Cut to $125.69');
  // Ensure a real space sits between the sentence and the Cut to button so it never reads "1st.Cutto".
  expect(notice?.textContent).toBe('Leaves $1,500 too little for Rent on the 1st. Cut to $125.69');

  // Turning on "Hide my amounts" masks both the missing amount and the cut amount cleanly.
  const closeVeil = openVeil({ read: () => true, watch: () => () => {} });
  try {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), '501');
      box().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.querySelector('.orderAction small.draftImpact .impactMark')?.textContent).toBe('$••••');
    expect(document.querySelector('.orderAction small.draftImpact button.impactCut')?.textContent).toBe('Cut to $••••');
  } finally {
    closeVeil();
  }

  await act(async () => document.querySelector<HTMLButtonElement>('.orderAction small.draftImpact button.impactCut')!.click());
  expect(document.querySelector('[aria-label="Size in"]')!.textContent).toBe('X');
  expect(box().value).toBe('1.25');
  expect(review).not.toHaveBeenCalled();
});

// Catches: Now $2,188.09, Margin + fee, Available after, and bill shortfall not adding up to the cent at rest or while typing.
test('Desk ticket lines add up to the exact cent at rest and while typing, including visible funding on a bill', async () => {
  const byQuote = (quoteAmt: number, funding4d: number): Partial<Preview> => {
    const worst = 1581.4;
    const ask = 1573.6;
    const mark = 1573.5;
    const size = Math.floor((quoteAmt / worst) * 10_000) / 10_000;
    const marginWorst = size * worst;
    const feeWorst = marginWorst * 0.0005;
    const feeAtAsk = size * ask * 0.0005;
    const markMargin = size * mark;
    const spread = size * (ask - mark);
    const now = 2188.09;
    // Isolated on Hyperliquid: free drops by mark margin + spread; fee comes out of isolated margin.
    const freeAfter = now - markMargin - spread;
    const availDay4 = Math.max(0, freeAfter - funding4d);
    const short = Math.max(0, 1800 - availDay4);
    return {
      size: size.toFixed(4),
      value: (size * ask).toFixed(4),
      margin: marginWorst.toFixed(8),
      price: String(ask),
      worst: String(worst),
      fee: feeWorst.toFixed(8),
      before: { equity: '4146.18', free: now.toFixed(2), marginUsed: '1958.09' },
      after: {
        equity: (4146.18 - spread - feeAtAsk).toFixed(8),
        free: freeAfter.toFixed(8),
        marginUsed: (1958.09 + markMargin - feeAtAsk).toFixed(8),
      },
      impact: {
        status: short > 0 ? 'danger' : 'safe',
        unknownReasons: [],
        withdrawableBefore: now.toFixed(2),
        withdrawableAfter: freeAfter.toFixed(8),
        outsideCash: '0',
        tradesInDanger: [],
        billsInDanger:
          short > 0
            ? [
                {
                  id: 'rent',
                  name: 'Rent on the 1st',
                  amount: '1800',
                  dueDays: 4,
                  cumulativeNeeded: '1800',
                  availableAfter: availDay4.toFixed(8),
                  shortfallBefore: '0',
                  shortfallAfter: short.toFixed(8),
                  beforeLiquidation: true,
                },
              ]
            : [],
        smallestCut: { is: 'cut', maxSafeSize: '0.2375', minCutBase: '0.711', minCutQuote: '1124.38', belowMinOrder: false },
      },
    };
  };

  // 1. At rest with exact screenshot figures (no funding): $2,188.09 - $1,491.81 - $0.75 = $695.53; $1,800 - $695.53 = $1,104.47
  says = byQuote(1500, 0);
  await showTicket();
  const parseMoney = (s: string) => Math.round(Number(s.replace(/[^0-9.-]/g, '')) * 100);
  const checkAddsUp = (fundingCents = 0) => {
    const est = document.querySelector('.estimate')!.textContent!;
    const mf = est.match(/Margin \+ fee\$([0-9,]+\.\d{2}) \+ \$([0-9,]+\.\d{2})/)!;
    const af = est.match(/Available after\$([0-9,]+\.\d{2})/)!;
    const nw = est.match(/Now \$([0-9,]+\.\d{2})/)!;
    const [marginC, feeC, afterC, nowC] = [parseMoney(mf[1]!), parseMoney(mf[2]!), parseMoney(af[1]!), parseMoney(nw[1]!)];
    expect(nowC - marginC - feeC).toBe(afterC);
    const shortEl = document.querySelector('.orderAction small.draftImpact .impactMark');
    if (shortEl) {
      const shortC = parseMoney(shortEl.textContent!);
      expect(180_000 - afterC + fundingCents).toBe(shortC);
    }
    return { marginC, feeC, afterC, nowC, notice: document.querySelector('.orderAction small.draftImpact')?.textContent ?? '' };
  };

  const atRest = checkAddsUp(0);
  expect([atRest.nowC, atRest.marginC, atRest.feeC, atRest.afterC]).toEqual([218_809, 149_181, 75, 69_553]);
  expect(atRest.notice).toBe('Leaves $1,104.47 too little for Rent on the 1st. Cut to $375.59');

  // 2. While typing different sizes (with $11.22 of 4d funding explicitly named so every penny adds up)
  for (const typed of [1500, 1200, 900]) {
    says = byQuote(typed, 11.22);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), String(typed));
      box().dispatchEvent(new Event('input', { bubbles: true }));
    });
    const res = checkAddsUp(1122);
    expect(res.notice).toContain('(after $11.22 funding). Cut to ');
  }
});

describe('the margin and the leverage in the head of the ticket', () => {
  const face = () => document.querySelector<HTMLButtonElement>('.ticket [aria-label="Margin mode and leverage"]')!;
  const panel = () => document.getElementById(face().getAttribute('popovertarget')!)!;
  const closed = vi.fn();
  const UNREAD = { is: 'unknown', why: 'It can’t be read.' } as const;
  /** happy-dom has no popovers: this is what a browser tells the panel after the press. */
  const open = () =>
    act(async () => {
      closed.mockClear();
      panel().hidePopover = closed;
      const toggle = Object.assign(new Event('toggle'), { newState: 'open', oldState: 'closed' });
      panel().dispatchEvent(toggle);
    });
  const leave = () => act(async () => (document.activeElement as HTMLElement).blur());
  const enter = () =>
    act(
      async () =>
        void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    );
  const inPanel = (words: string) => [...panel().querySelectorAll('button')].find((one) => one.textContent === words)!;
  const quick = () => [...panel().querySelectorAll('[aria-label="Quick leverage"] button')].map((one) => one.textContent);
  const pick = (words: string) => act(async () => inPanel(words).click());
  const type = async (value: string) => {
    await act(async () => panel().querySelector('input')!.focus());
    await typeIntoFocus(value);
  };
  const lastOpen = () => asked.filter((one) => one.do === 'open').at(-1);
  const held = (more: Partial<Position> = {}) =>
    partial<Position>({
      market: market.id,
      side: 'long',
      size: '1',
      entry: '102',
      mark: '100',
      leverage: '5',
      marginMode: 'cross',
      ...more,
    });

  // Catches: the opening frame taking Enter away from Leverage (#18737). Typing after that frame misses the race.
  test('Enter accepts the leverage even when typing starts before the first frame', async () => {
    rules = { isolatedOnly: true, maxLeverage: 20 };
    set = live({ leverage: '5', marginMode: 'isolated' });
    await showTicket();
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] });
    try {
      await open();
      await type('5');
      await act(async () => {
        vi.advanceTimersToNextFrame();
      });
      await enter();
      expect(closed).toHaveBeenCalledTimes(1);
      expect(face().textContent).toBe('Isolated · 5×');
      expect(lastOpen()).toMatchObject({ leverage: '5', marginMode: 'isolated' });
      expect(review).not.toHaveBeenCalled();
      expect(sendToExchange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('it stands as one small button that says how the market is set, and a screen reader hears it too', async () => {
    set = live({ leverage: '7', marginMode: 'cross' });
    await showTicket();
    expect(face().textContent).toBe('Cross · 1×');
    expect(document.getElementById(face().getAttribute('aria-describedby')!)!.textContent).toBe('Cross · 1×');
    expect(document.querySelector('.ticket > .head select')).toBeNull();
    expect(panel().childElementCount).toBe(0);
    set = live({ leverage: '7', marginMode: 'isolated' });
    await showTicket();
    expect(face().textContent).toBe('Isolated · 1×');
    expect(lastOpen()).toMatchObject({ leverage: '1', marginMode: 'isolated' });
  });

  // Catches: the choice staying in the panel while the order goes out as it was.
  test('while nothing is open, a choice goes into the order at once, and can be set on its own', async () => {
    set = live({ leverage: '1', marginMode: 'cross' });
    await showTicket();
    await open();
    expect(inPanel('Apply now').disabled).toBe(true);
    await pick('Isolated');
    await pick('5×');
    expect(face().textContent).toBe('Isolated · 5×');
    expect(lastOpen()).toMatchObject({ marginMode: 'isolated', leverage: '5' });
    expect(review).not.toHaveBeenCalled();
    await pick('Apply now');
    expect(review.mock.calls).toEqual([[{ do: 'leverage', market: market.id, leverage: '5', marginMode: 'isolated' }]]);
    review.mockClear();
    await send();
    expect(review.mock.lastCall![0]).toMatchObject({ do: 'open', marginMode: 'isolated', leverage: '5' });
  });

  // Catches: a review for cross that nobody picked, because the exchange hadn't said yet how the market is set, or couldn't.
  test.each([
    ['loads', NOT_YET],
    ['can’t be read', { read: () => UNREAD, watch: () => () => {} }],
    ['isn’t offered', undefined],
  ] as const)('while the setting %s the ticket names no margin until somebody picks one', async (_, unknown) => {
    set = unknown;
    await showTicket();
    expect(face().textContent).toBe('Leverage 1×');
    expect(lastOpen()).toMatchObject({ leverage: '1' });
    expect(lastOpen()).not.toHaveProperty('marginMode');
    await open();
    expect(['Cross', 'Isolated'].map((one) => inPanel(one).getAttribute('aria-pressed'))).toEqual(['false', 'false']);
    await pick('5×');
    expect(inPanel('Apply now').disabled).toBe(true);
    expect(panel().textContent).toContain('Choose cross or isolated');
    expect(lastOpen()).not.toHaveProperty('marginMode');
    await pick('Isolated');
    expect(face().textContent).toBe('Isolated · 5×');
    expect(inPanel('Apply now').disabled).toBe(false);
    expect(lastOpen()).toMatchObject({ leverage: '5', marginMode: 'isolated' });
  });

  // Catches: Isolated 5× set, another market looked at, and the next order setting the exchange back to 1×.
  test('what was applied stands there after a look at another market and after an order, and a market keeps its own', async () => {
    set = live({ leverage: '20', marginMode: 'cross' });
    await showTicket();
    // Never picked: not the high one that the exchange starts with.
    expect(face().textContent).toBe('Cross · 1×');
    await open();
    await pick('Isolated');
    await pick('5×');
    await pick('Apply now');
    set = live({ leverage: '5', marginMode: 'isolated' });
    rules = { id: 'Y-PERP', base: 'Y' };
    await showTicket();
    expect(face().textContent).toBe('Isolated · 1×');
    rules = {};
    const render = await showTicket();
    expect(face().textContent).toBe('Isolated · 5×');
    await send();
    const order = review.mock.lastCall![0] as Draft;
    expect(order).toMatchObject({ do: 'open', leverage: '5', marginMode: 'isolated' });
    await render({ accepted: order });
    expect(face().textContent).toBe('Isolated · 5×');
    expect(lastOpen()).toMatchObject({ leverage: '5', marginMode: 'isolated' });
  });

  // Catches: the leverage of a position that was changed in its own review, and is forgotten once the position is closed.
  test('a change that went through is kept for that market, also when it was asked for elsewhere', async () => {
    const render = await showTicket([held()]);
    await render({ accepted: { do: 'leverage', market: market.id, leverage: '10', marginMode: 'cross' } });
    await render({ accepted: { do: 'leverage', market: 'Y-PERP', leverage: '2', marginMode: 'isolated' } });
    await showTicket();
    expect(face().textContent).toBe('Cross · 10×');
    rules = { id: 'Y-PERP', base: 'Y' };
    await showTicket();
    expect(face().textContent).toBe('Isolated · 2×');
  });

  // Catches: a fixed last chip missing the market's maximum, or a press applying it before review. Typing a number misses both.
  test('the last quick choice puts the market maximum in the draft and waits for review', async () => {
    rules = { id: 'BTC-PERP', base: 'BTC' };
    set = live({ leverage: '1', marginMode: 'cross' });
    await showTicket();
    await open();
    expect(panel().querySelector('[role="status"]')!.textContent).toBe('Active on BTC');
    expect(quick()).toEqual(['1×', '2×', '5×', '10×', '40×']);
    await pick('40×');
    expect(lastOpen()).toMatchObject({ market: 'BTC-PERP', leverage: '40' });
    expect(review).not.toHaveBeenCalled();
    expect(sendToExchange).not.toHaveBeenCalled();
    await pick('Apply now');
    expect(review.mock.calls).toEqual([[{ do: 'leverage', market: 'BTC-PERP', leverage: '40', marginMode: 'cross' }]]);
    expect(sendToExchange).not.toHaveBeenCalled();
  });

  // Catches: 400 typed for 40 that reaches the order, or a chip above what the market takes.
  test('takes whole numbers up to what the market allows, and offers nothing above it', async () => {
    rules = { maxLeverage: 3 };
    await showTicket();
    await open();
    expect(quick()).toEqual(['1×', '2×', '3×']);
    rules = { maxLeverage: 10 };
    await showTicket();
    await open();
    expect(quick()).toEqual(['1×', '2×', '5×', '10×']);
    expect(panel().textContent).toContain('max 10×');
    await type('3');
    await leave();
    for (const wrong of ['11', '2.5', '0', '']) {
      await type(wrong);
      expect(lastOpen()).toMatchObject({ leverage: '3' });
      expect(inPanel('Apply now').disabled).toBe(true);
      expect(panel().textContent).toContain('Whole number, 1 to 10');
      await leave();
      expect(panel().querySelector('input')!.value).toBe('3');
    }
  });

  // Catches: 40× left standing after 400 was typed in a market that takes 40.
  test('a number that is typed key by key reaches the order only when the field is left, and a wrong one never does', async () => {
    await showTicket();
    await open();
    await type('3');
    await leave();
    for (const so of ['4', '40', '400']) {
      await type(so);
      expect(face().textContent).toBe('Leverage 3×');
      expect(lastOpen()).toMatchObject({ leverage: '3' });
    }
    expect(panel().textContent).toContain('Whole number, 1 to 40');
    await enter();
    expect(closed).not.toHaveBeenCalled();
    await leave();
    expect(face().textContent).toBe('Leverage 3×');
    await type('40');
    await enter();
    expect(closed).toHaveBeenCalled();
    expect(face().textContent).toBe('Leverage 40×');
    expect(lastOpen()).toMatchObject({ leverage: '40' });
  });
  test('Enter in the field of an open position asks for a review of a change, and closes the panel without one', async () => {
    await showTicket([held()]);
    await open();
    await act(async () => panel().querySelector('input')!.focus());
    await enter();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(review).not.toHaveBeenCalled();
    await type('8');
    await enter();
    expect(review.mock.calls).toEqual([[{ do: 'leverage', market: market.id, leverage: '8', marginMode: 'cross' }]]);
  });

  // Catches: a position's leverage changing with a press that was only a look, or an order that is refused because of it.
  test('with an open position the order keeps its leverage, and a change gets a review of its own', async () => {
    await showTicket([held()]);
    expect(face().textContent).toBe('Cross · 5×');
    await open();
    expect(inPanel('Isolated').disabled).toBe(true);
    expect(panel().textContent).toContain('Close position to switch mode');
    expect(inPanel('Review leverage').disabled).toBe(true);
    await pick('10×');
    expect(face().textContent).toBe('Cross · 5×');
    expect(lastOpen()).toMatchObject({ leverage: '5', marginMode: 'cross' });
    await pick('Review leverage');
    expect(review.mock.calls).toEqual([[{ do: 'leverage', market: market.id, leverage: '10', marginMode: 'cross' }]]);
  });

  test('a market with only its own margin says so, and one whose rules aren’t read offers nothing', async () => {
    rules = { isolatedOnly: true };
    await showTicket();
    expect(face().textContent).toBe('Isolated · 1×');
    await open();
    expect(inPanel('Cross').disabled).toBe(true);
    expect(panel().textContent).toContain('X takes isolated margin only');
    rules = { unread: ['maxLeverage'], maxLeverage: null as never };
    await showTicket();
    expect(face().textContent).toBe('Leverage Unknown');
    expect(face().disabled).toBe(true);
  });
});

const priceField = (name: 'Stop loss price' | 'Take profit price') =>
  document.querySelector<HTMLInputElement>(`[data-label="${name}"] input`)!;
const distances = () => [...document.querySelectorAll('.exitChips button')].map((one) => one.textContent);
const tick = (words: string) => [...document.querySelectorAll('label')].find((one) => one.textContent === words)?.querySelector('input');

// Catches: a distance on the wrong side of the price, so that a stop closes the trade at once, and chips that stay in the way (#5686).
test.each([
  [
    'Buy / Long',
    {
      stopLabel: 'Stop loss price' as const,
      stop: ['−1%', '−2%', '−3%', '−5%'],
      target: ['+1%', '+2%', '+3%', '+5%'],
      at: { stop: '97', target: '103' },
    },
  ],
  [
    'Sell / Short',
    {
      stopLabel: 'Stop loss price' as const,
      stop: ['+1%', '+2%', '+3%', '+5%'],
      target: ['−1%', '−2%', '−3%', '−5%'],
      at: { stop: '103', target: '97' },
    },
  ],
] as const)('%s: the distances stand under a stop or a target only while it has the focus', async (side, want) => {
  await showTicket();
  await press(side);
  expect(distances()).toEqual([]);
  // One press: the target is on, and its distances are there to be pressed.
  await press('+ Take profit');
  await nextFrame();
  expect(document.activeElement).toBe(priceField('Take profit price'));
  expect(distances()).toEqual(want.target);
  await act(async () => priceField(want.stopLabel).focus());
  expect(distances()).toEqual(want.stop);
  await press(want.stop[2]);
  expect(priceField(want.stopLabel).value).toBe(want.at.stop);
  expect(document.activeElement).toBe(priceField(want.stopLabel));
  await act(async () => priceField('Take profit price').focus());
  expect(distances()).toEqual(want.target);
  const chip = document.querySelector('.exitChips button')!;
  // The browser moves the focus on the way down, unless the chip says no.
  expect(chip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
  await press(want.target[2]);
  expect(priceField('Take profit price').value).toBe(want.at.target);
  await act(async () => box().focus());
  expect(distances()).toEqual([]);
  await send();
  expect(review.mock.lastCall?.[0]).toMatchObject({ stop: want.at.stop, target: want.at.target });
  // Taking the target off leads nowhere.
  await press('− Take profit');
  await nextFrame();
  expect(document.activeElement).toBe(box());
  expect(distances()).toEqual([]);
});

// Catches: distances of the stop that lie over the target, so that a press on the target moves the stop.
test('the distances of the stop stand under both fields, and say whose they are', async () => {
  await showTicket();
  await press('+ Take profit');
  await nextFrame();
  const chips = () => document.querySelector('.exitChips')!;
  expect(chips().querySelector('small')!.textContent).toBe('Take profit');
  await act(async () => priceField('Stop loss price').focus());
  expect(chips().querySelector('small')!.textContent).toBe('Stop loss');
  expect(distances()).toEqual(['−1%', '−2%', '−3%', '−5%']);
  expect(priceField('Take profit price').compareDocumentPosition(chips()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(chips().previousElementSibling).toBe(priceField('Take profit price').closest('.exitFields > div'));
  const stood = priceField('Stop loss price').value;
  await pointer('pointerdown', priceField('Take profit price'));
  await act(async () => priceField('Take profit price').focus());
  await pointer('pointerup', priceField('Take profit price'));
  await act(async () => priceField('Take profit price').click());
  expect(document.activeElement).toBe(priceField('Take profit price'));
  expect(chips().querySelector('small')!.textContent).toBe('Take profit');
  expect(priceField('Stop loss price').value).toBe(stood);
  // With the target gone they stand under the stop, and none are left of a field that went.
  await press('− Take profit');
  expect(distances()).toEqual([]);
  await act(async () => priceField('Stop loss price').focus());
  expect(chips().previousElementSibling).toBe(priceField('Stop loss price').closest('.exitFields > div'));
});

// Catches: + Target in one ticket that puts the cursor in another, where the next key changes an order nobody looks at.
test('+ Take profit goes to the target of its own ticket', async () => {
  copies = 2;
  await showTicket();
  const tickets = [...document.querySelectorAll('.ticket')],
    target = (i: number) => tickets[i]!.querySelector<HTMLInputElement>('[data-label="Take profit price"] input')!,
    add = (i: number) =>
      act(async () => [...tickets[i]!.querySelectorAll('button')].find((one) => one.textContent === '+ Take profit')!.click());
  await add(0);
  await nextFrame();
  expect(document.activeElement).toBe(target(0));
  const first = target(0).value;
  await add(1);
  await nextFrame();
  expect(document.activeElement).toBe(target(1));
  expect([target(1).selectionStart, target(1).selectionEnd]).toEqual([0, target(1).value.length]);
  await typeIntoFocus('150');
  expect(target(1).value).toBe('150');
  expect(target(0).value).toBe(first);
});

// Catches: typing a ladder size into a different order. A single ticket can't expose a page-wide field lookup.
test('+ Ladder selects Size in its own ticket and − Ladder leaves focus alone', async () => {
  copies = 2;
  await showTicket();
  const second = document.querySelectorAll('.ticket')[1]!,
    button = (words: string) => [...second.querySelectorAll('button')].find((one) => one.textContent === words)!,
    firstSize = box().value;
  await act(async () => button('limit').click());
  await act(async () => button('+ Ladder').click());
  await nextFrame();
  const size = second.querySelector<HTMLInputElement>('[data-label="Size"] input')!;
  expect(document.activeElement).toBe(size);
  expect(size.value).not.toBe('');
  expect([size.selectionStart, size.selectionEnd]).toEqual([0, size.value.length]);
  await typeIntoFocus('150');
  expect(size.value).toBe('150');
  expect(box().value).toBe(firstSize);
  const remove = button('− Ladder');
  await act(async () => remove.focus());
  await act(async () => remove.click());
  await nextFrame();
  expect(button('+ Ladder')).toBe(remove);
  expect(document.activeElement).toBe(remove);
});

// Catches: distances counted from the market where the order opens at another price.
test('the distances count from the limit, and from the trigger where there is one', async () => {
  await showTicket();
  await press('limit');
  await act(async () => document.querySelector<HTMLInputElement>('[data-label="Limit price"] input')!.focus());
  await typeIntoFocus('80');
  await act(async () => priceField('Stop loss price').focus());
  await press('−5%');
  expect(priceField('Stop loss price').value).toBe('76');
  await press('stop entry');
  // It starts a little past the price of now. One that was emptied is no price to count from.
  const trigger = document.querySelector<HTMLInputElement>('[data-label="Trigger price"] input')!;
  expect(trigger.value).toBe('101');
  await act(async () => trigger.focus());
  await typeIntoFocus('');
  await act(async () => priceField('Stop loss price').focus());
  expect(distances()).toEqual([]);
  await act(async () => trigger.focus());
  await typeIntoFocus('200');
  await act(async () => priceField('Stop loss price').focus());
  await press('−5%');
  expect(priceField('Stop loss price').value).toBe('190');
});

// Catches: a limit past the open trade's stop loss that kept it as its own, so that it couldn't be reviewed though nobody had typed a stop loss.
test('a limit past the stop loss of the open trade gets one of its own, and a typed one stays', async () => {
  await showTicket([
    partial<Position>({
      market: market.id,
      side: 'long',
      size: '1',
      entry: '102',
      mark: '100',
      stop: { orderId: 'stop', trigger: '90', result: '-12', open: '-12', ahead: '-10' },
      target: null,
      guardsRead: 'known',
    }),
  ]);
  const limitTo = async (price: string) => {
    await act(async () => document.querySelector<HTMLInputElement>('[data-label="Limit price"] input')!.focus());
    await typeIntoFocus(price);
  };
  await press('limit');
  await limitTo('95');
  expect(priceField('Stop loss price').value).toBe('90');
  await limitTo('80');
  expect(Number(priceField('Stop loss price').value)).toBeLessThan(80);
  await act(async () => priceField('Stop loss price').focus());
  await typeIntoFocus('70');
  await limitTo('85');
  expect(priceField('Stop loss price').value).toBe('70');
});

// Catches: a limit past the price whose suggested stop loss lies past the price too, so that it couldn't be reviewed though nobody had typed one.
test('a limit that would trade at once gets its stop loss and its distances from the price now', async () => {
  await showTicket();
  const limitTo = async (price: string) => {
    await act(async () => document.querySelector<HTMLInputElement>('[data-label="Limit price"] input')!.focus());
    await typeIntoFocus(price);
  };
  await press('limit');
  await limitTo('90');
  expect(priceField('Stop loss price').value).toBe('88.2');
  await limitTo('110');
  expect(priceField('Stop loss price').value).toBe('98');
  await act(async () => priceField('Stop loss price').focus());
  await press('−5%');
  expect(priceField('Stop loss price').value).toBe('95');
});

// Catches: picking a new price silently removing the trader's maker-only constraint.
test('changing a limit from the book keeps Post only through review until explicitly cleared', async () => {
  const render = await showTicket();
  await press('limit');
  await act(async () => tick('Post only')!.click());
  for (const price of ['99.95', '99.9', '99.95']) {
    await render({ limit: { market: market.id, price } });
    expect(tick('Post only')!.checked).toBe(true);
    expect(review).not.toHaveBeenCalled();
  }
  await send();
  expect(review).toHaveBeenCalledTimes(1);
  expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', lasts: 'maker only' });
  await act(async () => tick('Post only')!.click());
  await render({ limit: { market: market.id, price: '99.9' } });
  await send();
  expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', lasts: 'rests' });
  expect(sendToExchange).not.toHaveBeenCalled();
});

// Catches: an order that was meant to wait and takes the market's price (#5686).
test('Post only stands beside Stop and Take profit on a limit order, and is what goes out', async () => {
  await showTicket();
  expect(tick('Post only')).toBeUndefined();
  await press('limit');
  const post = tick('Post only')!;
  expect(post.closest('.toggles')).toBe(tick('Stop loss')!.closest('.toggles'));
  expect(post.checked).toBe(false);
  await send();
  expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', lasts: 'rests' });
  await act(async () => post.click());
  expect(tick('Post only')!.checked).toBe(true);
  await send();
  expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', lasts: 'maker only' });
  await press('stop entry');
  expect(tick('Post only')).toBeUndefined();
});

// Catches: a close with Post only that goes out without it, or one at the market that still carries it.
test('Post only goes with Reduce only, and stands with a price alone', async () => {
  await showTicket([partial<Position>({ market: market.id, side: 'long', size: '1', guardsRead: 'known', entry: '100', mark: '100' })]);
  await press('limit');
  await act(async () => tick('Post only')!.click());
  await act(async () => tick('Reduce only')!.click());
  expect(tick('Post only')!.checked).toBe(true);
  await send();
  expect(review.mock.lastCall?.[0]).toMatchObject({ do: 'close', kind: 'limit', lasts: 'maker only' });
  await act(async () => tick('Post only')!.click());
  await send();
  expect(review.mock.lastCall?.[0]).not.toHaveProperty('lasts');
  await press('market');
  expect(tick('Post only')).toBeUndefined();
});

// Catches: Enter on the checkbox missing Review or opening it twice. Submitting the form directly skips the key handler.
test('Enter on Post only opens one review with the maker-only order', async () => {
  await showTicket();
  await press('limit');
  const post = tick('Post only')!,
    keyDown = (key: string, repeat = false) => new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
  await act(async () => post.focus());
  expect(post.dispatchEvent(keyDown(' '))).toBe(true);
  await act(async () => post.click());
  expect(post.checked).toBe(true);
  expect(review).not.toHaveBeenCalled();
  act(() => {
    expect(post.dispatchEvent(keyDown('Enter'))).toBe(false);
    post.dispatchEvent(keyDown('Enter', true));
  });
  expect(review).toHaveBeenCalledTimes(1);
  expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', lasts: 'maker only' });
  expect(sendToExchange).not.toHaveBeenCalled();
});

// Catches: two controls that say the same, or a way to fill that can no longer be reached.
test.each([
  ['nothing but resting', false],
  ['a fill at once too', true],
] as const)('where the exchange takes %s, the list of ways to fill is there: %s', async (_, once) => {
  refuses = (draft) => draft.do === 'open' && !!draft.lasts && draft.lasts !== 'rests' && draft.lasts !== 'maker only' && !once;
  await showTicket();
  await press('limit');
  expect(tick('Post only')).toBeTruthy();
  expect([...document.querySelectorAll('.expires small')].map((one) => one.textContent)).toEqual(once ? ['Fill'] : []);
});

// Catches: a unit that needs a second press, or a risk without a stop to count it by (#5686).
test('one press changes the unit: down, over to Risk, up', async () => {
  await showTicket();
  await act(async () => tick('Stop loss')!.click());
  expect(tick('Stop loss')!.checked).toBe(false);
  expect(units()).toEqual([]);
  await slideTo('Risk');
  expect(units()).toEqual([]);
  expect(sizeIn().textContent).toBe('Risk');
  expect(tick('Stop loss')!.checked).toBe(true);
  expect(document.activeElement).toBe(document.querySelector('[data-label="Risk $"] input'));
  expect(box().value).toBe('');
});

test('a click leaves the units open for a second click, and a press elsewhere puts them away', async () => {
  await showTicket();
  await pointer('pointerdown', sizeIn());
  await pointer('pointerup', sizeIn());
  expect(units().map((one) => one.textContent)).toEqual(['USDC', 'X', '% max', 'Risk']);
  expect(sizeIn().getAttribute('aria-expanded')).toBe('true');
  await pointer('pointerdown', document.body);
  expect(units()).toEqual([]);
  await pointer('pointerdown', sizeIn());
  await pointer('pointerup', sizeIn());
  await pointer('pointerdown', unitNamed('X'));
  await pointer('pointerup', unitNamed('X'));
  // Catches: a list that goes before the click, which then lands on Max under it. It answers the click itself.
  expect(units()).toHaveLength(4);
  expect(sizeIn().textContent).toBe('USDC');
  await act(async () => unitNamed('X').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })));
  expect(sizeIn().textContent).toBe('X');
  expect(sizeIn().getAttribute('aria-expanded')).toBe('false');
});

// Catches: a right click that changes the unit and empties the amount.
test('only the main button opens the units or chooses one', async () => {
  await showTicket();
  await act(async () => box().focus());
  await typeIntoFocus('321');
  await pointer('pointerdown', sizeIn(), 2);
  await pointer('pointerup', sizeIn(), 2);
  expect(units()).toEqual([]);
  await pointer('pointerdown', sizeIn());
  await pointer('pointerup', unitNamed('X'), 2);
  await pointer('pointerup', sizeIn());
  await pointer('pointerdown', unitNamed('X'), 2);
  await pointer('pointerup', unitNamed('X'), 2);
  expect(units()).toHaveLength(4);
  expect(sizeIn().textContent).toBe('USDC');
  expect(box().value).toBe('321');
});

test('letting go beside the units, or on the one that stands, keeps the amount', async () => {
  await showTicket();
  await act(async () => box().focus());
  await typeIntoFocus('321');
  await pointer('pointerdown', sizeIn());
  await pointer('pointerup', document.body);
  expect(units()).toEqual([]);
  await slideTo('USDC');
  expect(box().value).toBe('321');
  expect(document.activeElement).toBe(box());
});

// Catches: the units out of reach without a pointer, and Enter on one of them opening the review too.
test('the arrows and Enter change the unit, and Escape leaves it', async () => {
  await showTicket();
  const heard = vi.fn();
  window.addEventListener('keydown', heard);
  const key = (name: string) =>
    act(async () => {
      const sent = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
      expect(document.activeElement!.dispatchEvent(sent)).toBe(false);
    });
  const lit = () => document.getElementById(sizeIn().getAttribute('aria-activedescendant')!)?.textContent;
  await act(async () => sizeIn().focus());
  await key('ArrowDown');
  expect(lit()).toBe('USDC');
  await key('ArrowUp');
  expect(lit()).toBe('USDC');
  await key('Escape');
  expect(units()).toEqual([]);
  expect(sizeIn().textContent).toBe('USDC');
  await key(' ');
  for (let i = 0; i < 4; i++) await key('ArrowDown');
  expect(lit()).toBe('Risk');
  await key('Enter');
  expect(sizeIn().textContent).toBe('Risk');
  expect(document.activeElement).toBe(document.querySelector('[data-label="Risk $"] input'));
  expect(review).not.toHaveBeenCalled();
  expect(heard).not.toHaveBeenCalled();
  window.removeEventListener('keydown', heard);
});

// Catches: an order half typed on the desk was gone after a look at Home.
test('what was typed is still there after the desk was away', async () => {
  const render = await showTicket();
  const desk = (mode: 'visible' | 'hidden') =>
    render(
      {},
      <Activity mode={mode}>
        <Ticket m={market} />
      </Activity>,
    );
  await desk('visible');
  await act(async () => box().focus());
  await typeIntoFocus('37');
  await press('Sell / Short');
  await desk('hidden');
  await desk('visible');
  expect(box().value).toBe('37');
  expect(document.querySelector('.orderAction button[type=submit]')!.textContent).toMatch(/short/i);
});

// Catches: money left trading and the size to begin with stays what it was, one that the free money can't carry, one that takes the place of what
// somebody typed, one that is forgotten while the money is away, or one that comes again and again after three larger orders.
test('while money is away from trading the size begins with the usual one made smaller, and three larger ones end it', async () => {
  localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
  const at = Date.now();
  const ordered = [1000, 900, 5000].map((worth, i) =>
    partial<OrderRecord>({ did: 'opened', from: at - 3_600_000 * (i + 1), size: String(worth), price: '1' }),
  );
  const took = (amount: string) =>
    partial<Move>({
      asset: 'USDC',
      amount,
      arrives: amount,
      state: 'arrived',
      from: { where: 'trading' },
      to: { where: 'wallet' },
      startedAt: at - 60_000,
      endedAt: at,
    });
  let usual: Known<UsualKept | null> = { is: 'known', value: null, at };
  const heard = new Set<() => void>();
  const usualSize: NonNullable<Plug['usualSize']> = {
    read: () => usual,
    watch(run) {
      heard.add(run);
      return () => void heard.delete(run);
    },
    set(value) {
      usual = { is: 'known', value, at };
      for (const run of heard) run();
    },
  };
  const shown = () => document.querySelector('.orderForm .smallerLine')?.textContent;
  const smaller = () => document.querySelector<HTMLButtonElement>('.orderForm .smallerLine button')!;
  const chosen = () => smaller().getAttribute('aria-pressed');
  const anew = async (some: Partial<Plug> = {}) => {
    await act(async () => root.unmount());
    root = createRoot(document.getElementById('root')!);
    left = { ...left, ...some };
    return showTicket();
  };
  const suggested = () => asked.findLast((draft) => draft.do === 'open' && draft.stop !== 'none');
  try {
    // $1,234.79 is there and $411.60 left: three quarters stayed.
    const money = partial<NonNullable<Plug['money']>>({ crossed: live([took('411.6')]) });
    left = { records: live(ordered), money, usualSize };
    await showTicket();
    expect(box().value).toBe('749');
    expect(shown()).toBe('You took out $411.60.Your usual $1,000 is now$749');
    expect(chosen()).toBe('true');
    expect(suggested()).toMatchObject({ size: { in: 'quote', amount: '749' } });
    act(() => box().focus());
    await typeIntoFocus('1000');
    expect(box().value).toBe('1000');
    expect(chosen()).toBe('false');
    await act(async () => smaller().click());
    expect(suggested()).toMatchObject({ size: { in: 'quote', amount: '749' } });
    expect(chosen()).toBe('true');
    // While the lists are read, nothing stands there that would change by itself a moment later. If it takes long, it begins as for everybody.
    const newer = ordered.map((one) => ({ ...one, from: at }));
    let moves: Known<readonly Move[]> = { is: 'loading' };
    const told = new Set<() => void>();
    const slow: Live<readonly Move[]> = { read: () => moves, watch: (run) => (told.add(run), () => void told.delete(run)) };
    vi.useFakeTimers();
    for (const late of [false, true]) {
      moves = { is: 'loading' };
      await anew({ records: live(newer), money: { ...money, crossed: slow } });
      expect(box().value).toBe('');
      expect(shown()).toBe('');
      if (late) await act(async () => vi.advanceTimersByTime(2_000));
      expect(box().value).toBe(late ? '100' : '');
      moves = money.crossed!.read();
      await act(async () => told.forEach((run) => run()));
      expect(box().value).toBe(late ? '100' : '749');
      // its two rows stand there from the start
      expect(shown()).toBe(late ? '' : 'You took out $411.60.Your usual $1,000 is now$749');
    }
    vi.useRealTimers();
    // A week on the exchange lists none of the orders from before the money left.
    left = { ...left, records: live(newer) };
    let sent = 0;
    for (const typed of ['749', '1000', '1000', '1000']) {
      const render = await anew({ money });
      expect(box().value).toBe('749');
      act(() => box().focus());
      await typeIntoFocus(typed);
      await send();
      await render({ accepted: review.mock.lastCall![0] as Draft });
      // The field stays empty after an order. The line offers it again, until the third larger one.
      expect(box().value).toBe('');
      if (++sent < 4) expect(chosen()).toBe('false');
      else expect(shown()).toBeUndefined();
    }
    await anew();
    expect(box().value).toBe('100');
    expect(shown()).toBeUndefined();
    // Their usual $60,000 needs more than is free at this leverage: then it begins as it does for everybody, with the line under it.
    usualSize.set(null);
    await anew({ records: live(ordered.map((one) => ({ ...one, size: '60000' }))) });
    expect(box().value).toBe('100');
    expect(shown()).toMatch(/Your usual \$60,000 is now\$44,999$/);
    expect(chosen()).toBe('false');
    expect(usual.value?.usual).toBe('60000');
  } finally {
    vi.useRealTimers();
    left = {};
    localStorage.removeItem(ONE_LINE_STORAGE_KEY);
  }
});

// Catches: money leaves trading while the desk is hidden, and the ticket decides on what it knew before that it begins without the smaller size (#19907).
test('money that leaves trading while the desk is hidden makes the size smaller on the first return', async () => {
  localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
  const at = Date.now();
  const orders = [1000, 900, 5000].map((worth, i) =>
    partial<OrderRecord>({ did: 'opened', from: at - 3_600_000 * (i + 1), size: String(worth), price: '1' }),
  );
  const told = <T,>(first: T) => {
    let now = live(first).read();
    const heard = new Set<() => void>();
    return {
      read: () => now,
      watch: (run: () => void) => (heard.add(run), () => void heard.delete(run)),
      set(value: T) {
        now = { is: 'known', value, at };
        for (const run of heard) run();
      },
    };
  };
  const usualSize = told<UsualKept | null>(null);
  usualSize.set(null);
  const crossed = told<readonly Move[]>([]);
  const shown = () => document.querySelector('.orderForm .smallerLine')?.textContent;
  try {
    left = { records: live(orders), money: partial<NonNullable<Plug['money']>>({ crossed }), usualSize };
    const desk = <Ticket m={market} />;
    let turn: (mode: 'visible' | 'hidden') => void = () => {};
    // Only the hiding changes, as on the way Home and back: nothing else makes the ticket draw again.
    function Hides() {
      const [mode, to] = useState<'visible' | 'hidden'>('visible');
      turn = to;
      return <Activity mode={mode}>{desk}</Activity>;
    }
    const stand = (mode: 'visible' | 'hidden') => act(async () => turn(mode));
    await (
      await showTicket()
    )({}, <Hides />);
    expect(box().value).toBe('100');
    expect(shown()).toBeUndefined();
    await stand('hidden');
    // The money room keeps the size while the desk hears nothing.
    await act(async () => {
      crossed.set([
        partial<Move>({
          asset: 'USDC',
          amount: '411.6',
          arrives: '411.6',
          state: 'arrived',
          from: { where: 'trading' },
          to: { where: 'wallet' },
          startedAt: at - 60_000,
          endedAt: at,
        }),
      ]);
      usualSize.set({ asset: 'USDC', since: at - 3 * 3_600_000, usual: '1000', larger: 0 });
    });
    await stand('visible');
    expect(shown()).toBe('You took out $411.60.Your usual $1,000 is now$749');
    expect(box().value).toBe('749');
  } finally {
    left = {};
    localStorage.removeItem(ONE_LINE_STORAGE_KEY);
  }
});

// Catches: a frozen account that is offered "Allow trading" and hears only after the press why nothing can be sent (#20077), or that can't close any more.
test('a frozen account hears why nothing can be sent before any press, and still closes at the market, which the wallet signs', async () => {
  const start = vi.fn(async () => {}),
    action = () => document.querySelector<HTMLButtonElement>('.orderAction .cta')!,
    line = () => document.querySelector('.orderAction small')!.textContent,
    only = () =>
      act(async () =>
        [...document.querySelectorAll('label')]
          .find((one) => one.textContent === 'Reduce only')!
          .querySelector('input')!
          .click(),
      ),
    position = partial<Position>({ market: market.id, side: 'long', size: '1', guardsRead: 'known', entry: '100', mark: '100' });
  left = { person: partial<NonNullable<Plug['person']>>({ standing: live(partial<Standing>({ is: 'frozen' })) }) };
  vi.useFakeTimers();
  try {
    await showTicket([position], [], { words: 'Allow trading', allows: true, start });
    // It is asked for at the first free moment.
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(line()).toContain('Your account is frozen');
    expect(line()).toContain('no new order can be sent');
    expect(action().textContent).toContain('Review');
    expect(action().disabled).toBe(true);
    await only();
    // Letting this browser trade is refused too while it is frozen, so a close isn't led there: the wallet signs it.
    expect(line()).not.toMatch(/frozen|Allow/);
    expect(action().textContent).not.toContain('Allow');
    expect(action().disabled).toBe(false);
    await press('limit');
    expect(line()).toContain('a trade closes only at the market');
    expect(action().disabled).toBe(true);
    await press('market');
    expect(action().disabled).toBe(false);
    await showTicket([position]);
    expect(line()).not.toContain('frozen');
    expect(action().disabled).toBe(false);
    // Nor does it wait for our fee, or for an answer about what this browser may do. Only the wallet itself has to be there.
    const person = left.person,
      who = async (blocked: string, more: Partial<Who> = {}) => {
        left = { person, who: live<Who>({ as: 'person', name: 'TEST', blocked, ...more }) };
        await showTicket([position]);
        await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
        return [action().disabled, line()];
      };
    for (const [blocked, more] of [
      ['Still checking that you can trade.', {}],
      ['Agree to the fee', { next: { words: 'Agree to the fee', start } }],
    ] as const) {
      const [disabled, says] = await who(blocked, more);
      expect(disabled).toBe(false);
      expect(says).not.toContain(blocked);
      expect(action().textContent).toContain('Review');
    }
    expect(await who('Still looking for your wallet.', { noWalletYet: true })).toEqual([true, 'Still looking for your wallet.']);
    await who('Your wallet is not open in this tab yet.', { next: { words: 'Open your wallet', wallet: true, start } });
    expect(action().textContent).toContain('Open your wallet');
    // Before it is open no trade is known, and the desk has no other way to open it.
    await showTicket([]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(line()).toContain('no new order can be sent');
    expect(action().textContent).toContain('Open your wallet');
    expect(action().disabled).toBe(false);
    expect(start).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    left = {};
  }
});

// Catches: a distance sent as a price, a trail offered where the exchange can't hold one, and a trail left behind after its tick is gone.
describe('a stop that follows the price', () => {
  const tick = (name: string) => [...document.querySelectorAll('label')].find((one) => one.textContent === name)?.querySelector('input');
  const trails = (long = true) => {
    left = { trails: live(true), book: () => NOT_YET };
    return showTicket().then(() => (long ? undefined : press('Sell / Short')));
  };
  const size = async () => {
    act(() => box().focus());
    await typeIntoFocus('500');
  };
  const reviewed = () => review.mock.lastCall![0] as Draft;

  test('goes along with the order, by a percent or by an amount', async () => {
    await trails();
    await size();
    act(() => tick('Trailing')!.click());
    expect(document.querySelector<HTMLInputElement>('[data-label="Stop loss distance"] input')!.value).toBe('2');
    await send();
    expect(reviewed()).toMatchObject({ do: 'open', side: 'long', stop: '98', trail: { by: 'percent', away: '2' } });
    act(() => document.querySelector<HTMLInputElement>('[data-label="Stop loss distance"] input')!.focus());
    await typeIntoFocus('3.5');
    await send();
    expect(reviewed()).toMatchObject({ stop: '96.5', trail: { by: 'percent', away: '3.5' } });
  });
  test('stands above the price of a short, and is a price again once its tick is gone', async () => {
    await trails(false);
    await size();
    act(() => tick('Trailing')!.click());
    await send();
    expect(reviewed()).toMatchObject({ side: 'short', stop: '102', trail: { by: 'percent', away: '2' } });
    act(() => tick('Trailing')!.click());
    await send();
    expect(reviewed()).not.toHaveProperty('trail');
  });
  // Catches: more of a trade that trails starting with a price that stays behind.
  test('starts as the stop of the trade it adds to, until somebody writes a price', async () => {
    left = { trails: live(true), book: () => NOT_YET };
    const trail = { by: 'percent', away: '3' } as const;
    await showTicket([
      partial<Position>({
        market: market.id,
        side: 'long',
        size: '1',
        entry: '100',
        mark: '100',
        guardsRead: 'known',
        stop: partial<NonNullable<Position['stop']>>({ trigger: '97', trail }),
        guards: [partial<NonNullable<Position['guards']>[number]>({ kind: 'stop', covers: '1', trigger: '97', trail })],
      }),
    ]);
    await size();
    expect(tick('Trailing')!.checked).toBe(true);
    await send();
    expect(reviewed()).toMatchObject({ stop: '97', trail });
    act(() => tick('Trailing')!.click());
    await send();
    expect(reviewed()).not.toHaveProperty('trail');
  });
  test('is no choice where the exchange can’t hold one', async () => {
    await showTicket();
    expect(tick('Trailing')).toBeUndefined();
  });
});

// Catches: a second target that asks for all of the trade again, and several sent where the exchange takes one.
describe('several targets', () => {
  const press1 = (name: string) => act(() => [...document.querySelectorAll('button')].find((one) => one.textContent === name)!.click());
  const field = (label: string, at = 0) => document.querySelectorAll<HTMLInputElement>(`[data-label="${label}"] input`)[at]!;
  const write = async (input: HTMLInputElement, text: string) => {
    act(() => {
      input.focus();
      input.select();
    });
    await typeIntoFocus(text);
  };
  const reviewed = () => review.mock.lastCall![0] as Draft;

  test('share the trade alike, take another share, and are one again when the others go', async () => {
    await Promise.all([TargetRow.prefetch(), TargetsLeft.prefetch()]);
    left = { manyTargets: live(true), book: () => NOT_YET };
    await showTicket();
    act(() => box().focus());
    await typeIntoFocus('500');
    press1('+ Take profit');
    await write(field('Take profit price'), '104');
    press1('+ Add take profit');
    expect([field('Take profit 1').value, field('Take profit 2').value]).toEqual(['104', '108']);
    await send();
    expect(reviewed()).toMatchObject({
      target: '104',
      targets: [
        { at: '104', share: '0.5' },
        { at: '108', share: '0.5' },
      ],
    });
    press1('+ Add take profit');
    expect([0, 1, 2].map((i) => field('Closes', i).value)).toEqual(['34', '33', '33']);
    await write(field('Closes', 0), '20');
    expect(document.body.textContent).toContain('14% has no take profit');
    press1('+ Add take profit');
    // Somebody chose a share, so the new one takes what was left and moves nobody else's.
    expect([0, 1, 2, 3].map((i) => field('Closes', i).value)).toEqual(['20', '33', '33', '14']);
    press1('− Take profit');
    await send();
    expect(reviewed()).not.toHaveProperty('targets');
    expect(reviewed()).toMatchObject({ target: 'none' });
  });
  test('are no choice where the exchange takes one', async () => {
    await showTicket();
    press1('+ Take profit');
    expect([...document.querySelectorAll('button')].some((one) => one.textContent === '+ Add take profit')).toBe(false);
  });
});

// Catches: an entry that should wait at the exchange and is bought at once, one that waits on the wrong side after a turn, and a limit that isn't there.
test('a stop entry waits past the price of now, turns with the side, and can have a limit', async () => {
  // The exchange's rules can arrive after the ticket stands: then it is offered from there on.
  let offers = live(false).read();
  const heard = new Set<() => void>();
  left = { stopEntries: { read: () => offers, watch: (f) => (heard.add(f), () => heard.delete(f)) } };
  await showTicket();
  expect([...document.querySelectorAll('button')].some((one) => one.textContent === 'stop entry')).toBe(false);
  offers = live(true).read();
  await act(async () => heard.forEach((f) => f()));
  await press('stop entry');
  const trigger = () => document.querySelector<HTMLInputElement>('[data-label="Trigger price"] input')!;
  expect(trigger().value).toBe('101');
  expect(document.querySelector('.whenNote')!.textContent).toContain(
    'Buys once the mark price rises to the trigger. The exchange holds the order, also with this page closed.',
  );
  await act(async () => box().focus());
  await typeIntoFocus('1000');
  expect(asked.at(-1)).toMatchObject({ do: 'open', side: 'long', kind: 'market', when: '101' });
  await press('+ Limit');
  expect(asked.at(-1)).toMatchObject({ kind: 'limit', price: '101', when: '101' });
  await press('− Limit');
  await press('Sell / Short');
  expect(trigger().value).toBe('99');
  expect(asked.at(-1)).toMatchObject({ side: 'short', kind: 'market', when: '99' });
  // Back at the market nothing waits any more.
  await press('market');
  expect(trigger()).toBeNull();
  expect(asked.at(-1)).not.toHaveProperty('when');
});

// Catches: the code's own word for an order's kind on somebody else's account: "Target · Buy" under "Take profit 54.424" for the same order (#22933).
test('the look-only panel names each open order as the desk does', async () => {
  left = { mode: 'watching' };
  const order = (id: string, its: Partial<Order>) =>
    partial<Order>({
      id,
      market: market.id,
      side: 'buy',
      size: '2',
      filled: '0',
      price: null,
      trigger: '90',
      closesOnly: true,
      at: 0,
      ...its,
    });
  await showTicket(
    [],
    [
      order('1', { kind: 'target', role: 'target' }),
      order('2', { kind: 'stop', role: 'stop', side: 'sell' }),
      order('3', { kind: 'limit', role: 'entry', price: '90', trigger: null, closesOnly: false }),
      order('4', { kind: 'stop', role: 'entry', closesOnly: false }),
      // The exchange named a kind we don't know: nobody says that it protects.
      order('5', { kind: 'stop', role: 'entry' }),
    ],
  );
  const list = [...document.querySelectorAll('.publicPosition .levels')].find(
    (one) => one.querySelector('b')?.textContent === 'Open orders',
  )!;
  expect([...list.querySelectorAll('.pair > span:first-child')].map((one) => one.textContent)).toEqual([
    'Take profit · Buy',
    'Stop loss · Sell',
    'Limit · Buy',
    'Stop entry · Buy',
    'Stop · Buy',
  ]);
  expect(list.querySelector('.capitalize')).toBeNull();
});
