import { isTerminalOrder, type Order } from '../../trade-api';
import type { ChartOrderLine } from '../chart/PriceChart';
import { useOpenOrders } from '../desk/data';
import { useOptionMarkets } from '../options/data';
import { useFigure } from '../options/shared';
import type { ListedMarket } from '../rooms/api';
import { useContractName } from './options-state';

const NONE: readonly ChartOrderLine[] = [];

export function optionOrderLines(
  baseAsset: string,
  orders: readonly Order[],
  markets: readonly ListedMarket[],
  name: (market: ListedMarket) => string,
): ChartOrderLine[] {
  const bySymbol = new Map(markets.filter((market) => market.option).map((market) => [market.symbol, market]));
  const lines: ChartOrderLine[] = [];
  for (const order of orders) {
    if (isTerminalOrder(order)) continue;
    const market = bySymbol.get(order.symbol);
    if (!market?.strike || market.base !== baseAsset) continue;
    lines.push({ price: market.strike, side: order.side, tone: 'neutral', dashed: true, title: name(market) });
  }
  return lines;
}

export function useOptionOrderLines(baseAsset: string, on: boolean): readonly ChartOrderLine[] {
  const open = useOpenOrders(on);
  const orders = open.status === 'ready' ? open.data : null;
  const markets = useOptionMarkets(on && orders !== null && orders.length > 0);
  const contractName = useContractName();
  const figure = useFigure();
  const listed = markets.status === 'ready' ? markets.data : null;
  if (!on || !orders || !listed) return NONE;
  return optionOrderLines(baseAsset, orders, listed, (market) => figure(contractName(market), market.paper));
}
