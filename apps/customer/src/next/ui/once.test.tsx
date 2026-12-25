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
const review = async (more: object) => ({ id: `r${++reviews}`, until: Date.now() + 30_000, words: 'TEST', ...more });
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
