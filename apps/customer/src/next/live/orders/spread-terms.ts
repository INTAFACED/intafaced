import type { SpreadRequest } from '@intafaced/contracts/trade-spread-procedures';
import { spreadSize } from '../../base/spread';
import { mul, min, round } from '../../base/dec';
import type { Draft } from '../../plug';
import type { Facts } from './facts';
import type { OpenOrder } from './rules';
import { coinOf, shown } from './words';

type Open = Extract<Draft, { do: 'open' }>;

export function checkSpread(asked: Open, f: Facts, total: string | null) {
  const { market, status } = f;
  const terms = asked.spread;
  if (!terms) return 'Choose how long the order should take.';
  const sizes = spreadSize(terms, {
    lot: market.lotSize,
    minimum: market.minOrderNotional,
    mark: market.mark.known ? market.mark.value : null,
    total,
  });
  return !status.venue.practice ||
    asked.kind !== 'market' ||
    market.kind !== 'perpetual' ||
    asked.when !== undefined ||
    asked.price !== undefined ||
    asked.closesOnly ||
    asked.wait ||
    asked.lasts
    ? 'Spread is available for immediate market entries on perpetuals only.'
    : asked.stop !== 'none' ||
        asked.target !== 'none' ||
        asked.targets?.length ||
        asked.trail ||
        asked.size.in === 'risk' ||
        asked.cover === 'yes'
      ? 'A spread has no attached stop or target. Use a size in coins or dollars.'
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
        minutes: draft.spread.minutes,
        vary: draft.spread.vary,
        clientAlgoId: 'spread-' + key,
        slipBps: Number(round(min('300', min(f.capBps ?? '0', mul(draft.slip ?? '0.03', '10000', 'floor'))), 0, 'floor')),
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
  const description = `${buys} ${shown(order.size)} ${coin} over ${spread.minutes} minutes. ${pieces.pieces} market orders of about ${shown(pieces.each)} ${coin}${spread.vary ? ', varying in size' : ''}, about 30 seconds apart. Minimum total ${shown(pieces.smallest)} ${coin}. Each piece allows up to ${mul(String(spread.slipBps), '0.01', 'floor')}% from its own quote. Prices and total cost can change. INTAFACED keeps going with this page closed. No stop covers new fills automatically. Stopping leaves fills open.`;
  return { spread, description };
}
