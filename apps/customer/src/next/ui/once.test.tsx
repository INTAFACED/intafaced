// @vitest-environment happy-dom
/** One review is sent once, on every page that sends: pressed twice, while the answer takes its time, and after the answer was lost. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Draft, Live, Plug } from '../plug.ts';
import type { Money, MoneyDraft, SaleAsk } from '../plug/money.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { Review as DeskReview } from './desk/Review.tsx';
import { Sure } from './columns/sure.tsx';
import { Review as MacMoney } from './glass/money-form.tsx';
import { Review as MacOrder, ReviewSale as MacSale } from './glass/stage-sure.tsx';
import { PhoneSure, PhoneSureMoney, PhoneSureSell } from './phone/sure.tsx';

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
  holds: live([]),
  told: live([]),
  holdings: live([]),
  dangers: live([]),
  quote: () => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined }),
  book: () => live({ bids: [], asks: [] }),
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
/** In small steps, because the page only draws between them. */
const pass = async (ms: number) => {
  for (let gone = 0; gone < ms; gone += 50) await act(async () => vi.advanceTimersByTimeAsync(50));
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
const inHouse = (page: JSX.Element) => <HouseIs.Provider value={partial<House>({ plug, open: () => undefined })}>{page}</HouseIs.Provider>;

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

const stop: Draft = { do: 'protect', market: 'ETH-PERP', stop: '2900', target: 'keep' };
const PAGES: readonly [string, (draft: Draft) => JSX.Element][] = [
  ['the Mac', (draft) => inHouse(<MacOrder draft={draft} />)],
  ['beside another page', (draft) => inHouse(<Sure draft={draft} />)],
  ['the phone', (draft) => inHouse(<PhoneSure draft={draft} at={0} />)],
];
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
  const SAYS = 'The service could not be reached. This stop isn’t set yet. Trying again…';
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
    expect(box.textContent).not.toMatch(/sent yet|set yet|Reading the|longer than usual/);
  }
  expect(sent).toHaveLength(1);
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
