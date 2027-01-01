// @vitest-environment happy-dom
/** Phone Activity, money moves and receipts. TEST figures. */
import { Activity, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Dec, Known, Live, Market, Plug, Position, Quote, Trade } from '../../plug.ts';
import type { Deal } from '../../plug/deal.ts';
import type { Asset, Board } from '../../plug/markets.ts';
import type { Activity as ActivityData, ActivityAsk, Day, Drawn, Line, Money, MoneyPreview, Way, Where } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { LineIs } from '../columns/lists.tsx';
import { ShiftForm } from './forms.tsx';
import { Opens } from './opens.ts';
import { ActivityRoom } from './rooms.tsx';
import { MarketsList } from './room-markets.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
function cell<T>(value?: T): Live<T> & { set(next: T, is?: 'old' | 'known'): void } {
  let now: Known<T> = value === undefined ? { is: 'loading' } : { is: 'known', value, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => all.delete(tell)),
    set(next, is = 'known') {
      now = { is, value: next, at: 0 };
      all.forEach((tell) => tell());
    },
  };
}
const noon = (ago: number): number => new Date(2026, 11, 24 - ago, 12).getTime(),
  line = (id: string, what: Line['what'], ago: number, effect: Dec, fee: Dec = '0'): Line =>
    partial<Line>({ id, at: noon(ago), what, words: `TEST ${id}`, more: null, asset: 'USDC', amount: effect, effect, fee, state: 'done' }),
  day = (ago: number, booked: Dec): Day =>
    partial<Day>({
      at: new Date(noon(ago)).setHours(0, 0, 0, 0),
      booked,
      cents: Number(booked).toFixed(2),
      closed: booked,
      funding: '0',
      fees: '0',
      won: 0,
      lost: 1,
    });
/** On both days what was sent out cost a fee, which is no line of a trade. The older one lies before the month. */
const lines = [
  line('lost', 'trade', 1, '-535.66'),
  line('sent', 'withdrawal', 1, '-106', '6'),
  line('won', 'trade', 60, '12.345678901234567891'),
  line('moved', 'transfer', 60, '-1', '1'),
  line('paid', 'funding', 60, '-0.25'),
];
let drawn: ReturnType<typeof cell<Drawn>>, root: Root, box: HTMLElement;
/** The one reading that the page draws from: its days and the trades that ended. */
const read = (days: readonly Day[], trades: readonly Trade[] = []): void =>
  act(() => drawn.set({ days, weeks: [], trades, untold: [], lines, more: false, gaps: [] }));
/** What stands beside the name of each day, from the newest on. */
const sums = (): (string | null)[] => [...box.querySelectorAll('.dayof .ttl')].map((t) => t.querySelector('span')?.textContent ?? null),
  pick = (name: string): void =>
    act(() => [...box.querySelectorAll<HTMLElement>('[role=tab]')].find((b) => b.textContent === name)!.click());
const enter = (): void => {
  vi.useFakeTimers({ toFake: ['Date'], now: noon(0) });
  drawn = cell<Drawn>();
  const all = new Map<string, ReturnType<Money['activity']>>(),
    activity = ({ what = 'all' }: ActivityAsk = {}): ReturnType<Money['activity']> => {
      const of = { trades: ['trade'], money: ['withdrawal', 'transfer'], funding: ['funding'], all: null }[what],
        own = lines.filter((l) => !of || of.includes(l.what)),
        is = all.get(what) ?? {
          ...cell(partial<ActivityData>({ lines: own, gaps: [], more: false })),
          older: () => Promise.resolve(false),
        };
      all.set(what, is);
      return is;
    },
    plug = partial<Plug>({
      markets: cell([]),
      money: partial<Money>({ activity }),
      seen: partial<Plug['seen'] & object>({ activity: drawn }),
    });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <ActivityRoom />
      </HouseIs.Provider>,
    ),
  );
};
const leave = (): void => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
};
beforeEach(enter);
afterEach(leave);

// Catches: a phone reporting all fees included when the wallet history is incomplete.
test('marks a missing fee on its own day and keeps earlier exact days', () => {
  read([day(60, '11.10'), { ...day(1, '-541.66'), missingFees: 1 }, day(0, '0')]);
  expect(sums()).toEqual(['Fee unknown', 'trades and fees +$11.10']);
  expect(box.querySelector('.lead-in')?.textContent).toContain('Known subtotal');
  expect(box.querySelector('.lead-in')?.textContent).toContain('1 network fee missing');
  expect(box.textContent).not.toContain('all fees inside');
  expect(box.textContent).toContain('Closed before fees −$541.66');
  read([{ ...day(60, '11.10'), missingFees: 1 }, day(1, '-541.66'), day(0, '0')]);
  expect(box.querySelector('.lead-in')?.textContent).not.toContain('Known subtotal');
  expect(sums()).toEqual(['trades and fees −$541.66', 'Fee unknown']);
});

// Catches: "Yesterday −$535.66" for eight seconds on an account with a long history, and then −$541.66 over the same lines (24 Dec 2026).
test.each(['All', 'Trades'])('under %s a day has no sum until its own is read, and never another one before it', (name) => {
  pick(name);
  expect(box.textContent).toContain('Yesterday');
  expect(sums()).toEqual([null, null]);
  // Catches: "+$12.35" or "+$12.10" on a day before the month that came to +$11.10, because its lines leave out what a transfer cost.
  read([day(60, '11.095678901234567891'), day(1, '-541.66'), day(0, '0')]);
  // Under All money moved on those days, too, and the figure says that it isn't that.
  const named = name === 'All' ? 'trades and fees ' : '';
  expect(sums()).toEqual([`${named}−$541.66`, `${named}+$11.10`]);
  // and the figure on top is of the last thirty days alone
  expect(box.querySelector('.lead-in')?.textContent).toContain('−$541.66');
});

test('money that only moved has no sum, and funding is the sum of its payments', () => {
  read([day(1, '-541.66'), day(0, '0')]);
  pick('Money');
  expect(sums()).toEqual([null, null]);
  pick('Funding');
  expect(sums()).toEqual(['−$0.25']);
});

// Catches: a remembered empty month or a break-even close inviting someone to make a first trade.
test('the phone checks the whole history before saying no trade has ended yet', () => {
  const zero = { ...day(0, '0'), lost: 0 },
    empty: Drawn = { days: [zero], weeks: [], lines: [], trades: [], untold: [], more: false, gaps: [] },
    lead = () => box.querySelector('.lead-in')?.textContent;
  act(() => drawn.set(empty, 'old'));
  expect(lead()).toContain('Checking your trades');
  act(() => drawn.set({ ...empty, untold: [{ market: 'ETH-PERP', at: noon(60) }] }));
  expect(lead()).toContain('No trade ended in 30 days');
  act(() => drawn.set({ ...empty, untold: [{ market: 'ETH-PERP', at: noon(0) }] }));
  expect(lead()).toContain('no longer lists every trade');
  act(() =>
    drawn.set({
      ...empty,
      days: [{ ...zero, won: 1 }],
      trades: [partial<Trade>({ id: 'win', closedAt: noon(0), result: '1' })],
      untold: [{ market: 'ETH-PERP', at: noon(0) }],
    }),
  );
  expect(lead()).toContain('1 won');
  expect(lead()).toContain('some trades missing');
  read([zero], [partial<Trade>({ id: 'flat', closedAt: noon(0), result: '0' })]);
  expect(lead()).toContain('Closed trades broke even');
  read([zero]);
  expect(lead()).toContain('No trade has ended yet');
});

// Catches: "0 won, 0 lost" beside −$210,294.25, for parts that were closed of trades that are still open (seen on the beta).
test('a sum that came from closed parts says that no closed trades in full', () => {
  const closed = (of: Dec): Day => partial<Day>({ ...day(0, of), closed: of, won: 0, lost: 0 });
  read([closed('-210294.25')]);
  expect(box.textContent).toContain('No trade has ended in full yetall fees inside');
  expect(box.textContent).not.toContain('0 won');
  read([closed('0')]);
  expect(box.textContent).toContain('No trade has ended yet');
  // the month says nothing about a trade that ended before it
  read([closed('0')], [partial<Trade>({ id: 'TEST', closedAt: noon(60), result: '5' })]);
  expect(box.textContent).toContain('No trade ended in 30 days');
  expect(box.textContent).not.toContain('yet');
});

// Catches: "No trade has ended in full yet" over two trades that a copy closed (#22497).
test('what a copy closed is said to be the copy’s, and the count beside own trades says whose it is', () => {
  const copied = { ...day(0, '-28.1'), closed: '-24.39', ideas: '-24.39', fees: '-3.71', lost: 0 },
    lead = () => box.querySelector('.lead-in')?.textContent;
  read([copied]);
  expect(lead()).toContain('−$28.10');
  expect(lead()).toContain('Closed by your ideas and copies');
  expect(lead()).not.toContain('No trade');
  read([{ ...copied, closed: '-19.39', won: 1 }], [partial<Trade>({ id: 'own', closedAt: noon(0), result: '5' })]);
  expect(lead()).toContain('Your own trades1 won0 lost');
});

// Catches: <Activity> re-show or sort change shrinking MarketsList back to 14 rows and clamping saved scroll position.
test('phone MarketsList expands 14 -> 40 on first mount and never shrinks back to 14 on Activity re-show or sort change', () => {
  const frames: FrameRequestCallback[] = [];
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.push(cb);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const assets: Asset[] = Array.from({ length: 60 }, (_, i) =>
    partial<Asset>({ id: `A${i}`, symbol: `A${i}`, name: `Asset ${i}`, group: 'crypto', main: `A${i}-PERP`, markets: [`A${i}-PERP`] }),
  );
  const markets: Market[] = assets.map((a) =>
    partial<Market>({ id: a.main, base: a.symbol, quote: 'USD', kind: 'perp', group: 'crypto', open: true, priceStep: () => '0.01' }),
  );
  const quotes = Object.fromEntries(assets.map((a) => [a.main, partial<Quote>({ mark: '100', change24h: '0.02' })]));
  const board = partial<Board>({ rows: {} });
  const mPlug = partial<Plug>({
    markets: cell(markets),
    quotes: cell(quotes),
    watchlist: cell<readonly string[]>([]),
    daily: partial<NonNullable<Plug['daily']>>({ assets: cell(assets), board: cell(board), paths: () => cell({}) }),
  });
  const host = document.body.appendChild(document.createElement('div'));
  const mRoot = createRoot(host);
  const draw = (mode: 'visible' | 'hidden') =>
    act(() =>
      mRoot.render(
        <HouseIs.Provider value={partial<House>({ plug: mPlug, open: () => {} })}>
          <Activity mode={mode}>
            <MarketsList at={-1} />
          </Activity>
        </HouseIs.Provider>,
      ),
    );
  const count = () => host.querySelectorAll('.row').length;
  try {
    draw('visible');
    expect(count()).toBe(14);
    act(() => {
      for (const fn of frames.splice(0)) fn(16);
    });
    expect(count()).toBe(40);
    // Hiding and revealing via <Activity> must keep 40 rows without shrinking to 14.
    draw('hidden');
    draw('visible');
    expect(count()).toBe(40);
    // Changing sort resets to 40 (never 14).
    const upTab = [...host.querySelectorAll<HTMLElement>('[role=tab]')].find((el) => el.textContent === 'Up')!;
    act(() => upTab.click());
    expect(count()).toBe(40);
  } finally {
    act(() => mRoot.unmount());
    host.remove();
    vi.stubGlobal('requestAnimationFrame', origRaf);
    vi.stubGlobal('cancelAnimationFrame', origCancel);
  }
});

function show(page: ReactNode, data: Partial<Plug>) {
  const open = vi.fn(),
    plug = partial<Plug>({ markets: cell([]), ...data });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, open })}>
        <Opens.Provider value={open}>{page}</Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
  return open;
}

// Catches: a phone Activity line could open the coin but not its trade (#17843).
// The same market can have two finished trades meeting at a reversal and a third one open.
test('Activity follows the named trade, then the trade open at the time of an unnamed fill', () => {
  const market = 'ETH-PERP',
    at = noon(0),
    piece = { ...line('piece', 'trade', 0, '1'), market },
    trade = (id: string, openedAt: number, closedAt: number) =>
      partial<Trade>({ id, market, openedAt, closedAt, size: '1', side: 'long', entry: '99', exit: '100', result: '1' }),
    trades = cell([trade('second', at, at + 60_000), trade('first', at - 60_000, at)]),
    activity = { ...cell<ActivityData>(), older: async () => false },
    open = show(<LineIs id={piece.id} />, {
      positions: cell([partial<Position>({ market, openedAt: at + 120_000 })]),
      money: partial<Money>({ activity: () => activity, trades }),
      deal: () => cell<Deal>(),
    });
  const visit = (item: Line, id: string | null) => {
    act(() => activity.set(partial<ActivityData>({ lines: [item] })));
    const link = box.querySelector<HTMLButtonElement>('button[data-id="deal"]');
    expect(link).not.toBeNull();
    open.mockClear();
    act(() => link!.click());
    expect(open.mock.calls[0]?.[3]).toEqual({ k: 'deal', market, id });
  };
  visit({ ...piece, trade: 'first' }, 'first');
  visit({ ...piece, at: at + 30_000 }, 'second');
  visit({ ...piece, at: at + 130_000 }, null);
  act(() => activity.set(partial<ActivityData>({ lines: [{ ...piece, at: at + 90_000 }] })));
  expect(box.querySelector('button[data-id="deal"]')).toBeNull();
});

// Catches: From or To selecting the wrong side of a money move. The draft type allows both directions.
// Exercise the two labelled groups together, including when one side takes the other's place.
test('the two Move groups agree with the reviewed direction and changing source clears the amount', () => {
  const way = (from: Where, to: Where, most: string) => partial<Way>({ from, to, asset: 'USDC', most }),
    money = partial<Money>({
      ways: cell([way('trading', 'spending', '80'), way('spending', 'trading', '40'), way('spending', 'wallet', '20')]),
      preview: () => partial<MoneyPreview>({ problems: [] }),
    }),
    open = show(<ShiftForm from="trading" to="spending" at={2} />, {
      money,
      account: cell<Account>(),
      holdings: cell([]),
      positions: cell([]),
      who: cell({ as: 'person' as const, name: null, blocked: null }),
    });
  const side = (name: string, selected: string) => {
      const group = box.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`)!;
      expect(group.innerText).toContain(name);
      expect(group.querySelector('[aria-pressed="true"]')?.textContent).toBe(selected);
      return group;
    },
    press = (name: string, inGroup: HTMLElement = box) =>
      act(() => [...inGroup.querySelectorAll('button')].find((b) => b.textContent === name)!.click()),
    review = (from: Where, to: Where, amount: string) => {
      press('Review');
      expect(open).toHaveBeenLastCalledWith({ k: 'suremoney', draft: { do: 'move', asset: 'USDC', from, to, amount } }, 2);
    };
  press('50%');
  review('trading', 'spending', '40');
  press('Spending', side('From', 'Trading'));
  side('From', 'Spending');
  press('Review');
  expect(open).toHaveBeenCalledOnce();
  press('50%');
  press('Wallet', side('To', 'Trading'));
  side('To', 'Wallet');
  review('spending', 'wallet', '10');
});

// Catches: a day's sole trade rounded independently of the day on the phone (#20104).
test('a single result uses the cents on its day, without replacing a different result', () => {
  pick('Trades');
  read([{ ...day(60, '12.345678901234567891'), cents: '12.34' }, day(1, '-541.66')]);
  const cells = [...box.querySelectorAll('.dayof .told')].map((row) => row.textContent);
  expect(cells[0]).toContain('−$535.66');
  expect(cells[1]).toContain('+$12.34');
});

// Catches: a close the exchange forced, told on the phone as an ordinary sale, on its line and on the sheet it opens (#20330).
test('a close the exchange forced says so on its line and on its sheet, and an ordinary one does not', () => {
  const sold = { ...line('sold', 'trade', 0, '-57.05'), words: 'ETH-PERP sold', market: 'ETH-PERP' },
    told = (item: Line) => {
      const activity = { ...cell(partial<ActivityData>({ lines: [item], gaps: [], more: false })), older: async () => false },
        money = partial<Money>({ activity: () => activity, trades: cell<readonly Trade[]>([]) });
      show(<ActivityRoom />, { money });
      const row = box.querySelector('.told')?.textContent;
      show(<LineIs id={item.id} />, { money });
      return [row, box.textContent];
    };
  for (const words of told({ ...sold, liquidation: true })) expect(words).toContain('ETH sold · Liquidation');
  for (const words of told(sold)) {
    expect(words).toContain('ETH sold');
    expect(words).not.toContain('Liquidation');
  }
});

// Catches: "Yesterday −$535.66" above "−$541.66" with nothing that says why: the trade began on a day before.
test('a day that ends a trade from before it says what that trade counts, and no other day does', () => {
  const said = 'What a trade made counts everything it paid since its first day, also before this one.',
    show = (openedAt: number): string | null => {
      const sold = { ...line('sold', 'trade', 1, '-535.66'), words: 'ETH-PERP sold', market: 'ETH-PERP', more: '1 at 2000', trade: 'eth' },
        trade = partial<Trade>({ id: 'eth', market: 'ETH-PERP', size: '1', openedAt, closedAt: noon(1), result: '-541.66' }),
        now = partial<ActivityData>({ lines: [sold], gaps: [], more: false }),
        plug = partial<Plug>({
          markets: cell([]),
          money: partial<Money>({ activity: () => ({ ...cell(now), older: () => Promise.resolve(false) }) }),
          seen: partial<Plug['seen'] & object>({ activity: drawn }),
        });
      act(() => drawn.set({ days: [day(1, '-535.66')], weeks: [], trades: [trade], untold: [], lines: [sold], more: false, gaps: [] }));
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <ActivityRoom />
          </HouseIs.Provider>,
        ),
      );
      return box.querySelector('.dayof')!.textContent;
    };
  expect(show(noon(3))).toMatch(new RegExp(`−\\$535\\.66.*−\\$541\\.66.*${said}`));
  expect(show(noon(1) - 3_600_000)).not.toContain(said);
});

// Catches: "all fees inside" and "Nothing yet" on the phone for the minutes in which funding is taken and its rate isn't published (#21876).
test('funding that is taken and not told yet says so, on its line, on its day and on top', () => {
  const waits = partial<Line>({
    ...line('waits', 'funding', 0, '0'),
    words: 'Funding for 11:00',
    market: null,
    amount: null,
    effect: null,
    pending: true,
  });
  lines.unshift(waits);
  leave();
  enter();
  try {
    read([day(1, '-541.66'), { ...day(0, '0'), pending: 1 }]);
    expect(box.querySelector('.dayof')?.textContent).toMatch(/1 amount pending.*Funding for 11:00.*amount pending/);
    expect(box.querySelector('.lead-in')?.textContent).toContain('1 amount pending');
    expect(box.textContent).not.toContain('all fees inside');
    pick('Funding');
    expect(box.querySelector('.dayof')?.textContent).toMatch(/1 amount pending.*Funding for 11:00.*amount pending/);
    expect(box.textContent).not.toContain('$0.00');
  } finally {
    lines.shift();
  }
});
