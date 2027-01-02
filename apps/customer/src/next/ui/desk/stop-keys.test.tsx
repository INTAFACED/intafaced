// @vitest-environment happy-dom
/** The stop of a trade, moved from the keyboard: from anywhere on the desk, with one review, and never sent twice. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../base/known';
import type { Account, Draft, Market, Outcome, Plug, Position, Reviewed, Who } from '../../plug';
import { Engine, Shell, type Popup } from './core';
import { Ledger } from './parts/Ledger';
import { MovingStop } from './parts/StopKeys';
import { Review } from './Review';
import { keysOf, defaults } from './shortcuts';
import { keeper } from '../../live/kept';
import { DeskKeys, KeyGuide, Keys } from './Workspace';

vi.mock('./after', () => ({
  AfterLine: () => null,
  HoldingCost: () => null,
  TradeReceipt: () => null,
  memory: () => ({ bare: { set() {} } }),
}));
vi.mock('./FirstTrade', () => ({ FirstSteps: Object.assign(() => null, { near() {} }) }));
vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T, is: 'known' | 'old' = 'known') => still<T>({ is, value, at: Date.now() });
const long: Position = {
  market: 'ETH-PERP',
  side: 'long',
  size: '1',
  entry: '2000',
  mark: '2100',
  value: '2100',
  profit: '100',
  share: '0.5',
  margin: '200',
  leverage: '10',
  marginMode: 'cross',
  liquidation: '1800',
  room: '0.14',
  breakEven: '2001.9',
  stop: { trigger: '1950', result: '-51.9' } as Position['stop'],
  target: null,
  guards: [{ orderId: 's', kind: 'stop', trigger: '1950', covers: '1', state: 'armed', rests: 'exchange' }],
  guardsRead: 'known',
  paid: null,
  openedAt: 1,
};
const short: Position = {
  ...long,
  side: 'short',
  mark: '1900',
  liquidation: '2200',
  breakEven: '1998.1',
  stop: { trigger: '2050', result: '-51.9' } as Position['stop'],
  guards: [{ ...long.guards![0]!, trigger: '2050' }],
};
const btc: Position = { ...long, market: 'BTC-PERP', guards: [], stop: null };
const markets = ['ETH', 'BTC', 'SOL'].map((base) =>
  partial<Market>({ id: base + '-PERP', base, kind: 'perp', open: true, priceStep: () => '0.1', sizeStep: '0.01' }),
);

const reviewed: Draft[] = [];
const sent: Draft[] = [];
const prepare = vi.fn(),
  tell = vi.fn(),
  popup = vi.fn(),
  go = vi.fn();
let answer: () => Promise<Outcome>;
let root: Root;

function Desk({ market, list = true }: { market: string; list?: boolean }) {
  const [open, show] = useState<Draft | null>(null);
  const review = (draft: Draft) => {
    reviewed.push(draft);
    show(draft);
  };
  return (
    <Shell.Provider value={{ market, review, prepare, tell, popup, go, connected: true } as never}>
      <MovingStop>
        <button type="button" data-somewhere />
        {list && <Ledger type="Positions" />}
        <DeskKeys />
      </MovingStop>
      {open && <Review draft={open} close={() => show(null)} accepted={() => {}} />}
    </Shell.Provider>
  );
}
const show = (
  rows: readonly Position[],
  { market = 'ETH-PERP', list = true, ...changes }: Partial<Plug> & { market?: string; list?: boolean } = {},
) => {
  const free = { equity: '1000', free: '900', marginUsed: '100' };
  const plug = partial<Plug>({
    mode: 'test',
    positions: live(rows),
    markets: live(markets),
    account: live(partial<Account>({ free: '900' })),
    who: live<Who>({ as: 'person', name: 'TEST', blocked: null }),
    orders: live([]),
    holds: live([]),
    quote: () => live({ mark: '2100' }) as never,
    preview: () => ({ problems: [], ifStop: '-1' }) as never,
    whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }) as never,
    review: async (draft) =>
      partial<Reviewed>({
        id: 'one',
        draft,
        words: 'TEST',
        until: Date.now() + 30_000,
        preview: {
          problems: [],
          size: null,
          price: null,
          worst: null,
          fee: null,
          liquidation: { before: null, after: null },
          before: free,
          after: free,
        } as never,
      }),
    send: async (one) => {
      sent.push(one.draft);
      return answer();
    },
    ...changes,
  });
  return act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Desk market={market} list={list} />
      </Engine.Provider>,
    ),
  );
};
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  localStorage.clear();
  reviewed.length = sent.length = 0;
  for (const one of [prepare, tell, popup, go]) one.mockClear();
  answer = async () => ({ result: 'accepted', filled: '0', price: null, orders: ['n'], protected: true });
  Element.prototype.getClientRects = () => [new DOMRect(0, 0, 40, 20)] as never;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});
/** As a keyboard does it: to whatever has the focus. */
const press = (key: string, more: KeyboardEventInit = {}) =>
  act(
    async () =>
      void (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }),
      ),
  );
const pass = async (ms: number) => {
  for (let gone = 0; gone < ms; gone += 50) await act(async () => vi.advanceTimersByTimeAsync(50));
};
const line = () => document.querySelector('.stopResult b')?.textContent ?? null;
const stop = (to: string, market = 'ETH-PERP'): Draft => ({ do: 'protect', market, stop: to, target: 'keep' });

// Catches: "15" typed on a chart becoming the size of an order, and "sol" a short; and a resting pointer choosing another market for a key.
test('a selected chart gives no letter and no digit to the order, and a key never means the chart under the pointer', async () => {
  localStorage.setItem('desk:test:TEST:keys', JSON.stringify({ 'Sell at limit': 'F8' }));
  await show([long, btc]);
  const frame = document.createElement('div');
  frame.className = 'summit';
  frame.innerHTML = '<div class="chart" data-market="BTC-PERP"><canvas tabindex="0"></canvas></div>';
  document.body.append(frame);
  const chart = frame.querySelector('.chart')!;
  // happy-dom has no pointer hit testing. Model a stationary mouse over the BTC chart.
  const find = document.querySelector.bind(document);
  const hover = vi
    .spyOn(document, 'querySelector')
    .mockImplementation((selector: string) => (selector === '.summit .chart:hover' ? chart : find(selector)));
  try {
    frame.querySelector('canvas')!.focus();
    // What is typed on a selected chart is an interval or a market. A key somebody gave another name than a letter or a digit still means its market.
    for (const key of ['s', 'o', 'l', '1', '5', 'f']) await press(key);
    await press('b', { shiftKey: true });
    await pass(700);
    expect(prepare).not.toHaveBeenCalled();
    expect(popup).not.toHaveBeenCalled();
    expect(reviewed).toEqual([]);
    await press('F8');
    expect(prepare.mock.calls).toEqual([[{ action: 'Sell at limit', market: 'BTC-PERP' }]]);
    document.querySelector<HTMLButtonElement>('[data-somewhere]')!.focus();
    await press('h', { shiftKey: true });
    expect(reviewed).toEqual([{ do: 'close', share: '0.5', kind: 'market', market: 'ETH-PERP' }]);
    expect(sent).toEqual([]);
  } finally {
    hover.mockRestore();
    frame.remove();
  }
});

// Catches: a key that cancels, moves or sends without a review, and one that opens somebody else's margin or a form nobody can use.
test('the keys for orders, margin and money open a review, a form or a word, and send nothing', async () => {
  const waiting = [{ id: 'o', market: 'BTC-PERP' }] as never,
    shift = { shiftKey: true };
  await show([{ ...long, marginMode: 'isolated' }, btc], { orders: live(waiting) });
  await press('x');
  expect(tell).toHaveBeenLastCalledWith('No open ETH orders.', true);
  expect(reviewed).toEqual([]);
  await press('m', shift);
  expect(popup).toHaveBeenLastCalledWith({ margin: expect.objectContaining({ market: 'ETH-PERP', marginMode: 'isolated' }) });
  await press('w');
  await press('w', shift);
  expect(go.mock.calls).toEqual([
    ['money', undefined, 'withdraw'],
    ['money', undefined, 'send'],
  ]);
  await press('l');
  await press('l', shift);
  expect(prepare.mock.calls).toEqual([[{ action: 'Leverage and margin', market: 'ETH-PERP' }], [{ action: 'Ladder', market: 'ETH-PERP' }]]);
  await press('x', shift);
  expect(reviewed).toEqual([{ do: 'cancel', orders: 'all' }]);
  expect(sent).toEqual([]);

  await act(async () => root.render(null));
  reviewed.length = 0;
  popup.mockClear();
  go.mockClear();
  // Nobody is signed in: there is no money to send. Cross margin has none of its own. Orders that aren't read yet are not "none".
  await show([long], { who: live<Who>({ as: 'visitor' } as never), orders: still({ is: 'loading' }) });
  await press('m', shift);
  await press('w');
  expect(popup).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
  await press('x');
  expect(reviewed).toEqual([{ do: 'cancel', orders: 'all', market: 'ETH-PERP' }]);
});

// Catches: the 2 of "add $2" becoming an order of 20% of the account, because there is no margin to change or its form isn't there yet.
test('a digit right after a key that asks for an amount never sizes an order', async () => {
  await show([long]);
  await press('m', { shiftKey: true });
  expect(tell).toHaveBeenCalledOnce();
  await press('2');
  expect(prepare).not.toHaveBeenCalled();
  await pass(1_600);
  await press('2');
  expect(prepare.mock.calls).toEqual([[{ action: 'Size 20%', market: 'ETH-PERP' }]]);
  await press('w');
  await press('b');
  await press('5');
  expect(prepare.mock.calls.slice(1)).toEqual([
    [{ action: 'Buy at market', market: 'ETH-PERP' }],
    [{ action: 'Size 50%', market: 'ETH-PERP' }],
  ]);
});

// Catches: a footer that names the desk's market while the key, or a press on it, reviews closing the focused chart's (#20420).
test('the footer names the market its key and a press on it would close', async () => {
  const frame = document.createElement('div');
  frame.className = 'summit';
  frame.innerHTML =
    '<div class="workArea"><div class="chart" data-market="BTC-PERP"><canvas tabindex="0"></canvas><button></button></div></div>';
  document.body.append(frame);
  const chart = frame.querySelector<HTMLElement>('.chart')!,
    canvas = frame.querySelector('canvas')!,
    somewhere = () => document.querySelector<HTMLButtonElement>('[data-somewhere]')!,
    foot = () => [...document.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Hold ')),
    says = () => foot()?.textContent ?? null,
    closing = (coin: string) => 'Hold F to review closing ' + coin,
    // A selected chart has the keyboard, so no key is promised there.
    byHand = (coin: string) => 'Hold to review closing ' + coin,
    focus = (on: HTMLElement) => act(async () => on.focus()),
    named = (market: string): Draft => ({ do: 'close', market, share: '1', kind: 'market', orders: 'cancel' }),
    fresh = async (rows: readonly Position[], market = 'ETH-PERP') => {
      reviewed.length = 0;
      await act(async () => root.render(null));
      await show(rows, { market, list: false });
    };
  const hold = async () => {
    await press('f');
    await pass(700);
  };
  try {
    await fresh([long, btc]);
    expect(says()).toBe(closing('ETH'));
    await focus(canvas);
    expect(says()).toBe(byHand('BTC'));
    await hold();
    expect(reviewed).toEqual([]);

    // A press by hand leaves the keyboard where it is, and one by a screen reader takes it along: both mean what stands there.
    await fresh([long, btc]);
    await focus(canvas);
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    await act(async () => {
      foot()!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      foot()!.dispatchEvent(down);
    });
    expect(down.defaultPrevented).toBe(true);
    await pass(700);
    expect(reviewed).toEqual([named('BTC-PERP')]);
    await fresh([long, btc]);
    await focus(canvas);
    await focus(foot()!);
    await act(async () => void chart.append(document.createElement('i')));
    expect(says()).toBe(byHand('BTC'));
    await act(async () => foot()!.click());
    expect(reviewed).toEqual([named('BTC-PERP')]);
    await fresh([long, btc]);
    await focus(canvas);
    await focus(foot()!);
    await hold();
    expect(reviewed).toEqual([named('BTC-PERP')]);

    // Outside a chart it is the desk's market again.
    await fresh([long, btc]);
    await focus(canvas);
    await focus(somewhere());
    expect(says()).toBe(closing('ETH'));
    await focus(canvas);
    await act(async () => canvas.blur());
    expect(says()).toBe(closing('ETH'));

    // Under a window, which takes the keyboard, it goes on naming what was asked for. Then it says again where the keyboard is.
    await focus(canvas);
    const desk = frame.querySelector('.workArea')!;
    await act(async () => desk.toggleAttribute('data-shut', true));
    await focus(somewhere());
    expect(says()).toBe(byHand('BTC'));
    await act(async () => desk.toggleAttribute('data-shut', false));
    expect(says()).toBe(closing('ETH'));

    // The chart takes another market, and then leaves the desk, while it has the keyboard.
    await focus(canvas);
    await act(async () => void (chart.dataset.market = 'SOL-PERP'));
    expect(says()).toBeNull();
    await act(async () => void (chart.dataset.market = 'BTC-PERP'));
    expect(says()).toBe(byHand('BTC'));
    await act(async () => frame.remove());
    expect(says()).toBe(closing('ETH'));
    document.body.append(frame);

    // Only the chart's market is open: there is something to close, and the desk's own market no longer hides it.
    await fresh([btc]);
    expect(says()).toBeNull();
    await focus(canvas);
    expect(says()).toBe(byHand('BTC'));
    expect(sent).toEqual([]);
  } finally {
    frame.remove();
  }
});

// Catches: the key reaching the ticket as an order, the wrong step or side, the target going along, and one yes that sends two changes.
test('M takes the stop of the market on screen, the arrows move it, and one Enter and one yes send it once', async () => {
  await show([btc, long]);
  await press('m');
  expect(line()).toBe('Stop 1,950.0');
  await press('ArrowUp');
  await press('ArrowUp', { shiftKey: true });
  await press('ArrowDown');
  expect(line()).toBe('Stop 1,951.0');
  expect(sent.length + reviewed.length).toBe(0);
  await press('Enter');
  expect(reviewed).toEqual([stop('1951')]);
  await pass(1_000);
  const yes = [...document.querySelectorAll('button')].find((b) => b.className.startsWith('primary'))!;
  await act(async () => {
    yes.click();
    yes.click();
  });
  await pass(500);
  expect(sent).toEqual([stop('1951')]);
  expect(prepare).not.toHaveBeenCalled();
});

// Catches: the entry without its fees, or one offered where it would close the trade at once.
test.each([
  ['long', long, '2001.9', '1990'],
  ['short', short, '1998.1', '2005'],
] as const)(
  'E puts the stop of a %s at its entry with fees, and says so where the price isn’t there yet',
  async (_, trade, even, early) => {
    await show([trade]);
    await press('e');
    await press('Enter');
    expect(reviewed).toEqual([stop(even)]);
    await act(async () => root.render(null));
    reviewed.length = 0;
    await show([{ ...trade, mark: early }]);
    await press('e');
    expect(line()).toBeNull();
    expect(tell).toHaveBeenLastCalledWith(expect.stringContaining('would fire at once'), true);
    await show([{ ...trade, breakEven: null }]);
    await press('e');
    expect(tell).toHaveBeenLastCalledWith(expect.stringContaining('isn’t read yet'), true);
    expect(reviewed).toEqual([]);
  },
);

// Catches: Escape that leaves a change behind, or leaves the row with the keyboard, so that the S after it moves a stop instead of selling.
test('Escape changes nothing and gives the keyboard back', async () => {
  await show([long]);
  const before = document.querySelector<HTMLElement>('[data-somewhere]')!;
  before.focus();
  await press('m');
  await press('ArrowUp');
  await press('Escape');
  expect(line()).toBeNull();
  expect(document.activeElement).toBe(before);
  await press('Enter');
  expect(reviewed.length + sent.length).toBe(0);
  await press('s');
  expect(prepare).toHaveBeenCalledWith({ action: 'Sell at market', market: 'ETH-PERP' });
  expect(line()).toBeNull();
});

// Catches: a stop moved on positions nobody could read, in a view of somebody else's account, with the keys off, or while a review is open.
test('it moves nothing it can’t stand for', async () => {
  await show([long], { positions: live([long], 'old') });
  await press('m');
  expect(line()).toBeNull();
  expect(tell).toHaveBeenLastCalledWith(expect.stringContaining('aren’t read'), true);
  await show([{ ...long, guardsRead: 'unknown' }]);
  await press('m');
  expect(line()).toBeNull();
  expect(tell).toHaveBeenLastCalledWith('Check ETH exits before moving the stop.', true);
  tell.mockClear();
  await show([long], { market: 'SOL-PERP' });
  await press('m');
  expect(tell).toHaveBeenLastCalledWith('No open SOL position.', true);
  await show([long], { mode: 'watching' });
  await press('m');
  expect(line()).toBeNull();
  expect(reviewed.length + sent.length + popup.mock.calls.length).toBe(0);
});

// Catches: a trade that was turned round or closed under the hand, whose old stop price would then go to the new one.
test('a trade that changed meanwhile drops the move', async () => {
  await show([long]);
  await press('m');
  expect(line()).not.toBeNull();
  await show([{ ...long, size: '0.5' }]);
  expect(line()).toBeNull();
  await press('Enter');
  expect(reviewed).toEqual([]);
});

// Catches: a key that does nothing on a desk without the list of positions.
test('without a list of positions the window for its exits opens, with the same price in it', async () => {
  await show([long], { list: false });
  await press('m');
  expect(popup).toHaveBeenLastCalledWith({ edit: long } satisfies Popup);
  await press('e');
  expect(popup).toHaveBeenLastCalledWith({ edit: long, stop: '2001.9' } satisfies Popup);
});

// Catches: the two keys missing from the desk's own list, and a new key taking over one that somebody chose for something else.
// Catches: three trades that run well and three reviews to bring every stop to its entry.
test('Shift+E and the head of Positions bring every stop to its entry in one review, and the button stands only where two can go', async () => {
  const bitcoin: Position = { ...long, market: 'BTC-PERP' },
    both = { do: 'protect all', stops: [long, bitcoin].map(({ market }) => ({ market, stop: 'entry' })) },
    button = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Stops to entry');
  await show([long, { ...bitcoin, mark: '1990' }]);
  expect(button()).toBeUndefined();
  await show([long, bitcoin]);
  await act(async () => button()!.click());
  expect(reviewed).toEqual([both]);
  expect(sent).toEqual([]);
  await show([]);
  await press('E', { shiftKey: true });
  expect(tell).toHaveBeenLastCalledWith('No open positions.', true);
});

test('the list of keys names them, and a key somebody chose before stays theirs', async () => {
  await show([long]);
  await act(async () =>
    root.render(
      <Engine.Provider value={partial<Plug>({ mode: 'test', who: live<Who>({ as: 'person', name: 'TEST', blocked: null }) })}>
        <Shell.Provider value={{ popup } as never}>
          <KeyGuide />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const words = document.body.textContent!;
  expect(words).toContain('Move stopM');
  expect(words).toContain('Stop to entry with feesE');
  const { 'Move stop': _m, 'Stop to entry with fees': _e, ...older } = defaults;
  expect(keysOf(older)).toEqual(defaults);
  expect(keysOf({ ...older, 'Buy at market': 'M' })).toEqual({ ...defaults, 'Buy at market': 'M', 'Move stop': '' });
  expect(new Set(Object.values(defaults)).size).toBe(Object.keys(defaults).length);
});

// Catches: the editor knew the new key but the open desk still listened to the old one (#20109).
test.each(['kept', 'local'])('changed, disabled and restored keys reach the mounted desk with %s settings', async (storage) => {
  const plug = partial<Plug>({
    mode: 'test',
    who: live<Who>({ as: 'person', name: 'TEST', blocked: null }),
    positions: live([long]),
    ...(storage === 'kept' ? { kept: keeper({ read: () => 'TEST', watch: () => () => {} }) } : {}),
  });
  const edit = (open: boolean) =>
    act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ popup, prepare, market: long.market } as never}>
            <MovingStop>
              <DeskKeys />
            </MovingStop>
            {open && <Keys />}
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
  const change = async (was: string, to: string) => {
    const button = [...document.querySelectorAll<HTMLButtonElement>('button.shortcut')].find((b) => b.textContent === was)!;
    await act(async () => {
      button.focus();
      button.click();
    });
    await press(to);
    expect(button.textContent).toBe(to.toUpperCase());
  };
  await edit(true);
  await change('M', 'g');
  await change('S', 'h');
  await edit(false);
  await press('m');
  await press('s');
  expect(popup).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  await press('g');
  await press('h');
  expect(popup).toHaveBeenLastCalledWith({ edit: long });
  expect(prepare).toHaveBeenLastCalledWith({ action: 'Sell at market', market: long.market });
  await edit(true);
  const toggle = () => act(async () => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  await toggle();
  await edit(false);
  await press('h');
  expect(prepare).toHaveBeenCalledTimes(1);
  await edit(true);
  await toggle();
  await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Restore defaults')!.click());
  await edit(false);
  await press('h');
  expect(prepare).toHaveBeenCalledTimes(1);
  await press('s');
  expect(prepare).toHaveBeenCalledTimes(2);
});
