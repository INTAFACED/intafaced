// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import type { ProtectionView, VenueFill, VenueOrder, VenuePosition } from '../../features/trade/venue-api';

const w = vi.hoisted(() => {
  const me = '0x00000000000000000000000000000000000000ab';
  const store = <T>(value: T) => ({ read: () => value, watch: () => () => {} });
  const now = { orders: [] as unknown[], positions: [] as unknown[], held: [] as unknown[], sent: [] as unknown[] };
  const asked: (string | undefined)[] = [];
  const ok = async <T>(value: T) => ({ ok: true as const, data: { value, asOf: new Date().toISOString() } });
  return {
    me,
    store,
    now,
    asked,
    venue: store({
      positions: () => ok(now.positions),
      openOrders: () => ok(now.orders),
      protections: async (_owner: string, _signal: unknown, restsOn?: 'engine') => {
        asked.push(restsOn);
        return { ok: true as const, data: { protections: restsOn === 'engine' ? now.held : [...now.held, ...now.sent] } };
      },
    }),
  };
});
vi.mock('./services', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./services')>()),
  owner: w.store({ address: w.me as string | null, unknown: false }),
  userId: w.store<string | null>('ann'),
  venue: w.venue,
}));

import { followedStop, stopOrder } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import { coverOf } from '../../features/trade/risk/hurt';
import { reloadVenueReads } from '../../features/trade/venue/shared-read';
import { risked } from './account';
import { has } from './store';

const long = (symbol: string): VenuePosition => ({
  symbol,
  side: 'long',
  size: '1',
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  marginMode: 'cross',
  margin: '10',
  leverageBps: 100_000,
  liquidationPrice: { known: false },
});
const bought: VenueFill = {
  fillId: '1',
  venueClientOrderId: 'e1',
  symbol: 'BTC-PERP',
  side: 'buy',
  price: '100',
  amount: '1',
  role: 'taker',
  venueFee: '0',
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: '2027-01-01T00:00:00.000Z',
};
const tookOff: ProtectionView = followedStop({
  id: 'sent',
  symbol: 'BTC-PERP',
  side: 'sell',
  triggerPrice: '90',
  restsOn: 'venue',
  status: 'cancelled',
  cancelReason: 'margin',
  placedAt: '2027-01-01T00:00:01.000Z',
});

// Catches: two people who use up what the exchange lets one address ask, because every screen had our service read all of their orders there every two
// seconds for stops that lie in our own table. And a stop that the exchange took off, told as if there had never been one.
it('asks for the stops that were sent to the exchange only while a trade has none there', async () => {
  w.now.positions = [long('BTC-PERP')];
  w.now.orders = [stopOrder('BTC-PERP', 'sell', '90', '1')] satisfies VenueOrder[];
  w.now.held = [followedStop({ symbol: 'ETH-PERP', side: 'sell', triggerPrice: '9' })];
  const stop = risked.watch(() => {});
  const now = () => {
    const read = risked.read();
    if (!has(read)) throw new Error('expected the account');
    return read.value;
  };
  try {
    await vi.waitFor(() => expect(now().protections?.map((one) => one.id)).toEqual(['p1']));
    expect(new Set(w.asked)).toEqual(new Set(['engine']));

    w.now.orders = [];
    w.now.sent = [tookOff];
    reloadVenueReads(`o:${w.me}`);
    await vi.waitFor(() => expect(now().protections?.map((one) => one.id)).toEqual(['p1', 'sent']));
    expect(w.asked.filter((one) => one === undefined)).toHaveLength(1);
    expect(coverOf(now().positions[0]!, now(), [bought]).kind).toBe('lost');
  } finally {
    stop();
  }
});
