/**
 * What is open after a press that cancelled orders, from the exchange and never from what was meant: an order can fill in the moment before its cancel arrives,
 * and then a trade is open that nobody chose.
 */
import type { VenueOrder, VenuePosition } from '../../../features/trade/plain';
import type { MarketId, Outcome } from '../../plug';
import { dec, ZERO } from './amounts';
import { stillOpen } from './plan';
import { stopNoun } from '../../base/stop-words';
import { coinOf, shown } from './words';

/** How large each trade was when it was reviewed, below zero a short. Nothing: none was open. */
export type Stood = ReadonlyMap<MarketId, bigint>;
/** What a cancel is told that came too late. */
export const FILLED = 'That order already filled.';
type Part = NonNullable<Extract<Outcome, { result: 'accepted' }>['parts']>[number];

const signed = ({ side, size }: Pick<VenuePosition, 'side' | 'size'>): bigint => (side === 'long' ? 1n : -1n) * (dec(size) ?? ZERO);
export const stoodIn = (positions: readonly VenuePosition[]): Stood => new Map(positions.map((one) => [one.symbol, signed(one)]));

/** Null: it couldn't be read, and then nobody may say that nothing opened. `meant`: what should be open now in each market of this press. */
export function opened(
  positions: readonly VenuePosition[] | null,
  orders: readonly VenueOrder[] | null,
  meant: Stood,
): readonly Part[] | null {
  if (positions === null) return null;
  return [...meant].flatMap(([market, was]): Part[] => {
    const now = positions.find((one) => one.symbol === market);
    if (!now || signed(now) === was || signed(now) === ZERO) return [];
    const guard = stopNoun(now.side);
    const bare = orders === null ? null : stillOpen(now, orders);
    // It was open before, and all of it is covered: its own answer and what is read afterwards say how large it is now.
    if (orders !== null && bare === null && was !== ZERO && signed(now) > ZERO === was > ZERO) return [];
    const cover =
      bare === null
        ? orders === null
          ? `Whether it has a ${guard} can't be read right now.`
          : `Its ${guard} covers all of it.`
        : dec(bare) === dec(now.size)
          ? `It has no ${guard}.`
          : `${shown(bare)} of it has no ${guard}.`;
    return [
      {
        market,
        state: 'refused',
        words: `An order filled before it was cancelled: your ${coinOf(market)} ${now.side} of ${shown(now.size)} is open. ${cover}`,
      },
    ];
  });
}

export const unseen = (market: MarketId): Part => ({
  market,
  state: 'refused',
  words: "Your positions can't be read back right now. An order may have filled before it was cancelled. Check your positions.",
});

/** The answer with what was read back in it. What is open now takes the place of "closed" for its market. */
export function withReadBack(answer: Outcome, found: readonly Part[]): Outcome {
  if (found.length === 0 || answer.result === 'unanswered') return answer;
  const says = found.map((one) => one.words).join(' ');
  if (answer.result === 'refused') return { ...answer, words: `${answer.words} ${says}` };
  const { earned: _, ...rest } = answer;
  const markets = new Set(found.map((one) => one.market));
  // That it had filled is the reason of what is open now, and no second thing to check.
  const kept = (answer.parts ?? []).filter((one) => !(markets.has(one.market) && (one.state === 'done' || one.words.endsWith(FILLED))));
  return { ...rest, parts: [...found, ...kept] };
}
