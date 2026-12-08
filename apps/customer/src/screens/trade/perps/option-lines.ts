/**
 * Resting option orders on their underlying's chart: one dashed line per open order at its contract's strike, named by
 * the contract (a paper contract's name says TEST). The lines only draw; nothing here places or changes an order.
 */
import { isTerminalOrder, type Order } from '../../../features/trade/trade-api';
import type { ChartOrderLine } from '../chart/PriceChart';
import { useOpenOrders } from '../desk/data';
import { useOptionMarkets } from '../options/data';
import { useFigure } from '../options/shared';
import type { ListedMarket } from '../rooms/api';
import { useContractName } from './options-state';

const NONE: readonly ChartOrderLine[] = [];

/** The lines for `baseAsset`'s chart: each open order in an option market on that asset with a strike, at the strike. */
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

/**
 * The option-order lines for the chart of `baseAsset`, while `on` (the chart's "Include option orders on underlying").
 * It shares the desk's open-orders read, and reads the option markets only once there is an open order to place.
 */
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
