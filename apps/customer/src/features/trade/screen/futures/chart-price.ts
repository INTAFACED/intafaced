import { snapToTick } from '../../../charts';
import { priceStepOf } from '../perps/price-step';

export function venuePriceAt(price: number | null, market: { tickSize: string; priceSignificantFigures?: number | null }): string | null {
  const onTick = price === null ? null : snapToTick(price, market.tickSize);
  return price === null || onTick === null ? null : snapToTick(price, priceStepOf(market, onTick));
}
