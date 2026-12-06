/**
 * Resting option orders on their underlying's chart: one dashed line per open order at its contract's strike, named by
 * the contract (a paper contract's name says TEST). Open paper option positions likewise, one solid line each at the
 * strike, named by the contract and its size. The lines only draw; nothing here places or changes an order.
 */
import { localeDate } from '@intafaced/i18n/display';
import { isTerminalOrder, type Order } from '../../../features/trade/trade-api';
import type { ChartOrderLine } from '../chart/PriceChart';
import { useOpenOrders } from '../desk/data';
import { optionsCopy } from '../options/copy';
import { useOptionMarkets, usePaperOptionPositions } from '../options/data';
import { useFigure } from '../options/shared';
import type { ListedMarket, PaperOptionPosition } from '../rooms/api';
import { dec, fmtAmount } from '../rooms/ui';
import { useContractName } from './OptionTicket';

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

/** A paper position still held: not settled, with contracts left. */
export const isHeldPaperPosition = (position: PaperOptionPosition) => position.settledAt === null && (dec(position.qty) ?? 0n) > 0n;

/** The position's contract as a person says it, as `useContractName` says a listed one: "BTC 25 Dec 60,000 Call". */
export function usePaperPositionName() {
  const { t } = optionsCopy.useCopy();
  return (position: PaperOptionPosition) => {
    const day = localeDate(new Date(position.expiry), { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return `${position.underlying} ${day} ${fmtAmount(position.strike)} ${position.type === 'call' ? t('Call') : t('Put')}`;
  };
}

/** The lines for `baseAsset`'s chart: each held paper position on that asset, at its strike, long so drawn up. */
export function optionPositionLines(
  baseAsset: string,
  positions: readonly PaperOptionPosition[],
  name: (position: PaperOptionPosition) => string,
): ChartOrderLine[] {
  return positions
    .filter((position) => position.underlying === baseAsset && isHeldPaperPosition(position))
    .map((position) => ({ price: position.strike, side: 'buy', tone: 'up', title: name(position) }));
}

/**
 * The paper option-position lines for the chart of `baseAsset`, while `on` (the chart's "Include option positions on
 * underlying", which matters only while open positions are shown).
 */
export function useOptionPositionLines(baseAsset: string, on: boolean): readonly ChartOrderLine[] {
  const read = usePaperOptionPositions(on);
  const name = usePaperPositionName();
  const figure = useFigure();
  if (!on || read.status !== 'ready') return NONE;
  return optionPositionLines(baseAsset, read.data, (position) => figure(`${name(position)} ×${fmtAmount(position.qty)}`, position.paper));
}
