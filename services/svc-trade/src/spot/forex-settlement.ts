import { logRefusalSpec } from '../refusal-spec-log.js';
import { TradeError, type Market } from './types.js';

export const FOREX_SETTLEMENT_SOCKET = 'socket.forex-settlement' as const;

export const FOREX_SETTLEMENT_REFUSE_CODE = 'trade.unsettled_asset_class_listing' as const;

export const FOREX_SETTLEMENT_RESIDUAL =
  'Forex and commodity trading is not available yet: the settlement asset and fiat settlement rails are not set.';

export type ForexSettlementStatus = {
  published: false;
  socket: typeof FOREX_SETTLEMENT_SOCKET;
  statusLine: string;
  residual: string;
  blockers: readonly ['settlement_asset_law', 'fiat_settle_rails'];
  allowed: {
    paperListing: true;
    nonActiveListing: true;
    productionActiveListing: false;
    productionPlace: false;
  };
};

export function forexSettlementStatus(): ForexSettlementStatus {
  logRefusalSpec('trade.unsettled_asset_class_listing');
  return {
    published: false,
    socket: FOREX_SETTLEMENT_SOCKET,
    statusLine: `published=0 socket=${FOREX_SETTLEMENT_SOCKET} residual=settlement_asset_law+fiat_settle_rails`,
    residual: FOREX_SETTLEMENT_RESIDUAL,
    blockers: ['settlement_asset_law', 'fiat_settle_rails'],
    allowed: {
      paperListing: true,
      nonActiveListing: true,
      productionActiveListing: false,
      productionPlace: false,
    },
  };
}

function isUnsettledAssetClass(assetClass: Market['assetClass'] | string): boolean {
  return assetClass === 'forex' || assetClass === 'commodity';
}

export function assertProductionUnsettledAssetClassListing(input: {
  assetClass: Market['assetClass'] | string;
  status: Market['status'] | string;
  paper: boolean;
}): void {
  if (!isUnsettledAssetClass(input.assetClass)) return;
  if (input.paper) return;
  if (input.status !== 'active') return;
  logRefusalSpec('trade.unsettled_asset_class_listing');
  throw new TradeError(
    `${input.assetClass} cannot be listed for production trading yet: the settlement asset and fiat settlement rails are not set. List it as paper, or as pending or halted.`,
    FOREX_SETTLEMENT_REFUSE_CODE,
  );
}

export function assertSettlementRails(market: Pick<Market, 'symbol' | 'assetClass' | 'paper'>): void {
  if (market.paper) return;
  if (!isUnsettledAssetClass(market.assetClass)) return;
  logRefusalSpec('trade.unsettled_asset_class_listing');
  throw new TradeError(
    `${market.symbol} is ${market.assetClass} and cannot be traded yet: the settlement asset and fiat settlement rails are not set.`,
    FOREX_SETTLEMENT_REFUSE_CODE,
  );
}
