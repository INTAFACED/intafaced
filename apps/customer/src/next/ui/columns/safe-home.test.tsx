// @vitest-environment happy-dom
/** Home gives no all-clear while "Am I safe?" says that safe money is missing, and both name the same amount (#19781). TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Command } from '../../base/command/command.ts';
import { still } from '../../base/still.ts';
import { openVeil } from '../../base/veil.ts';
import type { Account, Exit, Known, Live, Plug, Position } from '../../plug.ts';
import type { Line as Sentence, Soon } from '../../plug/lines.ts';
import type { SafeMoneyStatus } from '../../plug/safe-money.ts';
import type { Leaving, Walk } from '../../plug/waits.ts';
import { cell, type Cell } from '../../live/cell.ts';
import { GlassHome } from '../glass/home.tsx';
import { PhoneHome } from '../phone/home.tsx';
import { Line } from '../sheet/moment.ts';
import { HouseIs, type House } from './kit.tsx';
import { useRoomCard } from './one-line.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => void vi.unstubAllGlobals());

const partial = <T,>(some: Partial<T>): T => some as T,
  is = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 0 }),
  live = <T,>(value: T): Live<T> => still(is(value)),
  none = live([] as never),
  nothing: Live<never> = still<never>({ is: 'loading' });
type Safe = Known<SafeMoneyStatus>;
const safe = (some: Partial<SafeMoneyStatus>): Safe =>
  is(
    partial<SafeMoneyStatus>({
      target: '8000',
      outsideSafe: '0',
      inTransitToSafe: '0',
      shortfall: null,
      covered: false,
      moveOffer: null,
      ...some,
    }),
  );
const SHORT = safe({ shortfall: '8000' }),
  COVERED = safe({ outsideSafe: '8000', shortfall: '0', covered: true }),
  NEVER_SET = safe({ target: null });

const GO: Walk = { is: 'go', words: 'You can go', line: 'Every trade has its stop.', fix: null },
  STAYS = '1 auto-close stays at the exchange.',
  leaving = (walk?: Walk): Leaving => ({
    words: STAYS,
    stays: { stops: 1, targets: 0, orders: 0 },
    ends: 0,
    bare: [],
    fix: null,
    ...(walk ? { walk } : {}),
  }),
  TRADE = partial<Position>({
    market: 'ETH-PERP',
    side: 'short',
    size: '1',
    mark: '2000',
    entry: '2000',
    value: '2000',
    profit: '0',
    share: null,
    room: null,
    noLiquidation: true,
    paid: null,
    openedAt: null,
    margin: '400',
    leverage: '5',
    marginMode: 'cross',
    liquidation: null,
    stop: partial<Exit>({ orderId: 's', trigger: '2100', result: null, open: null }),
    target: null,
    guardsRead: 'known',
  });

/** `status` undefined: an app without safe money at all. */
function plugOf(status: Live<SafeMoneyStatus> | undefined, trades: readonly Position[], oneLine: boolean): Plug {
  return partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: null, blocked: null }) as never,
    account: live(partial<Account>({ equity: '8000' })),
    positions: live(trades),
    holdings: none,
    orders: none,
    trades: none,
    fills: none,
    past: none,
    previewChanges: nothing,
    events: none,
    quotes: live({}) as never,
    worth: () => nothing,
    change: () => nothing,
    candles: () => nothing as never,
    daily: partial<NonNullable<Plug['daily']>>({
      todo: none,
      asset: () => nothing,
      assets: none,
      board: nothing,
      alerts: nothing as never,
    }),
    dangers: none,
    markets: none,
    watchlist: none as never,
    leaving: live(leaving()),
    walkAway: live(leaving(GO)),
    told: none,
    holds: none,
    became: none,
    quote: () => nothing,
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    seen: partial<NonNullable<Plug['seen']>>({
      positions: none,
      orders: none,
      holdings: none,
      account: nothing,
      said: still<boolean>({ is: 'old', value: true, at: 0 }),
    }),
    lines: partial<NonNullable<Plug['lines']>>({
      on: oneLine,
      now: live<Sentence | null>(null),
      soon: live<Soon>('no'),
      dismiss: () => undefined,
    }),
    ...(status ? { safeMoney: partial<NonNullable<Plug['safeMoney']>>({ status }) } : {}),
  });
}

/** The place kept for the one sentence, as both products draw it. */
function Kept({ plug }: { plug: Plug }): JSX.Element {
  const { title, words } = useRoomCard(plug, { trades: plug.positions.read().is === 'known', calm: true });
  return (
    <section aria-label="What needs you">
      <h2>{title}</h2>
      <p className="words">{words}</p>
    </section>
  );
}
type Place = readonly [name: string, draw: (plug: Plug) => JSX.Element, oneLine: boolean];
const PLACES: readonly Place[] = [
  ['Home on the computer', () => <GlassHome under={false} dock={null} />, true],
  ['Home on the phone', () => <PhoneHome under={false} />, false],
  ['the kept place', (plug) => <Kept plug={plug} />, true],
];

interface Shown {
  readonly card: () => string;
  readonly page: () => string;
}
async function on([, draw, oneLine]: Place, status: Live<SafeMoneyStatus> | undefined, look: (at: Shown) => Promise<void> | void) {
  const plug = plugOf(status, [TRADE], oneLine),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    times = partial<NonNullable<House['times']>>({ line: new Line(), word: () => '' });
  try {
    await act(async () =>
      root.render(<HouseIs.Provider value={partial<House>({ plug, open: () => undefined, times })}>{draw(plug)}</HouseIs.Provider>),
    );
    await look({
      card: () => {
        const card = box.querySelector('[aria-label="What needs you"]');
        // Where nothing has to be read the phone has one line in place of the card (#19867).
        if (!card) return box.querySelector('.quiet-line')!.textContent!;
        return `${card.querySelector('h2')!.textContent}: ${card.querySelector('.words')!.textContent}`;
      },
      page: () => box.textContent!,
    });
  } finally {
    await act(async () => root.unmount());
    box.remove();
  }
}
/** What the search beside it says from the same readings. */
function answer(status: Live<SafeMoneyStatus>): string {
  const { daily: _, ...plug } = plugOf(status, [TRADE], true),
    box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined, prepareStop: vi.fn() });
  box.open('Am I safe?');
  const said = box.read().rows[0]!.title;
  box.close();
  return said;
}
const CALM = /You can leave it alone|Nothing needs you now/;
const amountsIn = (words: string): string[] => words.match(/\$[\d,.]*\d/g) ?? [];

describe.each(PLACES)('%s', (...place) => {
  const line = place[0] === 'Home on the phone',
    ALONE = line ? 'You can leave it alone' : `You can leave it alone: ${STAYS}`;
  // Catches: "You can leave it alone. 1 auto-close stays at the exchange." beside "No. Your safe money is $8,000 short." (#19781).
  it.each<[string, Safe, string]>([
    ['all of it', SHORT, 'Your safe money is $8,000 short.'],
    ['cents', safe({ shortfall: '1234.561' }), 'Your safe money is $1,234.57 short.'],
    [
      'some on its way',
      safe({ shortfall: '8000', inTransitToSafe: '2500.519' }),
      'Your safe money is $8,000 short, with $2,500.51 already on its way.',
    ],
  ])('says what is missing as "Am I safe?" says it: %s', async (_, status, sentence) => {
    const said = answer(still(status));
    expect(said.startsWith(`No. ${sentence}`), said).toBe(true);
    await on(place, still(status), ({ card, page }) => {
      expect(page()).not.toMatch(CALM);
      expect(card()).toBe(`What needs you: ${sentence} ${STAYS}`);
      expect(amountsIn(card())).toEqual(amountsIn(said));
    });
  });

  it('says today’s words exactly where it is covered, was never set, or there is none', async () => {
    for (const status of [COVERED, NEVER_SET, null])
      await on(place, status ? still(status) : undefined, ({ card }) => {
        expect(card()).toBe(ALONE);
      });
  });

  it('says nothing calm until the safe money was read, nor where it can’t be, and then the all-clear comes by itself', async () => {
    const now = cell<SafeMoneyStatus>({ is: 'loading' });
    await on(place, now, async ({ card, page }) => {
      for (const one of [
        { is: 'loading' } as const,
        safe({ outsideSafe: null, coming: true }),
        safe({ shortfall: '8000', coming: true }),
        safe({ outsideSafe: null }),
        { is: 'unknown', why: 'TEST' } as const,
      ]) {
        await act(async () => now.set(one));
        expect(page(), JSON.stringify(one)).not.toMatch(CALM);
        const reads = one.is === 'loading' || ('value' in one && !!one.value.coming);
        expect(card(), JSON.stringify(one)).toBe(line && reads ? 'What needs you' : `What needs you: ${STAYS}`);
      }
      await act(async () => now.set(COVERED));
      expect(card()).toBe(ALONE);
    });
  });

  it('hides this amount with the others', async () => {
    const off = openVeil({ read: () => true, watch: () => () => undefined });
    try {
      await on(place, still(SHORT), ({ card, page }) => {
        expect(card()).toBe(`What needs you: Your safe money is $•••• short. ${STAYS}`);
        expect(page()).not.toContain('8,000');
      });
    } finally {
      off();
    }
  });
});

// Catches: a Home without a word about missing safe money at the second visit, beside a trade without an auto-sell (#19820).
describe.each<[string, () => JSX.Element]>([
  ['laptop', () => <GlassHome under={false} dock={null} />],
  ['phone', () => <PhoneHome under={false} />],
])('%s, at a second visit beside a trade without an auto-sell', (_, draw) => {
  const BARE = partial<Position>({ ...TRADE, market: 'BTC-PERP', side: 'long', stop: null });
  /** `said`: what the last visit left behind. */
  async function second(
    status: Live<SafeMoneyStatus> | undefined,
    said: boolean,
    look: (card: () => string | null) => Promise<void> | void,
  ) {
    const base = plugOf(status, [BARE, TRADE], true),
      { walkAway: _go, ...rest } = base,
      plug: Plug = {
        ...rest,
        seen: { ...base.seen!, positions: live([BARE, TRADE]), said: still<boolean>({ is: 'old', value: said, at: 0 }) },
      },
      box = document.body.appendChild(document.createElement('div')),
      root = createRoot(box),
      times = partial<NonNullable<House['times']>>({ line: new Line(), word: () => '' });
    try {
      await act(async () =>
        root.render(<HouseIs.Provider value={partial<House>({ plug, open: () => undefined, times })}>{draw()}</HouseIs.Provider>),
      );
      await look(() => {
        const cards = [...box.querySelectorAll('[aria-label="What needs you"]')];
        expect(cards.length).toBeLessThan(2);
        return cards[0] ? `${cards[0].querySelector('h2')!.textContent}: ${cards[0].querySelector('.words')!.textContent}` : null;
      });
    } finally {
      await act(async () => root.unmount());
      box.remove();
    }
  }
  const CARD = `What needs you: Your safe money is $4,000 short. ${STAYS}`;

  it('says what is missing, though nothing was said last time', async () => {
    await second(still(safe({ target: '4000', shortfall: '4000' })), false, (card) => expect(card()).toBe(CARD));
  });
  it('has no card without safe money, nor where it is covered, also while that is read', async () => {
    for (const status of [undefined, still(NEVER_SET), still(COVERED), still<SafeMoneyStatus>({ is: 'loading' })])
      await second(status, false, (card) => expect(card()).toBeNull());
  });
  it('keeps the place while it is read where it was short last time', async () => {
    const now = cell<SafeMoneyStatus>({ is: 'loading' });
    await second(now, true, async (card) => {
      expect(card()).not.toBeNull();
      await act(async () => now.set(safe({ target: '4000', shortfall: '4000' })));
      expect(card()).toBe(CARD);
    });
  });
});

// Catches: a new trade without a stop that Home hides, because "Later" was pressed on the last one in that coin and Home is still open.
it.each<[string, JSX.Element]>([
  ['laptop', <GlassHome key="home" under={false} dock={null} />],
  ['phone', <PhoneHome key="home" under={false} />],
])('%s: says the sentence of the next trade after Later on the last one, though another stood there meanwhile', async (_, page) => {
  const bare = partial<Sentence>({ id: 'leave:ETH-PERP:no-stop', moment: 'leave', words: 'ETH has no stop.', press: { open: 'walk' } }),
    other = partial<Sentence>({ id: 'day:reached', moment: 'day', words: 'Your limit is reached.', press: null }),
    now = cell<Sentence | null>(is<Sentence | null>(bare)),
    base = plugOf(undefined, [TRADE], true),
    plug: Plug = { ...base, lines: { ...base.lines!, now, ignore: () => now.set(is<Sentence | null>(other)) } },
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    const house = partial<House>({
      plug,
      open: () => undefined,
      times: partial<NonNullable<House['times']>>({ line: new Line(), word: () => '' }),
    });
    await act(async () => root.render(<HouseIs.Provider value={house}>{page}</HouseIs.Provider>));
    expect(box.textContent).toContain(bare.words);
    await act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Later')!.click());
    expect(box.textContent).not.toContain(bare.words);
    await act(async () => now.set(is<Sentence | null>(bare)));
    expect(box.textContent).toContain(bare.words);
  } finally {
    await act(async () => root.unmount());
    box.remove();
  }
});

/** The same reading as one that can go old while Home stands open, and come back. */
function aging<T>(from: Live<T>): { readonly live: Cell<T>; put(now: 'old' | 'known'): void } {
  const one = cell<T>(from.read());
  return {
    live: one,
    put: (now) => {
      const was = one.read();
      if ('value' in was) one.set({ is: now, value: was.value, at: new Date(2026, 11, 24, 14, 30).getTime() });
    },
  };
}
// Catches: "You can leave it alone" on a Home that stands open while the connection is gone, and after it is back before the check has answered.
describe.each(PLACES)('%s, once the account can’t be read any more', (...[name, draw, oneLine]) => {
  it.each(['positions', 'orders', 'dangers', 'account', 'leaving'] as const)(
    'says so instead of the all-clear with %s old, and is calm again after',
    async (which) => {
      const base = plugOf(undefined, [TRADE], oneLine),
        feeds = {
          positions: aging(base.positions),
          orders: aging(base.orders),
          dangers: aging(base.dangers),
          account: aging(base.account),
          leaving: aging(base.leaving!),
        },
        plug: Plug = { ...base, [which]: feeds[which].live },
        box = document.body.appendChild(document.createElement('div')),
        root = createRoot(box),
        times = partial<NonNullable<House['times']>>({ line: new Line(), word: () => '' });
      try {
        await act(async () =>
          root.render(<HouseIs.Provider value={partial<House>({ plug, open: () => undefined, times })}>{draw(plug)}</HouseIs.Provider>),
        );
        expect(box.textContent, name).toMatch(CALM);
        await act(async () => feeds[which].put('old'));
        expect(box.textContent).not.toMatch(CALM);
        expect(box.textContent).toMatch(
          /Your current risk can’t be confirmed\. Your account was last read .*at 14:30\. We keep checking\.|Your account can’t be read right now\./,
        );
        await act(async () => feeds[which].put('known'));
        expect(box.textContent).toMatch(CALM);
        expect(box.textContent).not.toContain('can’t be confirmed');
      } finally {
        await act(async () => root.unmount());
        box.remove();
      }
    },
  );
});
