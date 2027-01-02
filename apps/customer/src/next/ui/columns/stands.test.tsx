// @vitest-environment happy-dom
/** What a receipt says of a stop, a trade and an order while the exchange's lists change under it, on the phone and on the Mac. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Danger, Draft, Exit, Hold, Known, Live, Market, Order, Outcome, Owned, Plug, Position, Trade } from '../../plug.ts';
import { Receipt } from '../glass/stage-sure.tsx';
import { HouseIs, type House } from './kit.tsx';
import { Done } from './sure.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
interface Cell<T> extends Live<T> {
  set(next: T, then?: number): void;
  old(next: T, then?: number): void;
}
function cell<T>(value: T, at = 0): Cell<T> {
  let now: Known<T> = { is: 'known', value, at };
  const all = new Set<() => void>(),
    put = (next: Known<T>): void => {
      now = next;
      all.forEach((tell) => tell());
    };
  return {
    read: () => now,
    watch: (tell: () => void) => (all.add(tell), () => void all.delete(tell)),
    /** Read again, a moment after the press. */ set: (next: T, then = SENT + 100) => put({ is: 'known', value: next, at: then }),
    old: (next: T, then = SENT + 100) => put({ is: 'old', value: next, at: then }),
  };
}
const SENT = 1_000,
  BOTH = [
    ['the phone', Done],
    ['the Mac', Receipt],
  ] as const,
  exit = (trigger: string): Exit => partial<Exit>({ orderId: `0x${trigger}`, trigger }),
  short = (stop: string | null, target: string | null = null): Position =>
    partial<Position>({
      market: 'SOL-PERP',
      side: 'short',
      size: '2',
      mark: '60',
      profit: '0',
      stop: stop ? exit(stop) : null,
      target: target ? exit(target) : null,
      guardsRead: 'known',
    }),
  market = (id: string, kind: Market['kind']): Market => partial<Market>({ id, base: 'SOL', kind, priceStep: () => '0.001' }),
  accepted = (more: Partial<Extract<Outcome, { result: 'accepted' }>> = {}): Outcome =>
    ({ result: 'accepted', filled: '0', price: null, orders: ['0x1'], protected: false, ...more }) as Outcome,
  protect = (stop: string, target = 'keep', at = 'SOL-PERP'): Draft => ({ do: 'protect', market: at, stop, target }) as Draft;
const ALONE = 'No action needed';

let root: Root, box: HTMLElement;
const text = (): string => box.textContent ?? '';
const show = (page: JSX.Element, more: Partial<Plug>, open?: House['open']): void => {
  const plug = partial<Plug>({
    who: cell({ as: 'person', name: null, blocked: null }),
    markets: cell([market('SOL-PERP', 'perp'), market('SOL-USDC', 'spot')]),
    dangers: cell([]),
    holds: cell([]),
    told: cell([]),
    quotes: cell({}),
    orders: cell([]),
    positions: cell([]),
    trades: cell([]),
    ...more,
  });
  act(() => root.render(<HouseIs.Provider value={partial<House>({ plug, ...(open ? { open } : {}) })}>{page}</HouseIs.Provider>));
};
/** Long enough that what is missing isn't only late. */
const later = (): void => act(() => void vi.advanceTimersByTime(5_100));
beforeEach(() => {
  vi.useFakeTimers();
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

// Catches: "SOL is closed" with "Comes next: SOL stop 64.67" under it for two seconds, because the receipt comes before the list is read anew (beta, phone).
test('what a trade had stops being announced the moment its receipt says that it is closed', () => {
  const positions = cell<readonly Position[]>([short('64.67', '54.67')]),
    close: Draft = { do: 'close', market: 'SOL-PERP', share: '1', kind: 'market' },
    told = (left: Extract<Outcome, { result: 'accepted' }>['left']): void =>
      show(
        <Done key={String(left?.size)} draft={close} out={accepted({ filled: '2', price: '59.827', left })} words="TEST" since={SENT} />,
        {
          positions,
        },
      );
  told(null);
  expect(text()).toContain('SOL is closed');
  expect(text()).not.toMatch(/SOL (stop|target)|64\.67|54\.67/);
  // What is still open keeps its own.
  told({ side: 'short', size: '1' });
  expect(text()).toContain('SOL position reduced');
  expect(text()).toContain('64.67');
});

for (const [where, Page] of BOTH) {
  // Catches: "ETH is closed" with "Also needs you: ETH has no stop loss, −$9,961.56" under it, because the dangers are from before the press (beta, phone).
  test(`${where}: what a trade without a stop could cost goes with the trade, and an order without an answer stays`, () => {
    const danger = (market: string): Danger =>
        partial<Danger>({
          kind: 'no stop',
          market,
          words: 'TEST',
          title: `${market} has no stop`,
          cost: '900',
          fix: protect('63', 'keep', market),
        }),
      dangers = cell<readonly Danger[]>([danger('SOL-PERP'), danger('ETH-PERP')]),
      positions = cell<readonly Position[]>([short(null)]),
      close: Draft = { do: 'close', market: 'SOL-PERP', share: '1', kind: 'market' },
      told = (left: Extract<Outcome, { result: 'accepted' }>['left'], more: Partial<Plug> = {}): void =>
        show(
          <Page key={String(left?.size)} draft={close} out={accepted({ filled: '2', price: '59.827', left })} words="TEST" since={SENT} />,
          {
            positions,
            dangers,
            ...more,
          },
        );
    told(null);
    expect(text()).toContain('SOL is closed');
    expect(text()).not.toContain('SOL-PERP has no stop');
    expect(text()).toContain('ETH-PERP has no stop');
    told(null, { holds: cell<readonly Hold[]>([partial<Hold>({ market: 'SOL-PERP', since: 1, words: 'TEST' })]) });
    expect(text()).toContain('no answer yet');
    // What is still open keeps its own.
    told({ side: 'short', size: '1' });
    expect(text()).toContain('SOL-PERP has no stop');
  });

  // Catches: "Stop loss placed. Nothing else needs you. You can leave it alone" 25 seconds after another device had closed the trade and the exchange had
  // cancelled that stop (two devices on one account, seen on the beta).
  test(`${where}: a stop stands only as long as the exchange lists it`, () => {
    const positions = cell<readonly Position[]>([short('64.67', '54.67')]);
    show(<Page draft={protect('63')} out={accepted()} words="SOL short: stop at 63." since={SENT} />, { positions });
    // The answer alone says that it was accepted, and nothing else.
    expect(text()).toContain('Your change was accepted');
    expect(text()).toContain('SOL short: stop at 63.');
    // What protected it before the press is nothing to say now.
    expect(text()).not.toContain('Stop loss covers');
    expect(text()).not.toMatch(/stands|leave it alone|No action (?:pending|needed)/);
    act(() => positions.set([short('63', '54.67')]));
    expect(text()).toContain('Stop loss placed');
    if (Page === Done) expect(text()).toContain(ALONE);
    act(() => positions.set([], SENT + 900));
    expect(text()).toContain('SOL is closed');
    expect(text()).toContain('The trade has ended, and its protection with it.');
    expect(text()).not.toMatch(/stands|leave it alone|No action (?:pending|needed)|stop at 63/);
  });

  test(`${where}: the trade had closed before the change of its stop was answered`, () => {
    const positions = cell<readonly Position[]>([]);
    positions.set([]);
    show(<Page draft={protect('63')} out={accepted()} words="SOL short: stop at 63." since={SENT} />, { positions });
    expect(text()).toContain('SOL is closed');
    expect(text()).not.toMatch(/stands|leave it alone|No action (?:pending|needed)|stop at 63/);
  });

  test(`${where}: a stop that is gone while its trade is open is told as gone, and an unread list promises nothing`, () => {
    const positions = cell<readonly Position[]>([]);
    positions.set([short('63')]);
    show(<Page draft={protect('63')} out={accepted()} words="TEST" since={SENT} />, { positions });
    expect(text()).toContain('Stop loss placed');
    act(() => positions.old([short('63')], SENT + 200));
    expect(text()).toContain('Your change was accepted');
    expect(text()).not.toMatch(/stands|leave it alone|No action (?:pending|needed)/);
    act(() => positions.set([{ ...short(null), guardsRead: 'unknown' }], SENT + 300));
    expect(text()).toContain('Your change was accepted');
    // Catches: "Your target isn’t there. Stop loss covers: nothing" for two seconds over a trade that had just ended (two devices on the beta): the exchange's
    // list of orders loses a stop before its list of trades loses the trade.
    act(() => positions.set([short(null)], SENT + 400));
    expect(text()).toContain('Your change was accepted');
    expect(text()).not.toMatch(/isn’t there|Stop loss covers|leave it alone|No action (?:pending|needed)/);
    later();
    expect(text()).toContain('Your stop isn’t there');
    expect(text()).toContain('Stop loss coversNone · No stop loss');
    expect(text()).not.toContain('auto-sell');
    expect(text()).not.toMatch(/No action (?:pending|needed)/);
  });

  test(`${where}: one that was taken away and is listed again isn’t gone, and a lost target is named`, () => {
    const positions = cell<readonly Position[]>([]);
    positions.set([short(null)]);
    show(<Page draft={protect('none')} out={accepted()} words="TEST" since={SENT} />, { positions });
    expect(text()).toContain('Stop loss removed');
    act(() => positions.set([short('70')], SENT + 200));
    later();
    expect(text()).toContain('A stop still stands');
    show(<Page key="both" draft={protect('63', '50')} out={accepted()} words="TEST" since={SENT} />, { positions });
    later();
    expect(text()).toContain('Your target isn’t there');
  });

  test(`${where}: the stop of a coin ends with the coin`, () => {
    const coin = (stop: string | null): Owned =>
        partial<Owned>({ market: 'SOL-USDC', asset: 'SOL', size: '3', stop: stop ? exit(stop) : null, target: null, stopsRead: 'known' }),
      owned = cell<readonly Owned[]>([]);
    owned.set([coin('50')]);
    show(<Page draft={protect('50', 'keep', 'SOL-USDC')} out={accepted()} words="TEST" since={SENT} />, { owned });
    expect(text()).toContain('Stop loss placed');
    act(() => owned.set([], SENT + 200));
    expect(text()).toContain('No SOL is left here');
    expect(text()).not.toMatch(/stands|leave it alone|No action (?:pending|needed)/);
  });

  // Catches: "Your stop isn’t there. Look at SOL before you leave it alone" over a stop that has just sold the coin: the sale goes in whole steps, and the
  // crumb that is left stays listed without a stop (#23233).
  test(`${where}: a stop that has sold the coin says so, and never that it is missing`, () => {
    const coin = (size: string, more: Partial<Owned>): Owned =>
        partial<Owned>({ market: 'SOL-USDC', asset: 'SOL', size, stop: null, target: null, stopsRead: 'known', ...more }),
      owned = cell<readonly Owned[]>([]),
      page = (key: string) => (
        <Page key={key} draft={protect('147', 'keep', 'SOL-USDC')} out={accepted()} words="Once SOL trades at 147" since={SENT} />
      );
    owned.set([coin('3.997', { stop: exit('147') })]);
    show(page('crumb'), { owned });
    expect(text()).toContain('Stop loss placed');
    act(() => owned.set([coin('0.007', { sold: { orders: ['0x1'], rest: false } })], SENT + 200));
    later();
    expect(text()).toContain('Your stop loss sold');
    expect(text()).toContain('The SOL left here is too little to sell.');
    expect(text()).not.toMatch(/isn’t there|leave it alone|Once SOL trades|No action (?:pending|needed)/);
    // The balance from before the sale is no coin without a stop yet. One that lasts is.
    owned.set([coin('3.997', { sold: { orders: ['0x1'], rest: true } })], SENT + 200);
    show(page('rest'), { owned });
    expect(text()).toContain('Your stop loss sold');
    expect(text()).not.toContain('has no stop loss');
    later();
    expect(text()).toContain('The SOL still here has no stop loss.');
    // Another stop that sold says nothing about this one.
    act(() => owned.set([coin('3.997', { sold: { orders: ['0xold'], rest: true } })], SENT + 300));
    expect(text()).toContain('Your stop isn’t there');
  });

  // Catches: "SOL short is open. You can leave it alone" over a trade that another device has closed, and "closed" over one that isn't in the list yet.
  test(`${where}: a trade is open only as long as it is listed`, () => {
    const positions = cell<readonly Position[]>([]),
      trades = cell<readonly Trade[]>([]),
      open = { do: 'open', market: 'SOL-PERP', side: 'short', kind: 'market' } as Draft,
      out = accepted({ filled: '2', price: '59.827', left: { side: 'short', size: '2' } });
    positions.set([]);
    show(<Page draft={open} out={out} words="TEST" since={SENT} />, { positions, trades });
    expect(text()).toContain('SOL short is open');
    expect(text()).not.toMatch(/is closed|leave it alone|No action (?:pending|needed)/);
    act(() => positions.set([short('64.67')], SENT + 200));
    if (Page === Done) expect(text()).toContain(ALONE);
    act(() => positions.set([], SENT + 300));
    expect(text()).toContain('SOL is closed');
    expect(text()).not.toMatch(/is open|leave it alone|No action (?:pending|needed)/);
    // Opened again after a reload: the trade isn't there any more, and the list of trades has its end.
    trades.set([partial<Trade>({ market: 'SOL-PERP', side: 'short', closedAt: SENT + 250 })]);
    show(<Page key="again" draft={open} out={out} words="TEST" since={SENT} />, { positions, trades });
    expect(text()).toContain('SOL is closed');
  });

  // Catches: the end of the trade that a turn closed, taken for the end of the one that it opened.
  test(`${where}: a turn whose new side isn’t listed yet has closed nothing but the old one`, () => {
    const positions = cell<readonly Position[]>([]),
      trades = cell<readonly Trade[]>([partial<Trade>({ market: 'SOL-PERP', side: 'long', closedAt: SENT + 50, result: '1' })]),
      records = cell([partial<NonNullable<ReturnType<typeof turn>>>(turn())]);
    positions.set([]);
    show(
      <Page
        draft={{ do: 'flip', market: 'SOL-PERP' }}
        out={accepted({ filled: '2', price: '59', orders: ['0x1'] })}
        words="TEST"
        since={SENT}
      />,
      {
        positions,
        trades,
        records,
      } as never,
    );
    expect(text()).toContain('SOL short is open');
    expect(text()).not.toMatch(/SOL is closed|leave it alone|No action (?:pending|needed)/);
  });

  test(`${where}: an order that doesn’t wait any more isn’t said to wait`, () => {
    const orders = cell<readonly Order[]>([]),
      limit = { do: 'open', market: 'SOL-PERP', side: 'long', kind: 'limit', price: '40' } as Draft;
    orders.set([partial<Order>({ id: '0x1', market: 'SOL-PERP' })]);
    show(<Page draft={limit} out={accepted()} words="SOL long at 40." since={SENT} />, { orders });
    expect(text()).toContain('It waits for your price');
    if (Page === Done) expect(text()).toContain(ALONE);
    act(() => orders.set([], SENT + 200));
    expect(text()).toContain('It doesn’t wait any more');
    expect(text()).not.toMatch(/It waits|leave it alone|No action (?:pending|needed)|SOL long at 40/);
  });

  // Catches: "It doesn’t wait any more" over a buy that rested at the exchange, because the answer took longer than the five seconds that were counted from
  // the press, and the only list there was came from before the exchange had the order (#19217). Whoever reads that sends it again.
  test(`${where}: an order whose answer came late isn’t told as gone by a list from before it`, () => {
    const orders = cell<readonly Order[]>([]),
      answered = SENT + 20_000,
      limit = { do: 'open', market: 'SOL-PERP', side: 'long', kind: 'limit', price: '40' } as Draft;
    vi.setSystemTime(answered);
    // Read while the order was on its way.
    orders.set([], SENT + 9_000);
    show(<Page draft={limit} out={accepted()} words="SOL long at 40." since={SENT} heard={answered} />, { orders });
    expect(text()).toContain('It waits for your price');
    // Long after that, on a machine where the next list takes its time.
    later();
    expect(text()).toContain('It waits for your price');
    act(() => orders.set([partial<Order>({ id: '0x1', market: 'SOL-PERP' })], answered + 5_000));
    expect(text()).toContain('It waits for your price');
    // It was listed, and then it isn't: now it is gone.
    act(() => orders.set([], answered + 6_000));
    expect(text()).toContain('It doesn’t wait any more');
  });
  test(`${where}: an order that no list ever had is told as gone by one that came long enough after its answer`, () => {
    const orders = cell<readonly Order[]>([]),
      limit = { do: 'open', market: 'SOL-PERP', side: 'long', kind: 'limit', price: '40' } as Draft;
    vi.setSystemTime(SENT + 20_000);
    show(<Page draft={limit} out={accepted()} words="SOL long at 40." since={SENT} heard={SENT + 20_000} />, { orders });
    act(() => orders.set([], SENT + 20_100));
    expect(text()).toContain('It waits for your price');
    later();
    act(() => orders.set([], SENT + 25_100));
    expect(text()).toContain('It doesn’t wait any more');
  });
  // The same late answer, of a stop: "Your stop isn’t there" over one that stands.
  test(`${where}: a stop whose answer came late isn’t told as missing by a list from before it`, () => {
    const positions = cell<readonly Position[]>([]);
    vi.setSystemTime(SENT + 20_000);
    positions.set([short(null)], SENT + 9_000);
    show(<Page draft={protect('63')} out={accepted()} words="TEST" since={SENT} heard={SENT + 20_000} />, { positions });
    later();
    expect(text()).toContain('Your change was accepted');
    act(() => positions.set([short('63')], SENT + 25_200));
    expect(text()).toContain('Stop loss placed');
  });

  // Catches: "Every trade is closed. Nothing else needs you. You can leave it alone" over an order that can open a trade while nobody looks (beta, phone).
  test(`${where}: closing everything names the order that still waits, and leads to cancelling exactly that one`, () => {
    const order = (id: string, more: Partial<Order> = {}): Order =>
        partial<Order>({
          id,
          market: 'XRP-PERP',
          side: 'buy',
          kind: 'limit',
          size: '657',
          filled: '0',
          price: '0.76',
          trigger: null,
          closesOnly: false,
          ...more,
        }),
      orders = cell<readonly Order[]>([]),
      positions = cell<readonly Position[]>([]),
      opened: unknown[] = [],
      out = accepted({ filled: '100', parts: [{ market: 'SOL-PERP', words: 'SOL short 2 closed', state: 'done' }] });
    positions.set([]);
    // The stop of that order opens nothing, a coin is no trade, and what waited where a trade closed is cancelled by the close itself.
    orders.set([
      order('0xa'),
      order('0xb', { closesOnly: true, role: 'stop', waitsFor: '0xa' }),
      order('0xc', { market: 'SOL-USDC' }),
      order('0xd', { market: 'SOL-PERP' }),
    ]);
    show(
      <Page draft={{ do: 'close all' }} out={out} words="TEST" since={SENT} />,
      { orders, positions, markets: cell([market('SOL-PERP', 'perp'), partial<Market>({ ...market('XRP-PERP', 'perp'), base: 'XRP' })]) },
      (...page) => void opened.push(page),
    );
    expect(text()).toContain('Every trade is closed');
    expect(text()).toContain('Your order to buy 657 XRP at 0.760 still waits, and can open a new trade.');
    expect(text()).not.toContain(ALONE);
    act(() => [...box.querySelectorAll('button')].find((x) => x.textContent?.includes('Cancel the XRP order'))!.click());
    expect(JSON.stringify(opened)).toContain('{"do":"cancel","orders":["0xa"],"market":"XRP-PERP"}');
    act(() => orders.set([], SENT + 200));
    expect(text()).not.toMatch(/still waits|Cancel the/);
    if (Page === Done) expect(text()).toContain(ALONE);
  });
}
const turn = () => ({
  id: '0x1',
  market: 'SOL-PERP',
  side: 'sell' as const,
  did: 'opened' as const,
  size: '2',
  price: '59',
  fills: [],
  fee: { amount: '0', asset: 'USDC' },
  state: 'filled' as const,
  brings: null,
  at: SENT,
  from: SENT,
});

test('the phone promises nothing while nobody could read what needs somebody', () => {
  const positions = cell<readonly Position[]>([]),
    unread = { is: 'unknown', why: 'TEST' } as const;
  positions.set([short('63')]);
  show(<Done draft={protect('63')} out={accepted()} words="TEST" since={SENT} />, {
    positions,
    dangers: { read: () => unread, watch: () => () => {} },
  });
  expect(text()).toContain('Stop loss placed');
  expect(text()).not.toContain(ALONE);
});

const OPENED = { do: 'open', market: 'SOL-PERP', side: 'long', size: '1', kind: 'market', stop: 'none', target: 'none' } as never as Draft,
  LONG = partial<Position>({ market: 'SOL-PERP', side: 'long', size: '1' }),
  ELSEWHERE = 'Switch back to the account that placed this order to see its receipt.';
// Catches: what the other account has in that market, read as what became of this order, because somebody switched while the page was open.
test.each(BOTH)('%s: a receipt stays with the account that placed its order', (_, Page) => {
  const used = cell({ used: '0xone' }),
    more = partial<Plug>({
      person: partial<NonNullable<Plug['person']>>({ wallets: used as never }),
      positions: cell([LONG]),
    });
  show(<Page draft={OPENED} out={accepted({ filled: '1', price: '60' })} words="TEST" since={Date.now()} />, more);
  expect(text()).toMatch(/SOL/);
  expect(text()).not.toContain('Switch back');
  act(() => used.set({ used: '0xtwo' }));
  expect(text()).toBe((Page === Done ? 'Receipt' : '') + ELSEWHERE);
  act(() => used.set({ used: '0xone' }));
  expect(text()).toMatch(/SOL/);
  expect(text()).not.toContain('Switch back');
});

// Catches: the same where the switch came while the answer was still on its way, so the page opened only in the other account.
test.each(BOTH)('%s: a receipt that opens after the switch says whose it is, and a refusal stays readable', (_, Page) => {
  const noticeScope = cell<string | null>('TEST two'),
    page = (draft: Draft, out: Outcome): string => {
      show(<Page draft={draft} out={out} words="TEST" since={Date.now()} scope="TEST one" />, { noticeScope, positions: cell([LONG]) });
      return text();
    };
  expect(page(OPENED, accepted({ filled: '1', price: '60' }))).toContain(ELSEWHERE);
  expect(page({ do: 'close all' }, accepted())).toContain(ELSEWHERE);
  expect(page(OPENED, { result: 'unanswered', words: 'TEST' })).toContain('Don’t send it again. Switch back to that account');
  expect(page(OPENED, { result: 'refused', code: 'TEST.no', words: 'TEST margin is short.' })).toContain('TEST margin is short.');
  act(() => noticeScope.set('TEST one'));
  expect(page(OPENED, accepted({ filled: '1', price: '60' }))).not.toContain('Switch back');
});
