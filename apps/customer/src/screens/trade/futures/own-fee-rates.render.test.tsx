// @vitest-environment happy-dom
// J-derivatives-34 #1, J-derivatives-32 #1: on a venue that charges by the account's tier, the markets listing names no
// account, so its perpetuals carry no rate. The desk takes the person's own rates (the venue's fee-tier answer for their
// address), so Size from my risk gives a size and a stop or target is priced after fees. The listing and the account's
// rates are the venue's recorded answers on its TEST network, played through the real adapter, never written by hand.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HyperliquidWalletReads } from '@intafaced/venue-hyperliquid/wallet-reads';
import { parseRecording, replayRecording } from '@intafaced/venue-hyperliquid';
import { encodeVenueWire } from '@intafaced/venue-contracts';
import { feeRatesSchema } from '@intafaced/contracts/trade-venue-door';
import type { VenueFeeRates, VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { recordedVenueAccount } from '../../../features/trade/venue/recorded-venue.testkit';
import { closeFeeBpsOf } from './exit-figures';
import { sizeFromRisk } from './risk-strip';
import { str } from '../../../data/decimal';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';
import { DeskViewProvider } from './desk-view';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, OWNER, venue } = vi.hoisted(() => ({
  ASOF: '2026-12-03T00:00:00Z',
  OWNER: '0x1111111111111111111111111111111111111111',
  /** The venue's recorded answers: set in `beforeAll`. */
  venue: { markets: [] as VenueMarket[], own: null as VenueFeeRates | null },
}));

vi.mock('../../../shared/hold-in-view', () => ({ holdInView: vi.fn(() => () => {}) }));
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    const read = (value: unknown) => ({ data: { asOf: ASOF, value }, failure: null, reload: vi.fn() });
    if (key === 'venue-markets') return read(venue.markets);
    if (key.startsWith('acct-tier:') && key.endsWith(OWNER)) return read({ account: { perpetual: venue.own } });
    return { data: null, failure: null, reload: vi.fn() };
  },
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  const empty = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => OWNER,
    useVenueAccount: () => ({
      balances: empty,
      positions: empty,
      openOrders: empty,
      fills: empty,
      approval: { data: { asOf: ASOF, value: '0.5' }, failure: null, reload: vi.fn() },
      reload: vi.fn(),
    }),
    useVenueActions: () => ({ run: vi.fn(), resend: vi.fn() }),
    useVenueApi: () => ({ markets: async () => ({ ok: true, data: { asOf: ASOF, value: venue.markets } }) }),
  };
});
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));

/** A TEST builder fee: the owner's figure reaches the desk on `/venue/status`, never from here. */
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
  // The same recording's `userFees` answer for the trader's own address, as the door's fee-tier read gives it.
  const path = join(process.cwd(), '..', '..', 'packages', 'venue-hyperliquid', 'recordings', 'J-derivatives-03-hl-venue.json');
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
      <DeskViewProvider value={{ hideBalances: false, orders: {}, perpDeskTicketBeforeCutover: true }}>
        <VenueFuturesDesk
          mode={{ mode: 'on', status: STATUS, reload: vi.fn() }}
          symbol="BTC-PERP"
          frame={(p) => {
            parts = p;
            return null;
          }}
        />
      </DeskViewProvider>,
    ),
  );
  return (parts as DeskParts | null)!.market;
}

describe('the perp desk prices a trade with the account’s own fee rates where the listing names none', () => {
  it('the listing alone names no rate for BTC-PERP; the account’s own are 1.5 bps maker and 4.5 bps taker', () => {
    const listed = venue.markets.find((m) => m.symbol === 'BTC-PERP')!;
    expect([listed.makerFeeBps, listed.takerFeeBps]).toEqual([{ known: false }, { known: false }]);
    expect(venue.own).toEqual({ makerFeeBps: { known: true, value: '1.5' }, takerFeeBps: { known: true, value: '4.5' } });
  });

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
