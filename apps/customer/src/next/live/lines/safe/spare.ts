/**
 * What can still leave trading for safe money where `moveOffer` is null, because anything that leaves brings a forced close nearer.
 * Nobody offers it by itself. Only somebody who asks "Am I safe?" gets it with the answer, and the usual review shows what it does.
 */
import type { Dec } from '../../../plug.ts';
import { centsUp } from '../../../base/cents.ts';
import type { SafeMoneyStatus } from '../../../plug/safe-money.ts';
import { mmOf, singleMarketLiqPrice } from '../../risk/draft-impact.ts';
import { assessSafeStatus } from './engine.ts';
import { divFloor, formatDec, isInMainUsdcPool, minBig, mulCeil, SCALE } from './math.ts';
import { parseExactDec } from './target.ts';
import type { SafeAccountFacts } from './types.ts';

/** At a tenth the app calls a forced close near. So much more stays that the next price doesn't make it one. */
const ROOM_LEFT = (12n * SCALE) / 100n;
const HALVINGS = 12;
/** A part smaller than a twentieth of what is missing changes nothing about the answer: $10 of $8,251 isn't worth a fee and a signature. */
const PART_LEAST = 20n;

/** Whether each trade on the shared money is still that far from its forced close once `out` has left. What isn't read is a no. */
function keepsRoom(facts: SafeAccountFacts, out: bigint): boolean {
  if (facts.positions === null) return false;
  const trades = facts.positions.flatMap((p) => {
    if (p.marginMode === 'isolated') return [];
    const market = facts.markets.find((m) => m.symbol === p.symbol) ?? null;
    if (market && !isInMainUsdcPool(facts.accountMode, market)) return [];
    const [size, mark, tick] = [
      parseExactDec(p.size, true),
      parseExactDec(p.markPrice ?? market?.mark, true),
      parseExactDec(market?.tickSize, true),
    ];
    return [{ size, mark, tick, tiers: market?.tiers ?? null, long: p.side === 'long' }];
  });
  const equity = parseExactDec(facts.mainCrossPoolEquity, false);
  if (trades.length > 0 && equity === null) return false;
  let needs = 0n;
  for (const { size, mark, tick, tiers } of trades) {
    if (size === null || !mark || !tick || !tiers?.length) return false;
    needs += mmOf(tiers, mulCeil(size, mark));
  }
  return trades.every(({ size, mark, tick, tiers, long }) => {
    const at = singleMarketLiqPrice(tiers!, long ? size! : -size!, mark!, tick!, equity! - out, needs);
    if (at.is !== 'price') return at.is === 'none';
    const price = parseExactDec(at.price, true);
    return price !== null && divFloor((long ? mark! - price : price - mark!) * SCALE, mark!) >= ROOM_LEFT;
  });
}

/** Two figures are enough for a part of it, and then the amount stands still while the prices move. */
function rounded(amount: bigint): bigint {
  let step = SCALE / 100n;
  while (amount / step >= 100n) step *= 10n;
  return (amount / step) * step;
}

/** `holds`: whether "Can I walk away?" still says "You can go" once that much has left. */
export function spareOffer(facts: SafeAccountFacts, holds: (out: Dec) => boolean): SafeMoneyStatus['moveOffer'] {
  const way = facts.withdrawWay;
  if (!way || way.off || facts.mode === 'watching' || facts.tradingStays) return null;
  if (facts.accountMode !== 'standard' && facts.accountMode !== 'unified') return null;
  const { shortfall, inTransitToSafe, moveOffer } = assessSafeStatus(facts);
  const [short, coming, fee, least, free] = [
    parseExactDec(shortfall, true),
    parseExactDec(inTransitToSafe, true),
    parseExactDec(way.fee, true),
    way.least === null ? 0n : parseExactDec(way.least, true),
    parseExactDec(facts.tradingWithdrawable, true),
  ];
  const most = way.most === null ? free : parseExactDec(way.most, true);
  if (moveOffer || short === null || coming === null || fee === null || least === null || free === null || most === null) return null;
  const missing = short - coming;
  if (missing <= 0n) return null;

  const stays = (out: bigint): boolean => keepsRoom(facts, out) && holds(formatDec(out));
  const wanted = centsUp(missing + fee);
  const leaves = minBig(free, most);
  let out = wanted;
  if (wanted > leaves || !stays(wanted)) {
    let [low, high] = [0n, minBig(wanted, leaves)];
    for (let i = 0; i < HALVINGS && low < high; i += 1) {
      const middle = i === 0 ? high : (low + high) / 2n;
      if (stays(middle)) low = middle;
      else high = middle;
    }
    out = rounded(low);
  }
  const arrives = out - fee;
  if (arrives <= 0n || out < least || arrives * PART_LEAST < missing) return null;
  return {
    amount: formatDec(out),
    fee: formatDec(fee),
    arrives: formatDec(arrives),
    draft: { do: 'move', asset: 'USDC', amount: formatDec(out), from: 'trading', to: way.to },
    coversAll: arrives >= missing,
  };
}
