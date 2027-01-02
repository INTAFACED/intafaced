// @vitest-environment happy-dom
/** One review is sent once, on every page that sends: pressed twice, while the answer takes its time, and after the answer was lost. TEST figures. */
import { mustOf } from '../live/moves/sending/person.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Draft, Holding, Live, Market, Plug, Position, Quote, Who } from '../plug.ts';
import type { Asset } from '../plug/markets.ts';
import type { Money, MoneyDraft, MoneyPreview, SaleAsk, Way } from '../plug/money.ts';
import type { SharedTrade } from '../plug/shared.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { Review as DeskReview } from './desk/Review.tsx';
import { Sure } from './columns/sure.tsx';
import { still } from '../base/known.ts';
import { useTaken } from './columns/taken.ts';
import { createSay } from '../live/say/index.ts';
import { Review as MacMoney } from './glass/money-form.tsx';
import { formsOf } from './glass/stage-ask.ts';
import { Review as MacOrder, ReviewSale as MacSale } from './glass/stage-sure.tsx';
import { PhoneSure, PhoneSureMoney, PhoneSureSell } from './phone/sure.tsx';
import { TradeForm as MacTrade } from './glass/stage-forms.tsx';
import { TradeForm as PhoneTrade } from './phone/forms.tsx';
import { Opens } from './phone/opens.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 0 } as const;
    return { read: () => now, watch: () => () => undefined };
  };
const sent: string[] = [];
let reviews = 0;
/** The answer that never comes: the connection goes instead. */
let cut: (() => void)[] = [];
/** Every reading is a new review with a name of its own, as the engine makes them: only the page can know that it stands for the same press. */
const review = async (more: object) =>
  away === 'silent'
    ? (++asks, new Promise<never>(() => undefined))
    : (away === 'by turns' ? ++asks % 2 === 1 : away && ++asks)
      ? NO_ANSWER
      : { id: `r${++reviews}`, until: Date.now() + 30_000, words: 'TEST', ...more };
/** The service doesn't answer: nobody said no, and nothing could be read. */
let away: boolean | 'by turns' | 'silent' = false,
  asks = 0;
const NO_ANSWER = {
  refused: 'next.unreachable',
  words: 'The service could not be reached. Try again when the connection returns.',
  again: true,
};
const send = (r: { id: string }) => {
  sent.push(r.id);
  return new Promise<never>((_, lost) => cut.push(() => lost(new Error('cut'))));
};
const free = { equity: '1000', free: '1000', marginUsed: '0', gross: '0' },
  close: Draft = { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' },
  move: MoneyDraft = { do: 'move', asset: 'USDC', amount: '25', from: 'trading', to: 'wallet' },
  ask = partial<SaleAsk>({ asset: 'ETH', amount: '1' }),
  sums = { amount: '25', fee: '1', arrives: '24' };
const order = {
  size: '0.5',
  effect: 'closes',
  problems: [],
  price: '3000',
  worst: '2985',
  fee: '0.3',
  liquidation: { before: null, after: null },
  before: free,
  after: free,
};
const plug = partial<Plug>({
  mode: 'test',
  account: live({}) as never,
  who: live({ as: 'person', name: null, blocked: null }) as never,
  markets: live([]),
  positions: live([]),
  orders: live([]),
  fills: live([]),
  holds: live([]),
  told: live([]),
  holdings: live([]),
  dangers: live([]),
  quote: () => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined }),
  book: () => live({ bids: [], asks: [] }),
  preview: () => order as never,
  review: async (draft) => review({ draft, preview: order }) as never,
  send,
  money: partial<Money>({
    moves: live([]),
    people: live([]),
    places: live([]),
    gaps: live([]),
    preview: () => ({ ...sums, problems: [], takes: 10, from: null, to: null, risk: null }) as never,
    review: async (draft) =>
      review({ draft, steps: [], must: [], preview: { ...sums, problems: [], takes: 10, from: null, to: null, risk: null } }) as never,
    send,
    sale: {
      look: () => ({}) as never,
      review: async () =>
        review({ ask, sale: { asset: 'ETH', amount: '1', price: '3000', value: '3000', fee: '3', gets: '2997', left: '0' } }) as never,
      send,
    },
  }),
});

let box: HTMLElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers({
    now: 1_000_000,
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
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
  sent.length = reviews = 0;
  cut = [];
  away = false;
  asks = 0;
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.useRealTimers();
});
/** How far the test's clock is from the next thing that waits on it. 0 when it can't tell. */
const untilNext = (): number => {
  const { clock } = setTimeout as {
    clock?: { now: number; timers?: Record<string, { callAt: number }> | Map<number, { callAt: number }> };
  };
  if (!clock) return 0;
  const waiting = clock.timers instanceof Map ? [...clock.timers.values()] : Object.values(clock.timers ?? {});
  return Math.min(...waiting.map((one) => one.callAt)) - clock.now;
};
/** In small steps, because the page only draws between them. The steps before the next one in which something is due are taken with it. */
const pass = async (ms: number) => {
  for (let left = Math.ceil(ms / 50); left > 0;) {
    const steps = Math.min(left, Math.max(1, Math.ceil(untilNext() / 50)));
    await act(async () => vi.advanceTimersByTimeAsync(steps * 50));
    left -= steps;
  }
};
const hand = (on: Element, type: string) =>
  act(
    async () =>
      void on.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, buttons: 1, clientX: 5, clientY: 5 })),
  );
/** The button that sends, pressed the way it asks for: held until it is full, or clicked. */
async function press(): Promise<void> {
  const all = [...box.querySelectorAll('button')],
    hold = all.find((b) => b.classList.contains('hold')),
    confirm = all.find((b) => b.textContent!.startsWith('Confirm'));
  if (hold) {
    await hand(hold, 'pointerdown');
    await pass(900);
    await hand(hold, 'pointerup');
  } else if (confirm) await act(async () => (confirm.click(), confirm.click()));
}
const inHouse = (page: JSX.Element, source = plug) => (
  <HouseIs.Provider value={partial<House>({ plug: source, open: () => undefined })}>{page}</HouseIs.Provider>
);

// Catches: a second order, withdrawal or sale out of one review, because the page read a new one under the first press or offered the button
// again when no answer came. The engine knows a review by its name, so a second one is a second order to it: only the page can hold it back.
test.each<[string, JSX.Element]>([
  [
    'the desk',
    <Engine.Provider value={plug}>
      <Shell.Provider value={{ review: () => undefined, tell: () => undefined, market: 'ETH-PERP' } as never}>
        <DeskReview draft={close} close={() => undefined} accepted={() => undefined} />
      </Shell.Provider>
    </Engine.Provider>,
  ],
  ['an order on the Mac', inHouse(<MacOrder draft={close} />)],
  ['money on the Mac', inHouse(<MacMoney draft={move} />)],
  ['a sale on the Mac', inHouse(<MacSale ask={ask} />)],
  ['an order on the phone', inHouse(<PhoneSure draft={close} at={0} />)],
  ['money on the phone', inHouse(<PhoneSureMoney draft={move} at={0} />)],
  ['a sale on the phone', inHouse(<PhoneSureSell ask={ask} at={0} />)],
])('%s: pressed again before, during and after a lost answer, it goes out once', async (_, page) => {
  await act(async () => root.render(page));
  await pass(700);
  await press();
  expect(sent).toHaveLength(1);
  await press();
  // longer than a review lives
  await pass(35_000);
  await press();
  await act(async () => cut.forEach((lose) => lose()));
  await pass(1_000);
  await press();
  await pass(35_000);
  await press();
  expect(sent).toHaveLength(1);
});

// Catches: a review whose time runs out under the thumb, as on a phone that wakes: nothing goes out and nobody is told, or the next hold sends twice.
test.each<[string, (source: Plug) => JSX.Element]>([
  ['an order on the Mac', (source) => inHouse(<MacOrder draft={close} />, source)],
  ['an order on the phone', (source) => inHouse(<PhoneSure draft={close} at={0} />, source)],
  ['money on the phone', (source) => inHouse(<PhoneSureMoney draft={move} at={0} />, source)],
  ['a sale on the phone', (source) => inHouse(<PhoneSureSell ask={ask} at={0} />, source)],
])('%s: a hold that its review ended says that nothing was sent, and the next one sends once', async (_, page) => {
  await act(async () => root.render(page(plug)));
  await pass(700);
  const hold = () => box.querySelector('button.hold')!;
  // Nobody answers until its time is over, and then the answer is there at once.
  away = true;
  await pass(29_000);
  await hand(hold(), 'pointerdown');
  await pass(200);
  await act(async () => vi.setSystemTime(Date.now() + 5_000));
  away = false;
  await pass(3_000);
  await hand(hold(), 'pointerup');
  await pass(3_000);
  expect(sent).toHaveLength(0);
  expect(hold().textContent).toContain('Not sent. Hold to');
  await press();
  expect(sent).toHaveLength(1);
  expect(box.textContent).not.toContain('Not sent.');
  await press();
  expect(sent).toHaveLength(1);
});

// Catches: a review that opens as a small empty sheet and jumps up a quarter of a second later, and figures that nobody has checked yet being sent.
test.each<[string, (source: Plug) => JSX.Element]>([
  ['the Mac', (source) => inHouse(<MacOrder draft={close} />, source)],
  ['the phone', (source) => inHouse(<PhoneSure draft={close} at={0} />, source)],
])('%s: a review stands at once with the figures of its form, and sends only what was checked', async (_, page) => {
  let answer: (now: object) => void = () => undefined;
  const says = () => box.textContent!,
    source = {
      ...plug,
      preview: () => ({ ...order, fee: '0.31' }) as never,
      review: () => new Promise<never>((go) => (answer = go as never)),
    };
  await act(async () => root.render(page(source)));
  await pass(700);
  expect(says()).toContain('0.31');
  expect(says()).toContain('Reading the price and the rules');
  await press();
  expect(sent).toHaveLength(0);
  await act(async () => answer({ id: 'checked', draft: close, preview: order, words: 'TEST', until: Date.now() + 30_000 }));
  expect(says()).not.toContain('0.31');
  expect(says()).toContain('0.30');
  await press();
  expect(sent).toEqual(['checked']);
  // A no leaves none of them standing.
  await act(async () => root.render(null));
  await act(async () => root.render(page(source)));
  await act(async () => answer({ refused: 'next.closed', words: 'Not now.' }));
  expect(says()).toContain('Not now.');
  expect(says()).not.toContain('0.31');
});

// Catches: "Hold to long" without a word for an order that was typed or spoken, where the form says that it leaves too little for the rent and
// moves the liquidation of another trade (seen on the beta). A review is the only page such an order meets.
test.each<[string, (draft: Draft, source: Plug) => JSX.Element]>([
  [
    'the desk',
    (draft, source) => (
      <Engine.Provider value={source}>
        <Shell.Provider value={{ review: () => undefined, tell: () => undefined, market: 'ETH-PERP' } as never}>
          <DeskReview draft={draft} close={() => undefined} accepted={() => undefined} />
        </Shell.Provider>
      </Engine.Provider>
    ),
  ],
  ['the Mac', (draft, source) => inHouse(<MacOrder draft={draft} />, source)],
  ['the phone', (draft, source) => inHouse(<PhoneSure draft={draft} at={0} />, source)],
])('%s: the review says what an order endangers, cuts it on a press, and holds nothing up', async (_, page) => {
  const eth = partial<Market>({
      id: 'ETH-PERP',
      base: 'ETH',
      quote: 'USDC',
      name: 'Ethereum',
      kind: 'perp',
      open: true,
      sizeStep: '0.01',
      minValue: '10',
      priceStep: () => '0.1',
    }),
    btc = partial<Position>({ market: 'BTC-PERP', side: 'long', size: '1', mark: '49000', guardsRead: 'known' }),
    draft: Draft = {
      do: 'open',
      market: 'ETH-PERP',
      side: 'long',
      size: { in: 'quote', amount: '31000' },
      kind: 'market',
      stop: '2900',
      target: 'none',
    },
    whole = (d: Draft) => d.do === 'open' && 'amount' in d.size && d.size.amount === '31000',
    preview = (d: Draft) => ({
      ...order,
      effect: 'opens',
      size: whole(d) ? '10' : '1.67',
      impact: !whole(d)
        ? { status: 'safe' }
        : {
            status: 'danger',
            unknownReasons: [],
            withdrawableBefore: null,
            withdrawableAfter: null,
            tradesInDanger: [{ market: 'BTC-PERP', side: 'long', reasons: ['stop_invalidated'], liqAfter: '48435.3', roomAfter: '0.01' }],
            billsInDanger: [{ name: 'Rent', amount: '2500', cumulativeNeeded: '2500', availableAfter: '0', shortfallAfter: '2500' }],
            smallestCut: { is: 'cut', maxSafeSize: '1.67', belowMinOrder: false },
          },
    }),
    gone: Draft[] = [],
    price = { is: 'known', value: partial<Quote>({ mark: '3000' }), at: Date.now() } as const,
    quote: Live<Quote> = { read: () => price, watch: () => () => undefined },
    book = plug.book('ETH-PERP'),
    source = partial<Plug>({
      ...plug,
      markets: live([eth]),
      positions: live([btc]),
      quote: () => quote,
      book: () => book,
      preview: (d) => preview(d) as never,
      // The engine's own review doesn't carry it, as on the beta.
      review: async (d) => review({ draft: d, preview: { ...preview(d), impact: undefined } }) as never,
      send: ((r: { draft: Draft; id: string }) => (gone.push(r.draft), send(r))) as never,
    });
  const danger = 'Moves the liquidation of your BTC long to 48,435.30 and leaves $2,500 too little for Rent';
  await act(async () => root.render(page(draft, source)));
  await pass(700);
  expect(box.textContent).toContain(danger);
  // It only says it.
  await press();
  expect(gone).toMatchObject([draft]);
  expect(box.textContent).toContain(danger);

  await act(async () => root.render(<div />));
  await act(async () => root.render(page(draft, source)));
  await pass(700);
  await act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Cut to'))!.click());
  await pass(700);
  expect(box.textContent).not.toContain('too little');
  await press();
  expect(gone[1]).toMatchObject({ ...draft, size: { in: 'quote', amount: '4984.95' } });
  expect(gone).toHaveLength(2);
});

const stop: Draft = { do: 'protect', market: 'ETH-PERP', stop: '2900', target: 'keep' };
const PAGES: readonly [string, (draft: Draft, source?: Plug) => JSX.Element][] = [
  ['the Mac', (draft, source) => inHouse(<MacOrder draft={draft} />, source)],
  ['beside another page', (draft, source) => inHouse(<Sure draft={draft} />, source)],
  ['the phone', (draft, source) => inHouse(<PhoneSure draft={draft} at={0} />, source)],
];
// Catches: "Set stop loss" and "Not set yet" over "Move the stop loss from … to …", on a spread that had filled in part.
test.each<(typeof PAGES)[number]>([
  ...PAGES,
  [
    'the desk',
    (draft, source) => (
      <Engine.Provider value={source!}>
        <Shell.Provider value={{} as never}>
          <DeskReview draft={draft} close={() => undefined} accepted={() => undefined} />
        </Shell.Provider>
      </Engine.Provider>
    ),
  ],
])('%s: a stop that is moved is never called set, before its review and in it', async (where, page) => {
  const moves = (shifts?: readonly ['stop']) =>
    ({
      ...plug,
      preview: () => ({ ...order, shifts }) as never,
      review: (async (draft: Draft) => review({ draft, preview: { ...order, shifts } })) as never,
    }) as Plug;
  for (const [shifts, does, not] of [
    [['stop'], 'Move', 'moved'],
    [undefined, 'Set', 'set'],
  ] as const) {
    const title = where === 'the desk' ? `${does} ETH stop to 2,900` : `${does} stop loss`;
    await act(async () => root.render(<div />));
    away = true;
    await act(async () => root.render(page(stop, moves(shifts))));
    await pass(700);
    expect(box.textContent).toContain(`Stop loss not ${not} yet. Trying again…`);
    expect(box.textContent).toContain(title);
    away = false;
    await pass(5_000);
    expect(box.textContent).toContain('TEST');
    expect(box.textContent).toContain(title);
    if (where !== 'the Mac') expect(box.textContent).toContain(`Not ${not} yet`);
    expect(box.textContent).not.toMatch(shifts ? /\bset\b/i : /\bmoved?\b/i);
  }
});

// Catches a stop entry presented as a market fill while permission to trade is still pending.
for (const [terms, title, lead, label] of [
  [
    { side: 'long', kind: 'market', when: '3000.0' },
    'Buy ETH futures · Stop entry',
    'Triggers at or above 3,000.0 (mark price). No fill before then.',
    'Trigger price',
  ],
  [
    { side: 'short', kind: 'market', when: '3000' },
    'Sell ETH futures · Stop entry',
    'Triggers at or below 3,000.0 (mark price). No fill before then.',
    'Trigger price',
  ],
  [
    { side: 'long', kind: 'limit', when: '2950', price: '3000' },
    'Buy ETH futures · Stop entry',
    'Triggers at or above 2,950.0 (mark price). No fill before then. Limit price 3,000.0.',
    'Limit price',
  ],
  [{ side: 'long', kind: 'limit', price: '3000' }, 'Buy ETH futures · Limit order', 'Buy at 3,000.0 or lower.', 'Limit price'],
  [
    { side: 'long', kind: 'limit', price: '3000', lasts: 'maker only' },
    'Buy ETH futures · Limit order',
    'Buy at 3,000.0 or lower.',
    'Limit price, post only',
  ],
  [{ side: 'short', kind: 'limit', price: '2950' }, 'Sell ETH futures · Limit order', 'Sell at 2,950.0 or higher.', 'Est. fill'],
  [
    { side: 'long', kind: 'market', spread: { minutes: 30, vary: false } },
    'Buy ETH futures · Spread order',
    'Split into smaller orders over 30 min.',
    'Current estimate',
  ],
] as const) {
  test.each(PAGES)('%s shows the order terms before confirmation: ' + lead, async (_, page) => {
    const market = partial<Market>({
        id: 'ETH-PERP',
        base: 'ETH',
        quote: 'USDC',
        name: 'Ethereum',
        kind: 'perp',
        open: true,
        sizeStep: '0.01',
        minValue: '10',
        priceStep: () => '0.1',
      }),
      draft: Draft = { do: 'open', market: 'ETH-PERP', size: { in: 'base', amount: '0.5' }, stop: 'none', target: 'none', ...terms },
      preview = { ...order, effect: 'opens', worst: terms.kind === 'limit' ? null : order.worst },
      source = partial<Plug>({
        ...plug,
        markets: live([market]),
        preview: () => preview as never,
        review: async (d) => review({ draft: d, preview }) as never,
      });
    await act(async () => root.render(page(draft, source)));
    await pass(700);
    const text = box.textContent!;
    expect(text).toContain(title);
    expect(text).toContain(lead);
    expect(text).toContain(label);
    if (label === 'Trigger price') expect(text).not.toContain('Est. fill');
    expect(sent).toHaveLength(0);
  });
}
/** The button that sends it, whatever it says now. */
const button = () => box.querySelector<HTMLButtonElement>('button.hold, button.go');
const hold = async () => {
  const on = button();
  if (!on) return;
  if (on.classList.contains('hold')) {
    await hand(on, 'pointerdown');
    await pass(900);
    await hand(on, 'pointerup');
  } else await act(async () => (on.click(), on.click()));
};

// The sentence can open the right form but lose its terms on the way to review (#17504), especially when the coin is listed first (#17530).
test.each([
  { line: 'long sol $1500 3x at 55', side: 'long', amount: '1500', leverage: '3', price: '55' },
  { line: 'short sol $600 2x at 70', side: 'short', amount: '600', leverage: '2', price: '70' },
  // Nobody named one, so it is the ticket's.
  { line: 'long sol at 55', side: 'long', amount: null, leverage: '1', price: '55' },
])('the Mac reviews “$line” and sends only the revision', async ({ line, side, amount, leverage, price }) => {
  const market = 'SOL-PERP',
    spot = 'SOL-USDC',
    common = {
      base: 'SOL',
      quote: 'USDC',
      name: 'Solana',
      open: true,
      closed: null,
      sizeStep: '0.01',
      priceStep: () => '0.001',
      minValue: '10',
    },
    markets = live<readonly Market[]>([
      { ...common, group: 'crypto', kind: 'spot', id: spot, maxLeverage: null },
      { ...common, group: 'crypto', kind: 'perp', id: market, maxLeverage: 20 },
    ]),
    sol = partial<Asset>({
      id: 'SOL',
      symbol: 'SOL',
      name: 'Solana',
      group: 'crypto',
      main: spot,
      own: spot,
      future: market,
      markets: [spot, market],
    }),
    asset = live(sol),
    account = live({ ...free, openProfit: '0', withdrawable: '1000' }),
    q = partial<Quote>({ mark: '60', bid: '60', ask: '60' }),
    quote = live(q),
    quotes = live({ [market]: q, [spot]: q }),
    preview = {
      ...order,
      effect: 'opens' as const,
      price,
      worst: null,
      value: null,
      margin: null,
      slippage: null,
      ifStop: null,
      ifTarget: null,
    },
    checked: Draft[] = [],
    confirmed: Draft[] = [];
  const source: Plug = {
    ...plug,
    markets,
    account,
    quotes,
    quote: () => quote,
    money: { ...plug.money!, ways: live([]) },
    daily: partial<NonNullable<Plug['daily']>>({ assets: live([sol]), asset: () => asset }),
    say: createSay({
      ...plug,
      markets,
      account,
      quotes,
      watchlist: live([]),
      setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
      lastRisk: () => null,
    }),
    preview: () => preview,
    review: async (draft) => {
      checked.push(draft);
      return review({ draft, preview }) as never;
    },
    send: (r) => {
      confirmed.push(r.draft);
      return send(r);
    },
  };
  const page = formsOf(source, line)[0]?.page;
  if (page?.k !== 'trade') throw new Error(`No trade form for ${line}`);
  await act(async () => root.render(inHouse(<MacTrade {...page} />, source)));
  const click = (label: string) =>
    act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent!.startsWith(label))!.click());
  if (!amount) {
    await click('Type how much');
    expect(checked).toEqual([]);
    await click('$100');
  }
  const terms = { do: 'open', market, side, leverage, kind: 'limit', price };
  await click('Review');
  await pass(200);
  expect(checked).toMatchObject([{ ...terms, size: { in: 'quote', amount: amount ?? '100' } }]);
  await click('Change it');
  expect(box.querySelector('button.hold')).toBeNull();
  await click('$500');
  await click('Review');
  await pass(200);
  expect(checked).toHaveLength(2);
  expect(button()!.textContent).toContain(`Hold to ${side} SOL`);
  expect(checked[1]).toMatchObject({ ...terms, size: { in: 'quote', amount: '500' } });
  expect(confirmed).toEqual([]);
  await hold();
  expect(confirmed).toEqual([checked[1]]);
});

// A reduction must reach review as a close. The order engine refuses an opposite open, even with closesOnly.
function trading(held: 'short' | 'long', price = '', tiny = false) {
  const market = 'ETH-PERP',
    position = partial<Position>({
      market,
      side: held,
      size: tiny ? '0.01' : '2',
      entry: '59',
      mark: tiny ? '60000' : '60',
      value: tiny ? '600' : '120',
      leverage: '5',
      guardsRead: 'known',
      guards: [],
      stop: null,
      target: null,
    }),
    quote = live(partial<Quote>({ mark: '60', bid: '60', ask: '60' })),
    checked: Draft[] = [],
    source: Plug = {
      ...plug,
      markets: live([
        partial<Market>({
          id: market,
          base: 'ETH',
          quote: 'USDC',
          kind: 'perp',
          priceStep: () => '0.01',
          sizeStep: tiny ? '0.00001' : '0.01',
          maxLeverage: 10,
        }),
      ]),
      positions: live([position]),
      candles: () => ({ ...live([]), older: async () => false }),
      account: live({ ...free, openProfit: '0', withdrawable: '1000' }),
      quote: () => quote,
      preview: () => ({ ...order, value: '59.95', price: price || '60' }) as never,
      review: async (draft) => {
        checked.push(draft);
        return review({ draft, preview: order }) as never;
      },
    };

  const page = { k: 'trade', id: 'ETH', market, side: held === 'long' ? 'short' : 'long', ...(price ? { at: price } : {}) } as const;
  const click = (label: string) =>
    act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent!.startsWith(label))!.click());
  const show = (phone: boolean, amount: string, extra: Partial<Plug> = {}, risk?: string) =>
    act(async () =>
      root.render(
        inHouse(
          phone ? (
            <Opens.Provider
              value={(p) => {
                if (p?.k === 'sure') checked.push(p.draft);
              }}
            >
              <PhoneTrade at={0} page={{ ...page, amount, ...(risk ? { risk } : {}) }} />
            </Opens.Provider>
          ) : (
            <MacTrade {...page} amount={amount} />
          ),
          { ...source, ...extra },
        ),
      ),
    );
  return { click, show, checked, position, market };
}

for (const phone of [false, true]) {
  const where = phone ? 'phone' : 'Mac';
  test.each([
    ['short', 'Half', '', '', '0.5'],
    ['long', 'Quarter', '', '70.01', '0.25'],
    ['short', '', '55', '55', '0.5'],
    ['long', '', '126', '70', '0.9'],
    ['short', '', '120', '', '1'],
    ['short', '', '599.99999999999999', '', '0.999'],
  ] as const)(`${where} reduces a %s by %s%s at %s`, async (held, choice, amount, price, share) => {
    const { click, show, checked, market } = trading(held, price, share === '0.999');
    await show(phone, amount);
    if (choice) {
      await click(choice);
      if (!phone) expect(box.querySelector<HTMLInputElement>('[data-main]')!.value).toBe('59.95');
    }
    await click('Review');
    await pass(200);
    expect(checked).toEqual([{ do: 'close', market, share, ...(price ? { kind: 'limit', price } : { kind: 'market' }) }]);
    expect(sent).toEqual([]);
  });
  test(`${where} keeps a close on an older read and never converts a picked share into a new trade`, async () => {
    const { show, click, position, checked } = trading('long');
    await show(phone, '');
    await click('Half');
    const was = { is: 'old', value: [position], at: 100000 } as const;
    await show(phone, '', { positions: { read: () => was, watch: () => () => {} } });
    expect(box.textContent).toContain('you had a long');
    expect([...box.querySelectorAll('button')].find((b) => b.textContent === 'Half')!.getAttribute('aria-pressed')).toBe('true');
    await show(phone, '', { positions: live([]) });
    expect(box.querySelector<HTMLInputElement>('input')!.value).toBe('');
    if (phone) await click('Review');
    else expect(box.textContent).toContain('Type how much');
    expect(checked).toEqual([]);
  });
  test(`${where} cannot offer a flip above the whole trade`, async () => {
    const { show, click, checked } = trading('short', '55');
    await show(phone, '110.01');
    expect(box.textContent).toContain('close your short first');
    await click('Review');
    expect(checked).toEqual([]);
  });
  test(`${where} can still open the wallet before any trade is read`, async () => {
    const { show, click, checked } = trading('long');
    const start = vi.fn(async () => {});
    const next = { words: 'Open your wallet', start };
    const waiting = { is: 'unknown', why: 'Connect a wallet to see it.' } as const;
    await show(phone, '100', {
      positions: { read: () => waiting, watch: () => () => {} },
      preview: () => ({ ...order, problems: [{ weight: 'stops', field: 'account', words: 'Open it first', next }] }) as never,
    });
    await click(next.words);
    expect(start).toHaveBeenCalledTimes(1);
    expect(checked).toEqual([]);
  });
}
test('a loss on the phone is not a request to close that many dollars', async () => {
  const { show, click, checked } = trading('short');
  await show(true, '', {}, '60');
  await click('Review');
  expect(checked).toEqual([]);
});

// Catches: the next permission on the account offered as the way to fix an order below the minimum.
test.each(PAGES)('%s: only the refusal that needs permission offers it', async (_, page) => {
  const next = { words: 'Allow stops', start: async () => undefined };
  const source: Plug = {
    ...plug,
    who: live<Who>({ as: 'person', name: null, blocked: null, next }),
    review: async (d) =>
      d.do === 'protect'
        ? { refused: 'next.stops', words: 'Allow it first.', next }
        : { refused: 'next.small', words: 'Worth less than 10 USDC.' },
  };
  await act(async () => root.render(page(close, source)));
  await pass(700);
  expect(box.textContent).toContain('Worth less than $10');
  expect(box.textContent).not.toContain(next.words);
  await act(async () => root.render(page(stop, source)));
  await pass(700);
  expect(box.textContent).toContain(next.words);
  expect(sent).toEqual([]);
});

test('an expired shared trade can be planned at its entry before trading is allowed', async () => {
  function Plan() {
    const { own, step } = useTaken();
    return <span>{step?.words ?? own?.waits}</span>;
  }
  const market = 'ETH-PERP',
    next = { words: 'Allow trading', start: async () => undefined },
    trade = live(partial<SharedTrade>({ market, side: 'long', entry: '2900', closedAt: null, taking: { is: 'no', words: 'Too late.' } })),
    quote = live(partial<Quote>({ mark: '3000' })),
    asset = live(partial<Asset>({ id: 'ETH' }));
  const source: Plug = {
    ...plug,
    who: live<Who>({ as: 'person', name: null, blocked: null, next }),
    markets: live([partial<Market>({ id: market, base: 'ETH', kind: 'perp', priceStep: () => '1' })]),
    quote: () => quote,
    daily: partial<NonNullable<Plug['daily']>>({ asset: () => asset }),
    shared: partial<NonNullable<Plug['shared']>>({ came: live('TEST'), trade: () => trade }),
  };
  await act(async () => root.render(inHouse(<Plan />, source)));
  expect(box.textContent).toBe('2900');
  const who = live<Who>({ as: 'person', name: null, blocked: null, next: { ...next, wallet: true, words: 'Open wallet' } });
  await act(async () => root.render(inHouse(<Plan />, { ...source, who })));
  expect(box.textContent).toBe('Open wallet');
  expect(reviews).toBe(0);
});

test.each(PAGES)('%s: a coin purchase rounds the fee up and shows only the balances it can work out', async (_, page) => {
  const market = 'ETH-USDC',
    buy: Draft = { do: 'open', market, side: 'long', size: { in: 'base', amount: '0.5' }, kind: 'market', stop: 'none', target: 'none' },
    preview = {
      ...order,
      effect: 'opens',
      price: '200',
      worst: '201',
      value: '100',
      fee: '0.321',
      after: { ...free, equity: null, free: '899.679' },
    };
  const source: Plug = {
    ...plug,
    markets: live([partial<Market>({ id: market, base: 'ETH', quote: 'USDC', kind: 'spot', priceStep: () => '0.01' })]),
    review: async (draft) => review({ draft, preview }) as never,
  };
  await act(async () => root.render(page(buy, source)));
  await pass(700);
  expect(box.textContent).toContain('$0.33');
  expect(box.textContent).toContain('Available');
  expect(box.textContent).not.toMatch(/Equity|Trading account|All of it/);
});

// Catches: "Allow trading in this tab first" twice on the phone's review, once as the refusal and once as the problem of its figures (#19913).
test.each(PAGES)('%s: a review that waits for a permission says so once, beside what else is wrong', async (where, page) => {
  const words = 'Allow trading in this tab first.',
    other = 'TEST: something else to know.',
    next = { words: 'Allow trading', start: async () => undefined },
    source: Plug = {
      ...plug,
      preview: () =>
        ({
          ...order,
          problems: [
            { field: 'account', words, weight: 'stops', next },
            { field: 'size', words: other, weight: 'warns' },
          ],
        }) as never,
      review: async () => ({ refused: 'trade.venue_session_needed', words: `${words} Nothing was sent.`, next }) as never,
    };
  await act(async () => root.render(page(close, source)));
  await pass(700);
  expect(box.textContent!.split(words)).toHaveLength(2);
  expect(box.querySelector('button.go, button.press')?.textContent).toContain(next.words);
  if (where === 'the phone') expect(box.textContent).toContain(other);
});

// Catches: confirming a new recipient twice, or no explanation of what still needs confirming (#18114).
const firstSend: MoneyDraft = { do: 'send', from: 'wallet', to: `0x${'5'.repeat(36)}1234`, amount: '25', asset: 'USDC' };
test.each<[string, JSX.Element]>([
  ['the Mac', <MacMoney draft={firstSend} />],
  ['the phone', <PhoneSureMoney draft={firstSend} at={0} />],
])('money on %s: a first send asks once for the address and again only for a changed warning', async (_, page) => {
  let contract: boolean | null = null;
  const submit = vi.fn<Money['send']>((r) => send(r)),
    money: Money = {
      ...plug.money!,
      review: async (draft) => {
        const must = mustOf({ address: draft.to, coin: draft.asset, network: 'Arbitrum', contract, known: { whole: true, to: [] } });
        return review({ draft, must, steps: [], preview: plug.money!.preview(draft) }) as never;
      },
      send: submit,
    };
  await act(async () => root.render(inHouse(page, { ...plug, money })));
  await pass(200);
  expect(box.textContent).toContain('New address.');
  expect(box.textContent).toContain('It waits for the last four characters.');
  expect(box.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
  await hold();
  expect(submit).not.toHaveBeenCalled();

  const four = box.querySelector<HTMLInputElement>('input[maxlength="4"]')!,
    warning = () => box.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const type = (text: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(four, text);
      four.dispatchEvent(new Event('input', { bubbles: true }));
    });
  // Catches: a wrong fourth character lights the button up, and holding it does nothing without a word.
  type('1235');
  act(() => warning().click());
  expect(box.textContent).toContain('Those aren’t the last four characters of the address.');
  expect(button()!.getAttribute('aria-disabled')).toBe('true');
  await hold();
  expect(submit).not.toHaveBeenCalled();
  act(() => warning().click());
  type('1234');
  expect(box.textContent).toContain('It waits for the tick above.');
  expect(box.textContent).toContain('We couldn’t check whether this address is a contract.');
  act(() => warning().click());
  expect(button()!.hasAttribute('aria-disabled')).toBe(false);
  // Catches: a hold before everything was done, told as an order that got lost (#23023).
  expect(button()!.textContent).not.toContain('Not sent.');

  // The recipient stays the same. The renewed review has a different warning with the same id.
  contract = true;
  await act(async () => vi.advanceTimersByTimeAsync(25_000));
  await pass(200);
  expect(box.textContent).toContain('This address is a contract.');
  expect(warning().checked).toBe(false);
  expect(box.textContent).toContain('It waits for the tick above.');
  await hold();
  expect(submit).not.toHaveBeenCalled();
  act(() => warning().click());
  await hold();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2', draft: firstSend }), { lastFour: '1234', accept: ['contract'] });
});

// Catches: a confirmation offering to set a target it will remove, or to close a trade that stays (#17519).
for (const [draft, action] of [
  [{ do: 'protect', market: 'ETH-PERP', stop: 'keep', target: 'none' }, 'Remove take profit'],
  [{ do: 'protect', market: 'ETH-PERP', stop: 'none', target: 'none' }, 'Remove stop loss and take profit'],
  [{ do: 'protect', market: 'ETH-PERP', stop: '2900', target: 'none' }, 'Change stop loss and take profit'],
  [{ do: 'close all', except: ['ETH-PERP'] }, 'Close everything except ETH'],
  [{ do: 'close all', only: ['SOL-PERP', 'BTC-PERP'] }, 'Close SOL and BTC'],
] as const satisfies readonly (readonly [Draft, string])[]) {
  test.each(PAGES)('%s offers to ' + action, async (_, page) => {
    const sendReview = vi.fn(plug.send);
    await act(async () => root.render(page(draft, { ...plug, send: sendReview })));
    await pass(700);
    expect(box.textContent).toContain(action);
    expect(
      button()
        ?.firstChild?.textContent?.toLowerCase()
        .replace(/^hold to /, ''),
    ).toBe(action.toLowerCase());
    await hold();
    expect(sendReview).toHaveBeenCalledOnce();
    expect(sendReview.mock.calls[0]![0].draft).toEqual(draft);
  });
}

// Catches: a review that turned from ready into "The service could not be reached" and back while nobody touched it (the beta, 25 Dec 2026).
test.each(PAGES)('%s: a service that comes and goes changes nothing while the review is still good', async (_, page) => {
  await act(async () => root.render(page(stop)));
  await pass(700);
  expect(box.textContent).toContain('TEST');
  // It is read again after 24 seconds. From now on every second question gets no answer.
  away = 'by turns';
  for (let i = 0; i < 120; i += 1) {
    await pass(500);
    expect(box.textContent).not.toContain('could not be reached');
    expect(box.textContent).toContain('TEST');
  }
  expect(asks).toBeGreaterThan(3);
});

// Catches: a stop that is told as "your order stays here", a review past its time that can still be sent, and a second order once the service is back.
test.each(PAGES)('%s: away for longer, it says once that the stop isn’t set, sends nothing, and then sends it once', async (_, page) => {
  await act(async () => root.render(page(stop)));
  await pass(700);
  away = true;
  await pass(31_000);
  const SAYS = 'The service could not be reached. Stop loss not set yet. Trying again…';
  const still = box.innerHTML;
  expect(box.textContent).toContain(SAYS);
  for (let i = 0; i < 20; i += 1) {
    await pass(500);
    expect(box.innerHTML).toBe(still);
  }
  await hold();
  expect(sent).toHaveLength(0);
  away = false;
  await pass(3_000);
  expect(box.textContent).not.toContain('could not be reached');
  await hold();
  await hold();
  await pass(35_000);
  await hold();
  expect(sent).toHaveLength(1);
});

// Catches: "Nothing is sent yet" under an order that went out and whose answer takes longer than its review lasted.
test.each<[string, JSX.Element]>([
  ...PAGES.map(([name, page]): [string, JSX.Element] => [name, page(stop)]),
  ['money on the Mac', inHouse(<MacMoney draft={move} />)],
  ['a sale on the Mac', inHouse(<MacSale ask={ask} />)],
  ['money on the phone', inHouse(<PhoneSureMoney draft={move} at={0} />)],
  ['a sale on the phone', inHouse(<PhoneSureSell ask={ask} at={0} />)],
])('%s: what is on its way is never told as not sent, however long the answer takes', async (_, page) => {
  await act(async () => root.render(page));
  await pass(700);
  await hold();
  expect(sent).toHaveLength(1);
  for (let i = 0; i < 80; i += 1) {
    await pass(500);
    expect(box.textContent).toContain('TEST');
    expect(box.textContent).not.toMatch(/sent yet|set yet|Reading the|longer than usual|Review order|Look once, then hold/);
  }
  expect(sent).toHaveLength(1);
});

// A wallet send keeps the typed digits (#18064), costs gas even with zero fee (#18168), and leaves the wallet once (#17623).
test.each<[string, (draft: MoneyDraft) => JSX.Element]>([
  ['the Mac', (draft) => <MacMoney draft={draft} />],
  ['the phone', (draft) => <PhoneSureMoney draft={draft} at={0} />],
])('money on %s: the amount, network cost and remaining balance through a send', async (_, page) => {
  const amount = '25.0001',
    draft: MoneyDraft = { do: 'send', asset: 'USDC', amount, from: 'wallet', to: 'TEST' },
    preview = partial<MoneyPreview>({
      amount,
      arrives: amount,
      fee: '0',
      problems: [],
      way: partial<Way>({ from: 'wallet', to: 'somebody', asset: 'USDC', legs: 1 }),
    }),
    gas = { asset: 'ETH', amount: '0.000001', worth: '0.0016' },
    money: Money = {
      ...plug.money!,
      preview: () => preview,
      review: async (d) => review({ draft: d, preview: { ...preview, gas }, steps: [], must: [] }) as never,
    };
  const wallet = async (balance: string) => {
    const holdings = live([partial<Holding>({ asset: 'USDC', where: 'wallet', amount: balance })]);
    await act(async () => root.render(inHouse(page(draft), { ...plug, money, holdings })));
  };
  await wallet('100');
  await pass(700);
  expect(box.textContent).toContain('Leaves$25.0001');
  expect(box.textContent).toContain('FeeLess than $0.01');
  expect(box.textContent).toContain('Arrives$25.0001');
  expect(button()!.textContent).toContain('Hold to send $25.0001');

  // The balance follows the wallet until the press. The next reading already includes this send.
  expect(box.textContent).toMatch(/Dollars in your wallet\$100\.00.*\$75\.00/);
  await wallet('125');
  const reviewed = /Dollars in your wallet\$125\.00.*\$100\.00/;
  expect(box.textContent).toMatch(reviewed);
  expect(sent).toHaveLength(0);
  await hold();
  expect(sent).toHaveLength(1);
  await wallet('99.9999');
  expect(box.textContent).toMatch(reviewed);
  expect(box.textContent).not.toContain('$75.00');
});

// Catches: "Reading the rules…" and "Hold to move –" without an amount for as long as the exchange was silent, and nothing to press (the beta, 25 Dec 2026).
test.each<[string, JSX.Element]>([
  ['the Mac', inHouse(<MacMoney draft={move} />)],
  ['the phone', inHouse(<PhoneSureMoney draft={move} at={0} />)],
])('money on %s: the amount stands there from the first moment, and one press asks again', async (_, page) => {
  const again = () => [...box.querySelectorAll('button')].filter((b) => /try again/i.test(b.textContent!));
  away = 'silent';
  await act(async () => root.render(page));
  await pass(200);
  expect(button()!.textContent).toContain('Hold to withdraw $25.00');
  expect(box.textContent).not.toContain('–');
  expect(again()).toHaveLength(0);
  await pass(4_000);
  expect(box.textContent).toContain('This takes longer than usual. Nothing is sent yet.');
  expect(again()).toHaveLength(1);
  // this time it is said that nothing could be read
  away = true;
  let before = asks;
  await act(async () => again()[0]!.click());
  await pass(300);
  expect(asks).toBeGreaterThan(before);
  expect(box.textContent).toContain('could not be reached');
  expect(button()!.textContent).toContain('$25.00');
  expect(again()).toHaveLength(1);
  await hold();
  expect(sent).toHaveLength(0);
  away = false;
  before = reviews;
  await act(async () => again()[0]!.click());
  await pass(300);
  expect(reviews).toBe(before + 1);
  expect(box.textContent).toContain('TEST');
  expect(again()).toHaveLength(0);
  await pass(400);
  await hold();
  expect(sent).toHaveLength(1);
});

test('a real no takes the review away at once, also while its time isn’t over', async () => {
  let no = false;
  const closed: Plug = {
    ...plug,
    review: async (draft) =>
      (no ? { refused: 'next.no_market', words: 'This market is closed.' } : review({ draft, preview: order })) as never,
  };
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: closed, open: () => undefined })}>
        <MacOrder draft={stop} />
      </HouseIs.Provider>,
    ),
  );
  await pass(700);
  no = true;
  await pass(25_000);
  expect(box.textContent).toContain('This market is closed.');
  await hold();
  expect(sent).toHaveLength(0);
});

// Catches: a review automatically renewing on a different copy while the page and the signed-in wallet stayed the same.
const screens: readonly [string, JSX.Element][] = [
  ['Mac order', <MacOrder draft={close} />],
  ['phone order', <PhoneSure draft={close} at={0} />],
  ['order beside another page', <Sure draft={close} />],
  ['Mac transfer', <MacMoney draft={move} />],
  ['phone transfer', <PhoneSureMoney draft={move} at={0} />],
  ['Mac sale', <MacSale ask={ask} />],
  ['phone sale', <PhoneSureSell ask={ask} at={0} />],
];
test.each(screens)('%s keeps a late read but never renews an unsent review for another account', async (_, page) => {
  const draw = async (now: Live<unknown>) => {
    const copy = partial<NonNullable<Plug['copy']>>({ now: now as never });
    await act(async () => root.render(inHouse(page, { ...plug, copy })));
    await pass(700);
  };
  const one = live({ at: 'copied', made: { copied: 1, address: 'TEST' } });
  await draw(still({ is: 'loading' }));
  await draw(one);
  await draw(still({ is: 'unknown', why: 'Offline' }));
  await draw(live({ at: 'copied', made: { copied: 1, address: null } }));
  await draw(one);
  expect(reviews).toBe(1);
  expect(box.textContent).not.toContain('account changed');
  await draw(live({ at: 'copied', made: { copied: 2, address: 'TEST' } }));
  await pass(35_000);
  expect(reviews).toBe(1);
  expect(box.textContent).toContain('account changed');
  await draw(one);
  await pass(35_000);
  expect(box.textContent).toContain('account changed');
  // The one button left opens a new review for the account that stands now. Pressed twice it sends nothing, and only that new review can be sent, once.
  expect(box.querySelector('button.hold')).toBeNull();
  const anew = [...box.querySelectorAll('button')].filter((b) => b.textContent.startsWith('Open a new review'));
  expect(anew).toHaveLength(1);
  await act(async () => (anew[0]!.click(), anew[0]!.click()));
  await pass(700);
  expect(reviews).toBe(2);
  expect(sent).toEqual([]);
  expect(box.textContent).not.toContain('account changed');
  await hold();
  await hold();
  expect(sent).toEqual(['r2']);
});

// Catches: the review of "close everything" on a borrowed account, dead over the new account that was made from it ("The account changed").
test.each(screens)('%s continues for whoever signed in from it, and sends nothing before it is confirmed', async (_, page) => {
  const none = async () => ({ refused: 'next.nothing', words: 'Nothing here yet.' }) as never,
    money = plug.money!,
    empty: Partial<Plug> = { review: none, money: { ...money, review: none, sale: { ...money.sale!, review: none } } };
  const draw = async (some: Partial<Plug>) => {
    const source = { ...plug, ...some };
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: source, open: () => undefined, leave: () => undefined })}>{page}</HouseIs.Provider>,
      ),
    );
    await pass(700);
  };
  await draw({
    ...empty,
    mode: 'watching',
    who: live<Who>({ as: 'visitor' } as Who),
    borrowed: partial<NonNullable<Plug['borrowed']>>({}),
  });
  expect(box.textContent).toContain('This needs your account. A new account starts with a copy of this one.');
  const copy = (now: unknown) => partial<NonNullable<Plug['copy']>>({ now: live(now) as never });
  // The account is there a few seconds before its copy.
  await draw({ ...empty, copy: copy({ at: 'none' }) });
  expect(box.textContent).not.toContain('account changed');
  await draw({ copy: copy({ at: 'copied', made: { copied: 1, address: null } }) });
  expect(box.textContent).not.toContain('account changed');
  expect([reviews, sent]).toEqual([1, []]);
  await hold();
  await hold();
  expect(sent).toEqual(['r1']);
});

// Catches: an unconfirmed copy hiding a confirmed wallet switch at renewal.
test.each(PAGES)('%s stops renewing after a wallet switch even while the copy is unavailable', async (_, page) => {
  const draw = async (used: string) => {
    const copy = partial<NonNullable<Plug['copy']>>({ now: still({ is: 'loading' }) });
    const person = partial<NonNullable<Plug['person']>>({ wallets: live({ used }) as never });
    await act(async () => root.render(page(close, { ...plug, copy, person })));
    await pass(700);
  };
  await draw('TEST A');
  await draw('test a');
  expect(box.textContent).not.toContain('account changed');
  await draw('TEST B');
  expect(box.textContent).toContain('account changed');
  await hold();
  expect(sent).toEqual([]);
});

// Catches: the exchange's first answer, which says that this is play money and that a copy can stand here, taken for another account.
test.each(screens)('%s stays while the exchange only now says what it is', async (_, page) => {
  const draw = async (some: Partial<Plug>) => {
    await act(async () => root.render(inHouse(page, { ...plug, ...some })));
    await pass(700);
  };
  const copy = (now: Live<unknown>) => partial<NonNullable<Plug['copy']>>({ now: now as never });
  await draw({ mode: 'test' });
  await draw({ mode: 'practice', copy: copy(still({ is: 'loading' })) });
  await draw({ mode: 'practice', copy: copy(live({ at: 'copied', made: { copied: 1, address: 'TEST' } })) });
  expect(box.textContent).not.toContain('account changed');
  await draw({ mode: 'practice', copy: copy(live({ at: 'none' })) });
  expect(box.textContent).toContain('account changed');
});

// A keyboard can use Enter to finish a character. The amount and the limit must wait for a separate press.
test.each(['[data-main]', '.f-when input'])('Enter in %s reviews only after composition ends', async (selector) => {
  const { show, checked } = trading('short', '55');
  await show(false, '55');
  const field = box.querySelector<HTMLInputElement>(selector)!;
  const enter = (options: KeyboardEventInit) =>
    act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options }));
    });
  await enter({ isComposing: true });
  await enter({ isComposing: false, keyCode: 229 });
  await enter({ repeat: true });
  await pass(200);
  expect(checked).toEqual([]);
  await enter({});
  await pass(200);
  expect(checked).toEqual([{ do: 'close', market: 'ETH-PERP', kind: 'limit', price: '55', share: '0.5' }]);
  const back = (init: KeyboardEventInit) =>
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, ...init })));
  const form = () => field.closest<HTMLElement>('.form')!;
  expect(form().hidden).toBe(true);
  for (const init of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
    back(init);
    expect(form().hidden).toBe(true);
  }
  back({});
  expect(form().hidden).toBe(false);
  expect(sent).toEqual([]);
});

// Catches: an order sized by its risk whose size became another one while somebody read its review, without a word.
test.each<(typeof PAGES)[number]>([
  [
    'the desk',
    (draft, source = plug) => (
      <Engine.Provider value={source}>
        <Shell.Provider value={{ review: () => undefined, tell: () => undefined, market: 'BTC-PERP' } as never}>
          <DeskReview draft={draft} close={() => undefined} accepted={() => undefined} />
        </Shell.Provider>
      </Engine.Provider>
    ),
  ],
  ...PAGES,
])('%s: a size that follows the price says what it was when it was read first', async (_, page) => {
  let size = '0.0393',
    changed: string[] | undefined;
  const source: Plug = {
      ...plug,
      review: async (draft) => review({ draft, preview: { ...order, effect: 'opens', size }, ...(changed ? { changed } : {}) }) as never,
    },
    risk = (stop: string): Draft => ({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'risk', amount: '100' },
      kind: 'market',
      stop,
      target: 'none',
    }),
    shows = async (draft: Draft) => {
      await act(async () => root.render(page(draft, source)));
      await pass(700);
    },
    renewed = async (next: string) => {
      size = next;
      await pass(30_000);
    },
    lines = () => box.textContent!.match(/The size went from [\d.]+ to [\d.]+ BTC\./g);

  await shows(risk('60000'));
  expect(lines()).toBeNull();
  await renewed('0.0393');
  expect(lines()).toBeNull();
  await renewed('0.04077');
  expect(lines()).toEqual(['The size went from 0.0393 to 0.04077 BTC.']);
  // Held against the first one, not against the one before it.
  await renewed('0.0389');
  expect(lines()).toEqual(['The size went from 0.0393 to 0.0389 BTC.']);
  await renewed('0.0393');
  expect(lines()).toBeNull();
  // A larger move is said by the review itself, and once.
  changed = ['The size went from 0.0393 to 0.05 BTC.'];
  await renewed('0.05');
  expect(lines()).toEqual(changed);
  changed = undefined;

  // Another draft, and the same one opened again, begin with what stands there now.
  await shows(risk('59000'));
  expect(lines()).toBeNull();
  size = '0.0501';
  await act(async () => root.render(null));
  await shows(risk('59000'));
  expect(lines()).toBeNull();

  // A size somebody typed is nobody else's to explain.
  const typed: Draft = { ...risk('59000'), size: { in: 'base', amount: '0.5' } } as Draft;
  await shows(typed);
  await renewed('0.06');
  expect(lines()).toBeNull();
  expect(sent).toEqual([]);
});
