// @vitest-environment happy-dom
/** What a trade has lost where the exchange closes it: the real engine, asked by the coin's page, the desk's list of levels and the search. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { hurtFixture, stopOrder, waitingOrder } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import type { VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import { atItsEnd, atLiquidation, ifClosed } from '../base/at-price';
import { Command } from '../base/command/command';
import { abs, add, cmp, div, mul, neg, sub } from '../base/dec';
import type { Account, Dec, Live, Market, Plug, Position, Preview, Quote } from '../plug';
import type { Asset } from '../plug/markets';
import { Yours } from '../ui/columns/coin';
import { HouseIs, type House } from '../ui/columns/kit';
import { whatIf } from './act';
import type { SoFar } from './orders/so-far';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the trade paid and closed so far, which the exchange's own lists say. */
const known = vi.hoisted(() => ({ sums: new Map<string, unknown>(), bps: null as bigint | null }));
vi.mock('./account', async (real) => ({
  ...(await real<object>()),
  soFars: { read: () => ({ is: 'known', value: known.sums, at: 0 }), watch: () => () => undefined },
  leaveBps: (_get: unknown, _market: string, resting: boolean) => (resting ? 2_000_000_000_000_000_000n : known.bps),
}));
beforeEach(() => {
  // A line that nobody can read is told to the browser, and has to fail here.
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  known.sums = new Map();
  known.bps = null;
});

const BTC = 'BTC-PERP',
  partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 0 } as const;
    return { read: () => now, watch: () => () => undefined };
  };
interface One {
  side: 'long' | 'short';
  entry: Dec;
  size: Dec;
  mark: Dec;
  liquidation: Dec;
  margin: Dec;
  mode: 'cross' | 'isolated';
}
/** The trade of the picture: 0.84 BTC at 40 times with cross margin, whose margin was told as what it had lost. */
const SEEN: One = { side: 'long', entry: '49278', size: '0.84', mark: '49357', liquidation: '35804', margin: '1036.49', mode: 'cross' };
const gains = (x: One, at: Dec): Dec => mul(x.side === 'long' ? sub(at, x.entry) : sub(x.entry, at), x.size, 'half-up');
/** Its sums so far. `taken`: what a part made that closed before. */
const paid = (x: One, taken: Dec | null, fees = '18.63', funding = '0.4'): SoFar => ({
  realised: taken ?? '0',
  fees,
  funding,
  net: sub(sub(taken ?? '0', fees), funding),
  carried: add(fees, funding),
  parted: taken !== null,
  size: x.size,
  entry: x.entry,
  from: 0,
});
function there(x: One, orders: VenueOrder[] = []) {
  const position: VenuePosition = {
    symbol: BTC,
    side: x.side,
    size: x.size,
    entryPrice: x.entry,
    markPrice: x.mark,
    unrealisedPnl: gains(x, x.mark),
    marginMode: x.mode,
    margin: x.margin,
    leverageBps: 400_000,
    liquidationPrice: { known: true, value: x.liquidation },
  };
  const account = { ...hurtFixture('isolated'), positions: [position], orders, mode: null, crossAvailable: null, markets: null },
    sums = { equity: '12567.7', free: '9934.97', marginUsed: '2632.73' };
  const trade = partial<Position>({
    market: BTC,
    side: x.side,
    size: x.size,
    entry: x.entry,
    mark: x.mark,
    value: mul(x.size, x.mark, 'half-up'),
    profit: gains(x, x.mark),
    share: '0.06',
    margin: x.margin,
    leverage: '40',
    marginMode: x.mode,
    liquidation: x.liquidation,
    room: div(abs(sub(x.mark, x.liquidation)), x.mark, 'half-up'),
    stop: null,
    target: null,
    guardsRead: 'known',
    ...(known.sums.size && (known.sums.get(BTC) as SoFar).parted ? { taken: (known.sums.get(BTC) as SoFar).realised } : {}),
  });
  const quote = live(partial<Quote>({ mark: x.mark }));
  const plug = partial<Plug>({
    mode: 'test',
    markets: live([
      partial<Market>({
        id: BTC,
        base: 'BTC',
        quote: 'USDC',
        name: 'Bitcoin',
        kind: 'perp',
        open: true,
        sizeStep: '0.00001',
        priceStep: () => '1',
      }),
    ]),
    positions: live([trade]),
    orders: live([]),
    owned: live([]),
    holdings: live([]),
    trades: live([]),
    dangers: live([]),
    watchlist: { ...live([]), set: () => undefined },
    account: live(partial<Account>(sums)),
    who: live({ as: 'person', name: null, blocked: null }),
    quotes: live({ [BTC]: partial<Quote>({ mark: x.mark }) }),
    quote: () => quote,
    book: () => live({ bids: [], asks: [] }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    whatIf: (prices) => whatIf(prices, { account, sums }),
  });
  return { plug, trade };
}
/** The row of the coin's page, as it stands on the phone and on the Mac. */
function row(plug: Plug): string {
  const box = document.createElement('div'),
    root = createRoot(box);
  const a = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: BTC, markets: [BTC], group: 'crypto' });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Yours a={a} rows={40} />
      </HouseIs.Provider>,
    ),
  );
  const said = [...box.querySelectorAll('.row')].map((x) => x.textContent ?? '').find((x) => x.startsWith('Liquidation')) ?? '';
  act(() => root.unmount());
  return said;
}
function typed(plug: Plug, line: string): string {
  const box = new Command(plug, { here: () => null, open: () => undefined });
  box.open();
  box.type(line);
  const [first] = box.read().rows;
  return `${first?.title ?? ''} ${first?.note ?? ''}`;
}

// Catches: "Liquidation −$1,036.49 from entry", the margin of the trade, where the way there costs it $11,318.16 (the beta, 25 Dec 2026).
it('says on the coin’s page and in the search what the price alone makes of it, and never its margin', () => {
  const { plug } = there(SEEN);
  expect(row(plug)).toContain('−$11,318.16');
  expect(row(plug)).not.toContain('1,036');
  expect(typed(plug, 'btc to liq')).toMatch(/−\$?11,318\.16\b.* there/);
  expect(typed(plug, 'btc at 35804')).toMatch(/−\$?11,318\.16\b.* on your BTC long/);
});

it('counts the whole trade once a part of it closed, and says so', () => {
  known.sums = new Map([[BTC, paid(SEEN, '500')]]);
  known.bps = 0n;
  // 500 made before, 18.63 of fees and 0.40 of funding
  const { plug } = there(SEEN);
  expect(row(plug)).toMatch(/^Liquidation, in all.*−\$10,837\.19/);
  expect(typed(plug, 'btc to liq')).toMatch(/−\$?10,837\.19\b.* there/);
  expect(typed(plug, 'btc at 35804')).toMatch(/−\$?10,837\.19\b.* on your BTC long/);
});

it('names no loss at a price its stop never lets it reach, or while its stop isn’t read', () => {
  const { plug, trade } = there(SEEN, [stopOrder(BTC, 'sell', '48372', '0.84')]);
  expect(row(plug)).toMatch(/after its stop loss/);
  expect(row(plug)).not.toMatch(/\$/);
  expect(row({ ...plug, positions: live([{ ...trade, guardsRead: 'unknown' as const }]) })).not.toMatch(/\$/);
});

// The invariant. Whoever changes a margin, a mode or a leverage changes no loss: only the way from the entry, what was paid and what closed before do.
it('is the way from the entry with what was paid and taken, whatever the margin and its mode', () => {
  const sides: readonly Pick<One, 'side' | 'entry' | 'mark' | 'liquidation'>[] = [
    { side: 'long', entry: '49278', mark: '49357', liquidation: '35804' },
    { side: 'long', entry: '49278', mark: '49357', liquidation: '48100.5' },
    { side: 'short', entry: '49278', mark: '49357', liquidation: '62991' },
    // Stops and liquidations can lie on the winning side of the entry too.
    { side: 'short', entry: '49278', mark: '41000', liquidation: '45000' },
  ];
  let seen = 0;
  for (const way of sides)
    for (const size of ['0.84', '0.00013', '1234.56789'])
      for (const mode of ['cross', 'isolated'] as const)
        for (const margin of ['0.01', '1036.49', '99999999'])
          for (const taken of ['no sums', null, '500', '-321.09'] as const) {
            const x: One = { ...way, size, mode, margin },
              sum = taken === 'no sums' ? null : paid(x, taken);
            known.sums = new Map(sum ? [[BTC, sum]] : []);
            known.bps = 0n;
            const { plug, trade } = there(x),
              makes = atLiquidation(plug.whatIf, trade)!.makes,
              of = JSON.stringify({ ...x, taken });
            expect([of, cmp(makes, add(gains(x, x.liquidation), sum?.net ?? '0'))]).toEqual([of, 0]);
            // The fee of leaving comes on top, and never makes it less.
            known.bps = 5_500_000_000_000_000_000n;
            const after = atLiquidation(there(x).plug.whatIf, trade)!.makes,
              fee = sub(makes, after);
            expect([of, sum ? cmp(fee, '0') > 0 : cmp(fee, '0') === 0]).toEqual([of, true]);
            // What the desk asks for its list of levels.
            const level = there(x).plug.whatIf({ [BTC]: x.liquidation }).positions[0]!;
            expect([of, ifClosed(level)]).toEqual([of, after]);
            seen += 1;
          }
  expect(seen).toBe(sides.length * 3 * 2 * 3 * 4);
});

// Catches: "all of $25 can go" over an order without a stop, whose margin is 25 and which loses many times that with cross margin.
it('says of an order without a stop what the way to its liquidation costs, and nothing where no price closes it', () => {
  const v = partial<Preview>({ size: '0.84', price: '49278', margin: '1036.49', liquidation: { before: null, after: '35804' } });
  expect(atItsEnd(v, 'long')).toBe('-11318.16');
  expect(atItsEnd({ ...v, liquidation: { before: null, after: '62752' } }, 'short')).toBe(neg('11318.16'));
  expect(atItsEnd({ ...v, liquidation: { before: null, after: null } }, 'long')).toBeNull();
  expect(atItsEnd({ ...v, noLiquidationAfter: true }, 'long')).toBeNull();
  expect(atItsEnd(null, 'long')).toBeNull();
});

// A limit on the way used to turn the whole At each level column into a before-fees price move.
it('charges resting fills and split exits exactly once without changing the gross price study', () => {
  const x: One = { ...SEEN, entry: '48097', size: '0.02068', mark: '48113', liquidation: '20000', mode: 'isolated' };
  known.bps = 5_000_000_000_000_000_000n;
  known.sums.set(BTC, paid(x, null, '0.49732298', '0'));
  const stop = stopOrder(BTC, 'sell', '47134', x.size);
  const order = waitingOrder({
    symbol: BTC,
    side: 'buy',
    price: '47500',
    amount: '0.01052',
    remaining: '0.01052',
    venueClientOrderId: 'buy',
  });
  const exit = { ...stopOrder(BTC, 'sell', '47134', '0.01052'), waitsForEntry: true, parentClientOrderId: 'buy' };
  const at = (orders: VenueOrder[]) => there(x, orders).plug.whatIf({ [BTC]: '47134' }).positions[0];
  expect(at([stop, order, exit])).toMatchObject({ profit: '-23.76516', whole: '-25.09771338' });
  expect(at([stop])).toMatchObject({ whole: '-20.89952854' });
  expect(at([stopOrder(BTC, 'sell', '47600', '0.01034'), stopOrder(BTC, 'sell', '47134', '0.01034')])).toMatchObject({
    profit: '-15.0964',
    whole: '-16.08349776',
  });
});
