import type { SpreadRequest } from '@intafaced/contracts/trade-spread-procedures';
import { spreadSize } from '../../base/spread-size';
import { mul, min, round } from '../../base/dec';
import type { Draft } from '../../plug';
import { positionIn, type Facts } from './facts';
import type { OpenOrder } from './rules';
import { coinOf, shown } from './words';

type Open = Extract<Draft, { do: 'open' }>;

export function checkSpread(asked: Open, f: Facts, total: string | null) {
  const { market, status } = f;
  const terms = asked.spread;
  if (!terms) return 'Choose how long the order should take.';
  if (asked.stop !== 'none' && (positionIn(f) || f.orders.some((o) => o.symbol === market.symbol)))
    return 'A protected spread needs a market with no open position or orders. Your existing orders stay as they are.';
  const sizes = spreadSize(terms, {
    lot: market.lotSize,
    minimum: market.minOrderNotional,
    mark: market.mark.known ? market.mark.value : null,
    total,
  });
  return status.spreads !== true ||
    asked.kind !== 'market' ||
    market.kind !== 'perpetual' ||
    asked.when !== undefined ||
    asked.price !== undefined ||
    asked.closesOnly ||
    asked.wait ||
    asked.lasts
    ? 'Spread is available for immediate market entries on perpetuals only.'
    : asked.target !== 'none' || asked.targets?.length || asked.trail || asked.size.in === 'risk' || asked.cover === 'yes'
      ? 'Use a fixed stop price without take profits and a size in coins or dollars.'
      : !sizes
        ? 'Choose 5 to 180 whole minutes and wait for the minimum size.'
        : sizes.short
          ? `For ${sizes.pieces} pieces the minimum is ${shown(sizes.smallest)} ${coinOf(market.symbol)}. Increase size or shorten the time.`
          : null;
}

export function describeSpread(draft: Open, order: OpenOrder, f: Facts, key: string) {
  const { owner, market } = f;
  const coin = coinOf(market.symbol);
  const buys = order.side === 'buy' ? 'Buy' : 'Sell';
  const spread: SpreadRequest | undefined = draft.spread
    ? {
        owner,
        symbol: market.symbol,
        side: order.side,
        totalQty: order.size,
        ...(draft.stop !== 'none' ? { stop: draft.stop } : {}),
        minutes: draft.spread.minutes,
        vary: draft.spread.vary,
        clientAlgoId: 'spread-' + key,
        slipBps: Number(round(min('300', min(f.capBps ?? '0', mul(draft.slip ?? f.slips?.open ?? '0.03', '10000', 'floor'))), 0, 'floor')),
      }
    : undefined;
  if (spread && spread.slipBps < 1) return { error: 'Each piece needs at least 0.01% price tolerance.' };
  const pieces =
    spread &&
    spreadSize(spread, {
      lot: market.lotSize,
      minimum: market.minOrderNotional,
      mark: market.mark.known ? market.mark.value : null,
      total: order.size,
    });
  if (!spread || !pieces?.each) return { error: 'Check the size of each piece.' };
  if (spread.stop && (!order.atStop?.money || !order.exits.some(([kind, price]) => kind === 'stop_loss' && price === spread.stop)))
    return { error: 'Check the stop price and loss for the full size.' };
  const protection = spread.stop
    ? `${f.status.spreadStopsByPiece ? 'Each piece leaves with its own stop, and the exchange holds it.' : 'The stop covers every fill from the first.'} If it fires or changes, the remaining pieces stop. Stopping the spread keeps the filled position and its stop.`
    : 'No stop covers new fills automatically. Stopping leaves fills open.';
  const description = `${buys} ${shown(order.size)} ${coin} over ${spread.minutes} minutes. ${pieces.pieces} market orders of about ${shown(pieces.each)} ${coin}${spread.vary ? ', varying in size' : ''}, about 30 seconds apart. Minimum total ${shown(pieces.smallest)} ${coin}. Each piece allows up to ${mul(String(spread.slipBps), '0.01', 'floor')}% from its own quote. Prices and total cost can change. INTAFACED keeps going with this page closed. ${protection}`;
  return { spread, description };
}
