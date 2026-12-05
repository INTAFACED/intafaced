// @vitest-environment happy-dom
// Reverse shows both orders' worst price and fees, and the new position's margin and liquidation price, before its key
// can be pressed. The venue previews an order against the position held now, so the open alone needs no margin
// and leaves no position: the new position's figures are those of the close and the open as one order.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { OrderIntent, VenueMarket, VenuePosition } from '../../../features/trade/venue-api';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { ReverseDialog } from './VenueProtect';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { preview } = vi.hoisted(() => ({ preview: vi.fn() }));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
  useVenueApi: () => ({ preview }),
}));

const OWNER = '0x1111111111111111111111111111111111111111';
const ETH: VenueMarket = {
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  baseAsset: 'ETH',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100_000,
  tickSize: '0.1',
  lotSize: '0.001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '3000' },
  funding: { known: false },
};
const usdc = (amount: string) => ({ known: true, value: { asset: 'USDC', amount } });

/** The venue's answer to a sell against a 0.03 ETH long at 10x. */
function answer(intent: OrderIntent) {
  const both = intent.amount === '0.06';
  return {
    ok: true,
    data: {
      venueId: 'hyperliquid',
      asOf: '2026-12-05T00:00:00Z',
      value: {
        symbol: 'ETH-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '0' },
        role: 'taker',
        venueFee: usdc(intent.reduceOnly ? '0.0401' : '0.0402'),
        builderFee: usdc(intent.reduceOnly ? '0.0101' : '0.0102'),
        perpetual: {
          leverageBps: 100_000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: both ? '8.955' : '0' },
          liquidationPrice: both ? { known: true, value: '3240.5' } : { known: false },
        },
      },
    },
  };
}

let long: VenuePosition;
let host: HTMLDivElement;
let root: Root;
const run = vi.fn();

beforeAll(async () => {
  const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  long = { ...venue.positions.find((p) => p.side === 'long')!, symbol: 'ETH-PERP', size: '0.03' };
});
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  run.mockReset();
  run.mockResolvedValue({ kind: 'refused', code: 'test', message: 'TEST', beforeWallet: true });
  preview.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const open = () =>
  act(async () =>
    root.render(
      <ReverseDialog
        snapshot={long}
        live={long}
        market={ETH}
        owner={OWNER}
        run={run}
        together={false}
        worstPrice={() => '2985'}
        onDone={vi.fn()}
        onClose={vi.fn()}
      />,
    ),
  );
const key = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
const lines = () =>
  Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>('[data-testid="reverse-cost"] [data-line]')].map((l) => [l.dataset.line, l.textContent]),
  );

it('shows the price, fees, margin and liquidation price, and signs at the price it showed', async () => {
  preview.mockImplementation(async (_owner: string, intent: OrderIntent) => answer(intent));
  await open();
  expect(lines()).toEqual({
    'worst-price': '2,985 USDC',
    'close-venue-fee': '0.0401 USDC',
    'close-builder-fee': '0.0101 USDC',
    'open-venue-fee': '0.0402 USDC',
    'open-builder-fee': '0.0102 USDC',
    margin: '8.955 USDC',
    liquidation: '3,240.5 USDC',
  });
  expect(run).not.toHaveBeenCalled();
  await act(async () => key('Sign the reverse')!.click());
  expect(run.mock.calls[0]![0]).toMatchObject({ side: 'sell', amount: '0.03', price: '2985', reduceOnly: true });
});

it('offers no key to sign until the figures are read, and none when an order is refused', async () => {
  preview.mockReturnValue(new Promise(() => {}));
  await open();
  expect(key('Sign the reverse')).toBeUndefined();
  act(() => root.unmount());
  root = createRoot(host);
  preview.mockResolvedValue({ ok: false, reason: 'refused', code: 'trade.close_slippage_unset', message: 'TEST refusal' });
  await open();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('TEST refusal');
  expect(key('Sign the reverse')).toBeUndefined();
  preview.mockImplementation(async (_owner: string, intent: OrderIntent) => answer(intent));
  await act(async () => key('Read again')!.click());
  expect(key('Sign the reverse')).toBeDefined();
});

it('says the new position is not known when the venue previews each order but not both as one', async () => {
  preview.mockImplementation(async (_owner: string, intent: OrderIntent) =>
    intent.amount === '0.06' ? { ok: false, reason: 'refused', message: 'above the largest order' } : answer(intent),
  );
  await open();
  expect(lines()).toMatchObject({ 'open-venue-fee': '0.0402 USDC', margin: 'not known', liquidation: 'not known' });
  expect(key('Sign the reverse')).toBeDefined();
});
