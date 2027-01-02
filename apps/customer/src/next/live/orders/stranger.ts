/**
 * What an order at the market would buy, for somebody without an account, and what its stop loses with the fees of a new account. The sums are the ones an
 * order of an account is judged by. It holds nothing back and allows nothing.
 */
import { dec, str, ZERO } from '../../../data/decimal';
import { exitResultAt, sizeFromValue, sizingPrice, slippageLimit, valueOf } from '../../../features/trade/plain';
import type { VenueMarketState } from '../../../features/trade/venue-api';
import type { Draft, Preview, Quote } from '../../plug';

export function asStranger(
  draft: Draft,
  said: Preview,
  market: VenueMarketState | null,
  quote: Pick<Quote, 'mark' | 'bid' | 'ask'> | null,
  /** How far past the price an order at the market may fill, as the owner set it. */
  slippageBps: number | null,
  /** What each fill costs a new account, the exchange's part and ours. Null: it isn't read, and then the loss is the price's alone. */
  feeBps: string | null,
): Preview {
  if (draft.do !== 'open' || draft.kind !== 'market' || draft.size.in !== 'quote' || draft.when || draft.spread) return said;
  if (market?.kind !== 'perpetual' || !quote || slippageBps === null || said.size !== null) return said;
  const side = draft.side === 'long' ? 'buy' : 'sell',
    best = { symbol: market.symbol, bid: quote.bid ?? quote.mark, ask: quote.ask ?? quote.mark },
    likely = side === 'buy' ? best.ask : best.bid,
    worst = slippageLimit(side, best, String(slippageBps), market.tickSize);
  if (worst === null) return said;
  const sized = sizeFromValue({
    value: draft.size.amount,
    price: sizingPrice('market', side, worst, best.bid),
    lot: market.lotSize,
    minNotional: null,
  });
  if (!sized.ok) return said;
  const basis = { side, entry: likely, size: sized.size, entryFeeBps: feeBps, exitFeeBps: feeBps, stepAt: (near: string) => near } as const;
  const end = draft.stop === 'none' ? null : exitResultAt(draft.stop, basis),
    lost = dec(end?.money ?? null),
    // A stop on the winning side loses nothing, and says nothing here.
    at = lost !== null && lost < ZERO ? str(lost) : null;
  return {
    ...said,
    effect: 'opens',
    size: sized.size,
    value: valueOf(sized.size, likely),
    price: likely,
    ...(end?.afterFees
      ? { ifStop: at, exits: { stop: draft.stop === 'none' ? null : draft.stop, target: null } }
      : { bare: { stop: at, target: null } }),
  };
}
