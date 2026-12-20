// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenuePreview, VenueUp } from '../../venue-api';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-03T00:00:00Z';
const preview = vi.fn();
const bestPrices = vi.fn();
const EMPTY_LIST = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: { address: '0x116d8f7751e72306d499dd61ae826e46a726c632', feeBps: '0.5' },
  test: true,
  routes: false,
};

const XEXB: VenueMarket = {
  symbol: 'XEXB-PERP',
  kind: 'perpetual',
  baseAsset: 'XEXB',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100_000,
  tickSize: '0.1',
  lotSize: '0.1',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '100' },
  funding: { known: false },
};

let host: HTMLDivElement;
let root: Root | null = null;
let parts: DeskParts | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  preview.mockReset();
  bestPrices.mockReset();
  bestPrices.mockResolvedValue({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', bid: '99.9', ask: '100.1' }, slippageCapBps: { known: true, value: '50' } },
  });
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(approvedBps: string) {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        wallet={{}}
        risk
        resource
        actions={{ run: vi.fn(), resend: vi.fn() }}
        api={{ preview, bestPrices, markets: async () => ({ ok: true, data: { asOf: ASOF, value: [XEXB] } }) }}
        account={{
          balances: {
            data: { asOf: ASOF, value: [{ asset: 'USDC', free: '2500', locked: '0', total: '2500' }] },
            failure: null,
            reload: vi.fn(),
          },
          positions: EMPTY_LIST,
          openOrders: EMPTY_LIST,
          fills: EMPTY_LIST,
          approval: { data: { asOf: ASOF, value: approvedBps }, failure: null, reload: vi.fn() },
        }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets') return { data: { asOf: ASOF, value: [XEXB] }, failure: null, reload: vi.fn() };
          if (key === 'venue-gated-list') {
            return {
              data: { asOf: ASOF, value: [{ symbol: 'XEXB-PERP', open: true, code: null, message: null, blockers: [] }] },
              failure: null,
              reload: vi.fn(),
            };
          }
          if (key.startsWith('best:')) {
            return {
              data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', bid: '99.9', ask: '100.1' }, slippageCapBps: { known: true, value: '50' } },
              failure: null,
              reload: vi.fn(),
            };
          }
          if (key.startsWith('lev:')) {
            return {
              data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', leverageBps: 100_000, marginMode: 'isolated' as const } },
              failure: null,
              reload: vi.fn(),
            };
          }
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <VenueFuturesDesk
            mode={{ mode: 'on', status: STATUS, reload: vi.fn() }}
            symbol="XEXB-PERP"
            frame={(p) => {
              parts = p;
              return p.ticket;
            }}
          />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

async function openLimitReview(value: VenuePreview, approvedBps = '0.5') {
  preview.mockResolvedValue({ ok: true, data: { asOf: ASOF, value } });
  render(approvedBps);
  await act(async () => {
    parts!.toTicketOn(parts!.market)('buy', { size: '0.2', price: '95' });
  });
  return document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
}

const lineText = (sheet: HTMLElement, name: string) => sheet.querySelector(`[data-line="${name}"]`)?.textContent?.trim() ?? null;

describe('limit review total to commit', () => {
  it('matches the venue lock when it exceeds margin plus maker fees, and explains the extra hold', async () => {
    const sheet = await openLimitReview({
      symbol: 'XEXB-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '1.9095' },
      role: 'maker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '1.9' },
        liquidationPrice: { known: true, value: '87.4' },
      },
    });
    expect(lineText(sheet, 'lock')).toBe('1.9095 USDC');
    expect(lineText(sheet, 'total')).toBe('1.9095 USDC');
    expect(lineText(sheet, 'total-note')).toBe(
      'Includes 0.0057 USDC more locked by the venue while open (1.9038 USDC margin and estimated fees).',
    );
  });

  it('shows margin plus fees with no extra-hold note when the venue lock is no higher', async () => {
    const sheet = await openLimitReview({
      symbol: 'XEXB-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '1.9' },
      role: 'maker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '1.9' },
        liquidationPrice: { known: true, value: '87.4' },
      },
    });
    expect(lineText(sheet, 'lock')).toBe('1.9 USDC');
    expect(lineText(sheet, 'total')).toBe('1.9038 USDC');
    expect(lineText(sheet, 'total-note')).toBeNull();
  });

  // Catches: "Total to commit" cut off at the bottom of the window that opens while our fee isn't approved.
  it('leads with the fees, margin, liquidation, leverage and total, before the order rows', async () => {
    const sheet = await openLimitReview(
      {
        symbol: 'XEXB-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '1.9' },
        role: 'maker',
        venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
        builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
        perpetual: {
          leverageBps: 100_000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: '1.9' },
          liquidationPrice: { known: true, value: '87.4' },
        },
      },
      '0',
    );
    const order = [...sheet.querySelectorAll<HTMLElement>('dl > div > dd[data-line], dl > div > dd > [data-line]')].map(
      (e) => e.dataset.line,
    );
    expect(order.slice(0, 7)).toEqual(['lock', 'venue-fee', 'builder-fee', 'initial-margin', 'liquidation', 'leverage', 'total']);
    expect(order.indexOf('total')).toBeLessThan(order.indexOf('market'));
  });

  // Catches: a figure the person decides on (their position, the total, a fee) pushed below the window's fold.
  it('shows the order, the position and every cost in its first fifteen lines', async () => {
    const sheet = await openLimitReview({
      symbol: 'XEXB-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '1.9' },
      role: 'maker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '1.9' },
        liquidationPrice: { known: true, value: '87.4' },
      },
    });
    const order = [...sheet.querySelectorAll<HTMLElement>('dl > div > dd[data-line], dl > div > dd > [data-line]')].map(
      (e) => e.dataset.line,
    );
    expect(order.slice(0, 15).join(' ')).toBe(
      'market side order-type limit-price order-size order-value position highest-fee price-now initial-margin liquidation leverage total venue-fee builder-fee',
    );
  });

  // Catches: a figure nobody can read at a glance: eighteen decimals, no currency, or the venue's own name for the coin.
  it('says what kind of order it is, and every amount in the coin it is paid in', async () => {
    const sheet = await openLimitReview({
      symbol: 'XEXB-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC-PERP', amount: '1.9' },
      role: 'maker',
      venueFee: { known: true, value: { asset: 'USDC-PERP', amount: '0.00285' } },
      builderFee: { known: true, value: { asset: 'USDC-PERP', amount: '0.00095' } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '1.9' },
        liquidationPrice: { known: true, value: '2182.913381502890173411' },
      },
    });
    expect(lineText(sheet, 'order-type')).toBe('Limit · Good till cancelled');
    expect(lineText(sheet, 'liquidation')).toBe('2,182.9 USDC');
    expect(sheet.querySelector('[data-line="liquidation"] [data-price="2182.913381502890173411"]')).not.toBeNull();
    expect(['initial-margin', 'total', 'venue-fee', 'builder-fee', 'lock'].map((name) => lineText(sheet, name))).toEqual([
      '1.9 USDC',
      '1.9038 USDC',
      '0.00285 USDC',
      '0.00095 USDC',
      '1.9 USDC',
    ]);
  });
});
