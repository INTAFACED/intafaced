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

/**
 * The venue's own builder-fee cap, protocol-wide by market kind, not per market: "the builder fee is capped at 0.1% on
 * perps and 1% on spot" (Hyperliquid's builder-codes page, https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes,
 * read 24 Nov 2026). The venue itself refuses an approval or an order above it. What binds one order
 * below it is the trader's own approval (`maxBuilderFee`), which `prepare` checks per order.
 */
export const BUILDER_FEE_CAP_BPS: Readonly<Record<UserVenueMarket['kind'], Amount>> = {
  perpetual: parseAmount('10'),
  spot: parseAmount('100'),
};

/**
 * One perpetual contract on Hyperliquid: "Contract: 1 unit of underlying spot asset" (Hyperliquid contract
 * specifications, https://hyperliquid.gitbook.io/hyperliquid-docs/trading/contract-specifications, read 27 Nov 2026).
 */
export const PERP_CONTRACT_SIZE: Amount = parseAmount('1');

/**
 * External: Hyperliquid's protocol-wide smallest order value: "Order must have minimum value of 10 {quote_token}" (spot) and "$10"
 * (perps) (Hyperliquid error-responses docs, read 24 Nov 2026).
 */
export const MIN_ORDER_NOTIONAL: Amount = parseAmount('10');

/**
 * External: Hyperliquid's default open-order cap per account: "a default open order limit of 1000 plus one additional order for
 * every 5M USDC of volume, capped at a total of 5000" (Hyperliquid rate-limits docs, read 24 Nov 2026).
 */
export const DEFAULT_MAX_OPEN_ORDERS = 1000;

export function unreadMarketTerms(): Omit<UserVenueMarket, ReadMarketTerm> {
  return {
    maxOrderQty: null,
    maxOrderNotional: null,
    // External: Hyperliquid publishes no figure for its price band (error-responses docs state only "order too far from reference
    // price"), so it stays null and is left to Hyperliquid to enforce (J-cex-spot-04 #6).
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
