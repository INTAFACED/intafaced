// @vitest-environment happy-dom
/** One review is sent once, on every page that sends: pressed twice, while the answer takes its time, and after the answer was lost. TEST figures. */
import { mustOf } from '../live/moves/sending/person.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Draft, Live, Market, Plug, Quote, Who } from '../plug.ts';
import type { Asset } from '../plug/markets.ts';
import type { Money, MoneyDraft, SaleAsk } from '../plug/money.ts';
import type { SharedTrade } from '../plug/shared.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { Review as DeskReview } from './desk/Review.tsx';
import { Sure } from './columns/sure.tsx';
import { useTaken } from './columns/taken.ts';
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

const stop: Draft = { do: 'protect', market: 'ETH-PERP', stop: '2900', target: 'keep' };
const PAGES: readonly [string, (draft: Draft, source?: Plug) => JSX.Element][] = [
  ['the Mac', (draft, source) => inHouse(<MacOrder draft={draft} />, source)],
  ['beside another page', (draft, source) => inHouse(<Sure draft={draft} />, source)],
  ['the phone', (draft, source) => inHouse(<PhoneSure draft={draft} at={0} />, source)],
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
  expect(box.textContent).toContain('Free to use');
  expect(box.textContent).not.toMatch(/Trading account|All of it/);
});

// Catches: confirming a new recipient twice, or no explanation of what still needs confirming (#18114).
const firstSend: MoneyDraft = { do: 'send', from: 'wallet', to: 'TEST-1234', amount: '25', asset: 'USDC' };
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
  expect(box.textContent).toContain('You never sent to this address before.');
  expect(box.textContent).toContain('It waits for the last four characters.');
  expect(box.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
  await hold();
  expect(submit).not.toHaveBeenCalled();

  const four = box.querySelector<HTMLInputElement>('input[maxlength="4"]')!,
    warning = () => box.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(four, '1234');
    four.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(box.textContent).toContain('It waits for the tick above.');
  expect(box.textContent).toContain('We couldn’t check whether this address is a contract.');
  act(() => warning().click());
  expect(button()!.hasAttribute('aria-disabled')).toBe(false);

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
    expect(box.textContent).not.toMatch(/sent yet|set yet|Reading the|longer than usual|Look once, then hold/);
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
