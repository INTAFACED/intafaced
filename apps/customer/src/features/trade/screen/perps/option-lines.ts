import type { Order } from '../../trade-api';
import type { ChartOrderLine } from '../chart/PriceChart';
import { useOpenOrders } from '../desk/data';
import { optionsCopy } from '../options/copy';
import { useOptionMarkets, usePaperOptionPositions } from '../options/data';
import { useFigure } from '../options/shared';
import type { ListedMarket, PaperOptionPosition } from '../rooms/api';
import { dec, fmtAmount } from '../rooms/ui';
import { useContractName } from './options-state';
import { dayDate } from '../../../../shared/time';

const NONE: readonly ChartOrderLine[] = [];
const TERMINAL_ORDER_STATUS: ReadonlySet<string> = new Set(['closed', 'canceled', 'expired', 'rejected']);
const isTerminalOrder = (order: Order): boolean => !order.recoveryRequired && TERMINAL_ORDER_STATUS.has(order.status);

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

export const isHeldPaperPosition = (position: PaperOptionPosition) => position.settledAt === null && (dec(position.qty) ?? 0n) > 0n;

export function usePaperPositionName() {
  const { t } = optionsCopy.useCopy();
  return (position: PaperOptionPosition) => {
    const day = dayDate(position.expiry, 'UTC');
    return `${position.underlying} ${day} ${fmtAmount(position.strike)} ${position.type === 'call' ? t('Call') : t('Put')}`;
  };
}

export function optionPositionLines(
  baseAsset: string,
  positions: readonly PaperOptionPosition[],
  name: (position: PaperOptionPosition) => string,
): ChartOrderLine[] {
  return positions
    .filter((position) => position.underlying === baseAsset && isHeldPaperPosition(position))
    .map((position) => ({ price: position.strike, side: 'buy', tone: 'up', title: name(position) }));
}

export function useOptionPositionLines(baseAsset: string, on: boolean): readonly ChartOrderLine[] {
  const read = usePaperOptionPositions(on);
  const name = usePaperPositionName();
  const figure = useFigure();
  if (!on || read.status !== 'ready') return NONE;
  return optionPositionLines(baseAsset, read.data, (position) => figure(`${name(position)} ×${fmtAmount(position.qty)}`, position.paper));
}
