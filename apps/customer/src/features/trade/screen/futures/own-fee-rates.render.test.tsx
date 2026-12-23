// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HyperliquidWalletReads } from '@intafaced/venue-hyperliquid/wallet-reads';
import { parseRecording, replayRecording } from '@intafaced/venue-hyperliquid';
import { encodeVenueWire } from '@intafaced/venue-contracts';
import { feeRatesSchema } from '@intafaced/contracts/trade-venue-door';
import type { VenueFeeRates, VenueMarket, VenueUp } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { closeFeeBpsOf } from './exit-figures';
import { withOwnRates } from './own-rates';
import { sizeFromRisk } from './risk-strip';
import { str } from '../../../../data/decimal';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';
import { DeskViewProvider } from './desk-view';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-03T00:00:00Z';
const OWNER = '0x1111111111111111111111111111111111111111';
const venue = { markets: [] as VenueMarket[], own: null as VenueFeeRates | null };
const EMPTY_LIST = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid-testnet', displayName: 'TEST Venue', proofLevel: 'partner-sandbox' },
  chainId: 421614,
  builder: { address: '0x116d8f7751e72306d499dd61ae826e46a726c632', feeBps: '1' },
  test: true,
  routes: false,
};

let host: HTMLDivElement | undefined;
let root: Root | null = null;

beforeAll(async () => {
  venue.markets = (await recordedVenueAccount('J-derivatives-03-hl-venue')).markets;
  const path = join(process.cwd(), '..', '..', 'packages', 'venue-hyperliquid', 'recordings', 'frozen-2026-12-04-J-derivatives-03.json');
  const recording = parseRecording(JSON.parse(readFileSync(path, 'utf8')));
  const reads = new HyperliquidWalletReads({ fetch: replayRecording(recording, { trader: OWNER }), warn: () => undefined });
  const fees = await reads.feeStatus({ venueId: STATUS.venue.id, owner: OWNER, subAccount: null });
  venue.own = feeRatesSchema.parse(JSON.parse(JSON.stringify(encodeVenueWire(fees.value.account!.perpetual))));
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host?.remove();
});

function deskMarket(): VenueMarket {
  let parts: DeskParts | null = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner={OWNER}
        wallet={{}}
        risk
        resource
        actions={{ run: vi.fn(), resend: vi.fn() }}
        api={{ markets: async () => ({ ok: true, data: { asOf: ASOF, value: venue.markets } }) }}
        account={{
          balances: EMPTY_LIST,
          positions: EMPTY_LIST,
          openOrders: EMPTY_LIST,
          fills: EMPTY_LIST,
          approval: { data: { asOf: ASOF, value: '0.5' }, failure: null, reload: vi.fn() },
        }}
        read={(_fn: unknown, key: string) => {
          const read = (value: unknown) => ({ data: { asOf: ASOF, value }, failure: null, reload: vi.fn() });
          if (key === 'venue-markets') return read(venue.markets);
          if (key.startsWith('acct-tier:') && key.endsWith(OWNER)) return read({ account: { perpetual: venue.own } });
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <DeskViewProvider value={{ hideBalances: false, orders: {} }}>
            <VenueFuturesDesk
              mode={{ mode: 'on', status: STATUS, reload: vi.fn() }}
              symbol="BTC-PERP"
              frame={(p) => {
                parts = p;
                return null;
              }}
            />
          </DeskViewProvider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
  return (parts as DeskParts | null)!.market;
}

describe('each perpetual is priced with its own terms (#16590)', () => {
  // Catches: the account's crypto rate filled in on a stock or a metal, or on a market whose terms never came; each is a plausible fee.
  it('Tesla a fifth and gold twice the account’s rate; terms that aren’t known leave no fee', () => {
    const own = { makerFeeBps: { known: true, value: '-0.2' }, takerFeeBps: { known: true, value: '4.5' } } as const;
    const none = { known: false } as const;
    const priced = (feeTerms: VenueMarket['feeTerms']) => {
      const [m] = withOwnRates([{ ...venue.markets[0]!, makerFeeBps: none, takerFeeBps: none, feeTerms }], own);
      return [m!.takerFeeBps, m!.makerFeeBps].map((r) => (r.known ? r.value : 'unknown'));
    };
    expect(priced({ known: true, value: { feeTimes: '0.2', rebateTimes: '0.1' } })).toEqual(['0.9', '-0.02']);
    expect(priced({ known: true, value: { feeTimes: '2', rebateTimes: '1' } })).toEqual(['9', '-0.2']);
    expect(priced(none)).toEqual(['unknown', 'unknown']);
    expect(priced(undefined)).toEqual(['unknown', 'unknown']);
  });
});

describe('the perp desk prices a trade with the account’s own fee rates where the listing names none', () => {
  it('the desk’s BTC-PERP carries the account’s own rates, so Size from my risk gives a size and a stop is priced after fees', () => {
    const market = deskMarket();
    expect(market.symbol).toBe('BTC-PERP');
    expect([market.makerFeeBps, market.takerFeeBps]).toEqual([venue.own!.makerFeeBps, venue.own!.takerFeeBps]);
    const taker = market.takerFeeBps.known ? market.takerFeeBps.value : null;
    const size = sizeFromRisk({
      risk: '1',
      entry: '51660',
      stop: '50913',
      mark: '51660',
      lot: market.lotSize,
      side: 'buy',
      fees: { venueInBps: taker, venueOutBps: taker, builderBps: STATUS.builder!.feeBps },
      minNotional: null,
    });
    expect(size.ok).toBe(true);
    if (!size.ok) return;
    expect(Number(size.lossAtStop)).toBeLessThanOrEqual(1);
    const close = closeFeeBpsOf(market, STATUS);
    expect(close === null ? null : str(close)).toBe('5.5');
  });
});
