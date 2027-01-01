// @vitest-environment happy-dom
/** Lab and Stop what trades by itself in the desk's Search: shared room commands, restrictions, live refresh and no execution. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aloneAsked } from '../../base/alone-of.ts';
import { createSay, type SayDeps } from '../../live/say/index.ts';
import type { Account, Known, Live, Market, Plug, Position, Preview, Quote, Who } from '../../plug';
import type { AlonePart } from '../../plug/alone.ts';
import type { LabPart } from '../../plug/lab.ts';
import type { NextDoor } from '../../plug/next-door.ts';
import { Commands, useDeskReader } from './Commands';
import { Engine, Shell } from './core';

vi.mock('./ChartPreview', () => ({ ChartPreview: () => null, usePreviewMarket: () => null }));
vi.mock('./boxes/Boxes', () => ({
  parts: [],
  useBench: () => ({ store: {}, hand: {} }),
  useDesk: () => DESK,
}));
const DESK = vi.hoisted(() => ({ desks: { all: [] }, desk: { boxes: {}, tree: null }, undo: null, redo: null }));
vi.mock('./boxes/desks', () => ({ charts: () => [], COUNTS: [] }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const cell = <T,>(first: Known<T>) => {
  let now = first;
  const watchers = new Set<() => void>();
  return {
    live: {
      read: () => now,
      watch: (tell: () => void) => (watchers.add(tell), () => void watchers.delete(tell)),
    } satisfies Live<T>,
    set: (next: Known<T>) => {
      now = next;
      for (const tell of Array.from(watchers)) tell();
    },
  };
};

const markets = live(
  ['BTC', 'ETH'].map((coin) =>
    partial<Market>({
      id: `${coin}-PERP`,
      base: coin,
      name: coin === 'BTC' ? 'Bitcoin' : 'Ethereum',
      quote: 'USDC',
      open: true,
      closed: null,
      kind: 'perp',
      group: 'crypto',
      maxLeverage: 20,
      sizeStep: '0.001',
      priceStep: () => '0.01',
      minValue: '10',
    }),
  ),
);
const quotes = live({
  'BTC-PERP': partial<Quote>({ mark: '100000', volume24h: '9000' }),
  'ETH-PERP': partial<Quote>({ mark: '3000', volume24h: '9000' }),
});
const openPos = partial<Position>({
  market: 'ETH-PERP',
  side: 'long',
  size: '1',
  entry: '2900',
  mark: '3000',
  value: '3000',
  profit: '100',
  stop: null,
  target: null,
});

function makeSpies() {
  const loading = live<never>(undefined as never);
  const LOADING: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
  const labSpies = {
    read: vi.fn(),
    confirm: vi.fn(),
    again: vi.fn(),
    final: vi.fn(),
    also: vi.fn(),
    forget: vi.fn(),
    carry: vi.fn(),
    carried: vi.fn(() => ''),
  };
  const aloneSpies = {
    start: vi.fn(),
    stop: vi.fn(),
    stopAll: vi.fn(),
    endWallet: vi.fn(),
    bringBack: vi.fn(),
    begun: vi.fn(() => null),
    result: vi.fn(() => LOADING),
  };
  const send = vi.fn();
  const lab = partial<LabPart>({
    turn: live(0),
    waits: live(null),
    goes: live(false),
    ideas: live([]),
    unfinished: live(null),
    tests: () => live([]),
    test: () => loading,
    elsewhere: () => loading,
    ...labSpies,
  });
  const alone = partial<AlonePart>({
    may: LOADING,
    now: LOADING,
    runs: LOADING,
    money: LOADING,
    ...aloneSpies,
  });
  return { lab, alone, labSpies, aloneSpies, send };
}

function makePlug(
  overrides: Partial<Plug> = {},
  options: { as?: 'person' | 'visitor'; positions?: readonly Position[]; send?: ReturnType<typeof vi.fn> } = {},
): Plug {
  const positions = live<readonly Position[]>(options.positions ?? []);
  const account = live(partial<Account>({ equity: '10000', free: '10000' }));
  const orders = live([]);
  const holdings = live([]);
  const watchlist = { ...live([]), set: () => {} };
  return partial<Plug>({
    mode: 'test',
    who: live(partial<Who>({ as: options.as ?? 'person', name: options.as === 'visitor' ? null : 'ann', blocked: null })),
    markets,
    quotes,
    quote: (id) => live(partial<Quote>({ mark: id === 'BTC-PERP' ? '100000' : '3000', volume24h: '9000' })),
    book: () => live({ bids: [], asks: [] }),
    watchlist,
    account,
    positions,
    orders,
    dangers: live([]),
    holdings,
    trades: live([]),
    holds: live([]),
    events: live([]),
    candles: () => ({ ...live([]), older: async () => false }),
    preview: () => partial<Preview>({ price: '3000', problems: [] }),
    send: options.send as Plug['send'],
    say: createSay({
      markets,
      quotes,
      account,
      positions,
      orders,
      holdings,
      watchlist,
      setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
      lastRisk: () => null,
    } as SayDeps),
    ...overrides,
  });
}

function Desk({ text }: { text: string }): JSX.Element {
  return <Commands initial={text} {...useDeskReader()} />;
}

let root: Root;
beforeEach(() => {
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

const renderSearch = async (
  plug: Plug,
  text: string,
  {
    connected = true,
    market = 'ETH-PERP',
    go = vi.fn(),
    review = vi.fn(),
    key = text,
  }: {
    connected?: boolean;
    market?: string;
    go?: ReturnType<typeof vi.fn>;
    review?: ReturnType<typeof vi.fn>;
    key?: string;
  } = {},
) => {
  const popup = vi.fn();
  const tell = vi.fn();
  const shell = { market, connected, popup, go, review, tell } as never;
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell}>
          <Desk key={key} text={text} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  return { go, review, popup, tell };
};

const optionTexts = () => [...document.querySelectorAll<HTMLElement>('[role=option]')].map((el) => el.textContent ?? '');
const pressEnter = async () => {
  const input = document.querySelector<HTMLInputElement>('input[role=combobox]')!;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
};
const openActions = async () => {
  const btn = [...document.querySelectorAll<HTMLButtonElement>('.commandFoot button')].find((b) => b.textContent?.includes('Actions'));
  expect(btn).toBeDefined();
  await act(async () => btn!.click());
  return [...document.querySelectorAll<HTMLElement>('.inkmenu .k-act > span:first-child')].map((el) => el.textContent ?? '');
};

it('navigates to Lab with the desk market and to Stop what trades by itself with no actions or execution', async () => {
  const { lab, alone, labSpies, aloneSpies, send } = makeSpies();
  const plug = makePlug({ lab, alone, nextDoor: live<readonly NextDoor[]>([{ name: 'lab' }]) }, { send });
  const before = aloneAsked.read();

  // Lab keywords resolve to Backtest an idea and only expose Open + alias, never execution.
  for (const words of ['strategy', 'backtest', 'idea', 'test an idea', 'backtest an idea']) {
    await renderSearch(plug, words);
    expect(optionTexts()[0], words).toContain('Backtest an idea');
  }
  const labActs = await openActions();
  expect(labActs).toEqual(['Open', 'Give it a short word…']);

  const { go: labGo, review: labReview } = await renderSearch(plug, 'strategy', { market: 'ETH-PERP', key: 'lab-run' });
  await pressEnter();
  expect(labGo).toHaveBeenCalledWith('lab', 'ETH-PERP', undefined);
  expect(labReview).not.toHaveBeenCalled();
  expect(aloneAsked.read()).toBe(before);

  // Stop what trades by itself keywords resolve and only navigate + set aloneAsked on Enter.
  for (const words of ['stop everything', 'stop all', 'what trades by itself', 'kill switch', 'autopilot']) {
    await renderSearch(plug, words);
    expect(optionTexts()[0], words).toContain('Stop what trades by itself');
  }
  const aloneActs = await openActions();
  expect(aloneActs).toEqual(['Open', 'Give it a short word…']);
  expect(aloneAsked.read()).toBe(before);

  const { go: aloneGo, review: aloneReview } = await renderSearch(plug, 'stop everything', { market: 'ETH-PERP', key: 'alone-run' });
  await pressEnter();
  expect(aloneAsked.read()).toBe(before + 1);
  expect(aloneGo).toHaveBeenCalledWith('lab', undefined, undefined);
  expect(aloneReview).not.toHaveBeenCalled();

  for (const fn of [...Object.values(labSpies), ...Object.values(aloneSpies), send]) expect(fn).not.toHaveBeenCalled();
});

it('obeys availability absent states and keeps Stop what trades by itself reachable when lab testing is down', async () => {
  const { lab, alone } = makeSpies();

  // No plug.lab: neither entry is offered even if plug.alone and nextDoor lab exist.
  const noLab = makePlug({ alone, nextDoor: live<readonly NextDoor[]>([{ name: 'lab' }]) });
  await renderSearch(noLab, 'strategy');
  expect(optionTexts().some((t) => t.includes('Backtest an idea'))).toBe(false);
  await renderSearch(noLab, 'stop everything');
  expect(optionTexts().some((t) => t.includes('Stop what trades by itself'))).toBe(false);

  // No plug.alone: Lab is offered when running, stop view is absent.
  const noAlone = makePlug({ lab, nextDoor: live<readonly NextDoor[]>([{ name: 'lab' }]) });
  await renderSearch(noAlone, 'strategy');
  expect(optionTexts()[0]).toContain('Backtest an idea');
  await renderSearch(noAlone, 'stop everything');
  expect(optionTexts().some((t) => t.includes('Stop what trades by itself'))).toBe(false);

  // nextDoor missing, loading, unknown, old, or known without 'lab': Lab absent, stop view still reachable.
  const states: (Live<readonly NextDoor[]> | undefined)[] = [
    undefined,
    cell<readonly NextDoor[]>({ is: 'loading' }).live,
    cell<readonly NextDoor[]>({ is: 'unknown', why: 'offline' }).live,
    cell<readonly NextDoor[]>({ is: 'old', value: [{ name: 'lab' }], at: 0 }).live,
    live<readonly NextDoor[]>([]),
  ];
  for (let i = 0; i < states.length; i++) {
    const plug = makePlug({ lab, alone, ...(states[i] ? { nextDoor: states[i] } : {}) });
    await renderSearch(plug, 'strategy', { key: `absent-lab-${i}` });
    expect(
      optionTexts().some((t) => t.includes('Backtest an idea')),
      `state ${i}`,
    ).toBe(false);
    await renderSearch(plug, 'stop everything', { key: `present-alone-${i}` });
    expect(optionTexts()[0], `state ${i}`).toContain('Stop what trades by itself');
  }
});

it('refreshes live while Search is open when nextDoor resolves or drops lab', async () => {
  const { lab, alone } = makeSpies();
  const nextDoor = cell<readonly NextDoor[]>({ is: 'loading' });
  const plug = makePlug({ lab, alone, nextDoor: nextDoor.live });

  const { go } = await renderSearch(plug, 'strategy', { key: 'refresh-live' });
  expect(optionTexts().some((t) => t.includes('Backtest an idea'))).toBe(false);

  // Lab becomes available while Search is already open.
  await act(async () => nextDoor.set({ is: 'known', value: [{ name: 'lab' }], at: 1 }));
  expect(optionTexts()[0]).toContain('Backtest an idea');

  // Lab drops out again: row becomes gone and Enter refuses to navigate.
  await act(async () => nextDoor.set({ is: 'known', value: [], at: 2 }));
  await pressEnter();
  expect(go).not.toHaveBeenCalled();
  expect(document.querySelector('[role=status]')?.textContent).toContain('It isn’t there any more.');
});

it('blocks both entries when disconnected, borrowed, watching, or in replay', async () => {
  const { lab, alone } = makeSpies();
  const running = live<readonly NextDoor[]>([{ name: 'lab' }]);
  const before = aloneAsked.read();

  const cases: { name: string; plug: Plug; connected?: boolean }[] = [
    { name: 'disconnected', plug: makePlug({ lab, alone, nextDoor: running }), connected: false },
    {
      name: 'look-only borrowed desk',
      plug: makePlug({ mode: 'watching', borrowed: partial<NonNullable<Plug['borrowed']>>({ address: null }) }),
    },
    { name: 'watching with lab attached', plug: makePlug({ mode: 'watching', lab, alone, nextDoor: running }) },
    {
      name: 'borrowed with lab attached',
      plug: makePlug({ borrowed: partial<NonNullable<Plug['borrowed']>>({ address: '0x1234' }), lab, alone, nextDoor: running }),
    },
    { name: 'replay desk with lab attached', plug: makePlug({ replayAt: 1_700_000_000_000, lab, alone, nextDoor: running }) },
  ];

  for (const one of cases) {
    for (const words of ['strategy', 'stop everything']) {
      const { go } = await renderSearch(one.plug, words, { connected: one.connected ?? true, key: `${one.name}:${words}` });
      expect(
        optionTexts().some((t) => t.includes('Backtest an idea') || t.includes('Stop what trades by itself')),
        `${one.name}/${words}`,
      ).toBe(false);
      expect(go).not.toHaveBeenCalled();
    }
  }
  expect(aloneAsked.read()).toBe(before);
});

it('matches room-command visitor and account behavior without executing anything', async () => {
  const { lab, alone, labSpies, aloneSpies, send } = makeSpies();
  const visitor = makePlug({ lab, alone, nextDoor: live<readonly NextDoor[]>([{ name: 'lab' }]) }, { as: 'visitor', send });
  const before = aloneAsked.read();

  const { go } = await renderSearch(visitor, 'strategy', { key: 'visitor-lab' });
  expect(optionTexts()[0]).toContain('Backtest an idea');
  await pressEnter();
  expect(go).toHaveBeenCalledWith('lab', 'ETH-PERP', undefined);

  const { go: stopGo } = await renderSearch(visitor, 'stop everything', { key: 'visitor-alone' });
  expect(optionTexts()[0]).toContain('Stop what trades by itself');
  await pressEnter();
  expect(aloneAsked.read()).toBe(before + 1);
  expect(stopGo).toHaveBeenCalledWith('lab', undefined, undefined);

  // Switching to an account/plug without lab or alone clears both immediately.
  const without = makePlug({}, { as: 'person' });
  await renderSearch(without, 'strategy', { key: 'switched-lab' });
  expect(optionTexts().some((t) => t.includes('Backtest an idea'))).toBe(false);
  await renderSearch(without, 'stop everything', { key: 'switched-alone' });
  expect(optionTexts().some((t) => t.includes('Stop what trades by itself'))).toBe(false);

  for (const fn of [...Object.values(labSpies), ...Object.values(aloneSpies), send]) expect(fn).not.toHaveBeenCalled();
});

it('preserves trade and stop word meanings on the desk', async () => {
  const { lab, alone } = makeSpies();
  const plug = makePlug({ lab, alone, nextDoor: live<readonly NextDoor[]>([{ name: 'lab' }]) }, { positions: [openPos] });
  const before = aloneAsked.read();

  // "stop everything 5%" stays a protect-all trade line rather than navigating to Lab.
  const { go: protectGo, review: protectReview } = await renderSearch(plug, 'stop everything 5%', { key: 'protect-all' });
  expect(optionTexts()[0]).not.toContain('Stop what trades by itself');
  await pressEnter();
  expect(protectReview).toHaveBeenCalledTimes(1);
  expect(protectGo).not.toHaveBeenCalled();
  expect(aloneAsked.read()).toBe(before);

  // "stop eth 5%" stays a single-market stop trade line.
  const { go: stopMarketGo } = await renderSearch(plug, 'stop eth 5%', { key: 'stop-eth' });
  expect(optionTexts()[0]).not.toContain('Stop what trades by itself');
  expect(stopMarketGo).not.toHaveBeenCalled();

  // Bare "stop" stays a trade line prompt and is not hijacked by Stop what trades by itself.
  const { go: bareStopGo } = await renderSearch(plug, 'stop', { key: 'bare-stop' });
  expect(optionTexts()[0]).not.toContain('Stop what trades by itself');
  await pressEnter();
  expect(bareStopGo).not.toHaveBeenCalled();
  expect(aloneAsked.read()).toBe(before);

  // "stop watching" is never hijacked by Stop what trades by itself.
  await renderSearch(plug, 'stop watching', { key: 'stop-watching' });
  expect(optionTexts().some((t) => t.includes('Stop what trades by itself'))).toBe(false);
});

it('opens the cold LabRoom directly to What trades without you after Stop what trades by itself in Desk Search', async () => {
  vi.resetModules();
  const { Commands: ColdCommands, useDeskReader: coldDeskReader } = await import('./Commands');
  const { Engine: ColdEngine, Shell: ColdShell } = await import('./core');
  const { lab, alone } = makeSpies();
  const plug = makePlug({ lab, alone, nextDoor: live<readonly NextDoor[]>([]) });
  const go = vi.fn();
  function ColdDesk() {
    return <ColdCommands initial="stop everything" {...coldDeskReader()} />;
  }
  await act(async () =>
    root.render(
      <ColdEngine.Provider value={plug}>
        <ColdShell.Provider value={{ market: 'ETH-PERP', connected: true, popup: () => {}, go, review: () => {}, tell: () => {} } as never}>
          <ColdDesk />
        </ColdShell.Provider>
      </ColdEngine.Provider>,
    ),
  );
  await pressEnter();
  expect(go).toHaveBeenCalledWith('lab', undefined, undefined);

  // Only now load LabRoom cold, as when navigating from Desk before Home/Lab ever loaded.
  const { LabRoom } = await import('../lab/index.tsx');
  await act(async () => root.render(<LabRoom plug={plug} door={() => {}} />));
  expect(document.body.textContent).toContain('What trades without you');
});
