/** The account as if a new trade had gone through, from the figures its own review shows. Null: they aren't all known. */
import { add, dec, ratio, str, sub, times, ZERO } from '../../../data/decimal';
import type { HurtAccount } from '../../../features/trade/risk/hurt';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { inDollars } from '../../base/aside';
import type { Account, Draft, MarketId, Preview, Short } from '../../plug';
import { projectCrossAfter } from './impact-adapter';

/**
 * The whole account once this is through, in dollars. Where the market has money of its own behind it, the review counts that alone, in the dollar coin of its
 * list: what it does there comes on top of the rest at the rate that money was counted with. Null: one of them isn't known.
 */
export function sumsOnce(
  { before, after }: Pick<Preview, 'before' | 'after'>,
  market: MarketId,
  own: Pick<Account, 'together'> | null,
): Short {
  if (!after.apart) return after;
  const [all, was, is] = [dec(own?.together?.equity), dec(before.equity), dec(after.equity)];
  const change = was === null || is === null ? null : dec(inDollars({ market }, str(sub(is, was)), own));
  return { ...after, equity: all === null || change === null ? null : str(add(all, change)), free: null };
}

type Open = Extract<Draft, { do: 'open' }>;
type Setting = Pick<VenuePosition, 'leverageBps' | 'marginMode'>;

/** The same account once the price of one market stands there, for an order in it that waits. */
export const atPrice = (account: HurtAccount, market: string, price: string): HurtAccount => ({
  ...account,
  markets: account.markets?.map((one) => (one.symbol === market ? { ...one, mark: { known: true, value: price } } : one)) ?? null,
});

export function supposed(account: HurtAccount, draft: Open, then: Preview, setting: Setting | null): HurtAccount | null {
  const [size, price] = [dec(then.size), dec(then.price)];
  const held = account.positions.find((one) => one.symbol === draft.market);
  const listed = account.markets?.find((one) => one.symbol === draft.market);
  const mine = held ?? setting;
  const markPrice = held?.markPrice ?? (listed?.mark.known ? listed.mark.value : null);
  const mark = dec(markPrice);
  if (
    then.problems.some((one) => one.weight === 'stops') ||
    size === null ||
    price === null ||
    mark === null ||
    markPrice === null ||
    !mine
  )
    return null;
  // Against what is held it makes that one smaller, and those figures are its own review's.
  if (held && held.side !== draft.side) return null;
  const [before, entry] = [dec(held?.size) ?? ZERO, dec(held?.entryPrice) ?? ZERO];
  const total = add(before, size);
  const cost = add(times(before, entry), times(size, price));
  const moved = sub(times(total, mark), cost);
  const { after } = then.liquidation;
  const position: VenuePosition = {
    symbol: draft.market,
    side: draft.side,
    size: str(total),
    entryPrice: str(ratio(cost, total) ?? price),
    markPrice,
    unrealisedPnl: str(draft.side === 'long' ? moved : -moved),
    marginMode: mine.marginMode,
    margin: str(add(dec(held?.margin) ?? ZERO, dec(then.margin) ?? ZERO)),
    leverageBps: mine.leverageBps,
    liquidationPrice:
      after !== null ? { known: true, value: after } : then.noLiquidationAfter ? { known: false, none: true } : { known: false },
  };
  // The stop of the position that goes along is a stop of this order, like one that it brings itself.
  const stop = draft.stop === 'none' ? (then.cover?.taken ? then.cover.stop : null) : draft.stop;
  const exit = (price: string, role: 'stop_loss' | 'take_profit'): VenueOrder => ({
    venueOrderId: null,
    venueClientOrderId: null,
    symbol: draft.market,
    side: draft.side === 'long' ? 'sell' : 'buy',
    type: 'market',
    timeInForce: 'GTC',
    price,
    amount: str(size),
    filled: '0',
    remaining: str(size),
    averagePrice: null,
    status: 'open',
    locked: '0',
    lockedAsset: '',
    reduceOnly: true,
    trigger: { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
  });
  const projected = projectCrossAfter(account, draft, then, mine);
  return {
    ...account,
    positions: [
      position,
      // Recompute exact post-draft liquidation prices for other shared-margin trades (both cross and isolated drafts draw from shared USDC).
      ...account.positions
        .filter((one) => one !== held)
        .map((one): VenuePosition =>
          one.marginMode === 'cross' ? { ...one, liquidationPrice: projected.liqsBySymbol.get(one.symbol) ?? { known: false } } : one,
        ),
    ],
    orders: [
      ...(account.orders ?? []),
      ...(stop === null ? [] : [exit(stop, 'stop_loss')]),
      ...(draft.target === 'none' ? [] : [exit(draft.target, 'take_profit')]),
    ],
    crossAvailable: projected.crossAvailable,
  };
}
