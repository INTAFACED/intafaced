// @vitest-environment happy-dom
/** The Mac's receipt after an answer that was lost, and what the engine finds out about it later. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import type {
  Order,
  Account,
  Change,
  Danger,
  Draft,
  Exit,
  Hold,
  Holding,
  Known,
  Live,
  Market,
  OrderRecord,
  Outcome,
  Owned,
  Plug,
  Position,
  Preview,
  Quote,
  Reviewed,
  Told,
  Trade,
} from '../../plug.ts';
import type { Copied, CopyNow, CopyPart, Found } from '../../plug/copy.ts';
import { ReadLine } from '../first/book.tsx';
import { FirstHome, Reading } from '../first/reading.tsx';
import { useExample, useFirst, type First } from '../first/entry.ts';
import { openVeil } from '../../base/veil.ts';
import type { Deal, DealOrder } from '../../plug/deal.ts';
import type { Leaving } from '../../plug/waits.ts';
import type { Activity, Day, Line, Money, Move } from '../../plug/money.ts';
import { Story } from './activity-story.tsx';
import { Brings, soon, type Soon } from '../columns/home.tsx';
import { MadeOf } from '../columns/home-rows.tsx';
import { HouseIs, usePlug, type House, type Step } from '../columns/kit.tsx';
import { LateHere } from '../columns/late-here.tsx';
import { leftFor } from '../columns/left.ts';
import { received, type Page } from '../columns/trail.ts';
import { useLines as phoneLines } from '../phone/home.tsx';
import { ROOMS } from '../phone/dock-rooms.ts';
import { PhoneSure } from '../phone/sure.tsx';
import { useKept } from '../columns/kept.ts';
import { SEEN } from '../columns/meant.ts';
import { asked, useAskedTime } from './asked.tsx';
import { useLines as macLines } from './home.tsx';
import { EndsFoot, WhatSum } from './sums.tsx';
import { Everything } from './stage-lists.tsx';
import { MarginForm } from './stage-forms.tsx';
import { LinesAt, type Line as ChartLine } from './stage-lines.ts';
import { Big, Press } from './stage-parts.tsx';
import { Ends, LostIs, Receipt, Review } from './stage-sure.tsx';
import { ENTER } from '../../base/keys.ts';
import { still } from '../../base/known.ts';
import { LOOK_FROM_HOME, LOOK_ON_DESK } from '../../base/where-orders.ts';
import { AGAIN } from '../../base/again.ts';
import { askedReplay, endReplay } from '../../base/replay-of.ts';
import { Done, Sure as ColumnSure } from '../columns/sure.tsx';
import type { ReplayPart } from '../../plug/replay.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// What shows a read account comes with the first one. These tests are about what stands there then.
beforeAll(() => Reading.prefetch());

const partial = <T,>(some: Partial<T>): T => some as T;
function cell<T>(value: T): Live<T> & { set(next: T): void } {
  let now: Known<T> = { is: 'known', value, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => all.delete(tell)),
    set(next) {
      now = { is: 'known', value: next, at: 0 };
      all.forEach((tell) => tell());
    },
  };
}
const SENT = 1_000;
const noticeScope = cell('stage');
let told: ReturnType<typeof cell<readonly Told[]>>, holds: ReturnType<typeof cell<readonly Hold[]>>, root: Root, box: HTMLElement;
// A subscription to the full list would count even an unrelated answer as seen after three seconds.
const filtered = (): Partial<Plug> => ({
  became: told,
  told: {
    read: told.read,
    watch() {
      throw new Error('A receipt would silence the next warning for every market.');
    },
  },
});
const show = (draft: Draft, out: Outcome, more?: Partial<Plug>): void =>
  draw(<Receipt draft={draft} out={out} words="TEST" since={SENT} />, more);
const draw = (page: JSX.Element, more: Partial<Plug> = {}, house: Partial<House> = {}): void => {
  const plug = partial<Plug>({
    who: cell({ as: 'person', name: null, blocked: null }),
    noticeScope,
    told,
    holds,
    positions: cell([]),
    markets: cell([]),
    dangers: cell([]),
    watchlist: cell([]),
    orders: cell([]),
    ...more,
  });
  act(() => root.render(<HouseIs.Provider value={partial<House>({ plug, ...house })}>{page}</HouseIs.Provider>));
};
beforeEach(() => {
  told = cell<readonly Told[]>([]);
  holds = cell<readonly Hold[]>([]);
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => act(() => root.unmount()));

// Catches: Most following a drag or losing its mark when the limit moves (#20696). A fixed quote hides both.
test('Most stops following when the liquidation line is dragged', () => {
  const market = 'BTC-PERP',
    changes = cell(0),
    quote = cell(partial<Quote>({ mark: '100000' }));
  let most = '250',
    drag: ChartLine['drag'];
  draw(
    <LinesAt.Provider
      value={(shown) => {
        drag = shown?.lines.find((l) => l.drag)?.drag;
      }}
    >
      <MarginForm id="BTC" market={market} way="take" />
    </LinesAt.Provider>,
    {
      previewChanges: changes,
      positions: cell([partial<Position>({ market, marginMode: 'isolated', side: 'long', entry: '100000', size: '1' })]),
      quote: () => quote,
      marginFor: () => ({ change: 'take', amount: '120' }),
      preview: () =>
        partial<Preview>({
          problems: [],
          liquidation: { before: '65000', after: '75000' },
          ownMargin: { asset: 'USDC', most, keeps: '100', before: { margin: '400', free: '600' }, after: null },
        }),
    },
  );
  const field = box.querySelector('input')!,
    pick = box.querySelector<HTMLButtonElement>('.picks button')!;
  act(() => pick.click());
  expect(field.value).toBe('250');
  most = '248.987';
  act(() => changes.set(1));
  expect(field.value).toBe('248.98');
  expect(pick.getAttribute('aria-pressed')).toBe('true');
  act(() => drag!('73000'));
  most = '255';
  act(() => changes.set(2));
  expect(field.value).toBe('120');
  expect(pick.getAttribute('aria-pressed')).toBe('false');
});

// Catches: the row a cent under the sentence below it, which rounds what has to stay up (#23162).
test('the minimum margin is rounded up, as in the sentence that refuses more', () => {
  const quote = cell(partial<Quote>({ mark: '100000' }));
  draw(<MarginForm id="BTC" market="BTC-PERP" way="take" />, {
    positions: cell([partial<Position>({ market: 'BTC-PERP', marginMode: 'isolated', side: 'long', entry: '100000', size: '1' })]),
    quote: () => quote,
    marginFor: () => null,
    preview: () =>
      partial<Preview>({
        problems: [],
        liquidation: { before: '65000', after: null },
        ownMargin: { asset: 'USDC', most: '250', keeps: '99.2912', before: { margin: '400', free: '600' }, after: null },
      }),
  });
  const row = [...box.querySelectorAll('.tell')].find((x) => x.textContent!.startsWith('Minimum margin'))!;
  expect(row.textContent).toBe('Minimum margin$99.30');
});

// Catches: the plate somebody is about to hold dropping by 150 to 240 px when the words and figures of the review come in above it (25 Dec 2026).
test('what is held stands last, alone in the foot, before the words come, with them and while the order goes out', async () => {
  let answer: (r: Reviewed) => void = () => {};
  const draft: Draft = { do: 'cancel', orders: 'all' },
    parts = () => [...box.querySelector('.review')!.children].map((x) => x.className),
    change = () => box.querySelector<HTMLElement>('.r-foot > .r-back')!.style.visibility;
  vi.useFakeTimers();
  try {
    draw(<Review draft={draft} back={() => {}} />, {
      who: cell({ as: 'person', name: null, blocked: null }),
      review: () => new Promise<Reviewed>((done) => (answer = done)),
      send: () => new Promise<Outcome>(() => {}),
    });
    await act(async () => {});
    expect(parts()).toEqual(['r-lead', 'r-foot']);
    expect(box.querySelector('.r-foot > .hold')).not.toBeNull();
    const preview = partial<Preview>({
      before: { equity: '10', free: '10', marginUsed: '0' },
      after: { equity: '10', free: '10', marginUsed: '0' },
      liquidation: { before: null, after: null },
      problems: [],
    });
    await act(async () => answer(partial<Reviewed>({ id: 'r', draft, words: 'TEST', until: Date.now() + 30_000, preview })));
    expect(parts()).toEqual(['r-lead', 'tells', 'r-foot']);
    expect(change()).toBe('');
    // Its neighbour keeps its room when it goes, or the plate would drop under the hand.
    const key = (type: string) => box.querySelector('.hold')!.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', bubbles: true }));
    await act(async () => void vi.advanceTimersByTime(SEEN));
    await act(async () => void key('keydown'));
    await act(async () => void vi.advanceTimersByTime(3_000));
    expect(box.querySelector('.r-foot > .hold')!.textContent).not.toContain('Hold to');
    expect(change()).toBe('hidden');
  } finally {
    vi.useRealTimers();
  }
});

// Catches: a limit sale of coins somebody owns called "Reduce your HYPE long", on the laptop and on the phone (#18751).
test.each([
  ['spot', 'shrinks', 'Sell part of your HYPE'],
  ['spot', 'closes', 'Sell all of your HYPE'],
  ['perp', 'shrinks', 'Reduce your HYPE long'],
  ['perp', 'closes', 'Close your HYPE long'],
] as const)('a %s limit order that %s a position keeps "%s" in the heading and on the button', async (kind, effect, title) => {
  const market = kind === 'spot' ? 'HYPE-USDC' : 'HYPE-PERP',
    draft: Draft = {
      do: 'open',
      market,
      side: 'short',
      size: { in: 'base', amount: '1' },
      kind: 'limit',
      price: '70',
      stop: 'none',
      target: 'none',
    },
    preview = partial<Preview>({
      effect,
      size: '1',
      before: { equity: '10', free: '10', marginUsed: '0' },
      after: { equity: '10', free: '10', marginUsed: '0' },
      liquidation: { before: null, after: null },
      problems: [],
    });
  for (const page of [<Review key="mac" draft={draft} />, <PhoneSure key="phone" draft={draft} at={0} />]) {
    draw(page, {
      who: cell({ as: 'person', name: null, blocked: null }),
      markets: cell([partial<Market>({ id: market, base: 'HYPE', kind, priceStep: () => '0.001' })]),
      book: () => cell(null) as never,
      quote: () => cell(null) as never,
      preview: () => preview,
      review: async () => partial<Reviewed>({ id: 'r', draft, words: 'TEST', until: Date.now() + 30_000, preview }),
    });
    await act(async () => {});
    expect(box.querySelector('.r-title b, .s-head b')!.textContent).toBe(`${title} · Limit order`);
    expect(box.textContent).toContain('Sell at 70.000 or higher.');
    expect(box.textContent).toContain(`Hold to ${title.charAt(0).toLowerCase()}${title.slice(1)}`);
  }
});

// Catches: "Sell all of your BTC" and "Sell half of your BTC" over a sale of the free part only, on the laptop and on the phone (#23634).
test.each([
  ['1', { effect: 'closes' }, 'Sell all of your BTC'],
  ['1', { effect: 'shrinks', partHeld: true }, 'Sell part of your BTC'],
  ['0.5', { effect: 'shrinks' }, 'Sell half of your BTC'],
  ['0.5', { effect: 'shrinks', partHeld: true }, 'Sell part of your BTC'],
] as const)('a sale of %s of what is free, which %o, is headed and pressed as "%s"', async (share, does, title) => {
  const market = 'BTC-USDC',
    draft: Draft = { do: 'close', market, share, kind: 'market' },
    preview = partial<Preview>({
      ...does,
      size: '0.01547',
      before: { equity: '10', free: '10', marginUsed: '0' },
      after: { equity: '10', free: '10', marginUsed: '0' },
      liquidation: { before: null, after: null },
      problems: [],
    });
  for (const page of [<Review key="mac" draft={draft} />, <PhoneSure key="phone" draft={draft} at={0} />]) {
    draw(page, {
      who: cell({ as: 'person', name: null, blocked: null }),
      markets: cell([partial<Market>({ id: market, base: 'BTC', kind: 'spot', priceStep: () => '1' })]),
      book: () => cell(null) as never,
      quote: () => cell(null) as never,
      preview: () => preview,
      review: async () => partial<Reviewed>({ id: 'r', draft, words: 'TEST', until: Date.now() + 30_000, preview }),
    });
    await act(async () => {});
    expect(box.querySelector('.r-title b, .s-head b')!.textContent).toBe(title);
    expect(box.textContent).toContain(`Hold to ${title.charAt(0).toLowerCase()}${title.slice(1)}`);
  }
});

// Catches: "estimated, at –" for the stop and a dash for the worst price of an order that is moved (walked on the beta, 31 Dec 2026).
test('the review of a moved order shows its prices, also once the old one is gone', async () => {
  const draft: Draft = { do: 'change order', orderId: 'one', price: '41000' },
    orders = cell([partial<Order>({ id: 'one', market: 'BTC-PERP', side: 'buy', kind: 'limit', price: '42000' })]),
    preview = partial<Preview>({
      effect: 'opens',
      size: '0.01',
      price: '41000',
      worst: '41000',
      ifStop: '-10',
      ownAt: { stop: '40000', target: null },
      before: { equity: '1000', free: '900', marginUsed: '0' },
      after: { equity: '1000', free: '800', marginUsed: '0' },
      liquidation: { before: null, after: '35000' },
      problems: [],
    });
  for (const page of [
    <Review key="mac" draft={draft} />,
    <PhoneSure key="phone" draft={draft} at={0} />,
    <ColumnSure key="column" draft={draft} />,
  ]) {
    orders.set([partial<Order>({ id: 'one', market: 'BTC-PERP', side: 'buy', kind: 'limit', price: '42000' })]);
    draw(page, {
      who: cell({ as: 'person', name: null, blocked: null }),
      markets: cell([partial<Market>({ id: 'BTC-PERP', base: 'BTC', kind: 'perp', priceStep: () => '1' })]),
      orders,
      book: () => cell(null) as never,
      quote: () => cell(null) as never,
      preview: () => preview,
      review: async () => partial<Reviewed>({ id: 'r', draft, words: 'TEST', until: Date.now() + 30_000, preview }),
    });
    await act(async () => {});
    for (const says of ['41,000', '40,000', '35,000']) expect(box.textContent).toContain(says);
    act(() => orders.set([]));
    for (const says of ['41,000', '40,000', '35,000']) expect(box.textContent).toContain(says);
  }
});

// Catches: the chart's stop line with the loss from the worst entry while the review beside it said a smaller one (#23355).
test.each([
  ['dollars', { in: 'quote', amount: '500' }, '−$10.65'],
  ['what they risk', { in: 'risk', amount: '13.11' }, '−$13.11'],
] as const)('the stop line on the chart says the loss its review leads with, sized in %s', async (_, size, loss) => {
  const market = 'ETH-PERP',
    draft: Draft = { do: 'open', market, side: 'long', size, kind: 'market', stop: '1507.3', target: 'none' },
    preview = partial<Preview>({
      effect: 'opens',
      size: '0.325',
      price: '1538',
      worst: '1545.6',
      ifStop: '-13.11',
      filled: { ifStop: '-10.65', ifTarget: null },
      exits: { stop: '1507.3', target: null },
      before: { equity: '1000', free: '900', marginUsed: '0' },
      after: { equity: '1000', free: '800', marginUsed: '0' },
      liquidation: { before: null, after: null },
      problems: [],
    });
  let lines: readonly ChartLine[] = [];
  draw(
    <LinesAt.Provider
      value={(shown) => {
        lines = shown?.lines ?? [];
      }}
    >
      <Review draft={draft} />
    </LinesAt.Provider>,
    {
      fills: cell([partial<Trade>({})]) as never,
      who: cell({ as: 'person', name: null, blocked: null }),
      markets: cell([partial<Market>({ id: market, base: 'ETH', kind: 'perp', priceStep: () => '0.1' })]),
      book: () => cell(null) as never,
      quote: () => cell(null) as never,
      preview: () => preview,
      review: async () => partial<Reviewed>({ id: 'r', draft, words: 'TEST', until: Date.now() + 30_000, preview }),
    },
  );
  await act(async () => {});
  expect(box.querySelector('.ends .end strong')!.textContent).toBe(loss);
  expect(lines.find((l) => l.kind === 'stop')?.word).toBe(`Stop loss ${loss}`);
});

// The wallet step replaces the hold button after the review arrives. The old Enter may still be down.
test('a review hands focus to Allow trading and needs a fresh Enter to start it once', async () => {
  let started = 0;
  const next = {
    words: 'Allow trading',
    start: async () => {
      started++;
    },
  };
  document.body.append(box);
  vi.useFakeTimers();
  try {
    draw(<Review draft={{ do: 'cancel', orders: 'all' }} />, {
      who: cell({ as: 'person', name: null, blocked: null }),
      review: async () => ({ refused: 'trade.venue_session_needed', words: 'Trading needs permission.', next }),
    });
    await act(async () => {});
    const button = box.querySelector<HTMLButtonElement>('button.press')!;
    expect(button.textContent).toContain('Allow trading');
    expect(document.activeElement).toBe(button);
    const enter = (repeat: boolean) =>
      act(async () => {
        const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat });
        const target = document.activeElement as HTMLElement;
        if (target.dispatchEvent(key)) target.click();
      });
    await enter(true);
    expect(started).toBe(0);
    // Catches: a second Enter on its way to the review, which agreed to the permission nobody had read yet.
    await enter(false);
    expect(started).toBe(0);
    await act(async () => void vi.advanceTimersByTime(SEEN));
    await enter(false);
    await enter(true);
    expect(started).toBe(1);
  } finally {
    vi.useRealTimers();
    box.remove();
  }
});

// Catches: "Connect your trading wallet first." over a dead button, for somebody who came without an account and typed the sentence we suggest.
test('a review leads somebody who is not signed in to the sign-in', async () => {
  const left: string[] = [];
  vi.useFakeTimers();
  draw(
    <Review draft={{ do: 'close all' }} />,
    {
      who: cell({ as: 'visitor', name: null, blocked: 'Sign in to trade.' }),
      review: async () => ({ refused: 'next.no_wallet', words: 'Connect your trading wallet first.' }),
      preview: () => partial<Preview>({ problems: [] }),
    },
    { leave: (to) => void left.push(to.room) },
  );
  await act(async () => {});
  expect(box.textContent).toContain('This needs your account.');
  expect(box.textContent).not.toMatch(/Connect the wallet|Hold to|Your trading account/);
  const button = [...box.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent?.includes('Sign in'))!;
  // It counts once its words were there to be read, as every such button.
  await act(async () => void vi.advanceTimersByTime(SEEN));
  await act(async () => button.click());
  vi.useRealTimers();
  expect(left).toEqual(['door']);
});

// Catches: an Enter on its way to the review that let INTAFACED set stops and ended another browser's permission, before anybody read that it does.
test('the keyboard never comes by itself to a permission that ends the one of another device', async () => {
  const start = vi.fn(async () => {});
  document.body.append(box);
  vi.useFakeTimers();
  try {
    draw(<Review draft={{ do: 'cancel', orders: 'all' }} />, {
      who: cell({ as: 'person', name: null, blocked: null }),
      review: async () => ({
        refused: 'next.stops_not_allowed',
        words: 'Chrome on Linux has to be allowed again after this.',
        next: { words: 'Allow stops', ends: true as const, start },
      }),
    });
    await act(async () => void vi.advanceTimersByTime(SEEN));
    const button = box.querySelector<HTMLButtonElement>('button.press')!;
    expect(button.textContent).toContain('Allow stops');
    expect(box.textContent).toContain('Chrome on Linux has to be allowed again');
    expect(document.activeElement).not.toBe(button);
    await act(async () => button.click());
    expect(start).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    box.remove();
  }
});

// Catches: "Allow trading · Enter" under an amount, where Enter did nothing. The amount has the keyboard from the start.
test('Enter in the amount presses the button that carries its sign, once, and a permission only after its words were seen', async () => {
  let started = 0,
    asked = 0;
  const step: Step = { words: 'Allow trading', start: async () => void started++ },
    go = (): void => void asked++;
  const form = (next: Step | undefined): JSX.Element => (
    <div className="form">
      <Big label="You pay" value="50" set={() => {}} go={go} />
      <Press press={go} step={next}>
        Review
      </Press>
    </div>
  );
  vi.useFakeTimers();
  try {
    draw(form(undefined));
    const enter = (init: KeyboardEventInit = {}): void =>
      act(
        () =>
          void box
            .querySelector('input')!
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })),
      );
    enter();
    expect([asked, started]).toEqual([1, 0]);
    draw(form(step));
    enter();
    expect([asked, started]).toEqual([1, 0]);
    await act(async () => void vi.advanceTimersByTime(SEEN));
    enter({ repeat: true });
    enter({ isComposing: true });
    enter({ keyCode: 229 });
    expect([asked, started]).toEqual([1, 0]);
    enter();
    expect([asked, started]).toEqual([1, 1]);
    // One that ends another device's permission only gets the keyboard: the next Enter is its own.
    document.body.append(box);
    draw(form({ ...step, words: 'Allow stops', ends: true }));
    await act(async () => void vi.advanceTimersByTime(SEEN));
    enter();
    expect([asked, started]).toEqual([1, 1]);
    expect(document.activeElement?.textContent).toContain('Allow stops');
  } finally {
    box.remove();
    vi.useRealTimers();
  }
});

test('a lost answer stands until the engine knows, and then its own sentence stands there', () => {
  holds.set([{ market: 'ETH-PERP', since: SENT } as Hold]);
  show(
    { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' } as Draft,
    { result: 'unanswered', words: 'No answer came back.', presses: ['mine'] } as Outcome,
  );
  expect(box.textContent).toContain('Unconfirmed');
  // what was said before this press is about another order
  act(() => told.set([{ market: 'ETH-PERP', at: SENT - 1, words: 'An older one went through.', reached: true }]));
  expect(box.textContent).not.toContain('An older one');
  // nor is what another press in that market is told now, at the very same moment
  const other = { market: 'ETH-PERP', at: SENT + 5, review: 'other', words: 'Another one went through.', reached: true };
  act(() => {
    holds.set([]);
    told.set([other]);
  });
  expect(box.textContent).toContain('Unconfirmed');
  expect(box.textContent).not.toContain('Another one');
  act(() => told.set([{ ...other, review: 'mine', words: 'It never arrived. Nothing was sold.', reached: false }, other]));
  expect(box.textContent).toContain('There is an answer now');
  expect(box.textContent).toContain('It never arrived. Nothing was sold.');
  expect(box.textContent).not.toMatch(/Unconfirmed|Another one/);
});

// Catches: a second close of everything, offered because another press in that market never arrived, while this one may be closing it.
test('close everything offers what is left only after its own answers', () => {
  const open = cell([partial<Position>({ market: 'ETH-PERP', side: 'long', size: '1' })]);
  const never = (review: string, words: string) => ({ market: 'ETH-PERP', at: SENT + 5, review, words, reached: false });
  show(
    { do: 'close all' } as Draft,
    {
      result: 'unanswered',
      words: 'BTC declined. ETH: No answer came back.',
      presses: ['mine.ETH-PERP'],
      atOnce: 'BTC declined.',
    } as Outcome,
    {
      positions: open,
    },
  );
  const again = () => [...box.querySelectorAll('button')].some((one) => one.textContent?.startsWith('Close '));
  act(() => told.set([never('other.ETH-PERP', 'Another one never arrived.')]));
  expect(again()).toBe(false);
  act(() => told.set([never('other.ETH-PERP', 'Another one never arrived.'), never('mine.ETH-PERP', 'It never arrived.')]));
  expect(again()).toBe(true);
  expect(box.textContent).toContain('BTC declined.');
  expect(box.textContent).toContain('It never arrived.');
  expect(box.textContent).not.toMatch(/No answer came back|Another one/);
});

// Catches: "It didn’t happen" over an order that may have gone through, when Home's line about it is opened.
test('the page behind that line on Home never says that an order without an answer failed', () => {
  holds.set([{ market: 'ETH-PERP', since: SENT } as Hold]);
  draw(<LostIs market="ETH-PERP" since={SENT} words="Something sent in ETH has no answer yet." />, filtered());
  expect(box.textContent).toContain('No answer yetUnconfirmedSomething sent in ETH has no answer yet.');
  expect(box.textContent).not.toContain('It didn’t happen');
  act(() => {
    holds.set([]);
    told.set([
      { market: 'ETH-PERP', at: SENT + 5, words: 'It did arrive.', reached: true },
      { market: 'BTC-PERP', at: SENT + 6, words: 'Another one.', reached: true },
    ]);
  });
  expect(box.textContent).toContain('There is an answer now');
  expect(box.textContent).toContain('It did arrive.');
  expect(box.textContent).not.toContain('Another one.');
});

// Catches: "Check Open orders and History" on the phone and on the Mac's Home, where nothing has those names (#20602).
test('a cancellation that never arrived names the places that the phone and Home have', () => {
  // Home and the coin's page tell it for a day.
  const market = 'ETH-PERP',
    at = Date.now(),
    lost: Told = { market, at, reached: false, words: `Your cancellation in ETH at 15:15 never reached the exchange. ${LOOK_ON_DESK}` },
    out: Outcome = { result: 'unanswered', words: 'No answer came back.', presses: ['mine'] },
    draft: Draft = { do: 'cancel', market, orders: ['one'] };
  told.set([{ ...lost, review: 'mine' }]);
  // The coin's page tells it only until it was read, so it comes first.
  const pages = {
    'the page of the coin': <LateHere markets={[market]} />,
    'the receipt on the Mac': <Receipt draft={draft} out={out} words="TEST" since={SENT} />,
    'the receipt on the phone': <Done draft={draft} out={out} words="TEST" since={SENT} />,
    'its line on Home': <LostIs market={market} since={at} words="" only />,
  };
  for (const [name, page] of Object.entries(pages)) {
    draw(<div key={name}>{page}</div>, { became: told, who: cell({ as: 'person', name: null, blocked: null }) });
    expect(box.textContent, name).toContain(`never reached the exchange. ${LOOK_FROM_HOME}`);
    expect(box.textContent, name).not.toMatch(/Open orders|History/);
  }
  const rooms = ROOMS.map(([, name]) => name);
  for (const room of ['Home', 'Activity']) {
    expect(LOOK_FROM_HOME).toContain(room);
    expect(rooms, 'a button at the foot of the phone').toContain(room);
  }
});

// Catches: "See" beside "3 SOL at 52" that opened with what became of "4 SOL at 51", and took both off Home as read.
test('"See" on one of several received orders tells about that one, and leaves the others on Home', () => {
  const at = Date.now();
  const did = (n: number, size: string): Told => ({
    market: 'SOL-PERP',
    at: at - n * 1000,
    reached: true,
    whole: true,
    words: `Your order did reach the exchange and rests there: ${size} SOL.`,
  });
  const became = cell<readonly Told[]>([did(1, '4'), did(2, '3'), did(3, '2')]);
  // Another order in that market has no answer yet: that is no word about this one.
  holds.set([{ market: 'SOL-PERP', since: at } as Hold]);
  const lines = () => received(partial<Plug>({ markets: cell([]), became, noticeScope }));
  const three = lines().find((x) => x.says?.includes('3 SOL'))!;
  expect(three.page.k).toBe('lost');
  draw(<LostIs {...(three.page as Extract<Page, { k: 'lost' }>)} />, { became, told: became });
  expect(box.textContent).toContain('There is an answer now');
  expect(box.textContent).toContain('rests there: 3 SOL');
  expect(box.textContent).not.toMatch(/4 SOL|2 SOL/);
  expect(lines().map((x) => x.says?.match(/\d SOL/)?.[0])).toEqual(['4 SOL', '2 SOL']);
  // and while it stands there it goes on telling how that order stands
  const cancelled = 'Your order did reach the exchange and was cancelled: 3 SOL at 52. Nothing was bought.';
  act(() => became.set([did(1, '4'), { ...did(2, '3'), words: cancelled }, did(3, '2')]));
  expect(box.textContent).toContain('and was cancelled: 3 SOL at 52. Nothing was bought.');
  expect(box.textContent).not.toContain('rests there');
});

// Catches: Home's own line that goes on saying "rests there", because it is only drawn again for a new answer.
test.each([
  ['Mac', macLines],
  ['phone', phoneLines],
])("Home's line about a received order follows it on the %s", (_, useLines) => {
  const did = (words: string): Told => ({ market: 'SOL-PERP', at: Date.now(), reached: true, whole: true, words });
  const before = did('Your order did reach the exchange and rests there: 3 SOL at 52.');
  const became = cell<readonly Told[]>([before]);
  const Home = (): JSX.Element => {
    const plug = usePlug();
    useLines(plug);
    return <p>{received(plug)[0]?.says}</p>;
  };
  draw(<Home />, { became, events: cell([]), holdings: cell([]) });
  expect(box.textContent).toContain('rests there: 3 SOL at 52');
  // on a phone the end of that line is cut off, so what matters stands first
  for (const words of ['How it stands now is being checked.', 'It no longer waits there. How it ended is being checked.']) {
    act(() => became.set([{ ...before, words: `Your order did reach the exchange: 3 SOL at 52. ${words}` }]));
    expect(box.textContent).toMatch(/, being checked: 3 SOL at 52$/);
  }
  act(() => became.set([{ ...before, words: 'Your order did reach the exchange and was cancelled: 3 SOL at 52. Nothing was bought.' }]));
  expect(box.textContent).toContain('was cancelled: 3 SOL at 52');
  expect(box.textContent).not.toContain('rests there');
});

// Catches: a batch receipt acknowledging a different order. An isolated reply cannot expose this.
test('several orders of one press: one without an answer is no tick, and says when it has one', () => {
  const part = (market: string, state: string) => ({
    market,
    state,
    words: `Close ${market}`,
    ...(state === 'unanswered' ? { press: `mine.${market}` } : {}),
  });
  show(
    { do: 'close all' } as Draft,
    { result: 'accepted', filled: '0', orders: [], parts: [part('BTC-PERP', 'done'), part('ETH-PERP', 'unanswered')] } as never,
    filtered(),
  );
  expect(box.textContent).toContain('Not every answer is here yet');
  expect(box.textContent).toContain('no answer yet');
  const other = { market: 'BTC-PERP', at: SENT + 3, words: 'A different order filled.', reached: true },
    older = { market: 'ETH-PERP', at: SENT + 5, review: 'other.ETH-PERP', words: 'An earlier order filled.', reached: true };
  act(() => told.set([other, older]));
  expect(box.textContent).not.toContain(other.words);
  expect(box.textContent).not.toContain(older.words);
  expect(leftFor({ noticeScope }).isHeard(other)).toBe(false);
  expect(box.textContent).toContain('no answer yet');
  const answer = { market: 'ETH-PERP', at: SENT + 5, review: 'mine.ETH-PERP', words: 'It arrived and is closed.', reached: true };
  act(() => told.set([answer, other, older]));
  expect(leftFor({ noticeScope }).isHeard(answer)).toBe(true);
  expect(leftFor({ noticeScope }).isHeard(other)).toBe(false);
  expect(box.textContent).toContain('Every answer is here now');
  expect(box.textContent).toContain('It arrived and is closed.');
  expect(box.textContent).not.toContain('no answer yet');
});

// Catches: "$59.76", the size of what closed, large where the review had shown a loss of $0.18.
test('a close shows what the trade made after fees, and never its size in that place', () => {
  const records = cell<readonly OrderRecord[]>([]),
    draft = { do: 'close', market: 'SOL-PERP', share: '1', kind: 'market' } as Draft,
    out = { result: 'accepted', filled: '0.99', price: '60.367', orders: ['0x1'], protected: false } as Outcome,
    figure = (): string => box.querySelector('.slip > strong')?.textContent ?? '';
  const trades = cell<readonly Trade[]>([
    partial<Trade>({
      market: 'SOL-PERP',
      closingFillId: 'another',
      entry: '70.123',
      result: '-9.81',
      openedAt: SENT - 60_000,
      closedAt: SENT,
    }),
  ]);
  show(draft, out, {
    records,
    trades,
    markets: cell([partial<Market>({ id: 'SOL-PERP', base: 'SOL', kind: 'perp', priceStep: () => '0.001' })]),
  });
  expect(figure()).toBe('');
  expect(box.textContent).toContain('Realized PnLChecking…');
  act(() =>
    records.set([
      partial<OrderRecord>({
        id: '0x1',
        did: 'closed',
        size: '0.99',
        price: '60.367',
        at: SENT,
        fills: ['a'],
        fee: { amount: '0.0598', asset: 'USDC' },
        brings: '-0.02',
        whole: '-0.151776',
      }),
    ]),
  );
  expect(figure()).toBe('−$0.15');
  expect(box.textContent).not.toContain('70.123');
  act(() =>
    trades.set([
      partial<Trade>({
        market: 'SOL-PERP',
        closingFillId: 'a',
        entry: '60.327',
        result: '-0.151776',
        openedAt: SENT - 900_000,
        closedAt: SENT,
      }),
    ]),
  );
  expect(box.textContent).toContain('Entry60.327');
  expect(box.textContent).toContain('Time held15 min');
  for (const says of ['Net PnL', 'Value$59.76', 'Closing fee$0.0598', 'Close PnL after fee−$0.02']) expect(box.textContent).toContain(says);
  // With its costs told the figure is explained right under it, and no other sum of a part stands beside it.
  const [ended] = (trades.read() as { value: readonly Trade[] }).value;
  act(() => trades.set([{ ...ended!, costs: { fees: '-0.191376', funding: '0' } }]));
  expect(box.textContent).toContain('Price move+$0.0396Fees−$0.19Entry60.327');
  for (const gone of ['Closing fee', 'Close PnL after fee']) expect(box.textContent).not.toContain(gone);
});

// Catches: the receipt of a trade that lost saying nothing about living it again, on the laptop and on the phone, while Activity offers it (seen on the
// beta on 26 Dec 2026), and offering another trade of that coin.
test.each([
  ['laptop', Receipt],
  ['phone', Done],
] as const)('the %s’s receipt leads from the trade that just lost to living that one again', (_, Page) => {
  const now = Date.now(),
    lost = (id: string, closedAt: number) =>
      partial<Trade>({ id, market: 'ETH-PERP', side: 'long', openedAt: closedAt - 15 * 60_000, closedAt, result: '-0.82' }),
    trades = cell<readonly Trade[]>([lost('older', now - 3_600_000)]),
    left: string[] = [],
    plug = partial<Plug>({
      who: cell({ as: 'person', name: null, blocked: null }),
      told,
      holds,
      trades,
      positions: cell([]),
      markets: cell([partial<Market>({ id: 'ETH-PERP', base: 'ETH', kind: 'perp', priceStep: () => '0.1' })]),
      dangers: cell([]),
      watchlist: cell([]),
      orders: cell([]),
      quotes: cell({}),
      records: cell([
        partial<OrderRecord>({
          id: '0x1',
          did: 'closed',
          size: '0.3799',
          price: '1570.9',
          at: now,
          fills: ['a'],
          fee: { amount: '0.3', asset: 'USDC' },
          brings: '-0.53',
          whole: '-0.82',
        }),
      ]),
      replay: partial<ReplayPart>({
        ownOwner: cell({ address: '0x' + '1'.repeat(40), unknown: false }),
        ownAccount: async () => ({ ok: false, words: 'unused' }),
      }),
    }),
    out = { result: 'accepted', filled: '0.3799', price: '1570.9', orders: ['0x1'], left: null, protected: false } as Outcome;
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, leave: (to) => void left.push(to.room) })}>
        <Page draft={{ do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' }} out={out} words="TEST" since={now} />
      </HouseIs.Provider>,
    ),
  );
  const line = () => [...box.querySelectorAll('button')].find((x) => x.textContent?.includes(AGAIN));
  expect(line()).toBeUndefined();
  act(() => trades.set([lost('this', now), lost('older', now - 3_600_000)]));
  act(() => line()!.click());
  expect(left).toEqual(['replay']);
  expect(askedReplay()).toEqual({ market: 'ETH-PERP', openedAt: now - 15 * 60_000, closedAt: now });
  endReplay();
});

// Catches: "SOL is yours" over "$99.87": what was paid, where the coin that arrived belongs.
test('a coin that was bought says how much of it first, then the price, what was paid and the fee', () => {
  const records = cell<readonly OrderRecord[]>([]),
    figure = (): string => box.querySelector('.slip > strong')?.textContent ?? '';
  show(
    { do: 'open', market: 'SOL-USDC', side: 'long', kind: 'market' } as Draft,
    { result: 'accepted', filled: '1.66', price: '60.168', orders: ['0x1'], protected: false } as Outcome,
    { records, markets: cell([partial<Market>({ id: 'SOL-USDC', base: 'SOL', kind: 'spot', priceStep: () => '0.001' })]) },
  );
  expect([box.querySelector('h2')?.textContent, figure()]).toEqual(['Bought', '1.66 SOL']);
  act(() =>
    records.set([
      partial<OrderRecord>({
        id: '0x1',
        market: 'SOL-USDC',
        side: 'buy',
        did: 'bought',
        size: '1.66',
        price: '60.168',
        at: SENT,
        from: SENT,
        fills: ['a'],
        fee: { amount: '0.001162', asset: 'SOL' },
        arrives: { amount: '1.658838', asset: 'SOL' },
        brings: null,
        whole: null,
      }),
    ]),
  );
  expect(figure()).toBe('1.66 SOL');
  for (const says of ['Fill price60.168', 'You paid$99.88', 'Fee0.001162 SOL', 'You got, after the fee1.658838 SOL'])
    expect(box.textContent).toContain(says);
});

// Catches: a sale paid in another coin than USDC, told as a purchase: "2 USDH" where 90 arrived.
test('a sale into another dollar is never told as a purchase', () => {
  const sale = partial<OrderRecord>({
    id: '0x1',
    market: 'HYPE-USDH',
    side: 'sell',
    did: 'sold',
    size: '2',
    price: '45',
    at: SENT,
    from: SENT,
    fills: ['a'],
    fee: { amount: '0.063', asset: 'USDH' },
    arrives: { amount: '89.937', asset: 'USDH' },
    brings: null,
    whole: null,
  });
  show(
    { do: 'close', market: 'HYPE-USDH', share: '1', kind: 'market' } as Draft,
    { result: 'accepted', filled: '2', price: '45', orders: ['0x1'], protected: false } as Outcome,
    {
      records: cell<readonly OrderRecord[]>([sale]),
      markets: cell([partial<Market>({ id: 'HYPE-USDH', base: 'HYPE', kind: 'spot', priceStep: () => '0.001' })]),
    },
  );
  expect(box.textContent).toContain('Filled2 HYPE at 45');
  expect(box.textContent).toContain('You got, after the fee89.937 USDH');
  expect(box.textContent).not.toContain('You paid');
  expect(box.querySelector('.slip > strong')?.textContent).toBe('$90.00');
});

// Catches: "It waits for your price" over an order that filled in part since, and a stop for a part of the trade told as if it held all of it.
test('an order that waited tells what filled of it since, and how much of the trade a stop covers', () => {
  const asked = { kind: 'limit', size: '1.5', price: '59.8', trigger: null, closesOnly: false, at: SENT } as const,
    order = (more: Partial<OrderRecord>) =>
      partial<OrderRecord>({
        id: '0x1',
        market: 'SOL-PERP',
        side: 'buy',
        asked,
        state: 'waits',
        did: null,
        size: '0',
        price: null,
        at: SENT,
        from: SENT,
        fills: [],
        brings: null,
        whole: null,
        fee: { amount: '0', asset: 'USDC' },
        ...more,
      }),
    exit = { orderId: '0x2', trigger: '55', result: null, open: null, covers: '0.333333333333333333' },
    /** The stop that went out with it is an order of its own: it isn't what was asked for. */
    stop = order({ id: '0x2', side: 'sell', asked: { ...asked, kind: 'stop', size: '0', trigger: '55', closesOnly: true } }),
    records = cell<readonly OrderRecord[]>([stop, order({})]),
    before = partial<Position>({
      market: 'SOL-PERP',
      side: 'long',
      size: '0.3',
      stop: { ...exit, trigger: '50' },
      target: null,
      guardsRead: 'known',
    }),
    positions = cell<readonly Position[]>([before]);
  show(
    { do: 'open', market: 'SOL-PERP', side: 'long', kind: 'limit' } as Draft,
    {
      result: 'accepted',
      filled: '0',
      price: null,
      orders: ['0x1', '0x2'],
      protected: true,
      parts: [
        { market: 'SOL-PERP', state: 'done', words: 'The stop at 55 stands.' },
        { market: 'SOL-PERP', state: 'refused', words: 'The target at 70' },
      ],
    } as Outcome,
    { records, positions, markets: cell([partial<Market>({ id: 'SOL-PERP', base: 'SOL', kind: 'perp', priceStep: () => '0.001' })]) },
  );
  // What another trade has for a stop says nothing about an order that waits.
  expect(box.textContent).not.toContain('Stop loss covers');
  for (const says of ['It waits for your price', 'Requested1.5 SOL at 59.8', 'FilledPending', 'The target at 70not done'])
    expect(box.textContent).toContain(says);
  act(() => {
    positions.set([partial<Position>({ market: 'SOL-PERP', side: 'long', size: '0.9', stop: exit, target: null, guardsRead: 'known' })]);
    records.set([stop, order({ did: 'opened', size: '0.9', price: '59.79', fee: { amount: '0.03', asset: 'USDC' }, fills: ['a'] })]);
  });
  for (const says of [
    'SOL long is open',
    'Filled0.9 of 1.5 SOL at 59.79',
    'Remaining 0.6 SOLOpen',
    'Fee$0.03',
    'Stop loss covers0.3 of 0.9 SOL, at 55',
    'The target at 70not done',
  ])
    expect(box.textContent).toContain(says);
  // Said by the order's own lines, and not twice.
  expect(box.textContent).not.toContain('The stop at 55 stands.');
  act(() =>
    positions.set([partial<Position>({ market: 'SOL-PERP', side: 'long', size: '0.9', stop: null, target: null, guardsRead: 'known' })]),
  );
  expect(box.textContent).toContain('Stop loss coversNone · No stop loss');
  act(() =>
    positions.set([partial<Position>({ market: 'SOL-PERP', side: 'long', size: '0.9', stop: null, target: null, guardsRead: 'unknown' })]),
  );
  expect(box.textContent).toContain('Stop loss coversUnknown');
});

// Catches: "SOL is closed" and "Filled 2.46 SOL" together on a long that had just opened: the trades on the page were still those from before it.
test('a trade that isn’t in the list yet is not known yet, and never closed', () => {
  const markets = cell([partial<Market>({ id: 'SOL-PERP', base: 'SOL', kind: 'perp', priceStep: () => '0.001' })]),
    records = cell<readonly OrderRecord[]>([]),
    long = partial<Position>({ market: 'SOL-PERP', side: 'long', size: '2.46', stop: null, target: null, guardsRead: 'unknown' }),
    out = { result: 'accepted', filled: '2.46', price: '60.468', orders: ['0x1'], protected: true } as Outcome,
    opens = { do: 'open', market: 'SOL-PERP', side: 'long', kind: 'market' } as Draft,
    half = { do: 'close', market: 'SOL-PERP', share: '0.5', kind: 'market' } as Draft,
    heading = (): string => box.querySelector('h2')?.textContent ?? '',
    seen = (draft: Draft, more: object, positions: readonly Position[] = []): string => {
      show(draft, { ...out, ...more } as Outcome, { records, markets, positions: cell(positions) });
      return heading();
    };
  expect(seen(opens, {})).toBe('Your order filled');
  expect(box.textContent).toContain('Filled2.46 SOL at 60.468');
  expect(box.textContent).not.toContain('Realized PnL');
  expect(seen(opens, {}, [long])).toBe('SOL long is open');
  // The stop that went out with it hasn't been read, and that isn't "none".
  expect(box.textContent).toContain('Stop loss coversUnknown');
  expect(seen(opens, { left: { side: 'long', size: '2.46' } })).toBe('SOL long is open');
  expect(seen({ ...opens, side: 'short' } as Draft, { left: { side: 'long', size: '1' } })).toBe('SOL position reduced');
  expect(seen({ ...opens, side: 'short' } as Draft, { left: null })).toBe('SOL is closed');
  // A close says what is left, also while the page still shows the trade as it was.
  expect(seen(half, {}, [long])).toBe('Your order filled');
  expect(seen(half, {})).toBe('Your order filled');
  expect(seen(half, { left: { side: 'long', size: '2.46' } })).toBe('SOL position reduced');
  expect(seen(half, { left: null }, [long])).toBe('SOL is closed');
  expect(box.textContent).not.toContain('Stop loss covers');
});

// Catches: "BTC long is open" with no word about its stop while the trade isn't in the list yet, as if the stop hadn't gone with it (25 Dec 2026).
test('the stop that went out with a trade is said as being read until the trade is there', () => {
  const markets = cell([partial<Market>({ id: 'SOL-PERP', base: 'SOL', kind: 'perp', priceStep: () => '0.001' })]),
    positions = cell<readonly Position[]>([]),
    out = { result: 'accepted', filled: '2', price: '60', orders: ['0x1'], protected: true, left: { side: 'long', size: '2' } } as Outcome,
    opens = { do: 'open', market: 'SOL-PERP', side: 'long', kind: 'market', stop: '55' } as Draft;
  show(opens, out, { records: cell<readonly OrderRecord[]>([]), markets, positions });
  expect(box.textContent).toContain('SOL long is open');
  expect(box.textContent).toContain('Stop loss coversChecking…');
  const stop = partial<Exit>({ trigger: '55', covers: '1' });
  act(() => positions.set([partial<Position>({ market: 'SOL-PERP', side: 'long', size: '2', stop, target: null, guardsRead: 'known' })]));
  expect(box.textContent).toContain('Stop loss coversall 2 SOL, at 55');
  expect(box.textContent).not.toContain('Stop loss coversChecking…');
  show({ ...opens, stop: 'none' } as Draft, out, { records: cell<readonly OrderRecord[]>([]), markets, positions: cell([]) });
  expect(box.textContent).not.toContain('Stop loss covers');
});

// Catches: "The exchange is too slow right now" with "Allow stops" as the only button: a permission that is missing elsewhere mends nothing here.
test('a refusal offers the order again, and a missing step only where nothing works without it', () => {
  const missing = (next: object) =>
      ({ who: cell({ as: 'person', name: null, blocked: 'TEST', next: { start: async () => {}, ...next } }) }) as Partial<Plug>,
    buttons = (): string[] => [...box.querySelectorAll('button')].map((x) => x.textContent!.replace(ENTER, '').trim()),
    close = { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' } as Draft,
    slow = { result: 'refused', code: 'next.too_slow', words: 'The exchange is too slow right now. Nothing was sent.' } as Outcome;
  show(close, slow, missing({ words: 'Allow stops' }));
  expect(buttons()).toContain('Review it again');
  expect(buttons()).not.toContain('Allow stops');
  show(close, slow, missing({ words: 'Open your wallet', wallet: true }));
  expect(buttons()).toContain('Open your wallet');
});

// The example used to give away one percent of the hidden balance.
test('hiding amounts fixes only the search placeholder, even as the balance changes', () => {
  const account = cell(partial<Account>({ everything: '7400' }));
  const plug = partial<Plug>({ account, positions: cell([]) });
  function Search() {
    const { suggestion, placeholder } = useExample(plug);
    return <input data-open="" placeholder={placeholder} value={suggestion} readOnly />;
  }
  draw(<Search />);
  const input = box.querySelector('input')!;
  expect(input.placeholder).toContain('$74 ');
  let lift = () => {};
  act(() => {
    lift = openVeil({ read: () => true, watch: () => () => {} });
  });
  try {
    expect(input.placeholder).toContain('$100 ');
    act(() => account.set(partial<Account>({ everything: '3100' })));
    expect(input.placeholder).toContain('$100 ');
    expect(input.value).toContain('$31 ');
  } finally {
    act(lift);
  }
  expect(input.placeholder).toContain('$31 ');
});

// Catches: the first reload after copying silently returns to ordinary Home and hides Clear.
test('a recent practice copy reopens until dismissed, and a later copy can tell its own story', () => {
  const saved = new Map<string, string>();
  const read = (copied: number) => {
    const made = partial<Copied>({ copied });
    const now = cell<CopyNow>({ at: 'copied', made, found: null, asks: null, refused: null });
    const plug: Partial<Plug> = {
      mode: 'practice',
      who: cell({ as: 'person' as const, blocked: null, name: null }),
      account: cell(partial<Account>({ everything: '57', inTrading: '57' })),
      holdings: cell([]),
      fills: cell([]),
      kept<T>(name: string, first: T) {
        const raw = saved.get(name);
        const one = cell<T>(raw === undefined ? first : JSON.parse(raw));
        return {
          ...one,
          set(next: T) {
            saved.set(name, JSON.stringify(next));
            one.set(next);
          },
        };
      },
      copy: partial<CopyPart>({ now, stands: cell(true) }),
    };
    function Home() {
      const first = useFirst();
      return first.active ? <button onClick={first.leave}>Close reading</button> : <span>Home</span>;
    }
    draw(<Home />, plug);
    return box.textContent;
  };
  const now = Date.now();
  expect(read(now - 3_600_000)).toBe('Close reading');
  // A second Escape after the form disappears used to dismiss the entire reading, even on the next visit.
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  expect(box.textContent).toBe('Close reading');
  expect(read(now - 3_600_000)).toBe('Close reading');
  act(() => box.querySelector('button')!.click());
  expect(read(now - 3_600_000)).toBe('Home');
  expect(read(now - 1_000)).toBe('Close reading');
  expect(read(now - 25 * 3_600_000)).toBe('Home');
});

// Catches: Glass rounding 1.005 down and three equal holdings adding up to 99.9% even when each line looks right.
test('the breakdown and the open form share exact cents and only count a complete split', () => {
  const coin = (asset: string, value: string | null, more: Partial<Holding> = {}) =>
      partial<Holding>({ asset, amount: '1', where: 'wallet', value, ...more }),
    listed = (extra: string | null) => [
      coin('BTC', '1'),
      coin('BTC', extra, { where: 'trading', onItsWay: true, ...(extra === '0.005' ? { cents: '0' } : {}) }),
      coin('SOL', '1.005', { cents: '1.01' }),
      coin('ETH', '1.005'),
      coin('ETH', '500', { where: 'trading', aside: true }),
    ],
    holdings = cell<readonly Holding[]>(listed('0.005')),
    past = cell([]),
    change = still<Change>({ is: 'loading' });
  draw(
    <>
      <Everything />
      <MadeOf still />
    </>,
    {
      account: cell(partial<Account>({ everything: '3.015' })),
      holdings,
      worth: () => past,
      change: () => change,
    },
  );
  const amounts = () => Array.from(box.querySelectorAll('.l-made em'), (el) => el.textContent),
    both = (shares: string[]) => {
      for (const rows of ['.l-made small', '.madeof .n'])
        expect(Array.from(box.querySelectorAll(rows), (el) => el.textContent)).toEqual(shares);
    };
  expect(box.querySelector('.l-lead strong')?.textContent).toBe('$3.02');
  expect(amounts()).toEqual(['$1.00', '$1.01', '$1.01']);
  both(['33.4%', '33.3%', '33.3%']);
  act(() => holdings.set(listed(null)));
  expect(amounts()).toEqual(['$1.01', '$1.01', '–']);
  both(['–', '–', '–']);
  for (const bar of box.querySelectorAll<HTMLElement>('.l-made .l-bar b,.madeof .bar i')) expect(bar.style.width).toMatch(/^0(px|%)?$/);
  act(() => holdings.set(listed('1.01')));
  both(['50.0%', '25.0%', '25.0%']);
});

// Catches: the panel dropped a dollar on negative half steps while the chart rounded up. Both got the right unrounded change.
test('a half dollar moves the total and its only component equally on gains and losses', () => {
  const holdings = cell([partial<Holding>({ asset: 'SOL', amount: '1', price: '105', value: '105', where: 'wallet' })]);
  const projected = (move: number) => {
    draw(<WhatSum move={move} />, { account: cell(partial<Account>({ everything: '105' })), quotes: cell({}), holdings });
    return Array.from(box.querySelectorAll('dd'), (x) => x.textContent);
  };
  expect(projected(0.1)).toEqual(['+$11', '$0', '+$11']);
  expect(projected(-0.1)).toEqual(['−$11', '$0', '−$11']);
});

// Catches: a visitor tests a fall, signs up and sees the hypothetical loss as the first balance of the copy.
test('a price move only projects the balance in the account where it was tried', () => {
  const found = partial<Found>({ address: 'TEST', history: null });
  const made = partial<Copied>({ address: found.address, copied: 10 });
  const copy = partial<CopyPart>({ view: (plug) => ({ ...plug }) });
  const past = cell([]);
  const eth = partial<Holding>({ asset: 'ETH', where: 'trading', value: '100' });
  const holdings = cell<readonly Holding[]>([eth]);
  const showAccount = (visitor: boolean, copied: boolean) => {
    const now: CopyNow = copied
      ? { at: 'copied', made, found, asks: null, refused: null }
      : { at: 'read', made: null, found, visiting: true, asks: null, refused: null };
    const first = partial<First>({ active: true, visitor, copied, now, copy });
    draw(
      <FirstHome first={first}>
        <ReadLine phone />
      </FirstHome>,
      {
        account: cell(partial<Account>({ everything: '100' })),
        holdings,
        quotes: cell({}),
        worth: () => past,
      },
    );
  };
  const slider = () => box.querySelector('[role=slider]')!;
  const fall = () => {
    act(() => {
      slider().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(box.textContent).toContain('You would have$99.00');
  };
  showAccount(true, false);
  fall();
  showAccount(false, false);
  expect(box.textContent).toContain('Everything you have$100.00');
  fall();
  showAccount(false, true);
  expect(box.textContent).toContain('Value of your copy$100.00');
  expect(slider().getAttribute('aria-valuenow')).toBe('0');
  fall();

  // Catches: the wallet changed or blocked the copy's forecast (#17994) even though the live balance already excluded it.
  const wallet = partial<Holding>({ asset: 'ETH', where: 'wallet', value: '500', aside: true });
  const projected = () => box.querySelector('.hero-sum strong')?.textContent;
  act(() => holdings.set([eth, wallet]));
  expect(projected()).toBe('$99.00');
  act(() => holdings.set([eth, { ...wallet, value: null }]));
  expect(projected()).toBe('$99.00');
  // A missing price inside the copy still prevents a projection, and the wallet alone cannot create one.
  act(() => holdings.set([eth, partial<Holding>({ asset: 'SOL', where: 'trading', value: null }), wallet]));
  expect(box.querySelector('[role=slider]')).toBeNull();
  act(() => holdings.set([{ ...eth, asset: 'USDC' }, wallet]));
  expect(box.querySelector('[role=slider]')).toBeNull();
});

// Catches: two anonymous "Transfer arrives, late" rows, or an incoming coin described as dollars.
test('Home lists only known amounts coming to this account, in their own unit', () => {
  const moving = partial<Move>({
    id: 'incoming',
    state: 'moving',
    late: true,
    asset: 'BTC',
    arrives: '0.125',
    to: partial<Move['to']>({ where: 'wallet' }),
  });
  const moves = cell<readonly Move[]>([
    moving,
    { ...moving, id: 'unknown', arrives: null },
    { ...moving, id: 'sent', to: partial<Move['to']>({ where: 'somebody' }) },
  ]);
  const plug = partial<Plug>({
    markets: cell([]),
    positions: cell([]),
    quotes: cell({}),
    orders: cell([]),
    money: partial<Money>({ moves }),
  });
  const items = soon(plug);
  expect(items.map((x) => x.id)).toEqual(['move:incoming']);
  expect(items[0]).toMatchObject({ late: true, brings: '0.125' });
  draw(<Brings x={items[0]!} />, plug);
  expect(box.textContent).toBe('0.125 BTC');
});

// Catches: unknown coins shown as $0 (#17590) and rounded parts off by a dollar (#17548). The command tests stop before this panel.
test('a price move waits for a coin price and its displayed parts add up as prices arrive', () => {
  const coin = (asset: string, value: string | null) => partial<Holding>({ asset, value, amount: '1', price: value, where: 'wallet' });
  const bare = coin('SOL', null),
    holdings = cell<readonly Holding[]>([bare]);
  draw(<WhatSum move={-0.1} />, {
    holdings,
    account: cell(partial<Account>({ everything: '500' })),
    positions: cell([partial<Position>({ market: 'ETH-PERP', mark: '204.9' })]),
    quotes: cell({}),
    whatIf: () => ({ change: '-20.49', openProfit: '-20.49', equity: '479.51', free: null, positions: [] }),
  });
  const figures = () => Array.from(box.querySelectorAll('dd'), (x) => x.textContent);
  expect(figures()).toEqual(['Reading…', '−$20', 'Reading…']);
  // The independently rounded parts would be −$20 and −$10, even though the total is −$30.98.
  act(() => holdings.set([bare, coin('BTC', '104.9')]));
  expect(figures()).toEqual(['−$31', '−$20', '−$11', 'SOL']);
  act(() => holdings.set([coin('SOL', '100'), coin('BTC', '104.9')]));
  expect(figures()).toEqual(['−$41', '−$20', '−$21']);
});

// Catches: Home's "Comes next" kept the loss from an earlier price beside the words "from now".
test('what comes next is counted again with every price', () => {
  const sol = (ahead: string): Position =>
    partial<Position>({ market: 'SOL-PERP', guardsRead: 'known', stop: partial<Exit>({ trigger: '52', ahead }) as Exit });
  const positions = cell<readonly Position[]>([sol('-1109.95')]);
  const x = partial<Soon>({ id: 'stop:SOL-PERP', page: { k: 'exit', id: 'SOL', market: 'SOL-PERP', what: 'stop' }, brings: '-1109.95' });
  draw(<Brings x={x} />, { positions });
  expect(box.textContent).toBe('−$1,109.95');
  act(() => positions.set([sol('-1114.32')]));
  expect(box.textContent).toBe('−$1,114.32');
});

// Catches: a cached amount under a current trigger, or a partial stop valued as a full sale.
test('only a fresh exit prices the sale, while a remembered trigger keeps its row', () => {
  const old = <T,>(value: T): Live<T> => ({ ...cell(value), read: () => ({ is: 'old', value, at: 0 }) });
  const position = partial<Position>({ market: 'SOL-PERP', guardsRead: 'known', stop: partial<Exit>({ trigger: '52', ahead: '-12' }) });
  const holding = partial<Owned>({
    market: 'BTC-USDC',
    asset: 'BTC',
    size: '1',
    value: '100',
    cost: '90',
    stopsRead: 'known',
    stop: partial<Exit>({ trigger: '80', result: '-11' }),
  });
  const risks = cell([partial<Danger>({ market: position.market, kind: 'stop', cost: '14' })]);
  const plug = partial<Plug>({
    positions: cell([position]),
    owned: cell([holding]),
    markets: cell([]),
    quotes: cell({}),
    orders: cell([]),
    dangers: risks,
  });
  const rows = soon(plug);
  expect(rows.map((x) => x.brings)).toEqual(['-14', '-21']);
  const both = (
    <>
      <Brings x={rows[0]!} />
      <Brings x={rows[1]!} />
    </>
  );
  draw(both, plug);
  expect(box.textContent).toBe('−$14.00−$21.00');
  act(() => risks.set([partial<Danger>({ market: position.market, kind: 'no stop', title: 'The stop may not fill' })]));
  expect(box.textContent).toBe('−$21.00');
  act(() => risks.set([]));
  expect(box.textContent).toBe('−$12.00−$21.00');
  const stale = { ...plug, positions: old([position]), owned: old([holding]) };
  expect(soon(stale).map((x) => [x.at, x.brings])).toEqual([
    ['52', null],
    ['80', null],
  ]);
  const part = { ...position, size: '1', stop: { ...position.stop!, covers: '0.4' } };
  const first = soon({ ...plug, positions: cell([part]) })[0]!;
  expect(first.name).toContain('40%');
  expect(first.brings).toBeNull();
  draw(both, { ...plug, positions: cell([part]) });
  expect(box.textContent).toBe('−$21.00');
  draw(both, stale);
  expect(box.textContent).toBe('');
  draw(both, plug);
  expect(box.textContent).toBe('−$12.00−$21.00');
});

// Catches: "counted from where you got in" under "from now about −$284.57": the sentence was chosen once, before the fee was read.
test('the sentence under a typed stop says from when its figure counts, also when that is read later', () => {
  let v = partial<Preview>({ effect: 'none' as never, exits: { stop: '62.7', target: null }, ifStop: null });
  const quote = cell({ mark: '60' }),
    plug = partial<Plug>({ quote: () => quote as never, account: cell(partial<Account>({})), preview: () => v });
  draw(<EndsFoot draft={{ do: 'protect', market: 'SOL-PERP', stop: '62.7', target: 'keep' }} />, plug);
  expect(box.textContent).toBe('Nothing is sent yet.');
  v = { ...v, aheadIfStop: '-284.57' };
  act(() => quote.set({ mark: '60.1' }));
  expect(box.textContent).toBe('Estimated from now, including the exit fee. Nothing is sent yet.');
});

// Catches: a tick and "Done" over a turn that only closed the long, with the reason cut off in the middle.
test('a trade that was turned says which side is open now, or that only the first half went through', () => {
  const markets = cell([partial<Market>({ id: 'ETH-PERP', base: 'ETH', kind: 'perp', priceStep: () => '0.1' })]),
    draft: Draft = { do: 'flip', market: 'ETH-PERP' },
    record = (did: OrderRecord['did']) =>
      cell([
        partial<OrderRecord>({
          id: '0x1',
          market: 'ETH-PERP',
          side: 'sell',
          did,
          size: '0.0251',
          price: '1582.3',
          at: SENT,
          fills: ['a'],
          brings: null,
          fee: { amount: '0.0199', asset: 'USDC' },
        }),
      ]),
    out = (...parts: object[]) =>
      ({ result: 'accepted', filled: '0.0251', price: '1582.3', orders: ['0x1'], protected: false, parts }) as never,
    done = { market: 'ETH-PERP', state: 'done', words: 'Close all of your ETH long.' };
  const why = 'A new version is just starting, so this wasn’t sent. Try again in a moment. The new short wasn’t opened.';
  show(draft, out(done, { market: 'ETH-PERP', state: 'refused', words: why }), { records: record('closed'), markets });
  expect(box.querySelector('h2')?.textContent).toBe('ETH is closed, the short didn’t open');
  expect(box.textContent).toContain(why);
  expect(box.querySelector('.slip > .mark')).not.toBeNull();
  const trades = cell([partial<Trade>({ market: 'ETH-PERP', side: 'long', closedAt: SENT + 1, result: '-0.0068' })]);
  show(draft, out(done, { ...done, words: 'Sell 0.0251 ETH.' }), { records: record('opened'), markets, trades });
  expect(box.querySelector('h2')?.textContent).toBe('ETH short is open');
  expect(box.textContent).toContain('Your long made, after fees−$0.01');
  expect(box.querySelector('.slip > .tick')).not.toBeNull();
  // The short is open and its stop was turned down: that never reads as if there were no short.
  const bare = { ...done, state: 'refused', words: 'The exchange turned down the stop.' };
  show(draft, out(done, done, bare), { records: record('opened'), markets, trades });
  expect([box.querySelector('h2')?.textContent, box.querySelector('.slip > .tick')]).toEqual(['ETH short is open', null]);
  expect(box.textContent).toContain(bare.words);
  show(draft, out(done, done, bare), { records: cell<readonly OrderRecord[]>([]), markets });
  expect(box.querySelector('h2')?.textContent).toBe('Not all of it is done');
});

// Catches: "Reading your account…" for good under a question about the month, while the page itself showed a day: nobody listened to the month, so it was never read.
test('a question about a time nobody shows is read, and then answered', () => {
  let tell = (): void => undefined,
    now: Known<Change> = { is: 'loading' };
  const month: Live<Change> = { read: () => now, watch: (on) => ((tell = on), () => undefined) },
    account: Plug['account'] = { read: () => ({ is: 'loading' }), watch: () => () => undefined };
  let plug = partial<Plug>({ change: () => month, account, positions: cell([]), holdings: cell([]) });
  function Ask(): JSX.Element {
    const text = 'what did I pay in fees this month?';
    useAskedTime(plug, text);
    return <p>{asked(plug, text, false)?.title}</p>;
  }
  draw(<Ask />);
  expect(box.textContent).toBe('Reading your account…');
  now = { is: 'known', value: partial<Change>({ fees: '-12.5' }), at: 0 };
  act(() => tell());
  expect(box.textContent).toBe('You paid $12.50 in fees in 30 days');
  // The fees alone are known long before what the coins did.
  now = { is: 'loading' };
  plug = { ...plug, fees: () => cell('-7.25') };
  draw(<Ask />);
  expect(box.textContent).toBe('You paid $7.25 in fees in 30 days');
});

// Catches: "Your past trades are still being read" for good (#18747): the days were asked for, and nobody listened to them, so they were never read.
test('a question about past trades is read, and then answered', () => {
  const none = { opened: 0, closed: '0', funding: '0', fees: '0', booked: '0', cents: '0', won: 0, lost: 0 };
  let tell: (() => void) | null = null,
    now: Known<readonly Day[]> = { is: 'loading' };
  const days: Live<readonly Day[]> = { read: () => now, watch: (on) => ((tell = on), () => (tell = null)) },
    account: Plug['account'] = { read: () => ({ is: 'loading' }), watch: () => () => undefined };
  const plug = partial<Plug>({
    money: partial<Money>({ days: () => days, people: cell([]) }),
    account,
    positions: cell([]),
    holdings: cell([]),
  });
  function Ask({ text }: { text: string }): JSX.Element {
    const heard = useAskedTime(plug, text);
    return <p>{useKept([text, heard], () => text && asked(plug, text, false)?.title)}</p>;
  }
  draw(<Ask text="what is my win rate?" />);
  expect(box.textContent).toContain('still being read');
  now = { is: 'known', value: [partial<Day>({ ...none, at: 0, won: 3, lost: 1 })], at: 0 };
  act(() => tell?.());
  expect(box.textContent).toContain('You won 3 of 4 trades');
  draw(<Ask text="" />);
  expect(tell).toBeNull();
});

// Catches: the command list keeping the summary forever because both it and the later verdict were already 'known'.
test('the open question follows the verdict and drops it when the question closes', () => {
  const summary: Leaving = { words: 'One stop stays.', stays: { stops: 1, targets: 0, orders: 0 }, ends: 0, bare: [], fix: null };
  const source = cell(summary);
  let watching = 0;
  const walkAway: Live<Leaving> = {
    read: source.read,
    watch(tell) {
      watching++;
      const stop = source.watch(tell);
      return () => {
        watching--;
        stop();
      };
    },
  };
  function Ask({ text }: { text: string }): JSX.Element {
    const plug = usePlug();
    const now = useAskedTime(plug, text);
    const title = useKept([text, now], () => text && asked(plug, text, false)?.title);
    return <p>{title}</p>;
  }
  const showQuestion = (text: string) => draw(<Ask text={text} />, { leaving: cell(summary), walkAway, holdings: cell([]) });
  showQuestion('');
  expect(watching).toBe(0);
  showQuestion('Can I walk away?');
  expect(watching).toBe(1);
  expect(box.textContent).toBe('Your account is still being read');
  act(() => source.set({ ...summary, walk: { is: 'not yet', words: 'Not yet', line: 'A stop is missing.', fix: null } }));
  expect(box.textContent).toBe('Not yet');
  showQuestion('');
  expect(watching).toBe(0);
});

// Catches: the same amounts in two different trades that opened or closed in the same millisecond.
test('Activity shows just the selected trade and its own share of a reversal', () => {
  const market = 'BTC-PERP';
  const long = partial<Trade>({
    id: 'long',
    market,
    side: 'long',
    openedAt: SENT,
    closedAt: SENT,
    entry: '100',
    exit: '102',
    result: '1.8',
  });
  const short = { ...long, id: 'short', side: 'short', entry: '102', exit: '105', result: '-3.2' } as const;
  const part = (id: string, side: DealOrder['side'], price: string, brings: string | null) =>
    partial<DealOrder>({
      what: 'order',
      id,
      side,
      at: SENT,
      did: brings === null ? 'opened' : 'closed',
      size: '1',
      price,
      fee: '0.1',
      brings,
    });
  const selected = (t: Trade) =>
    cell(
      partial<Deal>({
        is: 'closed',
        market,
        funding: '0',
        steps:
          t === long
            ? [part('in', 'buy', '100', null), part('turn', 'sell', '102', '1.9')]
            : [part('turn', 'sell', '102', null), part('out', 'buy', '105', '-3.1')],
      }),
    );
  const rows = [partial<Line>({ id: 'turn', at: SENT, words: 'BTC sold', more: '2 at 102', effect: '1.8', market })];
  const trades = cell([long, short]);
  const activity = Object.assign(cell(partial<Activity>({ lines: rows, more: false, gaps: [] })), { older: async () => false });
  const candles = Object.assign(cell([]), { older: async () => false });
  const deals = [selected(long), selected(short)];
  const showTrade = (trade: Trade) => {
    draw(<Story of={rows} trade={trade} />, {
      trades,
      candles: () => candles,
      money: partial<Money>({ activity: () => activity }),
      deal: (_, id) => deals[id === 'long' ? 0 : 1]!,
    });
    return [...box.querySelectorAll('.s-steps .s-fact b')].map((x) => x.firstElementChild?.textContent);
  };
  expect(showTrade(long)).toEqual(['−$0.10', '+$1.90', '+$1.80']);
  expect(showTrade(short)).toEqual(['−$0.10', '−$3.10', '−$3.20']);
});

// Catches: a bought coin opened again in Activity that names the fee and never what arrived after it (#17891).
test('Activity tells a coin that was bought or sold as its receipt did', () => {
  const market = 'DOGE-USDC',
    markets = cell([partial<Market>({ id: market, base: 'DOGE', kind: 'spot', priceStep: () => '0.000001' })]),
    said = (line: Partial<Line>, record: Partial<OrderRecord>): string => {
      draw(<Story of={[partial<Line>({ id: 'a', at: SENT, market, what: 'trade', ...line })]} trade={undefined} />, {
        markets,
        trades: cell([]),
        records: cell([
          partial<OrderRecord>({ id: '0x1', market, at: SENT, from: SENT, fills: ['a'], brings: null, whole: null, ...record }),
        ]),
      });
      return [...box.querySelectorAll('.s-fact')].map((x) => x.textContent).join(' | ');
    };
  const bought = said(
    { words: 'DOGE bought', more: '504 at 0.049282', effect: '-0.0174', fee: '0.0174' },
    {
      side: 'buy',
      did: 'bought',
      size: '504',
      price: '0.049282',
      fee: { amount: '0.3528', asset: 'DOGE' },
      arrives: { amount: '503.6472', asset: 'DOGE' },
    },
  );
  for (const says of ['Fill price0.049282', 'You paid$24.84', 'Fee0.3528 DOGE', 'You got, after the fee503.6472 DOGE'])
    expect(bought).toContain(says);
  const sold = said(
    { words: 'DOGE sold', more: '504 at 0.05', effect: '0.34', fee: '0.0176' },
    {
      side: 'sell',
      did: 'sold',
      size: '504',
      price: '0.05',
      fee: { amount: '0.0176', asset: 'USDC' },
      arrives: { amount: '25.1824', asset: 'USDC' },
    },
  );
  for (const says of ['Filled504 DOGE at 0.05', 'You got, after the fee$25.18']) expect(sold).toContain(says);
  // Its order can't be read any more: size and price are still written for a person, not with all the digits of the exchange.
  draw(
    <Story
      of={[
        partial<Line>({
          id: 'b',
          at: SENT,
          market,
          what: 'trade',
          words: 'DOGE sold',
          more: '38977 at 0.076865205428842651',
          effect: '97.99',
          fee: '2.1',
        }),
      ]}
      trade={undefined}
    />,
    { markets, trades: cell([]), records: cell([]) },
  );
  expect(box.querySelector('.s-said')?.textContent).toBe('38,977 DOGE at 0.076865');
});

// Catches: a trade paying funding more than a hundred times whose first payments disappear from its detail.
test('Activity counts all 101 funding payments while the full trade is being read', () => {
  const market = 'BTC-PERP';
  const paid = Array.from({ length: 101 }, (_, i) =>
    partial<Line>({ id: String(i), market, what: 'funding', at: SENT + (i + 1) * 3600000, effect: '-0.01' }),
  ).reverse();
  const trade = partial<Trade>({
    id: 'long',
    market,
    side: 'long',
    openedAt: SENT,
    closedAt: paid[0]!.at,
    entry: '100',
    exit: '100',
    result: '-1.01',
  });
  const read = (more: boolean) =>
    Object.assign(cell(partial<Activity>({ lines: more ? paid.slice(0, 100) : paid, more, gaps: [] })), { older: async () => false });
  const page = read(true),
    all = read(false);
  const candles = Object.assign(cell([]), { older: async () => false });
  const showPayments = (partialPage: boolean, live: Live<Deal> = still({ is: 'loading' })) =>
    draw(<Story of={[paid[0]!]} trade={trade} />, {
      trades: cell([trade]),
      candles: () => candles,
      deal: () => live,
      money: partial<Money>({ activity: (ask) => (partialPage || ask?.what === 'funding' ? page : all) }),
    });
  showPayments(false);
  expect(box.querySelector('.s-steps .s-fact')?.textContent).toContain('Funding101 times−$1.01');
  showPayments(true);
  expect(box.querySelector('.s-steps .s-fact')?.textContent).toBe('Fundingnot known');

  // Catches: missing buy and sell lines going unexplained beside a seemingly complete total when the detail file didn't load.
  const why = 'This didn’t load. Reload the page to try again.';
  showPayments(false, still({ is: 'unknown', why }));
  expect(box.querySelector('.s-steps .words')?.textContent).toBe(why);
  expect(box.querySelector('.s-steps .s-fact')?.textContent).toContain('Funding101 times−$1.01');
  expect(box.querySelector('.s-steps .sum')?.textContent).toContain('The whole trade−$1.01');
});

// Catches: two market prices averaged, then rounded back to a market step that changes what the receipt adds up to.
test('the filled size and average price explain the cents of the receipt', () => {
  const market = 'BTC-PERP';
  const markets = cell([partial<Market>({ id: market, base: 'BTC', kind: 'perp', priceStep: () => '1' })]);
  const close = (size: string, price: string) => {
    const record = partial<OrderRecord>({
      id: 'turn',
      market,
      side: 'sell',
      did: 'turned',
      size,
      price,
      at: SENT,
      fills: ['a', 'b'],
      fee: { amount: '0.44995', asset: 'USDC' },
      brings: '-0.284977',
      whole: '-0.509981',
    });
    show(
      { do: 'open', side: 'short', market, kind: 'market' } as Draft,
      { result: 'accepted', filled: size, price, orders: ['turn'], protected: false } as Outcome,
      { records: cell([record]), markets },
    );
  };
  // 0.01 at 49,995 and 0.01 at 49,994.
  close('0.02', '49994.5');
  expect(box.textContent).toContain('Value$999.89');
  expect(box.textContent).toContain('Filled0.02 BTC at 49,994.5');
  close('1234.00001', '50000');
  expect(box.textContent).toContain('Value$61,700,000.50');
  expect(box.textContent).toContain('Filled1,234.00001 BTC at 50,000');
});

// Catches: the answer being kept after the usable stop changes while the question stays open.
test('what can be lost follows the live risk and position independently', () => {
  const pos = partial<Position>({
    market: 'BTC-PERP',
    size: '1',
    side: 'long',
    mark: '100',
    profit: '0',
    guardsRead: 'known',
    stop: partial<Exit>({ trigger: '90', ahead: '-10.1' }),
  });
  const positions = cell([pos]),
    dangers = cell<Danger[]>([]);
  function Question() {
    const plug = usePlug(),
      text = 'how much can i lose',
      reading = useAskedTime(plug, text);
    return <p>{useKept([reading], () => asked(plug, text, false)?.title)}</p>;
  }
  draw(<Question />, { account: cell(partial<Account>({ equity: '100' })), holdings: cell([]), positions, dangers });
  expect(box.textContent).toContain('$10.10');
  act(() => dangers.set([partial<Danger>({ market: pos.market, kind: 'stop', cost: '12.2' })]));
  expect(box.textContent).toContain('$12.20');
  act(() => positions.set([{ ...pos, guardsRead: 'old' }]));
  expect(box.textContent).toContain('can’t be read');
  expect(box.textContent).not.toContain('$12.20');
});

// Catches: Home review card showing "Stop" and "If the stop loss only fills at …" instead of side-aware stop loss (#19242).
test.each([
  ['long', 'Stop loss', 'If the stop loss only fills at 2,900'],
  ['short', 'Stop loss', 'If the stop loss only fills at 52,000'],
] as const)('Home review Ends card names %s exits as %s, never Stop or stop loss', (side, heading, reachText) => {
  const stopPrice = side === 'long' ? '2940' : '51000';
  const reachPrice = side === 'long' ? '2900' : '52000';
  const v = partial<Preview>({
    effect: 'opens',
    exits: { stop: stopPrice, target: null },
    ifStop: '-100',
    stopReach: { price: reachPrice, makes: '-160' },
  });
  const m = partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', kind: 'perp', priceStep: () => '1' });
  draw(<Ends v={v} m={m} side={side} />);
  expect(box.querySelector('.end span')?.textContent).toBe(heading);
  expect(box.textContent).toContain(reachText);
  expect(box.textContent).not.toContain('auto-exit');
  expect(box.textContent).not.toContain('Auto-exit');
});
