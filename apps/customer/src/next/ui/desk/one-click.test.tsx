// @vitest-environment happy-dom
/** One-click trading: the switch, one press on the ticket's key, on a row of the book and beside a price in the chart, and taking it back. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Book as Depth,
  Draft,
  Known,
  Live,
  Market,
  Outcome,
  Plug,
  Position,
  Preview,
  Quote,
  Refused,
  Reviewed,
  Setting,
  Told,
  Underway,
} from '../../plug';
import { keeper } from '../../live/kept';
import { agreedAs, AT_ONCE_MOST } from '../../base/at-once';
import { Engine, Shell, type Popup } from './core';
import { TicketLink } from './Link';
import { Late, OneClick } from './one-click';
import { OneClickAsk, OneClickSetting } from './one-click-go';
import { Book } from './parts/Book';
import { Ticket } from './parts/Ticket';
import { SentLine } from './SentLine';

vi.mock('./parts/Levels', () => ({ AtLevels: () => null }));
vi.mock('./parts/PriceCurve', () => ({ Profile: () => null }));
vi.mock('./parts/DepthCost', () => ({ DepthCost: () => null }));
vi.mock('./parts/Snapshot', () => ({ LastWeek: () => null, Snapshot: () => null }));
vi.mock('./boxes/Boxes', () => ({ useBench: () => ({ store: { read: () => ({ desk: { boxes: {} } }), show: () => {}, add: () => {} } }) }));
vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AGREED = agreedAs({ market: false, most: AT_ONCE_MOST });
const partial = <T,>(some: Partial<T>): T => some as T;
function feed<T>(first: T) {
  let now = { is: 'known', value: first, at: Date.now() } as Known<T>;
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch: (run: () => void) => (watchers.add(run), () => void watchers.delete(run)),
    set(value: T, at = Date.now()) {
      now = { is: 'known', value, at } as Known<T>;
      for (const run of watchers) run();
    },
  };
}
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
const free = { equity: '100000', free: '90000', marginUsed: '0' };
let quotes = feed(partial<Quote>({ mark: '100', last: '100', bid: '99.95', ask: '100.05' })),
  positions = feed<readonly Position[]>([]),
  kept: ReturnType<typeof keeper>,
  says: Partial<Preview> = {},
  reads: (draft: Draft) => Promise<Partial<Reviewed> | Refused> = async () => ({}),
  answers: (reviewed: Reviewed, underway?: Underway) => Promise<Outcome>;
let reviewed = 0;
const sent: { draft: Draft; atOnce: boolean }[] = [];
const rests: Outcome = { result: 'accepted', filled: '0', price: null, orders: ['a'], protected: false };
const looked = (draft: Draft): Preview => {
  const size = draft.do === 'open' ? (draft.size.in === 'base' ? draft.size.amount : draft.size.in === 'quote' ? '5' : '1') : null;
  return partial<Preview>({
    problems: [],
    effect: 'opens',
    size,
    value: '500',
    price: '100',
    liquidation: { before: null, after: null },
    before: free,
    after: free,
    ...says,
  } as Preview);
};
const levels = (from: number, by: number) => [0, 1, 2].map((i) => ({ price: (from + i * by).toFixed(2), size: '7' }));
/** Each test has a desk of its own. */
let plug: Plug;
const makePlug = () => {
  const plug = partial<Plug>({
    mode: 'practice',
    who: feed({ as: 'person', name: 'TEST', blocked: null }) as never,
    markets: feed([market]) as never,
    quote: () => quotes as Live<Quote>,
    book: () => feed(partial<Depth>({ asks: levels(100.05, 0.01), bids: levels(99.95, -0.01) })) as never,
    candles: () => ({ ...feed([]), older: async () => false }) as never,
    trades: feed([]) as never,
    prints: () => feed([]) as never,
    account: feed(free) as never,
    orders: feed([]) as never,
    fills: feed([]) as never,
    holds: feed([]) as never,
    setting: () => feed<Setting>({ leverage: '1', marginMode: 'cross' }),
    kept: (name, first) => kept(name, first),
    preview: looked,
    async review(draft) {
      const said = await reads(draft);
      if ('refused' in said) return said as Refused;
      return { id: `review ${++reviewed}`, draft, words: 'TEST', until: Date.now() + 30_000, preview: looked(draft), ...said } as Reviewed;
    },
    send(reviewed, underway) {
      sent.push({ draft: reviewed.draft, atOnce: !!underway?.atOnce });
      return answers(reviewed, underway);
    },
  });
  Object.defineProperties(plug, { positions: { get: () => positions } });
  return plug;
};
const review = vi.fn(),
  at = vi.fn(),
  tell = vi.fn();
function Desk({ tickets = 1 }: { tickets?: number }) {
  const [popped, popup] = useState<Popup | null>(null);
  const shell = {
    market: market.id,
    review,
    tell,
    popup,
    at,
    go: () => {},
    prepare: () => {},
    limit: null,
    instruction: null,
    accepted: null,
  };
  return (
    <Engine.Provider value={plug}>
      <Shell.Provider value={shell as never}>
        <TicketLink>
          <OneClickSetting />
          {Array.from({ length: tickets }, (_, i) => (
            <Ticket key={i} seat={'s' + i} m={market} />
          ))}
          <Book m={market} />
          <OneClick part="chart" m={market} price="98.00" />
          <SentLine />
        </TicketLink>
        {popped === 'oneClick' && <OneClickAsk />}
      </Shell.Provider>
    </Engine.Provider>
  );
}
let root: Root;
const render = (tickets = 1) => act(async () => root.render(<Desk tickets={tickets} />));
beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(readonly tell: (all: unknown[]) => void) {}
      observe(): void {
        this.tell([{ contentRect: { width: 300, height: 480 } }]);
      }
      disconnect(): void {}
    },
  );
  quotes = feed(partial<Quote>({ mark: '100', last: '100', bid: '99.95', ask: '100.05' }));
  positions = feed<readonly Position[]>([]);
  localStorage.clear();
  window.innerWidth = 1710;
  kept = keeper({ read: () => 'TEST', watch: () => () => {} });
  says = {};
  reads = async () => ({});
  answers = async (_, underway) => (underway?.left(), rests);
  sent.length = 0;
  for (const one of [review, at, tell]) one.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
  plug = makePlug();
  root = createRoot(document.getElementById('root')!);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent === words);
const click = (on: Element | undefined | null, detail = 1) =>
  act(async () => void on!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })));
const type = (label: string, value: string) =>
  act(async () => {
    const field = document.querySelector<HTMLInputElement>(`[data-label="${label}"] input`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const key = () => document.querySelector<HTMLButtonElement>('.orderAction .cta')!;
const row = (price: string) => document.querySelector<HTMLButtonElement>(`.ladder [data-price="${price}"]`)!;
const said = () =>
  [...document.querySelectorAll('.sentOne .sentWords')]
    .map((one) => (one.children.length ? [...one.children].map((part) => part.textContent).join(' · ') : one.textContent))
    .join(' | ');
const LOST = 'Buy 5 X: no answer from the exchange yet · It may be open. Don’t send it again.';
async function turnOn() {
  await click(document.querySelector('.ticketPreferences button'));
  await click(button('Turn it on'));
  await act(Late.prefetch);
}
/** Size 5, a limit at 97: $485. */
async function ready() {
  await turnOn();
  await click(button('limit'));
  await type('Limit price', '97');
  await type('Size', '500');
  await later(600);
}

describe('one-click trading', () => {
  // Catches: anything leaving without its review before somebody asked for that, or a yes that was never read.
  it('is off until it is switched on, and says first what that changes', async () => {
    await click(button('limit'));
    await type('Size', '500');
    await later(600);
    expect(key().textContent).toContain('Review');
    await click(row('99.94'));
    expect(at).toHaveBeenCalledWith('99.94', 'X-PERP');
    await click(document.querySelector('.ticketPreferences button'));
    expect(document.body.textContent).toContain('up to $10,000');
    expect(AGREED).toContain(AT_ONCE_MOST);
    await click(button('Keep it off'));
    expect(document.querySelector('.oneClick')).toBeNull();
    // The sentence stands under the key, never against its last word.
    expect(document.querySelector('.ticketPreferences > small')!.previousElementSibling!.className).toBe('spread');
    expect(sent).toEqual([]);
  });

  // Catches: another size, side or stop going out than the one beside the key, or its stop staying behind.
  it('sends from the key what stands beside it, once, and takes it back with one press', async () => {
    await ready();
    expect(key().textContent).toBe('Buy 5 X now');
    expect(document.querySelector('.orderAction .oneClick')!.textContent).toContain('Buy 5 X at 97.00 · SL 95.06');
    await click(key());
    await click(key(), 2);
    await later(100);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      atOnce: true,
      draft: { do: 'open', side: 'long', kind: 'limit', price: '97', stop: '95.06', size: { in: 'base', amount: '5' } },
    });
    expect(review).not.toHaveBeenCalled();
    expect(said()).toBe('Placed: Buy 5 X at 97.000 · SL 95.060 on fill');
    await click(button('Take it back'));
    await later(10);
    expect(sent[1]!.draft).toEqual({ do: 'cancel', orders: ['a'], market: 'X-PERP' });
    expect(said()).toBe('Taken back: what still waited of Buy 5 X at 97.00.');
  });
  // Catches: a trade that is open called undone, because only what still waited of its order was cancelled.
  it('says what stays open when a part had filled', async () => {
    answers = async (made, underway) => (
      underway?.left(),
      made.draft.do === 'cancel' ? rests : { result: 'accepted', filled: '2', price: '97', orders: ['a'], protected: false }
    );
    await ready();
    await click(key());
    await later(10);
    expect(said()).toContain('Bought 2 of 5 X at 97.000');
    await click(button('Take it back'));
    await later(10);
    expect(said()).toContain('2 X filled before and stays open.');
  });

  // Catches: a row sending at the ticket's price, or its stop staying where it was for another price.
  it('sends from a row of the book and from the chart at the price that was pressed', async () => {
    await ready();
    await click(row('99.94'));
    await later(600);
    await click(document.querySelector('.oneClickHere button'));
    await later(100);
    expect(sent.map(({ draft }) => draft)).toMatchObject([
      { price: '99.94', stop: '97.94', side: 'long' },
      { price: '98.00', stop: '96.04', side: 'long' },
    ]);
    expect(at).not.toHaveBeenCalled();
  });
  // Catches: a buy at the best ask going out without saying that it won't wait.
  it('says that a row on the other side trades at once, and sends it', async () => {
    await ready();
    says = { problems: [{ field: 'price', weight: 'warns', words: 'TEST at once' }] };
    await type('Limit price', '100.05');
    await later(600);
    expect(document.querySelector('.oneClick.book')!.textContent).toContain('Buy now 5 X');
    await click(row('100.05'));
    await later(100);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.draft).toMatchObject({ price: '100.05', stop: '98' });
  });
  // Catches: a press on a past trade, which stands in the same box as the book, sending an order at that old price.
  it('only sets the price from a past trade beside the book', async () => {
    plug.book = () => feed(partial<Depth>({ asks: [], bids: [] })) as never;
    plug.prints = () => feed([{ id: 'a', at: Date.now(), price: '99.90', size: '1', side: 'buy' }]) as never;
    await act(async () => root.render(null));
    await render();
    await ready();
    await click(document.querySelector('.tape[data-price="99.90"]'));
    await later(100);
    expect(sent).toEqual([]);
    expect(at).toHaveBeenCalledWith('99.90', 'X-PERP');
  });
  it('keeps a stop that was typed, at every price', async () => {
    await ready();
    await type('Stop loss price', '90');
    await click(row('99.93'));
    await later(100);
    expect(sent[0]!.draft).toMatchObject({ price: '99.93', stop: '90' });
  });

  // Catches: a double press, or a hand that goes on while the answer is slow, making a second order.
  it('is one order however often it is pressed while the answer is slow', async () => {
    let answer!: (out: Outcome) => void;
    answers = (_, underway) => (underway?.left(), new Promise((done) => (answer = done)));
    await ready();
    await click(row('99.94'));
    for (let i = 0; i < 4; i++) {
      await later(700);
      await click(i % 2 ? key() : row('99.93'));
    }
    expect(sent).toHaveLength(1);
    expect(said()).toContain('This press sent nothing');
    await act(async () => answer(rests));
    expect(said()).toContain('Placed');
    await click(row('99.93'));
    await later(10);
    expect(sent).toHaveLength(2);
  });

  // Catches: a market order going out on a yes to limit orders, another worst price than the one beside the key, or a double press buying twice.
  it('sends a market order only after a yes to that, up to their own size, and once', async () => {
    says = { worst: '100.55' };
    answers = async (_, underway) => (underway?.left(), { result: 'accepted', filled: '5', price: '100.06', orders: [], protected: true });
    await turnOn();
    await type('Size', '500');
    await later(600);
    expect(document.querySelector('.orderAction .oneClick')!.textContent).toContain('Market orders open their review');
    await click(document.querySelector('.ticketPreferences button'));
    await click([...document.querySelectorAll('[role="switch"]')].at(-1));
    await type('Largest order', '502.74');
    await click(button('Save'));
    await later(600);
    expect(document.querySelector('.orderAction .oneClick')!.textContent).toContain('Over $502.74: opens its review');
    await click(document.querySelector('.ticketPreferences button'));
    await type('Largest order', '502.75');
    await click(button('Save'));
    await later(600);
    expect(key().textContent).toBe('Buy 5 X now');
    expect(document.querySelector('.orderAction .oneClick')!.textContent).toContain('Buy 5 X at market · worst 100.55 · SL');
    await click(key());
    await later(600);
    await click(key());
    await later(100);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ atOnce: true, draft: { kind: 'market', price: '100.55', size: { in: 'base', amount: '5' } } });
    expect(said()).toContain('Bought 5 X at 100.06');
    expect(said()).toMatch(/This press sent nothing\.$/);
    expect(button('Take it back')).toBeUndefined();
    // Only part of it got in before the worst price: what is missing is said, and nothing of it is waiting.
    answers = async () => ({ result: 'accepted', filled: '2', price: '100.50', orders: [], protected: true });
    await later(1_100);
    await click(key());
    await later(100);
    expect(sent).toHaveLength(2);
    expect(said()).toContain('Bought 2 of 5 X at 100.50 · 3 not filled: the price went past 100.55');
    expect(button('Take it back')).toBeUndefined();
  });

  // Catches: a lost answer offered as a new try, or an order leaving long after the press.
  it('never offers to send again what may have arrived, and lets go of what never left', async () => {
    answers = async (_, underway) => (underway?.left(), { result: 'unanswered', words: 'TEST no answer yet' });
    await ready();
    await click(key());
    await later(10);
    expect(said()).toBe(LOST);
    expect(button('Try again')).toBeUndefined();
    reads = () => new Promise(() => {});
    await later(600);
    await click(key());
    await later(6_100);
    expect(said()).toContain('Not sent');
    expect(sent).toHaveLength(1);
  });
  // Catches: "no answer yet" standing on after the answer came, or going away with the answer to another press.
  it('stops saying that there is no answer once there is one, and only to its own press', async () => {
    const told = feed<readonly Told[]>([]);
    plug = Object.assign(makePlug(), { told });
    await render();
    answers = async (_, underway) => (underway?.left(), { result: 'unanswered', words: 'TEST no answer yet', presses: ['mine'] });
    await ready();
    await click(key());
    await later(15_000);
    expect(said()).toBe(LOST);
    const other: Told = { market: market.id, at: Date.now(), review: 'other', words: 'TEST rests', reached: true };
    await act(async () => told.set([other]));
    expect(said()).toContain(LOST);
    await act(async () => told.set([other, { ...other, review: 'mine', words: 'TEST mine rests', whole: true }]));
    expect(said()).not.toContain(LOST);
    expect(said()).toContain('TEST mine rests');
    // The next press has a line of its own again, at a price of now.
    await act(async () => quotes.set(partial<Quote>({ mark: '100', last: '100', bid: '99.95', ask: '100.05' })));
    answers = async (_, underway) => (underway?.left(), rests);
    await later(600);
    await click(key());
    await later(10);
    expect(said()).toContain('Placed');
    expect(sent).toHaveLength(2);
  });
  it('takes back an order that was still on its way when it was asked to', async () => {
    let answer!: (out: Outcome) => void;
    answers = (made, underway) =>
      made.draft.do === 'cancel' ? Promise.resolve(rests) : (underway?.left(), new Promise((done) => (answer = done)));
    await ready();
    await click(key());
    await later(10);
    await click(button('Take it back'));
    await act(async () => answer(rests));
    await later(10);
    expect(sent.map(({ draft }) => draft.do)).toEqual(['open', 'cancel']);
  });

  // Catches: Enter in a field, or a key held down on a row, sending without a review.
  it('sends nothing for a key in a field or on a row', async () => {
    await ready();
    document.querySelector<HTMLInputElement>('[data-label="Size"] input')!.focus();
    await click(key(), 0);
    await act(async () => document.querySelector('form')!.requestSubmit());
    await click(row('99.94'), 0);
    expect(sent).toEqual([]);
    expect(review).toHaveBeenCalled();
    expect(at).toHaveBeenCalledWith('99.94', 'X-PERP');
  });

  // Catches: one of these getting out unread. Each opens its review, or says why it can't go, as without the switch.
  it.each([
    ['worth more than $10,000', { size: '110' }],
    ['with a warning', { problems: [{ field: 'size', weight: 'warns', words: 'TEST' }] }],
    ['that turns a trade round', { effect: 'turns' }],
  ] as [string, Partial<Preview>][])('opens the review of an order %s', async (_, over) => {
    says = over;
    await ready();
    expect(key().textContent).toContain('Review');
    await click(row('99.94'));
    expect(sent).toEqual([]);
    expect(review).toHaveBeenCalledOnce();
  });
  it('sends nothing while an order is refused: a daily limit, a freeze or a pause', async () => {
    await ready();
    says = { problems: [{ field: 'size', weight: 'stops', words: 'TEST daily loss limit' }] };
    await type('Size', '501');
    await click(key());
    await click(row('99.94'));
    expect(sent).toEqual([]);
    // It took hold between the press and the last look.
    says = {};
    await type('Size', '500');
    await later(600);
    reads = async () => ({ refused: 'TEST', words: 'TEST daily loss limit' });
    await click(key());
    await later(10);
    expect(sent).toEqual([]);
    expect(said()).toContain('TEST daily loss limit');
  });
  it('guesses no ticket where two stand for one market', async () => {
    await ready();
    await render(2);
    await click(row('99.94'));
    expect(sent).toEqual([]);
    expect(at).toHaveBeenCalledOnce();
  });
  it('sends nothing once another tab has switched it off', async () => {
    await ready();
    for (const name of Object.keys(localStorage)) if (name.includes('one-click')) localStorage.setItem(name, 'null');
    await click(key());
    expect(sent).toEqual([]);
  });
});
