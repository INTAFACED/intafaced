// @vitest-environment happy-dom
/** Home where nothing needs them: one quiet line under the trades, and what a stop loss did is said by its name (#19867). TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Account, Event, Exit, Known, Live, Order, Plug, Position, Trade } from '../../plug.ts';
import type { Line as Sentence, Soon } from '../../plug/lines.ts';
import type { Leaving, Walk } from '../../plug/waits.ts';
import { cell } from '../../live/cell.ts';
import { GlassHome, While as WhileOnMac } from '../glass/home.tsx';
import { PhoneHome, While as WhileOnPhone } from '../phone/home.tsx';
import { Opens } from '../phone/opens.ts';
import { BehindSheet } from '../phone/pool.tsx';
import { Line } from '../sheet/moment.ts';
import { HouseIs, type House } from './kit.tsx';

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
const HELD = partial<Position>({
  market: 'ETH-PERP',
  side: 'long',
  size: '1',
  mark: '3000',
  entry: '3000',
  value: '3000',
  profit: '0',
  share: null,
  room: null,
  noLiquidation: true,
  paid: null,
  openedAt: null,
  margin: '600',
  leverage: '5',
  marginMode: 'cross',
  liquidation: null,
  stop: partial<Exit>({ orderId: 's', trigger: '2900', result: null, open: null }),
  target: null,
  guardsRead: 'known',
});
function plugOf(over: Partial<Plug>): Plug {
  return partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: null, blocked: null }) as never,
    account: live(partial<Account>({ equity: '8000' })),
    positions: live([HELD]),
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
    leaving: live(partial<Leaving>({ words: '1 stop loss stays at the exchange.', bare: [] })),
    told: none,
    holds: none,
    became: none,
    quote: () => nothing,
    ...over,
  });
}
async function on(
  plug: Plug,
  draw: (covered: boolean) => JSX.Element,
  look: (box: HTMLElement, cover: () => Promise<void>) => Promise<void>,
) {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    house = partial<House>({
      plug,
      open: () => undefined,
      times: partial<NonNullable<House['times']>>({ line: new Line(), word: () => '' }),
    }),
    show = (covered: boolean) => act(async () => root.render(<HouseIs.Provider value={house}>{draw(covered)}</HouseIs.Provider>));
  try {
    await show(false);
    await look(box, () => show(true));
  } finally {
    await act(async () => root.unmount());
    box.remove();
  }
}

describe.each([true, false])('the phone’s Home, the one sentence switched on: %s', (oneLine) => {
  const phone = (covered: boolean) => (
    <BehindSheet.Provider value={covered}>
      <PhoneHome under={false} />
    </BehindSheet.Provider>
  );
  /** Its parts from the top, as far as this is about them. */
  const parts = (box: HTMLElement): string[] =>
    [...box.querySelectorAll('.needs, .trades, .quiet-line')].map((one) =>
      one.matches('.trades') ? 'trades' : one.matches('.needs') ? `card: ${one.querySelector('h2')!.textContent}` : 'line',
    );
  function visit(said: boolean) {
    const soon = cell<Soon>(is<Soon>('maybe')),
      now = cell<Sentence | null>(is<Sentence | null>(null)),
      orders = cell<never>({ is: 'loading' }),
      plug = plugOf({
        orders,
        seen: partial<NonNullable<Plug['seen']>>({
          positions: none,
          orders: none,
          holdings: none,
          account: nothing,
          said: still<boolean>({ is: 'old', value: said, at: 0 }),
        }),
        lines: partial<NonNullable<Plug['lines']>>({ on: oneLine, now, soon, dismiss: () => undefined }),
      }),
      answer = (line: Sentence | null) =>
        act(async () => {
          orders.set(is([] as never));
          now.set(is<Sentence | null>(line));
          soon.set(is<Soon>('no'));
        });
    return { plug, answer };
  }

  // Catches: a large, nearly empty "Nothing needs you now" over the trades, or one that comes late and pushes what stands under it (#19867).
  it('has the trades first and one line under them, which is there before the answer', async () => {
    const { plug, answer } = visit(false);
    await on(plug, phone, async (box) => {
      expect(parts(box)).toEqual(['trades', 'line']);
      const line = box.querySelector('.quiet-line')!;
      expect(line.textContent).not.toContain('Nothing needs you');
      await answer(null);
      expect(parts(box)).toEqual(['trades', 'line']);
      expect(box.querySelector('.quiet-line')).toBe(line);
      expect(line.textContent).toBe('No pending tasks');
    });
  });

  // Catches: a card under the trades for the two seconds until the trade's own row says that it has no stop loss, seen in a walk.
  it('gives no all-clear beside a trade without a stop loss, and moves nothing while that is read', async () => {
    const { plug, answer } = visit(false),
      stop: Walk = { is: 'not yet', words: 'Not yet', line: 'Your ETH trade has no stop loss.', fix: null },
      bare = { ...plug, positions: live([{ ...HELD, stop: null }]), walkAway: live(partial<Leaving>({ words: '', bare: [], walk: stop })) };
    await on(bare, phone, async (box) => {
      const line = box.querySelector('.quiet-line')!;
      await answer(null);
      expect(parts(box)).toEqual(['trades', 'line']);
      expect(box.querySelector('.quiet-line')).toBe(line);
      expect(line.textContent).toBe('Before you leave');
    });
  });

  // Catches: a card that says a trade has no stop loss and leaves no way to set one.
  it('sets the missing stop loss from Home, at the price the check found, and moves nothing for it', async () => {
    const walk: Walk = {
        is: 'not yet',
        words: 'Not yet',
        line: 'Your ETH trade has no stop loss.',
        fix: { do: 'protect', market: 'ETH-PERP', stop: '2850', target: 'keep' },
        bare: ['ETH-PERP'] as never,
      },
      naked = live([{ ...HELD, stop: null }]),
      away = live(partial<Leaving>({ words: '', bare: [], walk }));
    for (const [said, place] of [
      [false, ['trades', 'line']],
      [true, oneLine ? ['card: Before you leave', 'trades'] : ['trades', 'line']],
    ] as const) {
      const { plug, answer } = visit(said),
        opened: unknown[] = [];
      await on(
        { ...plug, positions: naked, walkAway: away },
        () => <Opens.Provider value={(page) => void opened.push(page)}>{phone(false)}</Opens.Provider>,
        async (box) => {
          await answer(null);
          expect(parts(box)).toEqual(place);
          const buttons = [...box.querySelectorAll('button')].filter((b) => b.textContent === 'Set stop loss' && !b.closest('.trades'));
          expect(buttons).toHaveLength(1);
          await act(async () => buttons[0]!.click());
          expect(opened).toEqual([expect.objectContaining({ k: 'exit', market: 'ETH-PERP', what: 'stop', at: '2850' })]);
        },
      );
      // Whose stops aren't read is never told that one is missing.
      await on(
        { ...plug, positions: live([{ ...HELD, stop: null, guardsRead: 'unknown' as never }]), walkAway: away },
        phone,
        async (box) => {
          await answer(null);
          expect([...box.querySelectorAll('button')].filter((b) => b.textContent === 'Set stop loss' && !b.closest('.trades'))).toEqual([]);
        },
      );
    }
  });

  if (!oneLine) return;
  it('keeps the card over the trades where a sentence comes', async () => {
    const { plug, answer } = visit(true);
    await on(plug, phone, async (box) => {
      expect(parts(box)).toEqual(['card: Account status', 'trades']);
      await answer(partial<Sentence>({ id: 'day:reached', moment: 'day', words: 'Your limit is reached.', press: null }));
      expect(parts(box)).toEqual(['card: Needs you', 'trades']);
    });
  });
  it('moves nothing under a finger where none comes into the kept place, and lets go of it once a sheet lies over Home', async () => {
    const { plug, answer } = visit(true);
    await on(plug, phone, async (box, cover) => {
      await answer(null);
      expect(parts(box)).toEqual(['card: No pending tasks', 'trades']);
      await cover();
      expect(parts(box)).toEqual(['trades', 'line']);
    });
  });
});

describe.each<[string, () => JSX.Element]>([
  ['laptop', () => <WhileOnMac />],
  ['phone', () => <WhileOnPhone quiet={false} />],
])('what happened lately on Home, %s', (_, draw) => {
  const at = Date.now() - 3_600_000,
    sold = partial<Event>({ id: 'last', at, what: 'trade', words: 'ETH-PERP sold', market: 'ETH-PERP', amount: '-50', state: 'done' });
  const row = async (trade: Partial<Trade> | null, event = sold): Promise<string> => {
    const trades = trade
      ? [
          partial<Trade>({
            id: 't',
            market: 'ETH-PERP',
            side: 'long',
            openedAt: at - 1000,
            closedAt: at,
            closingFillId: 'last',
            result: '-50',
            ...trade,
          }),
        ]
      : [];
    let said = '';
    await on(
      plugOf({
        positions: none,
        events: live([event]),
        trades: live(trades),
        change: () =>
          live(
            partial({ from: '100', to: '50', deposits: '0', withdrawals: '0', trading: '-50', coins: '0', funding: '0', fees: '0' }),
          ) as never,
      }),
      draw,
      async (box) => {
        said = box.textContent!;
      },
    );
    return said;
  };

  // Catches: "ETH sold" of a trade that its own stop loss closed while nobody was there (#19867).
  it('names the stop loss or the stop loss that ended a trade', async () => {
    expect(await row({ ended: 'stop' })).toContain('ETH hit its stop loss');
    expect(await row({ ended: 'stop', side: 'short' }, { ...sold, words: 'ETH-PERP bought' })).toContain('ETH hit its stop loss');
  });
  // Catches: "BTC sold" on Home after the exchange had closed the trade by force (a walk of 2 January, project-state#6129).
  it('names a liquidation', async () => {
    expect(await row({ ended: 'liquidation' })).toContain('ETH liquidated');
  });
  it('keeps "ETH sold" where something else closed it, nobody knows what, or it is another order of that trade', async () => {
    for (const trade of [
      null,
      { ended: 'unknown' as const },
      { ended: 'by hand' as const },
      { ended: 'stop' as const, closingFillId: 'another' },
    ]) {
      const said = await row(trade);
      expect(said).toContain('ETH sold');
      expect(said).not.toContain('hit its');
    }
  });
});

describe('the right side of the computer’s Home on the next visit, before the account is read', () => {
  const visit = (kept: Partial<NonNullable<Plug['seen']>>) => {
    const positions = cell<readonly Position[]>({ is: 'loading' }),
      orders = cell<readonly Order[]>({ is: 'loading' }),
      seen = partial<NonNullable<Plug['seen']>>({ holdings: none, account: nothing, positions, orders, ...kept });
    return { positions, orders, plug: plugOf({ positions, orders, seen }) };
  };
  const old = <T,>(value: T): Live<T> => still<T>({ is: 'old', value, at: 0 }),
    home = () => <GlassHome under={false} dock={null} />,
    card = (box: HTMLElement, name: string) => box.querySelector(`[aria-label="${name}"]`);

  // Catches: "Comes next" stretched down the whole column until the account was read, for who had no open trade (#19886).
  it('has "Moving most" from the first moment where no trade was open last time, also while the account can’t be read', async () => {
    const { plug, positions, orders } = visit({ positions: old([]), orders: old([]) });
    await on(plug, home, async (box) => {
      const movers = card(box, 'Moving most');
      expect(movers).not.toBeNull();
      expect(card(box, 'Upcoming')!.className).toContain('short');
      expect(card(box, 'Open positions')).toBeNull();
      await act(async () => positions.set({ is: 'unknown', why: 'It could not be read.' }));
      expect(card(box, 'Moving most')).toBe(movers);
      await act(async () => {
        positions.set(is([]));
        orders.set(is([]));
      });
      expect(card(box, 'Moving most')).toBe(movers);
    });
  });
  it('has the orders of last time in "Upcoming" and says that the newest are being read', async () => {
    const waits = partial<Order>({ id: 'o', market: 'ETH-PERP', side: 'buy', price: '2500', size: '1', filled: '0' });
    const { plug } = visit({ positions: old([]), orders: old([waits]) });
    await on(plug, home, async (box) => {
      expect(card(box, 'Upcoming')!.querySelectorAll('.soon')).toHaveLength(1);
      expect(card(box, 'Upcoming')!.textContent).toMatch(/As of|Reading the newest/);
    });
  });
  it('waits with it where nothing is known of a last visit', async () => {
    await on(visit({}).plug, home, async (box) => expect(card(box, 'Moving most')).toBeNull());
  });
});
