// @vitest-environment happy-dom
// A number about somebody's whole account next to the button that sends their order: it may be missing, never wrong or in the way.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPractice } from '../../../../shared/practice';
import { TestVenueProvider } from '../../venue/venue.testkit';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { accountOf, forgetAccountLasts, LINE_WITHIN_MS, pastDays, type OrderAsked } from './account-lasts';
import { replay, type ReplayAsk } from './account-replay';
import { AccountLastsRow, HomeShutRow } from './HonestLines';

const counted = vi.hoisted(() => ({ asks: [] as unknown[] }));
vi.mock('./account-replay-run', () => ({
  replayInWorker: async (ask: ReplayAsk) => {
    counted.asks.push(ask);
    return replay(ask);
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const DAY = 86_400_000;
// A Sunday in New York, and already Monday in Bali.
const NOW = Date.parse('2026-12-20T18:00:00Z');
const asOf = new Date(NOW).toISOString();
const known = <T,>(value: T) => ({ known: true as const, value });
const said = <T,>(value: T) => ({ ok: true as const, data: { asOf, value, test: true } });
const UNKNOWN = { known: false as const };

const market = (symbol: string, mark = '100'): VenueMarket => ({
  symbol,
  kind: 'perpetual',
  baseAsset: symbol.slice(0, 3),
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 100_000,
  tickSize: '0.01',
  lotSize: '0.001',
  makerFeeBps: known('1'),
  takerFeeBps: known('3'),
  listedBy: UNKNOWN,
  oracleRule: UNKNOWN,
  markRule: UNKNOWN,
  tradingHours: UNKNOWN,
  feed: UNKNOWN,
  session: UNKNOWN,
  contractSize: known('1'),
  mark: known(mark),
  funding: UNKNOWN,
  maintenanceMarginRate: known('0.05'),
});
const position = (over: Partial<VenuePosition> = {}): VenuePosition => ({
  symbol: 'AAA-PERP',
  side: 'long',
  size: '10',
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  marginMode: 'cross',
  margin: '100',
  leverageBps: 100_000,
  liquidationPrice: UNKNOWN,
  ...over,
});
const stop = (over: Partial<VenueOrder> = {}): VenueOrder => ({
  venueOrderId: '1',
  venueClientOrderId: null,
  symbol: 'AAA-PERP',
  side: 'sell',
  type: 'market',
  timeInForce: 'GTC',
  price: '0',
  amount: '10',
  filled: '0',
  remaining: '10',
  averagePrice: null,
  status: 'open',
  locked: '0',
  lockedAsset: 'USDC',
  reduceOnly: true,
  trigger: { price: '95', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
  ...over,
});

/**
 * Days that stand at 100 and today's unfinished one. Every 40th dips to 92, and the 40th, 160th, 280th and 400th to 80. What only 80
 * can close had lost its money in 3 × 54 + 40 = 202 of the 400 runs by day 54, and what 92 can close in 10 × 20 = 200 by day 20.
 */
function candles(count = 402) {
  const today = Math.floor(NOW / DAY);
  return Array.from({ length: count }, (_, i) => {
    const low = i % 120 === 40 ? '80' : i > 0 && i % 40 === 0 ? '92' : '100';
    const openAt = new Date((today - count + 1 + i) * DAY).toISOString();
    return { openAt, openPrice: '100', highPrice: '100', lowPrice: low, closePrice: '100', baseVolume: '1' };
  });
}

const BUY: OrderAsked = {
  intent: { symbol: 'AAA-PERP', side: 'buy', reduceOnly: false },
  amount: '10',
  terms: { marginMode: 'cross', leverageBps: 100_000 },
};

let host: HTMLDivElement;
let root: Root;
const read = { candles: vi.fn(), accountSummary: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  forgetAccountLasts();
  setPractice(true);
  counted.asks = [];
  read.candles.mockReset().mockImplementation(async () => said(candles()));
  // 200 of shared money: 150 free above the 50 that 10 at 100 has to keep.
  read.accountSummary.mockReset().mockResolvedValue(said({ crossAvailable: known('150') }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPractice(false);
  vi.useRealTimers();
});

const list = (value: unknown) => ({ data: { asOf, value }, failure: null, reload: () => undefined });
interface Shown {
  order?: OrderAsked;
  positions?: VenuePosition[];
  openOrders?: VenueOrder[];
  mark?: string;
  bringsStop?: boolean;
}
async function show({ order = BUY, positions = [position()], openOrders = [], mark = '100', bringsStop = false }: Shown = {}) {
  await act(async () => {
    root.render(
      <TestVenueProvider api={read} read={() => list([market('AAA-PERP', mark), market('NEW-PERP', mark)])}>
        <dl>
          <AccountLastsRow
            owner={OWNER}
            account={{ positions: list(positions) as never, openOrders: list(openOrders) as never }}
            order={order}
            bringsStop={bringsStop}
          />
        </dl>
      </TestVenueProvider>,
    );
  });
  await act(async () => vi.advanceTimersByTimeAsync(0));
}
const line = () => host.querySelector<HTMLElement>('[data-line="account-lasts"]');
const seen = () => (line()?.dataset.counted === 'yes' ? line()!.textContent : null);

describe('"Big forced close" in the review', () => {
  it('says the day now and with this order, and what the number is behind the info mark', async () => {
    await show();
    expect(line()!.querySelector('[aria-hidden]')!.textContent).toBe('54 → 20 days');
    expect(line()!.querySelector('.lit-sr')!.textContent).toBe('54 days now, 20 days with this order');
    expect(read.candles.mock.calls).toEqual([['AAA-PERP', '1d', 402]]);
    expect(counted.asks).toHaveLength(2);
    const text = host.textContent!;
    expect(text).toContain('Big forced close after');
    expect(text).not.toMatch(/forecast|rating|\bsafe\b/i);
  });

  it.each([
    ['over 90 days when fewer than half ended', { positions: [], order: { ...BUY, amount: '1' } }, 'over 90 days'],
    ['as now when the order changes nothing', { order: { ...BUY, amount: '0.001' } }, '54 days, as now'],
    [
      'that nothing is left when the order closes everything',
      { order: { ...BUY, intent: { ...BUY.intent, side: 'sell' as const, reduceOnly: true } } },
      '54 days → nothing left open',
    ],
  ])('says %s', async (_, shown, words) => {
    await show(shown);
    expect(seen()).toContain(words);
  });

  it('stands still while prices only tremble, and counts again after a real move', async () => {
    await show();
    const first = [...counted.asks];
    await show({ mark: '100.1', positions: [position({ markPrice: '100.1', unrealisedPnl: '1' })] });
    expect(counted.asks).toEqual(first);
    await show({ mark: '100.1', positions: [position({ markPrice: '100.1', unrealisedPnl: '1' })], order: { ...BUY, amount: '11' } });
    expect((counted.asks[2] as ReplayAsk).account).toEqual((first[0] as ReplayAsk).account);
    await show({ mark: '103', positions: [position({ markPrice: '103', unrealisedPnl: '30' })], order: { ...BUY, amount: '12' } });
    expect((counted.asks[4] as ReplayAsk).account).not.toEqual((first[0] as ReplayAsk).account);
    expect(read.candles).toHaveBeenCalledTimes(1);
  });

  it('names a coin with too few days, and says that nothing is known when it holds more than a tenth', async () => {
    read.candles.mockImplementation(async (symbol: string) => said(candles(symbol === 'NEW-PERP' ? 50 : 402)));
    const small = { ...BUY, intent: { ...BUY.intent, symbol: 'NEW-PERP' }, amount: '1' };
    await show({ order: small });
    expect(seen()).toMatch(/^54 days, as now.*Without NEW.*: under 60 days of prices$/);
    await show({ order: { ...small, amount: '5' } });
    expect(seen()).toMatch(/^not known: under 60 days of prices for NEW/);
  });

  it('says that the stop this order brings isn’t counted', async () => {
    await show({ bringsStop: true });
    expect(seen()).toContain('This order’s own stop isn’t counted');
  });

  it('keeps its place for two seconds, and goes away when it isn’t counted by then', async () => {
    read.accountSummary.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(line()!.dataset.counted).toBe('no');
    expect((line()!.parentElement as HTMLElement).style.visibility).toBe('hidden');
    await act(async () => vi.advanceTimersByTimeAsync(LINE_WITHIN_MS - 1));
    expect(line()).not.toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(line()).toBeNull();
  });

  it.each([
    ['the past prices', () => read.candles.mockResolvedValue({ ok: false, code: 'x' })],
    ['the shared money', () => read.accountSummary.mockResolvedValue(said({ crossAvailable: { known: false } }))],
  ])('shows no number while %s are not known', async (_, missing) => {
    missing();
    await show();
    expect(line()).toBeNull();
    expect(counted.asks).toHaveLength(0);
  });

  it('is not there on a test network, whose prices mean nothing', async () => {
    setPractice(false);
    await show();
    expect(line()).toBeNull();
    expect(read.candles).not.toHaveBeenCalled();
  });
});

describe('the account it runs', () => {
  const account = (positions: VenuePosition[], openOrders: VenueOrder[] = [], available = '150') =>
    accountOf({ positions, openOrders, markets: [market('AAA-PERP')] }, available);

  it('takes the shared money from the exchange and gives a position of its own what stands behind it', () => {
    expect(account([position()])).toMatchObject({ shared: 200n * 10n ** 18n, held: [{ own: null }] });
    const own = account([position({ marginMode: 'isolated', unrealisedPnl: '-30' })]);
    expect(own).toMatchObject({ shared: 150n * 10n ** 18n, held: [{ own: 70n * 10n ** 18n }] });
    expect(account([position({ symbol: 'GONE-PERP' })])).toBeNull();
  });

  it('counts only stops that rest at the exchange and are sure to sell', () => {
    const stops = (order: VenueOrder) => account([position()], [order])!.held[0]!.stops.length;
    const trigger = stop().trigger!;
    expect(stops(stop())).toBe(1);
    expect(stops(stop({ waitsForEntry: true }))).toBe(0);
    expect(stops(stop({ trigger: { ...trigger, state: 'failed' } }))).toBe(0);
    expect(stops(stop({ trigger: { ...trigger, role: 'take_profit' } }))).toBe(0);
    expect(stops(stop({ type: 'limit' }))).toBe(0);
    expect(stops(stop({ symbol: 'BBB-PERP' }))).toBe(0);
  });

  it('ends a market’s past at a missing day and leaves today out', () => {
    const answer = (value: ReturnType<typeof candles>) => pastDays({ asOf, value });
    expect(answer(candles()).close).toHaveLength(401);
    expect(answer(candles().filter((_, i) => i !== 300)).close).toHaveLength(100);
  });
});

describe('"Wall Street is shut" in the review', () => {
  const session = (over: object = {}) =>
    known({
      state: 'closed',
      homeMarket: 'US stock market',
      offHoursMode: { known: false },
      offHoursBand: { known: false },
      offHoursMaxLeverageBps: null,
      reopensAt: '2026-12-21T01:05:00Z',
      offHoursRule: { known: false },
      schedule: { publishedBy: 'TEST', covers: 'stocks' },
      ...over,
    }) as VenueMarket['session'];
  const shut = (of: VenueMarket['session']) => {
    act(() => root.render(<HomeShutRow session={of} />));
    return host.querySelector('[data-line="home-shut"]')?.textContent ?? null;
  };

  it('says who is shut and when it opens, and never whether the price is right', () => {
    expect(shut(session())).toMatch(/^Wall Street is shut, opens Monday \d\d:\d\d/);
    expect(
      shut(session({ state: 'off_hours', homeMarket: 'Energy market', schedule: { publishedBy: 'TEST', covers: 'commodities' } })),
    ).toMatch(/^Energy market is shut, opens Monday/);
    expect(shut(session({ reopensAt: null }))).toBe('Wall Street is shut');
  });

  it('is not there while it is open, after it reopened, for currencies or for crypto', () => {
    expect(shut(session({ state: 'open' }))).toBeNull();
    expect(shut(session({ reopensAt: '2026-12-20T17:59:00Z' }))).toBeNull();
    expect(shut(session({ schedule: { publishedBy: 'TEST', covers: 'currencies' } }))).toBeNull();
    expect(shut({ known: false })).toBeNull();
  });
});
