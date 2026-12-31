// @vitest-environment happy-dom
/** What a stop can lose at worst, and what is missing behind the trades: on the desk, on the Mac and on the phone, from the real engine. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hurtFixture } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import type { HurtAccount } from '../../features/trade/risk/hurt';
import type { VenuePosition } from '../../features/trade/venue-api';
import { dec } from '../../data/decimal';
import { missing } from '../base/aside';
import { STOP_SAYS } from '../base/exits';
import { add, cmp, neg, round } from '../base/dec';
import { money } from '../base/format';
import type { Account, Dec, Draft, Live, Market, Plug, Preview, Quote, Reviewed } from '../plug';
import { HouseIs, type House } from '../ui/columns/kit';
import { withoutStop } from '../ui/columns/no-stop';
import { Sure } from '../ui/columns/sure';
import { Engine, Shell } from '../ui/desk/core';
import { Review as DeskReview } from '../ui/desk/Review';
import { Review as MacReview } from '../ui/glass/stage-sure';
import { PhoneSure } from '../ui/phone/sure';
import type { Orders } from './orders/engine';
import { exchange } from './orders/exchange.testkit';
import { createRisk } from './risk';
import { dangersOf, type Around } from './risk/dangers';

const own = vi.hoisted(() => ({ risked: null as unknown }));
vi.mock('./account', async (real) => ({
  ...(await real<object>()),
  risked: { read: () => ({ is: 'known', value: own.risked, at: 0 }), watch: () => () => undefined },
}));
vi.mock('../ui/desk/parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-25T06:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
});
afterEach(() => void vi.useRealTimers());

const BTC = 'BTC-PERP',
  partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: Date.now() } as const;
    return { read: () => now, watch: () => () => undefined };
  };
const listed = {
  ...hurtFixture('isolated').markets!.find((one) => one.symbol === 'ETH-PERP')!,
  symbol: BTC,
  tickSize: '1',
  priceSignificantFigures: null,
  mark: { known: true, value: '50000' } as const,
};
type Side = 'long' | 'short';
interface One {
  side: Side;
  /** Where the exchange closes it by force. */ end: Dec;
  /** A margin of its own, or the account's. */ alone?: Dec;
}
/** A trade of half a bitcoin that is open, and the engine with the rule the app gives it. */
async function trade({ side, end, alone }: One, mode: 'cross' | 'isolated' = 'cross') {
  const x = exchange();
  await send(x.tab(), { do: 'open', market: BTC, side, size: { in: 'base', amount: '0.5' }, kind: 'market', stop: 'none', target: 'none' });
  if (alone) x.alone(BTC, alone);
  x.state.forced = end;
  const entry = side === 'long' ? '50001' : '49999',
    position: VenuePosition = {
      symbol: BTC,
      side,
      size: '0.5',
      entryPrice: entry,
      markPrice: '50000',
      unrealisedPnl: '-0.5',
      marginMode: alone ? 'isolated' : 'cross',
      margin: alone ?? '1250',
      leverageBps: 200_000,
      liquidationPrice: { known: true, value: end },
    };
  own.risked = {
    positions: [position],
    orders: [],
    protections: [],
    markets: [listed],
    mode: 'unified',
    crossAvailable: null,
  } satisfies HurtAccount;
  const risk = createRisk({
    holds: live([]),
    preview: () => partial<Preview>({}),
    setting: () => ({ leverageBps: 200_000, marginMode: mode }),
  });
  /** What the form says of the same trade without a stop. */
  const danger = dangersOf({
    account: own.risked as HurtAccount,
    fills: [],
    equity: dec('100000'),
    atStop: () => null,
    leaveBps: () => dec('5'),
    closed: () => null,
    silent: () => false,
    funding: () => null,
    now: Date.now(),
  } satisfies Around).find((one) => one.kind === 'no stop')!;
  return { x, tab: x.tab({ atMost: risk.atMost }), danger };
}
async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await running(tab.review(draft));
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
const send = async (tab: Orders, draft: Draft) => running(tab.send(await reviewed(tab, draft)));
const stopAt = (stop: Dec): Draft => ({ do: 'protect', market: BTC, stop, target: 'keep' });

const PAGES: readonly [string, (draft: Draft) => JSX.Element][] = [
  ['the desk', (draft) => <DeskReview draft={draft} close={() => undefined} accepted={() => undefined} />],
  ['the Mac', (draft) => <MacReview draft={draft} />],
  ['beside another page', (draft) => <Sure draft={draft} />],
  ['the phone', (draft) => <PhoneSure draft={draft} at={0} />],
];
async function page(on: (draft: Draft) => JSX.Element, made: Reviewed): Promise<string> {
  const plug = partial<Plug>({
    mode: 'test',
    account: live(partial<Account>({ equity: '2560.02', free: '0', marginUsed: '2571.65' })),
    who: live({ as: 'person', name: null, blocked: null }) as never,
    markets: live([partial<Market>({ id: BTC, base: 'BTC', quote: 'USDC', name: 'Bitcoin', kind: 'perp', priceStep: () => '1' })]),
    positions: live([]),
    orders: live([]),
    holds: live([]),
    told: live([]),
    holdings: live([]),
    dangers: live([]),
    watchlist: { ...live([]), set: () => undefined },
    quote: () => live(partial<Quote>({ mark: '50000' })),
    quotes: live({}),
    book: () => live({ bids: [], asks: [] }) as never,
    preview: () => made.preview,
    review: async () => ({ ...made, until: Date.now() + 30_000 }),
  });
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ review: () => undefined, tell: () => undefined, market: BTC } as never}>
          <HouseIs.Provider value={partial<House>({ plug, open: () => undefined })}>{on(made.draft)}</HouseIs.Provider>
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  for (let i = 0; i < 12; i += 1) await act(async () => vi.advanceTimersByTimeAsync(50));
  const all = box.textContent!;
  await act(async () => root.unmount());
  box.remove();
  return all;
}
/** As the screens write it: never better than it is. */
const cents = (x: Dec): string => money(round(x, 2, 'floor')).replace('−', '−$');

// Catches: "Without a stop you lose about $2,597 at worst" over "If the stop only fills at 55,727: −$4,252" for the same trade (the beta, 25 Dec 2026): the
// exchange closes it near 52,326, and what stands behind a trade is all that can go.
it.each(PAGES)('%s: a stop never loses more than the same trade without one', async (_, on) => {
  const { tab, danger } = await trade({ side: 'short', end: '52326' }),
    made = await reviewed(tab, stopAt('50661')),
    all = await page(on, made);
  expect(made.preview.stopReach).toEqual({ price: '52326', makes: neg(danger.cost!), forced: true });
  expect(all).toContain('At worst, closed by the exchange near 52,326');
  expect(all).toContain(cents(neg(danger.cost!)));
  expect(all).not.toContain('55,727');
  expect(withoutStop([danger], { market: BTC, value: '25000', coin: false })).toContain(money(danger.cost!));
});

it('is the figure without a stop past the forced close, and the price alone before it, for every trade', async () => {
  let past = 0,
    before = 0;
  for (const side of ['long', 'short'] as const)
    for (const alone of [undefined, '1300'])
      for (const off of [0.02, 0.04, 0.09, 0.14, 0.3]) {
        const way = side === 'long' ? -1 : 1,
          end = String(50_000 + way * off * 50_000),
          { tab, danger } = await trade({ side, end, ...(alone ? { alone } : {}) });
        for (const at of [0.004, 0.019, 0.035]) {
          if (at >= off) continue;
          const stop = String(50_000 + way * at * 50_000),
            { preview } = await reviewed(tab, stopAt(stop)),
            reach = preview.stopReach!,
            farthest = Number(stop) * (1 + way * 0.1),
            said = `${side} ${alone ?? 'cross'} ends ${end}, stop ${stop}: ${JSON.stringify(reach)}`;
          if (way * (farthest - Number(end)) >= 0) {
            past += 1;
            expect(reach, said).toEqual({ price: end, makes: neg(danger.cost!), forced: true });
          } else {
            before += 1;
            expect(Number(reach.price), said).toBeCloseTo(farthest, -1);
            expect(reach.forced, said).toBeUndefined();
          }
          // The stop itself, at its price, is never the worst of it.
          expect(cmp(reach.makes!, preview.aheadIfStop!), said).toBeLessThan(0);
        }
      }
  expect([past, before].every((n) => n > 5)).toBe(true);
});

// Catches the same for a trade that isn't open yet: a new one at high leverage, whose stop may fill far beyond where it is closed by force.
it('says it for a new trade too, in the sentence and in the figures', async () => {
  const { x, tab } = await trade({ side: 'short', end: '52326' });
  await send(tab, { do: 'close', market: BTC, share: '1', kind: 'market' });
  own.risked = { ...(own.risked as HurtAccount), positions: [] };
  x.state.ends = '47500';
  const made = await reviewed(tab, {
    do: 'open',
    market: BTC,
    side: 'long',
    size: { in: 'base', amount: '0.5' },
    kind: 'market',
    stop: '49000',
    target: 'none',
  });
  expect(made.words).toContain('If the price leaps past it, the exchange closes the trade near 47,500.');
  expect(made.words).not.toContain('44,100');
  expect(made.preview.stopReach).toMatchObject({ price: '47500', forced: true });
  const most = made.preview.stopReach!.makes!;
  // All that stands behind it: more than what the price alone takes until there, and far less than at 44,100.
  expect(Number(most)).toBeLessThan((47_500 - 50_001) * 0.5);
  expect(Number(most)).toBeGreaterThan((44_100 - 50_001) * 0.5);
});

// Catches: an order that waits at 45,000 while the price is 50,000, counted as if it had made those 5,000 already: about 2,500 dollars that nobody ever
// had, on top of the worst that can go.
it.each(['cross', 'isolated'] as const)('counts an order that waits for its price from that price (%s)', async (mode) => {
  const { x, tab } = await trade({ side: 'short', end: '52326' }, mode);
  await send(tab, { do: 'close', market: BTC, share: '1', kind: 'market' });
  own.risked = { ...(own.risked as HurtAccount), positions: [] };
  for (const [side, price, stop, end] of [
    ['long', '45000', '44000', '43300'],
    ['short', '55000', '56000', '56700'],
  ] as const) {
    x.state.ends = end;
    const { preview } = await reviewed(tab, {
        do: 'open',
        market: BTC,
        side,
        size: { in: 'base', amount: '0.5' },
        kind: 'limit',
        price,
        stop,
        target: 'none',
      }),
      most = Number(preview.stopReach!.makes!);
    expect(preview.stopReach).toMatchObject({ price: end, forced: true });
    // With a margin of its own exactly that goes. With a shared one it is what the price takes until there, 850, and what the exchange keeps on top.
    if (mode === 'isolated') expect(most).toBe(-Number(preview.margin));
    else expect(-most > 850 && -most < 2_500, String(most)).toBe(true);
  }
});

// Catches: a figure for the whole trade under the name of the order that adds to it, and a guess where the order still waits.
it('says when the whole trade goes, and nothing it can’t know about later', async () => {
  const { x, tab } = await trade({ side: 'long', end: '47500' }),
    more = { do: 'open', market: BTC, side: 'long', size: { in: 'base', amount: '0.1' }, stop: '49000', target: 'none' } as const;
  x.state.ends = '47600';
  const now = await reviewed(tab, { ...more, kind: 'market' });
  expect(now.preview.stopReach).toMatchObject({ price: '47600', forced: true, whole: true });
  expect(STOP_SAYS.reach(now.preview.stopReach!, '47,600')).toBe('At worst, the whole trade closed by the exchange near 47,600');
  const later = await reviewed(tab, { ...more, kind: 'limit', price: '49500' });
  expect(later.preview.stopReach).toEqual({ price: '47600', makes: null, forced: true });
});

// Catches: "All of it $2,560.02 · Free to use $0.00 · Set aside $2,571.65", arithmetic that can't be, without a word about it.
it.each(PAGES)('%s: says how much is missing where more has to be set aside than there is', async (_, on) => {
  const { tab } = await trade({ side: 'short', end: '52326' }),
    made = await reviewed(tab, stopAt('50661')),
    as = (equity: Dec, free: Dec, marginUsed: Dec): Reviewed => ({
      ...made,
      preview: { ...made.preview, before: { equity, free, marginUsed }, after: { equity, free, marginUsed } },
    });
  expect(await page(on, as('2560.0151', '0', '2571.6496'))).toContain(
    'Your trades need $2,571.65 set aside, $11.63 more than you have. Nothing new can be opened.',
  );
  expect(await page(on, as('2571.65', '0', '2571.65'))).not.toContain('more than you have');
});
it('counts what is missing in the cents that stand there, and says nothing it does not know', () => {
  for (const [equity, marginUsed] of [
    ['10.004', '10.005'],
    ['0.994', '7.33501'],
    ['2560.0151', '2571.6496'],
  ] as const) {
    const [has, needs] = [round(equity, 2, 'half-up'), round(marginUsed, 2, 'half-up')];
    expect(cmp(add(has, missing({ equity, marginUsed })!), needs)).toBe(0);
  }
  expect(missing({ equity: '10', marginUsed: '9.99' })).toBeNull();
  expect(missing({ equity: null, marginUsed: '9.99' })).toBeNull();
  expect(missing({ equity: '9', marginUsed: null })).toBeNull();
});
