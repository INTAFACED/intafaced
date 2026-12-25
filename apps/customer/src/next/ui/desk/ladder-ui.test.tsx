// @vitest-environment happy-dom
/** Several limit orders across a price band, from the ticket to the receipt, on the real rules and an exchange that can turn one down. TEST figures. */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { VenueApi } from '../../../features/trade/venue-api';
import { exchange, type Exchange, type Fault } from '../../live/orders/exchange.testkit';
import type { Orders } from '../../live/orders/engine';
import type { Account, Draft, Known, Live, Market, Order, Plug, Position, Quote } from '../../plug';
import { type DeskEventState, Engine, Shell } from './core';
import { marksOf } from './chart/marks';
import { TicketLink, useLink } from './Link';
import { entryOf, type Held } from './parts';
import { Ticket } from './parts/Ticket';
import { Review } from './Review';

// What stands beside the order: none of it is a figure of the order.
vi.mock('./parts/Levels', () => ({ AtLevels: () => null, Profile: () => null }));
vi.mock('./parts/DepthCost', () => ({ DepthCost: () => null }));
vi.mock('./parts/Snapshot', () => ({ Snapshot: () => null }));
vi.mock('./parts/PriceStudy', () => ({ StopHistory: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: Date.now() };
  return { read: () => known, watch: () => () => {} };
};
const BTC = 'BTC-PERP';
const market: Market = {
  id: BTC,
  base: 'BTC',
  quote: 'USDC',
  name: null,
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 40,
  sizeStep: '0.001',
  priceStep: () => '1',
  minValue: '10',
};
const account = partial<Account>({ equity: '100000', free: '80000', marginUsed: '0' });
type Ladder = Extract<Draft, { do: 'ladder' }>;
/** 3,000 USDC over 49,500, 49,000 and 48,500 in steps of 0.001: 0.02 each, and what is left over buys one step more at the first. Worth 2,989.50. */
const THREE = ['149,5000.021 BTC', '249,0000.02 BTC', '348,5000.02 BTC'];

let x: Exchange, tab: Orders, root: Root;
/** The price that the desk last saw. Null: it has been silent since long ago. */
let quote: Known<Quote>;
let held: ReturnType<ReturnType<typeof useLink>['read']>;
let shown: (events: Partial<DeskEventState>) => void;
const asked: Draft[] = [];

function Reads() {
  const link = useLink();
  held = link.read();
  link.watch(() => (held = link.read()));
  return null;
}
function Desk({ plug }: { plug: Plug }) {
  const [draft, review] = useState<Draft | null>(null),
    [events, tell] = useState<Partial<DeskEventState>>({});
  shown = tell;
  const shell = { market: BTC, limit: null, accepted: null, instruction: null, popup: () => {}, tell: () => {}, go: () => {}, review };
  return (
    <Engine.Provider value={plug}>
      <Shell.Provider value={{ ...shell, ...events } as never}>
        <TicketLink>
          <Reads />
          <Ticket m={market} />
        </TicketLink>
        {draft && <Review draft={draft} close={() => review(null)} accepted={(accepted) => tell({ accepted })} />}
      </Shell.Provider>
    </Engine.Provider>
  );
}
async function desk(positions: Position[] = [], orders: Order[] = []) {
  const plug = partial<Plug>({
    usualStop: live('0.05'),
    mode: 'test',
    who: live({ as: 'person', name: 'TEST', blocked: null }),
    markets: live([market]),
    quote: () => ({ read: () => quote, watch: () => () => {} }),
    account: live(account),
    positions: live(positions),
    orders: live(orders),
    fills: live([]),
    holds: tab.holds,
    preview: (draft) => {
      asked.push(draft);
      return tab.preview(draft);
    },
    review: tab.review,
    send: (reviewed) => tab.send(reviewed),
  });
  await act(async () => root.render(<Desk plug={plug} />));
}
const pass = async (ms: number) => {
  for (let gone = 0; gone < ms; gone += 100) await act(async () => vi.advanceTimersByTimeAsync(100));
};
const all = (words: string) => [...document.querySelectorAll('button')].filter((one) => one.textContent!.startsWith(words));
const press = (words: string, on = all(words)[0]!) => act(async () => on.click());
const input = (name: string) => document.querySelector<HTMLInputElement>(`[data-label="${name}"] input`);
const labels = () => [...document.querySelectorAll('.ticket .field')].map((one) => one.getAttribute('data-label'));
const type = (name: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(name), value);
    input(name)!.dispatchEvent(new Event('input', { bubbles: true }));
  });
const send = () => act(async () => document.querySelector('form')!.requestSubmit());
const last = () => asked.at(-1) as Ladder;
const text = (query: string) => document.querySelector(query)?.textContent ?? '';
const rungs = (within: string) => [...document.querySelectorAll(`${within} .rungs li`)].map((one) => one.textContent);
/** What goes wrong with each action on its way, one after the other. After the last one nothing does. */
const faulty = (...plan: (Fault | null)[]) => {
  let sent = 0;
  x.state.onTheWay = () => {
    const fault = plan[sent++];
    if (fault) x.faults.set(BTC, fault);
    else x.faults.delete(BTC);
  };
};

beforeEach(async () => {
  vi.useFakeTimers({
    now: Date.parse('2026-12-13T00:00:00.000Z'),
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
  asked.length = 0;
  held = null;
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  x = exchange();
  tab = x.tab();
  const now = () => partial<Quote>({ mark: '50000', last: '50000', bid: '49999', ask: '50001' });
  quote = { is: 'known', value: now(), at: Date.now() + 3_600_000 };
  // The market is read once before anybody looks, as on the desk.
  const read = tab.review({ do: 'cancel', orders: 'all', market: BTC });
  await pass(1_000);
  await read;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});
async function laddered(positions?: Position[]) {
  await desk(positions);
  await press('limit');
  await press('+ Ladder');
}

describe('the ticket', () => {
  // Catches: fields of a ladder that stand in the way of one order, or that still count for an order after they went out of sight.
  test('is the one of a single order until it is asked for, and again after anything that leaves it', async () => {
    await desk();
    expect(all('+ Ladder')).toHaveLength(0);
    expect(labels()).toEqual(['Size', 'Stop price']);
    await press('limit');
    const rest = labels();
    expect(rest).toEqual(['Limit price', 'Size', 'Stop price']);
    expect(document.querySelector('.rungCount')).toBeNull();
    const leaves: [string, () => unknown][] = [
      ['− Ladder', () => press('− Ladder')],
      ['market', async () => (await press('market'), expect(labels()).toEqual(['Size', 'Stop price']), press('limit'))],
      ['a book price', () => act(async () => shown({ limit: { market: BTC, price: '49000' } }))],
      ['a limit asked for in ⌘K', () => act(async () => shown({ instruction: { market: BTC, action: 'Buy limit' } }))],
    ];
    for (const [name, leave] of leaves) {
      await press('+ Ladder');
      expect(labels(), name).toEqual(['From', 'To', 'Size', 'Stop price']);
      await type('From', '49100');
      await press('+', document.querySelector('[aria-label="One order more"]')!);
      expect(last(), name).toMatchObject({ do: 'ladder', from: '49100', count: 4 });
      await leave();
      expect(labels(), name).toEqual(rest);
      expect(last(), name).toMatchObject({ do: 'open', kind: 'limit' });
      // Nothing of it is still there the next time.
      await press('+ Ladder');
      expect(last(), name).toMatchObject({ do: 'ladder', from: '49500', to: '48500', count: 3 });
      await press('− Ladder');
    }
  });

  // Catches: a band on the side where its orders fill at once, or a stop that stands between them.
  test('starts where every order waits, on both sides, with a stop behind the last of them', async () => {
    await laddered();
    expect(last()).toEqual({
      do: 'ladder',
      market: BTC,
      side: 'long',
      size: { in: 'quote', amount: '500' },
      from: '49500',
      to: '48500',
      count: 3,
      leverage: expect.any(String),
      lasts: 'rests',
      stop: '47530',
      target: 'none',
    });
    expect(tab.preview(last()).problems).toEqual([]);
    // Going through a field is no wish of its own: the other side starts where it waits too.
    await act(async () => input('From')!.focus());
    await press('Sell / Short');
    expect(last()).toMatchObject({ side: 'short', from: '50500', to: '51500', stop: '52530' });
    expect(tab.preview(last()).problems).toEqual([]);
    // What was typed for a sale would buy at once. It starts again, and is never sent that way.
    await type('To', '52000');
    expect(last()).toMatchObject({ from: '50500', to: '52000', stop: '53040' });
    await press('Buy / Long');
    expect(last()).toMatchObject({ side: 'long', from: '49500', to: '48500' });
  });

  // Catches: the mark far from the book of a thin market, where one percent below it is still above what somebody asks for.
  test('counts from the book where the mark is far off it', async () => {
    quote = { ...quote, value: partial<Quote>({ mark: '50000', last: '48000', bid: '47999', ask: '48001' }) } as Known<Quote>;
    await laddered();
    expect(last()).toMatchObject({ from: '47519', to: '46559' });
  });

  // Catches: a ladder still behind a close, which would open more instead, and the stop of the position taken for one between its orders.
  test('beside a position it keeps its stop behind its last order, and Reduce only is a plain close', async () => {
    await laddered([
      partial<Position>({
        market: BTC,
        side: 'long',
        size: '0.1',
        entry: '50000',
        mark: '50000',
        guardsRead: 'known',
        guards: [{ kind: 'stop', orderId: 's', trigger: '49000', covers: '0.1', state: 'armed', rests: 'exchange' }],
        stop: { orderId: 's', trigger: '49000', result: '-101', open: '-100' },
        target: null,
      }),
    ]);
    expect(last()).toMatchObject({ do: 'ladder', stop: '47530' });
    await press('Reduce only', document.querySelector('.toggles input')!);
    expect(labels()).toEqual(['Limit price', 'Close']);
    expect(last()).toMatchObject({ do: 'close', kind: 'limit', share: '0.5' });
    expect(document.querySelector('.rungCount')).toBeNull();
    expect(all('+ Ladder')).toHaveLength(0);
  });

  // Catches: a ticket that shows other orders than the ones that the review is asked for.
  test('shows every order, their average and what all of them come to, and asks to review exactly those', async () => {
    await laddered();
    await type('Size', '3000');
    expect(rungs('.ticket')).toEqual(THREE);
    const shows = text('.estimate');
    expect(shows).toContain('3 orders · average49,008');
    expect(shows).toContain('0.061 BTCSize step $2,989.50');
    expect(shows).toContain('If all 3 fill');
    expect(text('.orderAction .cta')).toContain('Review · 3-step long');
    await send();
    await pass(1_000);
    expect(text('dialog')).toContain('Buy BTC with 3 orders');
  });
});

/** The ticket as it stands, as the chart gets it. */
const onChart = (): Held => ({ draft: held!.draft, preview: held!.preview, move: () => {} });
const drawn = (h: Held) =>
  marksOf({
    unsure: false,
    orders: [],
    alerts: [],
    waits: [],
    typed: null,
    held: h,
    cash: (v) => v,
    share: (v) => v,
    size: (v) => v,
  });

describe('the chart', () => {
  // Catches: one line for a ladder of three, a line that looks as if it stood at the exchange already, or an end that moves the other one.
  test('draws every order of the ladder and its stop as not placed yet, and moves the end that is pulled', async () => {
    await laddered();
    const marks = drawn(onChart());
    expect(marks.map(({ kind, name, value, extra, firm, drag, end }) => [kind, name, value, extra, firm, drag, end])).toEqual([
      ['draft', 'Buy 1', '49500', '0.004', false, true, 'from'],
      ['draft', 'Buy 2', '49000', '0.003', false, false, undefined],
      ['draft', 'Buy 3', '48500', '0.003', false, true, 'to'],
      ['draft stop', 'Stop', '47530', undefined, false, true, undefined],
    ]);
    expect(new Set(marks.map((one) => one.key)).size).toBe(4);
    // What it would make at another price is counted from the average of all of them, never from the price of now.
    expect(entryOf(onChart())).toBe(held!.preview.average);
    await act(async () => held!.moveEnd('to', '48000'));
    expect(last()).toMatchObject({ from: '49500', to: '48000' });
    // A sale meets the lower end first, whichever field it stands in.
    await press('Sell / Short');
    await type('From', '51500');
    await type('To', '50500');
    expect(drawn(onChart()).flatMap((one) => (one.end ? [[one.name, one.value, one.end]] : []))).toEqual([
      ['Sell 1', '50500', 'to'],
      ['Sell 3', '51500', 'from'],
    ]);
  });
});

describe('the review and its receipt', () => {
  async function reviewed(fields: Record<string, string> = {}) {
    await laddered();
    for (const [name, value] of Object.entries({ Size: '3000', ...fields })) await type(name, value);
    await send();
    await pass(1_000);
  }
  const confirm = async () => {
    await press('Confirm');
    await pass(3_000);
  };
  const facts = () => [...document.querySelectorAll('dialog .facts .pair')].map((one) => one.textContent);
  const receipt = () => ({
    title: text('.receipt h2'),
    role: document.querySelector('.receipt')!.getAttribute('role'),
    each: [...document.querySelectorAll('.receipt .facts p')].map((one) => (one.className === 'warn' ? '! ' : '') + one.textContent),
  });

  // Catches: a yes to three orders of which only the sum is shown, or a margin and a loss of one of them said as those of all.
  test('says each price and size, the average, the margin and the loss of all of them before the one press', async () => {
    await reviewed();
    expect(rungs('dialog')).toEqual(THREE);
    expect(facts()).toEqual(
      expect.arrayContaining(['Average if all fill49,008', 'Order value$2,989.50', 'Set aside$20,000.00 → $22,989.50']),
    );
    // 2,989.50 less 0.061 at 47,530 is 90.17. Coming in costs 2.5 in ten thousand (0.75), going out at the stop 5.5 (1.59).
    expect(facts().find((one) => one!.startsWith('Stop 47,530'))).toMatch(/−\$92\.5[12]$/);
    expect(facts().some((one) => one!.startsWith('Liquidation'))).toBe(true);
    expect(all('Confirm')).toHaveLength(1);
    expect(all('Confirm')[0]!.textContent).toContain('Confirm buy BTC with 3 orders');
    expect(x.resting(BTC)).toEqual([]);
  });

  // Catches: a price that stopped long ago, and all orders of a ladder sent on it: only a single order was asked about it.
  test('sends nothing on a price that stopped, also when it stopped after the button woke', async () => {
    await reviewed();
    const submit = vi.spyOn(x.asked.venue as VenueApi, 'submit');
    const button = all('Confirm')[0]!;
    expect(button.disabled).toBe(false);
    quote = { ...quote, at: Date.now() - 60_000 } as Known<Quote>;
    await press('Confirm', button);
    await pass(3_000);
    expect(submit).not.toHaveBeenCalled();
    expect(text('dialog')).toContain('Not sent: the price had stopped updating');
  });

  // Catches: other sizes than the ones that were read, because a stop was added in the review: the dollars go evenly over the prices, coins would not.
  test('takes the usual stop along without another order than was read', async () => {
    await laddered();
    await press('Stop', document.querySelector('.toggles input')!);
    await type('Size', '30000');
    await send();
    await pass(1_000);
    const read = rungs('dialog');
    expect(new Set(read.map((one) => one!.slice(7))).size).toBeGreaterThan(1);
    expect(facts()).toContain('StopNo stop');
    await press('Stop', document.querySelector<HTMLButtonElement>('dialog .offer')!);
    await pass(1_000);
    expect(facts().find((one) => one!.startsWith('Stop 46,5'))).toMatch(/−\$/);
    expect(rungs('dialog')).toEqual(read);
  });

  // Catches: a leverage that was set first counted as one more order, and a ticket that still holds the same ladder for a second press.
  test('says that all of them are placed, and the ticket is empty for the next one', async () => {
    await reviewed();
    await confirm();
    // The leverage that was set first is told, and is no fourth order.
    expect(receipt()).toEqual({ title: '3 orders placed', role: 'status', each: ['Set your leverage in BTC to 1x, cross margin.'] });
    expect(rungs('.receipt')).toEqual(THREE);
    expect(x.resting(BTC).filter((one) => !one.trigger)).toHaveLength(3);
    expect(all('− Ladder')).toHaveLength(0);
    expect(input('Size')!.value).toBe('');
  });

  // Catches: "3 orders placed" over a hole, a leverage that was set first counted as an order (2 of 3 for one), and an order that stands without
  // its target left out of the count, so that somebody places it once more.
  test.each<[string, Record<string, string>, (Fault | null)[], string, string[]]>([
    [
      'the second is turned down, and the leverage went first',
      {},
      [null, null, 'orders'],
      '1 of 3 orders placed',
      [
        'Order 1 of 3 (buy 0.021 BTC at 49,500) was placed.',
        "! Order 2 of 3 (buy 0.02 BTC at 49,000) wasn't placed. Not today.",
        "! Order 3 of 3 (buy 0.02 BTC at 48,500) wasn't sent.",
      ],
    ],
    [
      'the first stands without its target',
      { 'Target price': '52000' },
      [null, 'stops', null],
      '1 of 3 orders placed',
      [
        '! Order 1 of 3 (buy 0.021 BTC at 49,500) was placed. The exchange turned down the target at 52,000.',
        "! Order 2 of 3 (buy 0.02 BTC at 49,000) wasn't sent.",
        "! Order 3 of 3 (buy 0.02 BTC at 48,500) wasn't sent.",
      ],
    ],
  ])('says what became of each when %s', async (_, fields, plan, title, each) => {
    await laddered();
    const lever = document.querySelector<HTMLSelectElement>('[aria-label="Leverage"]')!;
    await act(async () => {
      lever.value = '7';
      lever.dispatchEvent(new Event('change', { bubbles: true }));
    });
    if ('Target price' in fields) {
      await press('Stop', document.querySelector('.toggles input')!);
      await press('+ Target');
    }
    for (const [name, value] of Object.entries({ Size: '3000', ...fields })) await type(name, value);
    faulty(...plan);
    await send();
    await pass(1_000);
    await confirm();
    const said = receipt();
    expect(said.title).toBe(title);
    expect(said.role).toBe('alert');
    expect(said.each.slice(0, 3)).toEqual(each);
    expect(said.each[3]).toMatch(/^Set your leverage in BTC to 7x/);
    expect(x.resting(BTC).filter((one) => !one.trigger)).toHaveLength(1);
  });
});
