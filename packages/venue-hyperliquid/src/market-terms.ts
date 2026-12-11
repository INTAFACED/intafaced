import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueMarket } from '@intafaced/venue-contracts';

export type ReadMarketTerm =
  | 'symbol'
  | 'kind'
  | 'baseAsset'
  | 'quoteAsset'
  | 'marginBalance'
  | 'orderTypes'
  | 'timeInForce'
  | 'marginModes'
  | 'maxLeverageBps'
  | 'tickSize'
  | 'priceSignificantFigures'
  | 'lotSize'
  | 'minOrderNotional'
  | 'maxOpenOrders'
  | 'status'
  | 'makerFeeBps'
  | 'takerFeeBps'
  | 'builderFeeCapBps'
  | 'triggerSources'
  | 'contractSize'
  | 'mark'
  | 'funding'
  | 'openInterest'
  | 'marginTiers';

export type ReadMarketTerms = Pick<UserVenueMarket, ReadMarketTerm>;

/** External: Hyperliquid caps the builder fee at 0.1% on perps and 1% on spot (https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes). */
export const BUILDER_FEE_CAP_BPS: Readonly<Record<UserVenueMarket['kind'], Amount>> = {
  perpetual: parseAmount('10'),
  spot: parseAmount('100'),
};

/** https://hyperliquid.gitbook.io/hyperliquid-docs/trading/contract-specifications */
export const PERP_CONTRACT_SIZE: Amount = parseAmount('1');

/** External: Hyperliquid refuses orders below 10 quote-token value. */
export const MIN_ORDER_NOTIONAL: Amount = parseAmount('10');

/** External: Hyperliquid's default open-order cap is 1000 per account, plus one per 5M USDC of volume, to 5000. */
export const DEFAULT_MAX_OPEN_ORDERS = 1000;

export function unreadMarketTerms(): Omit<UserVenueMarket, ReadMarketTerm> {
  return {
    maxOrderQty: null,
    maxOrderNotional: null,
    // External: Hyperliquid publishes no figure for its price band.
    priceBandBps: null,
    priceBand: { known: false },
    listedBy: { known: false },
    oracleRule: { known: false },
    markRule: { known: false },
    tradingHours: { known: false },
    feed: { known: false },
    session: { known: false },
    marginAccount: { known: false },
    lastEvent: { known: false },
    selfTrade: { known: false },
  };
}
