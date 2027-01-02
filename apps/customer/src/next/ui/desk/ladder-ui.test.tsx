// @vitest-environment happy-dom
/** Several limit orders across a price band, from the ticket to the receipt, on the real rules and an exchange that can turn one down. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { VenueApi } from '../../../features/trade/venue-api';
import { exchange, type Exchange, type Fault } from '../../live/orders/exchange.testkit';
import type { Orders } from '../../live/orders/engine';
import type { Account, Candle, Dec, Draft, Known, Live, Market, Order, Outcome, Plug, Position, Quote, Reviewed } from '../../plug';
import { type DeskEventState, Engine, Shell } from './core';
import { marksOf } from './chart/marks';
import { Stage } from './chart/stage';
import { Laddered } from './Laddered';
import { heldOf, TicketLink, useLink } from './Link';
import { entryOf, madeAt, type Held } from './parts';
import { Ticket } from './parts/Ticket';
import { Review } from './Review';

// What stands beside the order: none of it is a figure of the order.
vi.mock('./parts/Levels', () => ({ AtLevels: () => null }));
vi.mock('./parts/PriceCurve', () => ({ Profile: () => null }));
vi.mock('./parts/DepthCost', () => ({ DepthCost: () => null }));
vi.mock('./parts/Snapshot', () => ({ LastWeek: () => null, Snapshot: () => null }));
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

const CANDLES = Array.from({ length: 200 }, (_, i): Candle => {
  const t = Date.parse('2026-12-13T00:00:00.000Z') - (199 - i) * 3_600_000;
  return { t, o: 50_000, h: 52_000, l: 47_000, c: 50_000, v: 1 };
});

let x: Exchange, tab: Orders, root: Root;
/** The price that the desk last saw. Null: it has been silent since long ago. */
let quote: Known<Quote>;
let held: ReturnType<ReturnType<typeof useLink>['read']>;
let shown: (events: Partial<DeskEventState>) => void;
/** How far their stop usually is from where they start. */
let usual: Dec;
let stage: Stage | null;
/** What the exchange's answer to the last press came to. */
let answer: Outcome | null;
const asked: Draft[] = [];

function Reads() {
  const link = useLink();
  held = link.read();
  link.watch(() => (held = link.read()));
  return null;
}
/** The chart beside the ticket, 800 by 600, on a canvas that draws nothing. */
function Chart({ plug }: { plug: Plug }) {
  const link = useLink(),
    host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const at = host.current!,
      box = new DOMRect(0, 0, 800, 600);
    Object.defineProperties(at, { clientWidth: { value: 800 }, clientHeight: { value: 600 }, getBoundingClientRect: { value: () => box } });
    at.setPointerCapture = () => {};
    const setup = { iv: '1h', style: 'candles', scale: 'linear', volume: false, mine: true, studies: [], vs: [] } as const;
    const s = new Stage(at, [...at.querySelectorAll('canvas')], plug, market, setup, {
      hands: { held: heldOf(link) },
      still: true,
    } as never);
    stage = s;
    return () => s.end();
  }, [plug, link]);
  return (
    <div ref={host}>
      <canvas />
      <canvas />
      <canvas />
    </div>
  );
}
function Desk({ plug, chart }: { plug: Plug; chart: boolean }) {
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
          {chart && <Chart plug={plug} />}
        </TicketLink>
        {draft && <Review draft={draft} close={() => review(null)} accepted={(accepted) => tell({ accepted })} />}
      </Shell.Provider>
    </Engine.Provider>
  );
}
async function desk(positions: Position[] = [], orders: Order[] = [], chart = false) {
  const plug = partial<Plug>({
    usualStop: live(usual),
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
    send: async (reviewed) => (answer = await tab.send(reviewed)),
    candles: () => ({ ...live(CANDLES), older: async () => false }),
    book: () => ({ read: () => ({ is: 'loading' }), watch: () => () => {} }),
  });
  await act(async () => root.render(<Desk plug={plug} chart={chart} />));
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
const choose = (query: string, value: string) =>
  act(async () => {
    const list = document.querySelector<HTMLSelectElement>(query)!;
    list.value = value;
    list.dispatchEvent(new Event('change', { bubbles: true }));
  });
async function margin(leverage: string, mode: 'Cross' | 'Isolated' = 'Cross') {
  // happy-dom has no native popovers. Deliver the browser's toggle events to the real picker.
  const panel = document.querySelector('.ticket .marginPop')!;
  const toggle = (newState: 'open' | 'closed') =>
    act(async () => void panel.dispatchEvent(Object.assign(new Event('toggle'), { newState })));
  await toggle('open');
  await press(mode);
  await act(async () => input('Leverage')!.focus());
  await type('Leverage', leverage);
  await act(async () => input('Leverage')!.blur());
  await toggle('closed');
  expect(text('.ticket .marginFace')).toBe(`${mode} · ${leverage}×`);
  expect(last()).toMatchObject({ leverage, marginMode: mode.toLowerCase() });
}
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
  usual = '0.05';
  stage = null;
  answer = null;
  const pen: object = new Proxy(() => pen, {
    get: (_, key) => (key === 'width' ? 40 : key === Symbol.toPrimitive ? () => 0 : pen),
    set: () => true,
  });
  vi.stubGlobal('Path2D', function () {
    return pen;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => pen as never);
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
  // The charts' one loop runs out before its clock goes.
  await pass(100);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function laddered(positions?: Position[], chart?: boolean) {
  await desk(positions, [], chart);
  await press('limit');
  await press('+ Ladder');
}

describe('the ticket', () => {
  // Catches: fields of a ladder that stand in the way of one order, or that still count for an order after they went out of sight.
  test('is the one of a single order until it is asked for, and again after anything that leaves it', async () => {
    await desk();
    expect(all('+ Ladder')).toHaveLength(0);
    expect(labels()).toEqual(['Size', 'Stop loss price']);
    expect(document.querySelector('form')!.dataset.marketEstimate).toBe('stop');
    await press('limit');
    expect(document.querySelector('form')!.dataset.marketEstimate).toBeUndefined();
    expect(document.querySelector('form')!.dataset.limitEstimate).toBe('stop');
    const rest = labels();
    expect(rest).toEqual(['Limit price', 'Size', 'Stop loss price']);
    expect(document.querySelector('.rungCount')).toBeNull();
    const leaves: [string, () => unknown][] = [
      ['− Ladder', () => press('− Ladder')],
      ['market', async () => (await press('market'), expect(labels()).toEqual(['Size', 'Stop loss price']), press('limit'))],
      [
        'a book price after leaving the ladder',
        async () => {
          await type('To', '48000');
          const before = last();
          await act(async () => shown({ limit: { market: BTC, price: '49100', side: 'short' } }));
          expect(last()).toEqual(before);
          expect(document.activeElement).not.toBe(input('Size'));
          await press('− Ladder');
          await act(async () => shown({ limit: { market: BTC, price: '49000' } }));
          expect(last()).toMatchObject({ do: 'open', kind: 'limit', price: '49000' });
        },
      ],
      ['a limit asked for in ⌘K', () => act(async () => shown({ instruction: { market: BTC, action: 'Buy limit' } }))],
    ];
    for (const [name, leave] of leaves) {
      await press('+ Ladder');
      expect(labels(), name).toEqual(['From', 'To', 'Size', 'Stop loss price']);
      expect(document.querySelector('form')!.dataset.marketEstimate).toBeUndefined();
      expect(document.querySelector('form')!.dataset.limitEstimate).toBeUndefined();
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

  // Catches: an Enter after "+" that adds an order nobody asked for instead of reviewing the ones that stand there.
  test('leaves the cursor in Size when an order is added, and its key never turns the ladder off', async () => {
    await desk();
    const ask = () => act(async () => shown({ instruction: { market: BTC, action: 'Ladder' } }));
    await ask();
    expect(last()).toMatchObject({ do: 'ladder', count: 3 });
    expect(document.activeElement).toBe(input('Size'));
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    document.querySelector('[aria-label="One order more"]')!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    await type('From', '49100');
    await ask();
    expect(last()).toMatchObject({ do: 'ladder', from: '49100', count: 3 });
  });

  // Catches: a digit or an Enter in the leverage panel that goes to the order behind it, or a letter that changes more than the margin.
  test('takes the margin and the leverage from the keyboard, and Shift+Enter asks for exactly those', async () => {
    await desk();
    const panel = document.querySelector('.ticket .marginPop')!;
    await act(async () => void panel.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' })));
    const key = (name: string, more: KeyboardEventInit = {}) =>
      act(async () => {
        const on = panel.contains(document.activeElement) ? document.activeElement! : panel.querySelector('button')!;
        on.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
      });
    await key('i');
    expect(document.activeElement).toBe(input('Leverage'));
    await act(async () => panel.querySelector('button')!.focus());
    await key('5');
    expect(document.activeElement).toBe(input('Leverage'));
    expect(input('Leverage')!.value).toBe('5');
    await key('Enter', { shiftKey: true });
    expect(text('[role=dialog], dialog')).toContain('5×');
    expect(text('[role=dialog], dialog')).toContain('solated');
    expect(answer).toBeNull();
  });

  // Catches: Review moving as a ladder gets its first quote, or space left behind on a single limit order.
  test('reserves the rows for the chosen order count and releases them on leaving Ladder', async () => {
    await laddered();
    const form = document.querySelector('form')!;
    const rows = () => form.style.getPropertyValue('--rung-rows');
    expect(form.dataset.ladderEstimate).toBe('stop');
    expect(rows()).toBe('3');
    for (const height of [4, 3, 3, 4, 4, 5, 5]) {
      await press('+', document.querySelector('[aria-label="One order more"]')!);
      expect(rows()).toBe(String(height));
    }
    await press('− Ladder');
    expect(form.dataset.ladderEstimate).toBeUndefined();
    expect(rows()).toBe('');
    expect(form.dataset.limitEstimate).toBe('stop');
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

  // Catches: a ladder that opens where the price was when somebody last looked at one.
  test('starts from the price of now each time that it is asked for', async () => {
    await laddered();
    expect(last()).toMatchObject({ from: '49500', to: '48500' });
    for (const leave of [() => press('− Ladder'), async () => (await press('market'), press('limit'))]) {
      await leave();
      quote = { ...quote, value: partial<Quote>({ mark: '52000', last: '52000', bid: '51999', ask: '52001' }) } as Known<Quote>;
      await press('+ Ladder');
      expect(last()).toMatchObject({ from: '51480', to: '50440' });
      await press('− Ladder');
      quote = { ...quote, value: partial<Quote>({ mark: '50000', last: '50000', bid: '49999', ask: '50001' }) } as Known<Quote>;
      await press('+ Ladder');
      expect(last()).toMatchObject({ from: '49500', to: '48500' });
    }
  });

  // Catches: a usual stop of one percent counted from the middle of the orders, where it can't stand, so that nobody ever hears of it.
  test('offers the usual stop behind the last of its orders, in the ticket and in the review', async () => {
    usual = '0.01';
    await laddered();
    await press('Stop', document.querySelector('.toggles input')!);
    await type('Size', '3000');
    // 48,500 less one percent.
    expect(text('.ticket .offer')).toContain('Stop loss 48,015, your usual 1.0%');
    await send();
    await pass(1_000);
    expect(text('dialog .offer')).toContain('Stop loss 48,015, your usual 1.0%');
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
    step: (v) => v,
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
      ['Sell 3', '51500', 'from'],
      ['Sell 1', '50500', 'to'],
    ]);
  });

  /** Pulls a line with the mouse, held down until `drop`. */
  const hand = async (key: string) => {
    // The chart fits its prices again after the last pull.
    await pass(500);
    const value = stage!.standing().find((one) => one.key === key)!.value,
      down = stage!.yAt(Number(value)),
      canvas = document.querySelector('canvas')!;
    const fire = (name: string, y: number) =>
      act(async () => {
        canvas.dispatchEvent(new PointerEvent(name, { bubbles: true, button: 0, pointerId: 1, clientX: 300, clientY: y }));
        await vi.advanceTimersByTimeAsync(50);
      });
    return {
      take: () => fire('pointerdown', down),
      to: (price: Dec) => fire('pointermove', down + stage!.yAt(Number(price)) - stage!.yAt(Number(value))),
      drop: () => fire('pointerup', down),
    };
  };
  const escape = () => act(async () => void stage!.key({ key: 'Escape' } as KeyboardEvent as never));
  const lines = () => Object.fromEntries(stage!.standing().flatMap((one) => (one.key === 'last' ? [] : [[one.key, one.value]])));

  // Catches: an end pulled over a price where it can't wait, which took every line of the ladder away and left the hand holding nothing: neither
  // back nor Escape did anything, and the bad price stayed in the ticket.
  test('lets an end be pulled over a price where it can’t wait, and back, and Escape puts it where it was', async () => {
    await laddered(undefined, true);
    await type('Size', '3000');
    await pass(1_000);
    expect(lines()).toEqual({ 'draft-from': '49500', 'draft-rung-1': '49000', 'draft-to': '48500', 'draft-stop': '47530' });
    const from = await hand('draft-from');
    await from.take();
    await from.to('50100');
    expect(input('From')!.value).toBe('50100');
    expect(text('.orderAction')).toContain('At 50,100 it would buy at once');
    expect(lines()).toEqual({ 'draft-from': '50100', 'draft-rung-1': '49300', 'draft-to': '48500', 'draft-stop': '47530' });
    // None of these lines says a size: none was worked out.
    expect(stage!.standing().some((one) => one.key.startsWith('draft') && one.extra)).toBe(false);
    await from.to('49400');
    expect(input('From')!.value).toBe('49400');
    expect(last()).toMatchObject({ from: '49400', to: '48500' });
    expect(tab.preview(last()).problems).toEqual([]);
    await from.to('50100');
    await escape();
    expect(input('From')!.value).toBe('49500');
    expect(last()).toMatchObject({ from: '49500', to: '48500' });
    expect(lines()).toMatchObject({ 'draft-from': '49500', 'draft-to': '48500' });

    // Onto the other end, and past it: the line stays the one that the hand took.
    const past = await hand('draft-from');
    await past.take();
    await past.to('48500');
    expect(lines()).toMatchObject({ 'draft-from': '48500', 'draft-to': '48500' });
    await past.to('48000');
    expect(last()).toMatchObject({ from: '48000', to: '48500' });
    expect(stage!.standing().flatMap((one) => (one.end ? [[one.key, one.name, one.value]] : []))).toEqual([
      ['draft-from', 'Buy 3', '48000'],
      ['draft-to', 'Buy 1', '48500'],
    ]);
    await past.drop();
    expect(last()).toMatchObject({ from: '48000', to: '48500' });
    // Let go where it can't be placed: it stays there to be taken again.
    const again = await hand('draft-to');
    await again.take();
    await again.to('50200');
    await again.drop();
    expect(lines()).toMatchObject({ 'draft-from': '48000', 'draft-to': '50200' });
    const back = await hand('draft-to');
    await back.take();
    await back.to('49000');
    await back.drop();
    expect(last()).toMatchObject({ from: '48000', to: '49000' });
  });

  // Catches: the same for the stop of a single order, pulled above its price for a moment.
  test('lets the stop of one order be pulled over a price where it can’t stand, and back', async () => {
    await desk([], [], true);
    await press('limit');
    await type('Limit price', '49500');
    await type('Stop loss price', '48000');
    await pass(1_000);
    const stop = await hand('draft-stop');
    await stop.take();
    await stop.to('49800');
    expect(input('Stop loss price')!.value).toBe('49800');
    expect(lines()).toMatchObject({ 'draft-stop': '48000', draft: '49500' });
    await stop.to('48200');
    expect(last()).toMatchObject({ do: 'open', stop: '48200' });
    await stop.to('49800');
    await escape();
    expect(last()).toMatchObject({ do: 'open', stop: '48000' });
    expect(lines()).toMatchObject({ 'draft-stop': '48000' });
  });

  // Catches: a cent too little, because the average of the orders was rounded before it was multiplied by all of them.
  test('counts what it would make at another price order by order, to the cent', async () => {
    await laddered();
    await type('Size', '31457');
    const now = onChart();
    expect(now.preview.size).toBe('0.642');
    // 0.642 at 49,900 is 32,035.80. They cost 31,456.00.
    expect(now.preview.value).toBe('31456');
    expect(madeAt(now, entryOf(now)!, '49900')).toBe('579.8');
  });
});

describe('the review and its receipt', () => {
  async function reviewed(leverage?: string) {
    await laddered();
    if (leverage) await margin(leverage);
    await type('Size', '3000');
    await send();
    await pass(1_000);
  }
  const summary = [
    'Buy 0.061 BTC with 3 orders between 48,500 and 49,500.',
    'Each has its own stop loss at 47,530.',
    'Orders are sent in sequence. If one is rejected or unconfirmed, the rest aren’t sent.',
  ].join(' ');
  const confirm = async () => {
    await press('Confirm');
    await pass(3_000);
  };
  const facts = () => [...document.querySelectorAll('dialog .facts .pair')].map((one) => one.textContent);
  const stopSaid = () =>
    [...document.querySelectorAll('.receipt .pair')]
      .map((one) => one.textContent!)
      .find((one) => one.startsWith('Stop loss'))!
      .replace(/^Stop loss/, '');
  const receipt = () => ({
    title: text('.receipt h2'),
    role: document.querySelector('.receipt')!.getAttribute('role'),
    each: [...document.querySelectorAll('.receipt .facts p')].map((one) => (one.className === 'warn' ? '! ' : '') + one.textContent),
  });

  // Catches: a yes to three orders of which only the sum is shown, or a margin and a loss of one of them said as those of all.
  test('says each price and size, the average, the margin and the loss of all of them before the one press', async () => {
    await reviewed();
    expect(text('dialog .statement')).toBe('Set BTC leverage to 1×, cross margin. ' + summary);
    expect(rungs('dialog')).toEqual(THREE);
    expect(facts()).toEqual(
      expect.arrayContaining(['Average if all fill49,008', 'Order value$2,989.50', 'Reserved$20,000.00 → $22,989.50']),
    );
    // 2,989.50 less 0.061 at 47,530 is 90.17. Coming in costs 2.5 in ten thousand (0.75), going out at the stop 5.5 (1.59).
    expect(facts().find((one) => one!.startsWith('Stop loss 47,530'))).toMatch(/−\$92\.5[12]$/);
    expect(facts().some((one) => one!.startsWith('Liquidation'))).toBe(true);
    expect(all('Confirm')).toHaveLength(1);
    expect(all('Confirm')[0]!.textContent).toContain('Confirm buy BTC with 3 orders');
    expect(x.resting(BTC)).toEqual([]);
  });

  // Catches: holding Enter confirms a new review or two clicks reach send before React disables the button. The engine can hide a second call.
  test('ignores held Enter and sends each order once even on a double click and another Enter', async () => {
    // The exchange is already at 5×, so every submission is a rung.
    await reviewed('5');
    expect(text('dialog .statement')).toBe('Buy 0.061 BTC · 3 limit orders');
    expect(rungs('dialog')).toEqual(THREE);
    expect(facts()).toContain('Leverage5× Cross');
    expect(facts().find((one) => one!.startsWith('Stop loss 47,530'))).toMatch(/−\$92\.5[12]$/);
    expect(text('dialog')).toContain('Each order has its own stop loss.');
    expect(text('dialog')).toContain('Orders are sent in sequence. If one is rejected or unconfirmed, the rest aren’t sent.');
    const button = all('Confirm')[0]!;
    const sendOrder = vi.spyOn(tab, 'send');
    const submit = vi.spyOn(x.asked.venue as VenueApi, 'submit');
    const enter = (repeat: boolean) =>
      button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }));
    expect(button.disabled).toBe(false);
    act(() => {
      expect(enter(true)).toBe(false);
    });
    expect(sendOrder).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    act(() => {
      button.click();
      button.click();
    });
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Sending…');
    act(() => {
      enter(false);
      button.click();
    });
    await pass(3_000);
    expect(sendOrder).toHaveBeenCalledTimes(1);
    const keys = submit.mock.calls.map(([key]) => String(key));
    expect(keys.map((key) => key.split(':').at(-1))).toEqual(['r1', 'r2', 'r3']);
    expect(new Set(keys).size).toBe(3);
    expect(x.resting(BTC).flatMap((one) => (one.trigger ? [] : [[one.price, one.amount]]))).toEqual([
      ['49500', '0.021'],
      ['49000', '0.02'],
      ['48500', '0.02'],
    ]);
    expect(rungs('.receipt')).toEqual(THREE);
  });

  // Catches: an unanswered order hides the one already placed or the one never sent. The engine's own tests cannot see the receipt.
  test('shows all three outcomes in the alert when the second order has no answer', async () => {
    await reviewed('5');
    faulty(null, 'cut before');
    await confirm();
    const words = document.querySelector<HTMLElement>('dialog[open] .receipt[role="alert"] .statement')!.innerText;
    expect(answer).toMatchObject({ result: 'unanswered', words });
    expect(words).toContain('Order 1 of 3 (buy 0.021 BTC at 49,500) was placed.');
    expect(words).toMatch(/Order 2 of 3 \(buy 0\.02 BTC at 49,000\) was sent at .+ and has no answer yet: we are asking the exchange\./);
    expect(words).toContain("Order 3 of 3 (buy 0.02 BTC at 48,500) wasn't sent.");
    expect(x.state.submits).toBe(2);
    expect(x.resting(BTC).flatMap((one) => (one.trigger ? [] : [one.price]))).toEqual(['49500']);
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
    expect(facts()).toContain('Stop lossNo stop loss');
    await press('Stop', document.querySelector<HTMLButtonElement>('dialog .offer')!);
    await pass(1_000);
    expect(facts().find((one) => one!.startsWith('Stop loss 46,075'))).toMatch(/−\$/);
    expect(rungs('dialog')).toEqual(read);
  });

  // Catches: a share of what is free that becomes other orders than the ones that were read, once a stop is added in the review. Neither the coins of
  // all of them nor their dollars always come back to the same orders: each of these is a case where one of the two doesn't.
  test.each<[string, string, string, number, string[]]>([
    ['short', '0.65', '1', 2, ['0.005', '0.005']], // its dollars come back as 0.006 and 0.004
    ['short', '2.05', '1', 2, ['0.017', '0.015']], // its coins as 0.016 twice
    ['short', '1.14', '1', 3, ['0.007', '0.005', '0.005']], // neither of them
    ['long', '2.61', '5', 3, ['0.071', '0.07', '0.071']], // neither of them
  ])(
    'keeps the size of every order of a %s of %s percent of what is free at %sx when a stop is added',
    async (side, share, lever, count, sizes) => {
      await laddered();
      if (side === 'short') await press('Sell / Short');
      await press('Stop', document.querySelector('.toggles input')!);
      await margin(lever);
      await choose('[aria-label="Orders"]', String(count));
      await press('USDC', document.querySelector('[aria-label="Size in"]')!);
      await press('% free');
      await type('Size', share);
      expect(last().size.in).toBe('free');
      await send();
      await pass(1_000);
      const read = rungs('dialog');
      expect(read.map((one) => one!.match(/(0\.\d+) BTC$/)![1])).toEqual(sizes);
      await press('Stop', document.querySelector<HTMLButtonElement>('dialog .offer')!);
      await pass(1_000);
      expect(facts().some((one) => /^Stop loss \d/.test(one!))).toBe(true);
      expect(rungs('dialog')).toEqual(read);
      // And these are what goes out.
      await confirm();
      expect(x.resting(BTC).flatMap((one) => (one.trigger ? [] : [one.amount]))).toEqual(sizes);
    },
  );

  // Catches: a leverage that was set first counted as one more order, and a ticket that still holds the same ladder for a second press.
  test('says that all of them are placed, and the ticket is empty for the next one', async () => {
    await reviewed();
    await confirm();
    // The leverage that was set first is told, and is no fourth order.
    expect(receipt()).toEqual({ title: '3 orders placed', role: 'status', each: ['Set BTC leverage to 1×, cross margin.'] });
    expect(rungs('.receipt')).toEqual(THREE);
    // The engine calls nothing protected while all of them wait, and each has its stop with it all the same.
    expect(answer).toMatchObject({ result: 'accepted', protected: false });
    expect(stopSaid()).toBe('47,530 · With each order');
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
      { 'Take profit price': '52000' },
      [null, 'stops', null],
      '1 of 3 orders placed',
      [
        '! Order 1 of 3 (buy 0.021 BTC at 49,500) was placed. The exchange turned down the take profit at 52,000.',
        "! Order 2 of 3 (buy 0.02 BTC at 49,000) wasn't sent.",
        "! Order 3 of 3 (buy 0.02 BTC at 48,500) wasn't sent.",
      ],
    ],
  ])('says what became of each when %s', async (_, fields, plan, title, each) => {
    await laddered();
    await margin('7', 'Isolated');
    if ('Take profit price' in fields) {
      await press('Stop', document.querySelector('.toggles input')!);
      await press('+ Take profit');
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
    expect(said.each[3]).toBe('Set BTC leverage to 7×, isolated margin.');
    expect(x.resting(BTC).filter((one) => !one.trigger)).toHaveLength(1);
  });

  // Catches: "47,530 · With each order" under an order that stands without one, because the exchange turned down its stop and then its cancel too.
  test('never says that a stop is with each order when one of them stands without it', async () => {
    await laddered();
    await type('Size', '3000');
    faulty(null, 'stops', 'cancels');
    await send();
    await pass(1_000);
    await confirm();
    expect(x.resting(BTC).map((one) => !!one.trigger)).toEqual([false]);
    expect(receipt()).toMatchObject({ title: '1 of 3 orders placed', role: 'alert' });
    expect(receipt().each[0]).toMatch(/^! Order 1 of 3 .* was placed\. The exchange turned down the stop loss at 47,530\./);
    expect(stopSaid()).toBe('Not with every order · Check open orders');
    expect(text('.receipt')).not.toContain('With each order');
  });

  // Catches: the same where a target was asked for too. Only one of the two is there, and how many are there doesn't say which.
  test('says that one of the two is missing when it can’t say which', async () => {
    const draft = { do: 'ladder', market: BTC, side: 'long', count: 2, stop: '47530', target: '52000' } as Ladder,
      parts = [
        {
          market: BTC,
          words: 'Order 1 of 2 was placed. The exchange turned down the stop at 47,530.',
          state: 'refused' as const,
          placed: true,
        },
        { market: BTC, words: 'Order 2 of 2 wasn’t sent.', state: 'refused' as const, placed: false },
      ];
    const out = { result: 'accepted', filled: '0', price: null, orders: ['entry', 'target'], protected: false, parts } as const;
    await act(async () => root.render(<Laddered out={out} sealed={partial<Reviewed>({ draft, preview: {} as never })} close={() => {}} />));
    expect(stopSaid()).toBe('A stop loss or a take profit is missing · Check open orders');
  });
});
