/**
 * What may leave trading, for every screen that says it. The exchange lets go whatever the open trades don't need at this moment. That can be more than
 * they can spare on the way to their stop losses, so the Trading card said one amount and "From Trading" under "You can spend" a smaller one (#22837). The
 * smaller one is worked out in `@intafaced/spendable` (`leaves`), and here the card, the sum of all places and the forms take it over. Nobody is held
 * back by it: a form still takes more, up to what the exchange lets go (`Way.most`), and says then what it does to the trades.
 */
import { compare, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec, Known, Live } from '../../plug';
import type { Money, Place, Stuck, Way } from '../../plug/money';
import type { FromTrading } from '../../plug/spend';
import { derive } from '../store';
import { HELD_BACK } from './have';

const exact = (of: Dec | null): Scaled => dec(of) ?? ZERO;
/** What the exchange holds back for them, and what they need beyond that. */
const KEPT = 'Held back for positions and orders';
/** Less than the smallest transfer, or than its fee. */
const SMALL = 'Under the minimum transfer';

/** Undefined: it is being worked out. Null: whoever looks has no account of their own here, or nobody can tell. */
function mostOf(from: Known<FromTrading | null>): Dec | null | undefined {
  // While the way out is closed the line says that and no amount of what the trades can spare.
  if ('value' in from) return from.value && from.value.held !== 'shut' ? from.value.most : null;
  return from.is === 'loading' ? undefined : null;
}
const isSmall = (from: Known<FromTrading | null>): boolean => 'value' in from && from.value?.held === 'small';
const isOwn = (from: Known<FromTrading | null>): boolean => !('value' in from) || from.value !== null;

/** The same places. What trading keeps beyond the exchange's own limit stands with what is held there, so the parts still come to the sum above them. */
export function sparedIn(places: readonly Place[], from: Known<FromTrading | null>): readonly Place[] {
  const most = mostOf(from);
  if (!isOwn(from)) return places;
  return places.map((place): Place => {
    const leaves = exact(place.mayLeave);
    if (place.where !== 'trading' || place.read === 'unknown' || leaves <= ZERO) return place;
    const isHeld = place.stuck.some(({ why }) => why === 'positions' || why === 'orders');
    // Without a trade and an order nothing can need more than the exchange says.
    if (most === undefined) return isHeld ? { ...place, limit: 'checking' } : place;
    if (most === null) return { ...place, limit: 'exchange' };
    const may = compare(exact(most), leaves) < 0 ? exact(most) : leaves;
    const more = sub(leaves, may);
    if (isSmall(from))
      return { ...place, mayLeave: str(may), stuck: [...place.stuck, { why: 'other', words: SMALL, amount: str(more), until: null }] };
    const its = place.stuck.find(({ words }) => words === HELD_BACK);
    // One line for both, by one name: in the practice exchange the two limits cross every few seconds, and a line that came and went would tell nothing.
    const kept: Stuck = { why: 'other', words: KEPT, amount: str(sumOf([more, exact(its?.amount ?? null)])), until: null };
    if (more === ZERO && !(its && isHeld)) return place;
    return { ...place, mayLeave: str(may), stuck: [...place.stuck.filter((one) => one !== its), kept] };
  });
}

/** `Money`'s own answers, asked of the places above. `from`: `plug.spend.trading`. */
export function spared(money: Pick<Money, 'places' | 'mayLeave' | 'ways'>, from: Live<FromTrading | null>) {
  const places = derive((get): Known<readonly Place[]> => {
    const now = get(money.places);
    return 'value' in now ? { ...now, value: sparedIn(now.value, get(from)) } : now;
  });
  const mayLeave = derive((get): Known<Dec> => {
    const [all, was, now] = [get(money.mayLeave), get(money.places), get(places)];
    if (!('value' in all) || !('value' in was) || !('value' in now)) return all;
    if (now.value.some(({ limit, aside }) => limit === 'checking' && !aside)) return { is: 'loading' };
    const of = (rows: readonly Place[]) => sumOf(rows.filter(({ aside }) => !aside).map((one) => exact(one.mayLeave)));
    return { ...all, value: str(sub(exact(all.value), sub(of(was.value), of(now.value)))) };
  });
  const ways = derive((get): Known<readonly Way[]> => {
    const [now, its] = [get(money.ways), get(from)];
    const most = mostOf(its);
    // Under the minimum a form already says so itself.
    if (!('value' in now) || most == null || isSmall(its)) return now;
    return {
      ...now,
      value: now.value.map((way) =>
        way.from === 'trading' && way.most !== null && compare(exact(most), exact(way.most)) < 0 ? { ...way, spares: most } : way,
      ),
    };
  });
  return { places, mayLeave, ways };
}
