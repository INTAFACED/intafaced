import { venueMarketSchema, venuePositionSchema } from '@intafaced/contracts/trade-venue-door';
import type { ProtectionView, VenueOrder } from '../../venue-api';
import type { HurtAccount } from '../hurt';
import { HURT_ACCOUNTS, HURT_MARKETS } from './hurt-accounts';

const positions = venuePositionSchema.array();
const markets = venueMarketSchema
  .pick({
    symbol: true,
    tickSize: true,
    priceSignificantFigures: true,
    marginTiers: true,
    marginAccount: true,
    listedBy: true,
    session: true,
    mark: true,
  })
  .array()
  .parse(HURT_MARKETS);

/** TEST: one recorded test-network account, with nothing waiting unless the test adds it. */
export function hurtFixture(name: keyof typeof HURT_ACCOUNTS, more: Partial<HurtAccount> = {}): HurtAccount {
  const { mode, crossAvailable, positions: held } = HURT_ACCOUNTS[name];
  return {
    positions: positions.parse(held),
    mode: mode === 'unified' ? 'unified' : 'standard',
    crossAvailable,
    orders: [],
    protections: [],
    markets,
    ...more,
  };
}

export const waitingOrder = (more: Partial<VenueOrder> & Pick<VenueOrder, 'symbol' | 'side'>): VenueOrder => ({
  venueOrderId: '1',
  venueClientOrderId: 'c1',
  type: 'limit',
  timeInForce: 'GTC',
  price: '1',
  amount: '1',
  filled: '0',
  remaining: '1',
  averagePrice: null,
  status: 'open',
  locked: '0',
  lockedAsset: 'USDC',
  reduceOnly: false,
  ...more,
});

/** A stop at the exchange: at the market unless `type` says limit. Size 0 is how the exchange writes one on the whole position. */
export const stopOrder = (symbol: string, side: 'buy' | 'sell', price: string, remaining: string, type = 'market'): VenueOrder =>
  waitingOrder({
    symbol,
    side,
    remaining,
    type,
    reduceOnly: true,
    trigger: { price, source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
  });

/** A stop that waits on our server. */
export const followedStop = (more: Pick<ProtectionView, 'symbol' | 'side' | 'triggerPrice'> & Partial<ProtectionView>): ProtectionView => ({
  id: 'p1',
  kind: 'stop_loss',
  role: 'stop_loss',
  restsOn: 'engine',
  label: 'TEST',
  quantity: '100',
  triggerSource: 'mark',
  limitPrice: null,
  trailingDistance: null,
  currentTrigger: null,
  status: 'armed',
  failure: null,
  cancelReason: null,
  venueOrderId: null,
  venueClientOrderId: null,
  parentClientOrderId: null,
  agentPermission: null,
  clientOrderId: 'p1',
  actionKey: null,
  placedAt: null,
  ...more,
});
