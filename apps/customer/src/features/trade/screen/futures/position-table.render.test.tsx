// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { VenueAccount } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { SummitMode } from '../summit/summit-context';
import { Blotter } from './VenueBlotter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const AT = '2026-12-01T12:00:00.000Z';
const market = (symbol: string) =>
  ({
    symbol,
    kind: 'perpetual',
    tickSize: '0.1',
    lotSize: '0.001',
    baseAsset: symbol.slice(0, 3),
    quoteAsset: 'USDC',
    orderTypes: ['limit'],
  }) as VenueMarket;
const PERPS = ['AAA-PERP', 'BBB-PERP', 'CCC-PERP', 'DDD-PERP'].map(market);
const position = (symbol: string, liq: string, over: Partial<VenuePosition> = {}) =>
  ({
    symbol,
    side: 'long',
    size: '2',
    entryPrice: '90',
    markPrice: '100',
    unrealisedPnl: '20',
    marginMode: 'cross',
    margin: '20',
    leverageBps: 100_000,
    liquidationPrice: { known: true, value: liq },
    maintenanceMargin: { known: false },
    ...over,
  }) as VenuePosition;
const order = (id: string, symbol: string, over: Partial<VenueOrder> = {}) =>
  ({
    venueOrderId: id,
    venueClientOrderId: `0x${id}`,
    symbol,
    side: 'sell',
    type: 'limit',
    timeInForce: 'GTC',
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
    cancelReason: null,
    label: null,
    ...over,
  }) as VenueOrder;
const stopAt = (symbol: string, price: string) =>
  ({
    price,
    source: 'mark',
    role: 'stop_loss',
    state: 'waiting',
    triggeredAt: null,
    failure: null,
    symbol,
  }) as unknown as VenueOrder['trigger'];
const POSITIONS = [
  position('AAA-PERP', '50'),
  position('BBB-PERP', '50'),
  position('CCC-PERP', '98'),
  position('DDD-PERP', '50', { unrealisedPnl: '-4.5' }),
];
const ORDERS = [
  order('a1', 'AAA-PERP', { type: 'stop_loss', trigger: stopAt('AAA-PERP', '80') }),
  order('d1', 'DDD-PERP', { type: 'stop_loss', trigger: stopAt('DDD-PERP', '85'), amount: '1', remaining: '1' }),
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
  vi.useRealTimers();
});

async function draw(summit: boolean, positions = POSITIONS) {
  const account = {
    balances: read([]),
    openOrders: read(ORDERS),
    fills: read(FILLS),
    positions: read(positions),
    approval: read('0'),
    reload: () => {},
  } as unknown as VenueAccount;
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
            market={PERPS[0]!}
            perps={PERPS}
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

// Catches: a position with no stop or close to liquidation sitting under protected ones, and its warning reading as part of the market's name.
it('puts what needs a trader first, with each position’s stop in a column of its own', async () => {
  await draw(true);
  expect(symbols()).toEqual(['CCC-PERP', 'BBB-PERP', 'DDD-PERP', 'AAA-PERP']);
  expect(cell('BBB-PERP', 'stop')).toBe('No stop');
  expect(cell('AAA-PERP', 'stop')).toBe('80.0');
  expect(cell('DDD-PERP', 'stop')).toContain('part');
  expect(cell('CCC-PERP', 'liquidation')).toContain('2.00% away');
});

// Catches: a row moving out from under the pointer when a price ticks, so Close is pressed on another position.
it('keeps the rows where they are while the pointer is on them, and totals what is listed', async () => {
  await draw(true);
  const over = (el: Element) => act(async () => void el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
  await over(host.querySelector('tr[data-symbol="AAA-PERP"] td')!);
  const next = POSITIONS.map((p) => (p.symbol === 'AAA-PERP' ? { ...p, liquidationPrice: { known: true as const, value: '99' } } : p));
  await draw(true, next);
  expect(symbols()).toEqual(['CCC-PERP', 'BBB-PERP', 'DDD-PERP', 'AAA-PERP']);
  await over(host.querySelector('[data-testid="venue-positions"] thead th')!);
  expect(symbols()).toEqual(['AAA-PERP', 'CCC-PERP', 'BBB-PERP', 'DDD-PERP']);
  const total = (name: string) => host.querySelector(`[data-testid="venue-positions-total"] [data-total="${name}"]`)?.textContent;
  expect([total('value'), total('unrealised'), total('margin')]).toEqual(['800.00', '55.50', '80.00']);
});

// Catches: History's net leaving funding out, or an order part filled listed under the others.
it('shows each closed trade net of fees and funding, and a part-filled order first', async () => {
  await draw(true);
  await tab('Open orders');
  expect(
    [...host.querySelectorAll('[data-testid="venue-open-orders"] tbody tr')].map((r) => r.getAttribute('data-client-order-id')),
  ).toEqual(['0xb1', '0xa1', '0xd1']);
  expect(host.querySelector('[data-testid="venue-open-orders"]')?.textContent).not.toContain('USDC-PERP');
  await tab('History');
  const row = host.querySelector('[data-testid="venue-history"] tr[data-closed="AAA-PERP"]')!;
  expect(row.querySelector('[data-cell="net"]')?.textContent).toBe('3.2');
  expect(host.querySelector('[data-testid="venue-history"]')?.textContent).not.toContain('USDC-PERP');
});

it('leaves the desk outside Summit as it was', async () => {
  await draw(false);
  expect(symbols()).toEqual(['AAA-PERP', 'BBB-PERP', 'CCC-PERP', 'DDD-PERP']);
  expect(host.querySelector('[data-cell="stop"], [data-testid="venue-positions-total"], .pd-tabs-side')).toBeNull();
});
