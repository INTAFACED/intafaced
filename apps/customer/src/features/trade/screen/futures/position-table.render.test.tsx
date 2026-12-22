// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { recordedVenueAccount, type RecordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import type { VenueFill, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { VenueAccount } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { SummitMode } from '../summit/summit-context';
import { Blotter } from './VenueBlotter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const AT = '2026-12-01T12:00:00.000Z';
let recorded: RecordedVenueAccount;
beforeAll(async () => {
  recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
});
const market = (symbol: string) => ({
  ...recorded.markets.find((m) => m.symbol === recorded.positions[0]!.symbol)!,
  symbol,
  tickSize: '0.1',
});
const perps = () => ['AAA-PERP', 'BBB-PERP', 'CCC-PERP', 'DDD-PERP'].map(market);
const position = (symbol: string, liq: string, over: Partial<VenuePosition> = {}): VenuePosition => ({
  ...recorded.positions.find((p) => p.side === 'long')!,
  symbol,
  size: '2',
  entryPrice: '90',
  markPrice: '100',
  unrealisedPnl: '20',
  margin: '20',
  liquidationPrice: { known: true, value: liq },
  ...over,
});
const order = (id: string, symbol: string, over: Partial<VenueOrder> = {}): VenueOrder => ({
  ...recorded.orders[0]!,
  venueClientOrderId: `0x${id}`,
  symbol,
  side: 'sell',
  type: 'limit',
  price: '120',
  amount: '2',
  filled: '0',
  remaining: '2',
  averagePrice: null,
  status: 'open',
  locked: '0',
  lockedAsset: 'USDC-PERP',
  reduceOnly: true,
  trigger: null,
  ...over,
});
const stopAt = (price: string): VenueOrder['trigger'] => ({
  price,
  source: 'mark',
  role: 'stop_loss',
  state: 'waiting',
  triggeredAt: null,
  failure: null,
});
const held = () => [
  position('AAA-PERP', '50'),
  position('BBB-PERP', '50'),
  position('CCC-PERP', '98'),
  position('DDD-PERP', '50', { unrealisedPnl: '-4.5' }),
];
const waiting = () => [
  order('a1', 'AAA-PERP', { type: 'stop_loss', trigger: stopAt('80') }),
  order('d1', 'DDD-PERP', { type: 'stop_loss', trigger: stopAt('85'), amount: '1', remaining: '1' }),
  order('b1', 'BBB-PERP', { filled: '1', remaining: '1', status: 'partially_filled' }),
];
const fill = (id: string, side: 'buy' | 'sell', filledAt: string, realisedPnl: string | null) =>
  ({
    fillId: id,
    venueClientOrderId: `0x${id}`,
    symbol: 'AAA-PERP',
    side,
    price: '100',
    amount: '1',
    role: 'taker',
    venueFee: '0.3',
    builderFee: '0.1',
    feeAsset: 'USDC-PERP',
    realisedPnl,
    positionBefore: realisedPnl === null ? '0' : '1',
    filledAt,
  }) as VenueFill;
const FILLS = [fill('f2', 'sell', '2026-12-01T10:00:00Z', '5'), fill('f1', 'buy', '2026-12-01T08:00:00Z', null)];
const PAID = [
  { symbol: 'AAA-PERP', side: 'long', periodAt: '2026-12-01T09:00:00Z', amount: '-1', asset: 'USDC', rate: '0.0001', size: '1' },
];

const read = <T,>(value: T) => ({ data: { venueId: 'test-venue', asOf: AT, value }, failure: null, reload: () => {} });
const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, data: { asOf: AT, value } });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(AT) });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function draw(summit: boolean, positions = held(), reads: Partial<VenueAccount> = {}) {
  const account: VenueAccount = {
    balances: read([]),
    openOrders: read(waiting()),
    fills: read(FILLS),
    positions: read(positions),
    approval: read('0'),
    reload: () => {},
    ...reads,
  };
  await act(async () =>
    root.render(
      <TestVenueProvider
        api={
          {
            settlements: () => ok([]),
            protections: () => Promise.resolve({ ok: true, data: { protections: [] } }),
            fundingPayments: () => ok(PAID),
          } as never
        }
      >
        <SummitMode.Provider value={summit}>
          <Blotter
            status={{ venue: { id: 'test-venue', displayName: 'TEST venue' }, test: true } as VenueUp}
            market={perps()[0]!}
            perps={perps()}
            owner={OWNER}
            account={account}
            run={() => Promise.resolve({ kind: 'rejected' })}
            onBreakeven={() => {}}
            breakevenBusy={false}
            breakevenNote={() => null}
            desk={{ onTrade: () => {} }}
          />
        </SummitMode.Provider>
      </TestVenueProvider>,
    ),
  );
}
const symbols = () => [...host.querySelectorAll('[data-testid="venue-positions"] tbody tr')].map((r) => r.getAttribute('data-symbol'));
const cell = (symbol: string, name: string) => host.querySelector(`tr[data-symbol="${symbol}"] [data-cell="${name}"]`)?.textContent;
const tab = (name: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!.click());

// Catches: a position with no stop or close to liquidation sitting under protected ones, and its warning reading as part of the market's name; the order of rows and the cell a word sits in are only decided when the table draws, so no type or schema sees them, and the other cases sort by market.
it('puts what needs a trader first, with each position’s stop in a column of its own', async () => {
  await draw(true);
  expect(symbols()).toEqual(['CCC-PERP', 'BBB-PERP', 'DDD-PERP', 'AAA-PERP']);
  expect(cell('BBB-PERP', 'stop')).toBe('No stop');
  expect(cell('AAA-PERP', 'stop')).toBe('80.0');
  expect(cell('DDD-PERP', 'stop')).toContain('Partial 1/2');
  expect(host.querySelector('tr[data-symbol="CCC-PERP"] [data-cell="liquidation"] .pd-liq-away')?.getAttribute('data-away')).toBe(
    '2.00% away',
  );
  expect(cell('CCC-PERP', 'liquidation')).toMatch(/^[\d,.]+$/);
});

// Catches: a dash, which reads as "no stop", where the venue's answer is over 30 s old; the held rows still draw, so only a stale read shows the cell, and every other case answers at once.
it('says Unknown, not a dash and not the old stop, once the answers are too old to act on', async () => {
  const old = <T,>(value: T) => ({ ...read(value), data: null, lastSaid: read(value).data });
  await draw(true, held(), { positions: old(held()), openOrders: old(waiting()) });
  expect(['AAA-PERP', 'BBB-PERP', 'DDD-PERP'].map((symbol) => cell(symbol, 'stop'))).toEqual(['Unknown', 'Unknown', 'Unknown']);
});

// Catches: a row moving out from under the pointer when a price ticks, so Close is pressed on another position; only a second read with the pointer over the table shows it, and every other case draws once.
it('keeps the rows where they are while the pointer is on them, and totals what is listed', async () => {
  await draw(true);
  const over = (el: Element) => act(async () => void el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
  await over(host.querySelector('tr[data-symbol="AAA-PERP"] td')!);
  const next = held().map((p) => (p.symbol === 'AAA-PERP' ? { ...p, liquidationPrice: { known: true as const, value: '99' } } : p));
  await draw(true, next);
  expect(symbols()).toEqual(['CCC-PERP', 'BBB-PERP', 'DDD-PERP', 'AAA-PERP']);
  await over(host.querySelector('[data-testid="venue-positions"] thead th')!);
  expect(symbols()).toEqual(['AAA-PERP', 'CCC-PERP', 'BBB-PERP', 'DDD-PERP']);
  const total = (name: string) => host.querySelector(`[data-testid="venue-positions-total"] [data-total="${name}"]`)?.textContent;
  expect([total('value'), total('unrealised'), total('margin')]).toEqual(['800.00', '+55.50', '80.00']);
});

// Catches: History's net leaving funding out, or an order part filled listed under the others; both are strings the table draws, so types pass, and the model's own cases never read what the tab shows.
it('shows each closed trade net of fees and funding, and a part-filled order first', async () => {
  await draw(true);
  await tab('Open orders');
  expect(
    [...host.querySelectorAll('[data-testid="venue-open-orders"] tbody tr')].map((r) => r.getAttribute('data-client-order-id')),
  ).toEqual(['0xb1', '0xa1', '0xd1']);
  expect(host.querySelector('[data-testid="venue-open-orders"]')?.textContent).not.toContain('USDC-PERP');
  await tab('History');
  const row = host.querySelector('[data-testid="venue-history"] tr[data-closed="AAA-PERP"]')!;
  expect(row.querySelector('[data-cell="net"]')?.textContent).toBe('+3.2');
  expect(host.querySelector('[data-testid="venue-history"]')?.textContent).not.toContain('USDC-PERP');
});

// Catches: a computer's older layouts losing the stop, the totals and the order that puts risk first; which desk a person is on comes from the window's width, which no type checks, and the other cases draw Summit only.
it('gives every layout on a computer the same positions', async () => {
  await draw(false);
  expect(symbols()).toEqual(['CCC-PERP', 'BBB-PERP', 'DDD-PERP', 'AAA-PERP']);
  expect(host.querySelector('[data-cell="stop"]')).not.toBeNull();
});

// Catches: the stop column, the totals and the new order of rows reaching the phone; they are switched by the window's width, which no type checks, and the other cases draw a computer only.
it('leaves the phone as it was', async () => {
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }));
  await draw(false);
  expect(symbols()).toEqual(['AAA-PERP', 'BBB-PERP', 'CCC-PERP', 'DDD-PERP']);
  expect(host.querySelector('[data-cell="stop"], [data-testid="venue-positions-total"], .pd-tabs-side')).toBeNull();
});
