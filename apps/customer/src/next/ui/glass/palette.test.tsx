// @vitest-environment happy-dom
/** The line at the top before what it finds is here: no letter is lost, nothing is pressed that nobody saw, and a file that doesn't come is told and asked for again. TEST figures. */
import { readFileSync } from 'node:fs';
import { Profiler, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Entry } from '../../base/desk-entry.ts';
import type { Danger, Exit, Known, Market, Order, Plug, Position } from '../../plug.ts';
import type { Money, MoneyPreview, Somebody } from '../../plug/money.ts';
import type { House } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** The file of what the line finds, as the network has it: it comes when `come` says so, or not at all. */
const file = vi.hoisted(() => ({ asked: 0, come: (): void => {}, lost: (): void => {}, way: Promise.resolve() }));
const hold = (): void => {
  file.way = new Promise<void>((come, lost) => Object.assign(file, { come, lost: () => lost(new Error('no line')) }));
};
vi.mock('../columns/later.tsx', async (original) => {
  const real = await original<typeof import('../columns/later.tsx')>();
  const later: typeof real.later = (load, shut) =>
    real.later(async () => {
      file.asked += 1;
      await file.way;
      return load();
    }, shut);
  return { ...real, later };
});

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const market = (base: string): Market =>
  partial<Market>({ id: `${base}-PERP`, base, name: null, kind: 'perp', group: 'crypto', priceStep: () => '0.1', sizeStep: '0.001' });

/** What the page's first picture held for the line. */
let asks: Entry | null = null;
let box: HTMLDivElement, root: Root, open: Mock<(p: Page) => void>, plug: Plug, draws: number;
let held: ReturnType<(typeof import('./palette.tsx'))['useCommand']>['c'];
let line: typeof import('./palette.tsx'), first: typeof import('../first/entry.ts');
const stands = async (): Promise<void> => {
  vi.useFakeTimers();
  vi.stubGlobal('reportError', vi.fn());
  // each test meets a page whose files haven't come yet
  vi.resetModules();
  hold();
  file.asked = 0;
  line = await import('./palette.tsx');
  first = await import('../first/entry.ts');
  const { HouseIs } = await import('../columns/kit.tsx');
  const { DeskEntry } = await import('../../base/desk-entry.ts');
  const { Line } = await import('../sheet/moment.ts');
  // so that only the network decides when it is here, and not this machine
  await import('./found.tsx');
  const empty = cell(known([]));
  open = vi.fn<(p: Page) => void>();
  plug = partial<Plug>({
    mode: 'test',
    markets: cell(known([market('BTC'), market('BTCX'), market('ETH')])),
    positions: empty,
    holdings: empty,
    holds: empty,
    dangers: empty,
    orders: empty,
    watchlist: { ...cell(known([])), set: () => {} },
    who: cell(known({ as: 'person' as const, name: null, blocked: null })),
    quotes: cell(known({})),
    quote: () => cell(),
    book: () => cell(known({ bids: [], asks: [] })),
    account: cell(),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
  });
  function Desktop() {
    const cmd = line.useCommand({ plug, go: open, room: () => {}, here: () => null });
    held = cmd.c;
    return <line.Palette plug={plug} go={open} cmd={cmd} home reviewing={false} />;
  }
  draws = 0;
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() =>
    root.render(
      <Profiler id="line" onRender={() => void (draws += 1)}>
        <HouseIs.Provider value={partial<House>({ plug, times: partial<NonNullable<House['times']>>({ line: new Line() }) })}>
          <DeskEntry.Provider value={asks}>
            <Desktop />
          </DeskEntry.Provider>
        </HouseIs.Provider>
      </Profiler>,
    ),
  );
};
beforeEach(stands);
const leaves = (): void => {
  act(() => root.unmount());
  box.remove();
  asks = null;
};
afterEach(() => {
  leaves();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const field = (): HTMLInputElement => box.querySelector<HTMLInputElement>('[role=combobox]')!;
const key = (name: string, more?: KeyboardEventInit): void =>
  act(
    () =>
      void (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }),
      ),
  );
/** One letter after the other, each behind what the field holds by then. */
const type = (letters: string): void => {
  for (const letter of letters)
    act(() => {
      const el = field();
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, el.value + letter);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
};
const passes = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const comes = async (): Promise<void> => {
  file.come();
  await passes(1);
};
const lines = (): string[] => [...box.querySelectorAll('[role=option] .name')].map((x) => x.textContent ?? '');

// Catches: a letter lost, turned around or typed into a field that was replaced while the file was on its way.
test('letters typed before the answers are here stay in the field, in their order, and are answered as soon as they come', async () => {
  const el = field();
  type('bt');
  expect(el.value).toBe('bt');
  expect(box.querySelector('.veil')).toBeTruthy();
  expect(box.querySelector('.found')?.textContent).toBe('Opening…');
  expect(lines()).toEqual([]);
  await comes();
  expect(field()).toBe(el);
  expect(document.activeElement).toBe(el);
  expect(el.value).toBe('bt');
  expect(lines()).toEqual(['BTC', 'BTCX']);
  expect(document.getElementById(el.getAttribute('aria-activedescendant')!)?.textContent).toContain('BTC');
  type('cx');
  expect(el.value).toBe('btcx');
  expect(lines()).toEqual(['BTCX']);
});

// Catches: the security page's own title answered on Home with what a trade could lose, or with an account that isn't read yet.
test.each(['what protects my money', 'What protects my money?'])(
  '"%s" opens the security page, before the account is read',
  async (words) => {
    const opens = vi.fn();
    vi.stubGlobal('open', opens);
    await comes();
    type(words);
    await passes(1000);
    expect(lines()[0]).toBe('What protects my money');
    key('Enter');
    expect(opens).toHaveBeenCalledWith('/security', '_blank', 'noopener');
    expect(open).not.toHaveBeenCalled();
  },
);

// Catches: "$100 ETH" that arrives as "ETH" because it was typed on Home's first picture, a change in the middle of it that is forgotten, and words kept twice.
test('what was typed before the page stood is in the line, with the place they write at', async () => {
  leaves();
  const cancel = vi.fn();
  let held: string | null = 'btx';
  asks = {
    cancel,
    hasSide: () => false,
    take: () => null,
    searching: () => held !== null,
    selection: () => [1, 2],
    pasted: () => false,
    words: () => [held ?? '', (held = null)][0]!,
  };
  await stands();
  const el = field();
  expect([el.value, el.selectionStart, el.selectionEnd, document.activeElement === el]).toEqual(['btx', 1, 2, true]);
  await comes();
  expect([el.value, box.querySelector('.veil') !== null, open.mock.calls]).toEqual(['btx', true, []]);
  // Nobody asked, or they have left it with Escape: the page hears its own keys from here on, and the line stays shut.
  leaves();
  asks = { ...partial<Entry>({ searching: () => false }), cancel } as Entry;
  await stands();
  expect(cancel).toHaveBeenCalledOnce();
  expect([field().value, box.querySelector('.veil'), document.activeElement === field()]).toEqual(['', null, false]);
});

// Catches: an Enter that was on its way opening a line that nobody had seen when it was pressed.
test('Enter counts for nothing before the answers are here, nor in the moment they appear', async () => {
  type('btcx');
  key('Enter');
  await comes();
  expect(open).not.toHaveBeenCalled();
  key('Enter');
  expect(open).not.toHaveBeenCalled();
  expect(box.textContent).toContain('This just changed. Look again, then press Enter.');
  await passes(700);
  key('Enter');
  expect(open.mock.calls).toEqual([[{ k: 'coin', id: 'BTCX' }]]);
  expect(field().value).toBe('');
});

// Catches: the shortcut dead until the file is here, or the line shut again when it comes.
test('⌘K opens the line before its answers are here, and Escape closes it', async () => {
  key('k', { metaKey: true });
  expect(document.activeElement).toBe(field());
  expect(box.querySelector('.palette.open')).toBeTruthy();
  key('Escape');
  expect(box.querySelector('.palette.open, .found, .veil')).toBeNull();
  key('k', { ctrlKey: true });
  await comes();
  expect(box.querySelector('.palette.open')).toBeTruthy();
  expect(lines()).toContain('Buy a coin');
  expect(field().getAttribute('aria-expanded')).toBe('true');
  key('Escape');
  expect(field().getAttribute('aria-expanded')).toBe('false');
  expect(field().hasAttribute('aria-activedescendant')).toBe(false);
});

// Catches: Search worked out and drawn in the middle of the press that leads from the desk to Home, or in the way of the next one.
test('built behind the desk, Search is drawn once the hand rests, and at once for whoever opens it', async () => {
  for (const how of ['rests', 'opens']) {
    leaves();
    const desk = document.body.appendChild(document.createElement('main'));
    desk.className = 'summit';
    vi.stubGlobal('requestIdleCallback', (go: () => void) => setTimeout(go, 0));
    await stands();
    act(() => line.Found.near());
    await comes();
    expect(held.engine).toBeNull();
    if (how === 'opens') {
      type('eth');
      expect(lines()).toEqual(['ETH']);
    } else await passes(300);
    expect(held.engine).not.toBeNull();
    desk.remove();
  }
});

// Catches: "See it" on Home opening an empty line on a slow connection.
test('words that Home puts in the line before its answers are here are answered too', async () => {
  act(() => first.showLine(plug, 'eth'));
  expect(field().value).toBe('eth');
  await comes();
  expect(field().value).toBe('eth');
  expect(lines()).toEqual(['ETH']);
});

// Catches: a line that stays empty without a word when its file doesn't come, or that forgets what was typed.
test('offline the line says that the search didn’t load, keeps the words and asks again', async () => {
  type('et');
  expect(file.asked).toBe(1);
  file.lost();
  await passes(1);
  // it asks once more by itself before it says anything
  expect(box.querySelector('[role=alert]')).toBeNull();
  hold();
  await passes(1_000);
  expect(file.asked).toBe(2);
  file.lost();
  await passes(1);
  expect(box.querySelector('.found [role=alert]')?.textContent).toBe('The search didn’t load.');
  expect(field().value).toBe('et');
  // the next letter asks too
  hold();
  type('h');
  expect(file.asked).toBe(3);
  file.lost();
  await passes(1);
  expect(field().value).toBe('eth');
  hold();
  act(() => box.querySelector<HTMLButtonElement>('.found button')!.click());
  expect(file.asked).toBe(4);
  await comes();
  expect(box.querySelector('[role=alert]')).toBeNull();
  expect(field().value).toBe('eth');
  expect(lines()).toEqual(['ETH']);
});

// Catches: what a need costs standing beside its title, which a long one squeezes to one letter a line, so that nobody reads which market it is about.
test('a need says its title and then its cost in one column, never beside each other', async () => {
  const when = 'at worst there, without its stop loss';
  plug.dangers = cell(
    known([
      partial<Danger>({
        kind: 'near liquidation',
        market: 'ETH-PERP',
        words: 'ETH is 7% from its liquidation.',
        title: 'ETH is 7% from liquidation',
        cost: '1492.5',
        when,
        fix: { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' },
      }),
    ]),
  );
  key('k', { ctrlKey: true });
  await comes();
  const row = box.querySelector('[role=option]')!;
  expect(row.querySelector('.name')?.firstChild?.textContent).toBe('ETH is 7% from liquidation');
  expect(row.querySelector('.name > small.warn')?.textContent).toBe(`$1,492.50 ${when}`);
  expect(row.querySelector('.name')?.nextElementSibling).toBeNull();
});

const said = (): string => box.querySelector('.found')?.textContent ?? '';
// Catches: Enter opening a second form instead of leaving the reason visible.
test('a payment waiting for the account keeps its source and stays in search', async () => {
  const empty = cell(known([])),
    words = 'Reading your account.';
  plug.money = partial<Money>({
    places: empty,
    ways: empty,
    moves: empty,
    gaps: empty,
    statements: empty,
    mayLeave: cell(known('0')),
    people: cell(known([partial<Somebody>({ name: 'Mira', address: '0x' + '12'.repeat(20) })])),
    preview: () => partial<MoneyPreview>({ problems: [{ weight: 'stops', field: 'account', words }] }),
  });
  type('send 5 from trading to Mira');
  await comes();
  await passes(1000);
  expect(said()).toContain('from trading');
  expect(said()).toContain(words);
  expect(box.querySelector('[role=option][aria-disabled=true]')).toBeTruthy();
  key('Enter');
  expect(open).not.toHaveBeenCalled();
  expect(said()).toContain(words);
});
// Catches: a question asked before the file that answers questions is here being dropped, or read as an instruction. The cases above type names of coins.
test('a question typed before its answers are here waits for them, and Enter does nothing with it meanwhile', async () => {
  type('am i safe?');
  key('Enter');
  expect(said()).toBe('Opening…');
  await comes();
  expect(field().value).toBe('am i safe?');
  expect(said()).toContain('From your own account');
  expect(open).not.toHaveBeenCalled();
});
// Catches: a failed file leaving a question without a word, or the second try answering something else than what was asked.
test('a question whose answers didn’t load says so, and is answered by the second try', async () => {
  type('am i safe?');
  file.lost();
  await passes(1);
  hold();
  await passes(1_000);
  file.lost();
  await passes(1);
  expect(box.querySelector('.found [role=alert]')?.textContent).toBe('The search didn’t load.');
  hold();
  act(() => box.querySelector<HTMLButtonElement>('.found button')!.click());
  await comes();
  expect(box.querySelector('[role=alert]')).toBeNull();
  expect(field().value).toBe('am i safe?');
  expect(said()).toContain('From your own account');
});

// Catches: on wide Home, a first search waited behind the dock's files even after the last letter.
test('Home asks for answers on mount, before the hand moves, and shares that request with the first search', () => {
  expect(file.asked).toBe(1);
  expect(box.querySelector('.found')).toBeNull();
  type('withdraw 5');
  expect(file.asked).toBe(1);
  expect(field().value).toBe('withdraw 5');
});

// Catches: the first ⌘K of the day waiting for a file, because nobody asked for it while the page rested.
test('on a thin line a page that rests asks for the answers by itself, and a mouse on the line at once', async () => {
  leaves();
  vi.stubGlobal('navigator', { platform: navigator.platform, userAgent: navigator.userAgent, connection: { saveData: true } });
  await stands();
  expect(file.asked).toBe(0);
  act(() => void box.querySelector('.palette')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
  expect(file.asked).toBe(1);
  await comes();
  act(() => root.unmount());
  root = createRoot(box);
  vi.resetModules();
  hold();
  file.asked = 0;
  line = await import('./palette.tsx');
  function Rests() {
    return (
      <line.Palette
        plug={plug}
        go={open}
        cmd={line.useCommand({ plug, go: open, room: () => {}, here: () => null })}
        home
        reviewing={false}
      />
    );
  }
  act(() => root.render(<Rests />));
  expect(file.asked).toBe(0);
  await passes(1_000);
  expect(file.asked).toBe(1);
  expect(box.querySelector('.found')).toBeNull();
});

// Catches: every letter drawn twice, once for the field and once more for what it found.
test('a letter is drawn once', async () => {
  await passes(1_000);
  await comes();
  type('b');
  const was = draws;
  type('t');
  expect(lines()).toEqual(['BTC', 'BTCX']);
  expect(draws - was).toBe(1);
});

// Catches: the form for one trade's stop standing above the page that stops everything, so that Enter moved that stop while the rest traded on.
test('"stop everything" and Enter lead to what stops everything, also beside a trade with a stop', async () => {
  const { aloneAsked } = await import('../../base/alone-of.ts'),
    btc = { id: 'BTC', symbol: 'BTC', name: 'Bitcoin', group: 'crypto', main: 'BTC-PERP', future: 'BTC-PERP', markets: ['BTC-PERP'] };
  Object.assign(plug, {
    lab: {},
    alone: {},
    nextDoor: cell(known([{ name: 'lab' }])),
    positions: cell(
      known([
        partial<Position>({
          market: 'BTC-PERP',
          side: 'long',
          size: '0.01',
          entry: '50000',
          mark: '50000',
          value: '500',
          profit: '0',
          leverage: '1',
          stop: partial<Exit>({ orderId: 's', trigger: '47600', result: null, open: null }),
          target: null,
          guardsRead: 'known',
          guards: [],
        }),
      ]),
    ),
    daily: {
      assets: cell(known([btc])),
      alerts: { ...cell(known({ list: [] })), ways: cell() },
      lists: cell(),
      inbox: cell(),
      board: cell(),
      find: () => [],
      asset: () => cell(known(btc)),
    },
  });
  type('stop everything');
  await comes();
  await passes(1000);
  expect(lines()[0]).toContain('Stop automated trading');
  expect(lines().filter((x) => x.includes('Stop automated trading'))).toHaveLength(1);
  const before = aloneAsked.read();
  key('Enter');
  expect(aloneAsked.read()).toBe(before + 1);
});

// Catches: Home's own list said "BTC stop" for the order that Open orders and Search on the desk call a stop loss.
test('an exit is called Stop loss or Take profit here too', async () => {
  const btc = { id: 'BTC', symbol: 'BTC', name: 'Bitcoin', group: 'crypto', main: 'BTC-PERP', future: 'BTC-PERP', markets: ['BTC-PERP'] };
  const exit = (kind: 'stop' | 'target', trigger: string): Order =>
    partial<Order>({
      id: kind,
      market: 'BTC-PERP',
      side: 'sell',
      kind,
      role: kind,
      size: '0.01',
      filled: '0',
      price: null,
      trigger,
      closesOnly: true,
      at: 1,
    });
  Object.assign(plug, {
    orders: cell(known([exit('stop', '47600'), exit('target', '52000')])),
    daily: {
      assets: cell(known([btc])),
      alerts: { ...cell(known({ list: [] })), ways: cell() },
      lists: cell(),
      inbox: cell(),
      board: cell(),
      find: () => [],
      asset: () => cell(known(btc)),
    },
  });
  type('btc');
  await comes();
  await passes(1000);
  expect(lines()).toEqual(['BitcoinBTC', 'BTC stop lossat 47,600.0', 'BTC take profitat 52,000.0']);
  expect(said()).not.toMatch(/stop order|target/i);
});

// Catches: Home offering "take profit 2r" for a trade that has one, where "take profit" itself opens the one that stands (#23145).
test.each([
  ['take profit', 'Move the take profit of BTC'],
  ['target', 'Move the take profit of BTC'],
  ['tp', 'Move the take profit of BTC'],
  ['stop loss', 'Move the stop loss of BTC'],
  ['sl', 'Move the stop loss of BTC'],
])('"%s" offers the exit of the open trade first', async (words, title) => {
  const { createSay } = await import('../../live/say/index.ts');
  const btc = { id: 'BTC', symbol: 'BTC', name: 'Bitcoin', group: 'crypto', main: 'BTC-PERP', future: 'BTC-PERP', markets: ['BTC-PERP'] },
    exit = (trigger: string): Exit => partial<Exit>({ orderId: trigger, trigger, open: null, result: null, covers: '1' }),
    positions = cell(
      known([
        partial<Position>({
          market: 'BTC-PERP',
          side: 'long',
          size: '0.01',
          entry: '50000',
          mark: '50000',
          value: '500',
          leverage: '2',
          guardsRead: 'known',
          stop: exit('48000'),
          target: exit('52000'),
        }),
      ]),
    );
  Object.assign(plug, {
    positions,
    daily: {
      assets: cell(known([btc])),
      alerts: { ...cell(known({ list: [] })), ways: cell() },
      lists: cell(),
      inbox: cell(),
      board: cell(),
      find: () => [],
      asset: () => cell(known(btc)),
    },
    say: createSay(
      partial<Parameters<typeof createSay>[0]>({
        markets: plug.markets,
        quotes: cell(known({ 'BTC-PERP': { mark: '50000', bid: '50000', ask: '50000' } })),
        account: cell(known({ equity: '10000', free: '10000' })),
        positions,
        orders: plug.orders,
        holdings: plug.holdings,
        watchlist: plug.watchlist,
        setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
        lastRisk: () => null,
      }),
    ),
  });
  type(words);
  await comes();
  await passes(1000);
  expect(lines()[0]).toContain(title);
});

// Catches: the room opening at the trader looked at last, and not at the copy they came to stop.
test('"stop following" and Enter lead to the copy that runs', async () => {
  const { followLook } = await import('../../base/follow-of.ts'),
    run = { id: 'run', name: 'Follows 0xabab…abab', what: 'copy', coin: null, state: 'running', holds: [] };
  Object.assign(plug, {
    follow: { copies: {} },
    also: cell(known({ ideas: [{ run, most: null }], ended: [], ideasRead: 'all', orders: [], pays: [], unread: [], coming: false })),
  });
  type('stop following');
  await comes();
  await passes(1000);
  expect(lines()[0]).toContain('Follows 0xabab…abab');
  expect(said()).not.toContain('no open trade');
  key('Enter');
  expect(followLook.read()).toBe('copy:run');
  followLook.set(null);
});

// Catches: "From now, 3 of your 5 trades can lose about $462.16 at their stop losses" pushing "Set a stop loss on DOGE" out of the card on a laptop (#23193).
test('the first line of an answer takes a second line and never pushes its button out', () => {
  const css = readFileSync(`${import.meta.dirname}/palette.css`, 'utf8'),
    top = /& \.a-top:not\(:has\(> small:not\(:empty\)\)\) \{((?:[^{}]|\{[^{}]*\})*)\}/.exec(css)?.[1] ?? '';
  expect(top).toMatch(/flex-wrap: wrap/);
  expect(/& > h4 \{([^{}]*)\}/.exec(top)?.[1]).toMatch(/min-width: 0;[^]*white-space: normal;/);
});

// Catches: the page that answers for any other account found by the search and left out of the card, where only an empty strip stood.
test.each([true, false])(
  '"can I sleep" shows the page for any address, with an answer of its own (%s) above it or not',
  async (answers) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    plug.lines = partial<NonNullable<Plug['lines']>>({ on: answers, now: cell(known(null)) });
    type('can i sleep');
    await comes();
    await passes(1_000);
    expect(!!box.querySelector('.a-top[data-question]')).toBe(answers);
    const any = [...box.querySelectorAll<HTMLButtonElement>('.found button')].find((b) =>
      b.textContent?.includes('any Hyperliquid address'),
    );
    expect(any, said()).toBeTruthy();
    act(() => any!.click());
    await passes(1);
    expect(opened).toHaveBeenCalledExactlyOnceWith('/walk-away', '_blank', 'noopener,noreferrer');
    expect(open).not.toHaveBeenCalled();
    opened.mockRestore();
  },
);

// Catches: "pay me" on the laptop that lists rooms while a win waits to be paid out, or opens the review of another amount than it says (#23593).
test('“pay me” offers the newest win that still pays, and Enter opens its review', async () => {
  const now = Date.now(),
    own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    win = partial<import('../../plug.ts').Trade>({ id: 'win', market: 'ETH-PERP', side: 'long', result: '1085.189', closedAt: now - 2000 });
  Object.assign(own, {
    mode: 'practice',
    payPlan: cell(known({ weekly: true, rule: null, moves: [], bills: [] })),
    spend: {
      trading: cell(known({ most: '9000', fee: '1', to: 'spending' })),
      now: cell(known({ parts: [{ pocket: 'spending', amount: '0' }] })),
    },
    money: {
      trades: cell(known([win])),
      people: cell(known([])),
      moves: cell(known([])),
      statements: cell(known([])),
      ways: cell(known([{ from: 'trading', to: 'spending', asset: 'USDC', least: '2' }])),
    },
  });
  await comes();
  type('pay me');
  await passes(1000);
  expect(lines()[0]).toBe('Pay myself $1,084.18');
  key('Enter');
  const draft = { do: 'move', asset: 'USDC', amount: '1085.18', from: 'trading', to: 'spending' };
  expect(open.mock.calls).toEqual([[{ k: 'suremoney', draft }]]);
});
