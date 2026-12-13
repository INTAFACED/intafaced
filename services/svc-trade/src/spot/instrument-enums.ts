import type { TradingSchedule } from '@intafaced/contracts';
import { ASSET_CLASSES, isAssetClass, SCHEDULE_KEYS, TRADING_SCHEDULES } from '@intafaced/contracts/instruments';
import { TradeError, type Market } from './types.js';

export function assertKnownAssetClass(market: Pick<Market, 'symbol' | 'assetClass'>): void {
  if (isAssetClass(market.assetClass)) return;
  throw new TradeError(
    `${market.symbol} has unknown asset_class (${String(market.assetClass)}); permitted: ${ASSET_CLASSES.join(', ')}`,
    'trade.unknown_asset_class',
  );
}

export function requireTradingSchedule(market: Pick<Market, 'symbol' | 'schedule'>): TradingSchedule {
  const schedule = (TRADING_SCHEDULES as Readonly<Record<string, TradingSchedule | undefined>>)[String(market.schedule)];
  if (schedule) return schedule;
  throw new TradeError(
    `${market.symbol} has an unknown trading schedule (${String(market.schedule)}); permitted: ${SCHEDULE_KEYS.join(', ')} — refusing orders`,
    'trade.unknown_schedule',
  );
}
