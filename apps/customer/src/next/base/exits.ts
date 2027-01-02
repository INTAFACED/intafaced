/**
 * What a stop or a target makes, in one answer for every screen, from the form to the receipt. Of an open trade it is what still comes from the price of
 * now to there: that is what somebody can still lose or win, and it stays the same figure when a part closes. What the trade made before is another
 * figure, and `sinceAt` says it under its own name. A trade that isn't open yet begins now, so there both are one.
 */
import type { Dec, Draft, Exit, Preview, Reviewed } from '../plug.ts';
import { sub } from './dec.ts';
import { atRate } from './aside.ts';
import { centsOf, noBetter } from './cents.ts';
import { OVER_TIME } from './spread.ts';
import { stopCap, stopNoun, type ExitSide } from './stop-words.ts';

/** Keep the full terms in text-only reviews. Replace only the exact paragraph already shown in the price rows. */
export function reviewLine({ words, preview }: Pick<Reviewed, 'words' | 'preview'>): string {
  // A reversal inherits the opening order's preview, but its review has different rows.
  if (preview.effect === 'turns') return words;
  const summary = preview.riskSummary;
  const line = summary?.full ? words.replace(summary.full, () => summary.brief) : words;
  // What may still trade stands below as a warning, and isn't said twice.
  const below = preview.problems.filter((one) => 'code' in one && one.code === OVER_TIME);
  return below.reduce((text, one) => text.replace(` ${one.words}`, ''), line);
}

export function orderSummary({ words, preview }: Pick<Reviewed, 'words' | 'preview'>) {
  const summary = preview.orderSummary;
  return summary && words === summary.terms ? summary : null;
}
export function marketReview({ words, preview }: Pick<Reviewed, 'words' | 'preview'>) {
  const market = preview.riskSummary?.market;
  return market && words === market.terms ? market : null;
}
export const STOP_WARNING = 'Estimates include fees. A stop can fill at a worse price or fail to fill.';

/**
 * What each part makes, in the cents it is written in, so that together they are the figure for all of them as `noBetter` writes it: every screen shows the
 * parts and the sum from here. Where one of them isn't known there is no sum either, and each keeps its own.
 */
export function partsInCents<T extends { readonly makes: Dec | null }>(parts: readonly T[]): readonly T[] {
  const made = parts.flatMap(({ makes }) => (makes === null ? [] : [makes]));
  if (!parts.length || made.length !== parts.length) return parts;
  const cents = centsOf(made, noBetter);
  return parts.map((one, i) => ({ ...one, makes: cents[i]! }));
}
export const atExit = (e: Exit | null | undefined): Dec | null => e?.ahead ?? e?.rest ?? e?.result ?? null;
/** The same exit counted from the entry, as the review of a new trade counts it: it stands still while the price moves. Null: not known, or a part stays open. */
export const atExitFromEntry = (e: Exit | null | undefined): Dec | null => e?.rest ?? e?.result ?? null;
export const atStop = (v: Preview | null | undefined): Dec | null => v?.aheadIfStop ?? entryAt(v, 'stop');
export const atTarget = (v: Preview | null | undefined): Dec | null => v?.aheadIfTarget ?? entryAt(v, 'target');
/** The same where it counts from the price of now. Null: the trade isn't open yet, or nobody knows. A screen always says "from now" beside it. */
export const aheadAt = (v: Preview | null | undefined, what: 'stop' | 'target'): Dec | null =>
  (what === 'stop' ? v?.aheadIfStop : v?.aheadIfTarget) ?? null;
/** The open part's entry costs belong in this display, never in a projection measured from now. */
function entryAt(v: Preview | null | undefined, what: 'stop' | 'target'): Dec | null {
  if (!v) return null;
  const rest = what === 'stop' ? v.restIfStop : v.restIfTarget;
  if (rest === undefined) return (what === 'stop' ? v.ifStop : v.ifTarget) ?? null;
  return rest === null || v.carriedByRest == null ? null : sub(rest, v.carriedByRest);
}
/** The same trade there, counted from where it began, for the line under `aheadAt`: once a part was closed, what is left of it. Null: there is nothing new to say, or nobody can read how it began. */
export const sinceAt = (v: Preview | null | undefined, what: 'stop' | 'target'): Dec | null =>
  aheadAt(v, what) === null ? null : entryAt(v, what);

/** An amount of the open trade in the same dollars as a review's: a review of a list that counts in another coin was brought to dollars, at the rate it names. Null: not known. */
export const besideReview = ({ rate }: Pick<Preview, 'rate'>, amount: Dec | null | undefined): Dec | null =>
  amount == null ? null : rate === undefined ? amount : atRate(amount, rate);

/**
 * What the whole position makes at its stop from the price of now, once this is through: for the lists that say "from now" over every trade. An order that
 * adds knows only what the trade makes from its entry; what `held` made until now goes off that. Null: nobody can say.
 */
export function wholeAhead(v: Preview | null | undefined, held: Exit | null | undefined): Dec | null {
  const ahead = aheadAt(v, 'stop');
  if (ahead !== null || v?.effect !== 'adds') return ahead ?? atStop(v);
  const [then, was] = v.restIfStop != null && held?.rest !== undefined ? [v.restIfStop, held.rest] : [v.ifStop, held?.result];
  const [began, now] = [besideReview(v, was), besideReview(v, held?.ahead)];
  return then != null && began !== null && now !== null ? sub(then, sub(began, now)) : null;
}

/** The stop and the target a review speaks of: what stands once it is through, or what an order brings that still waits for its price. Null: neither. */
export const exitsOf = (v: Preview | null | undefined): { stop: Dec | null; target: Dec | null } | null =>
  v?.exits ?? (v?.effect === 'opens' ? v.ownAt : null) ?? null;

/** A trade that begins with this, also the new one of a reversal: its figures count from the price it gets in at. */
const opensNew = (v: Preview | null | undefined): boolean => v?.effect === 'opens' || v?.effect === 'turns';
/** The worst price they count with. A reversal's own `worst` may be that of the order that closes. */
const worstIn = (v: Preview | null | undefined): Dec | null => v?.worstEntry ?? v?.worst ?? null;

/**
 * What an order loses at its stop. One that adds to a trade speaks for itself first, because "risk $50" is about what is new: what the whole trade
 * makes at its stops is `whole`, and stands beside it under its own name.
 * `at`: the price all of this is said for, the order's own where it speaks for the order. Never put another price beside these figures.
 * `near`: a market order is counted with the worst price it may get in at. This is the same at the price that is shown, or null where that says
 * nothing new. `reach`: how far past its price the stop may still fill, and what that makes. Nothing here is the most that can be lost.
 */
export function stopOf(v: Preview | null | undefined): {
  at: Dec | null;
  makes: Dec | null;
  near: Dec | null;
  reach: Preview['stopReach'] | null;
  whole: Dec | null;
} {
  const own = v?.effect === 'adds' ? (v.ownIfStop ?? null) : null,
    makes = own ?? atStop(v),
    at = (opensNew(v) || own !== null) && makes !== null ? (v?.filled?.ifStop ?? null) : null;
  return {
    at: (own === null ? exitsOf(v)?.stop : v?.ownAt?.stop) ?? null,
    makes,
    near: at !== null && noBetter(makes!) !== noBetter(at) ? at : null,
    reach: v?.stopReach ?? null,
    whole: own === null ? null : atStop(v),
  };
}
/**
 * The one loss a screen leads with: everything lost if it gets in at the price that is shown and the stop fills at its own price, both fees included. Once it
 * is open its row, its levels and the receipt say the same. What a worse entry or a worse stop would cost stands beside it, by the price it counts.
 * Only where somebody typed what they want to risk it is that amount first, counted from the worst entry, because the size was made from it.
 */
export function reviewStop(draft: Draft | null | undefined, v: Preview | null | undefined, itemized = false) {
  const { near, ...stop } = stopOf(v);
  const market = (draft?.do === 'open' && draft.kind === 'market') || draft?.do === 'flip';
  const byRisk = draft?.do === 'open' && market && draft.size.in === 'risk';
  const entry = worstIn(v);
  if (near && entry && ((itemized && v?.riskSummary?.market) || (market && !byRisk)))
    return { ...stop, makes: near, other: { price: entry, makes: stop.makes, label: (price: string) => `Loss at worst entry ${price}` } };
  return { ...stop, other: near ? { price: v?.price, makes: near, label: STOP_SAYS.opened } : null };
}

/**
 * What it makes at the target, and at which: the order alone where it adds to a trade and names one. `held`: the trade has a target that covers only the
 * part held before, so this order has nothing to say about it. A review then leaves it out; "none" would be wrong.
 * `limit`: a market order is counted with the worst price it may get in at, and from there a near target reads as a loss that nobody expects. So `makes`
 * is counted from the price that is shown, and this is the same from the worst one, or null where that says nothing new.
 */
export function targetOf(v: Preview | null | undefined): {
  at: Dec | null;
  makes: Dec | null;
  held: boolean;
  limit: { price: Dec; makes: Dec } | null;
} {
  const adds = v?.effect === 'adds',
    own = adds ? (v.ownIfTarget ?? null) : null,
    worst = own ?? atTarget(v),
    entry = worstIn(v),
    near = (opensNew(v) || own !== null) && worst !== null ? (v?.filled?.ifTarget ?? null) : null,
    at = (own !== null || (adds && worst === null) ? v?.ownAt?.target : exitsOf(v)?.target) ?? null;
  return {
    at,
    makes: near ?? worst,
    held: at === null && !!v?.exits?.target,
    limit: near !== null && entry && noBetter(near) !== noBetter(worst!) ? { price: entry, makes: worst! } : null,
  };
}
/** The loss at the stop for a list that has room for one figure: of the whole trade, also where the order adds to one. `filled` is of the new order alone. */
export const lossAtStop = (v: Preview | null | undefined): Dec | null =>
  (v?.ifStop != null && v.effect === 'opens' ? v.filled?.ifStop : null) ?? v?.ifStop ?? null;
/** The loss at the stop for a form, which speaks of the whole trade: for a new one the same figure as its review leads with. */
export const losesAt = (draft: Draft | null | undefined, v: Preview | null | undefined): Dec | null =>
  v?.effect === 'opens' ? reviewStop(draft, v).makes : atStop(v);
/** The figure at the target for a form, which speaks of the whole trade: also where the order adds to one. */
export const winsAt = (v: Preview | null | undefined): Dec | null => (v?.effect === 'opens' ? targetOf(v).makes : atTarget(v));

/** What stands beside each of these figures, the same on every screen. The prices come written the way that screen writes them. */
export const STOP_SAYS = {
  at: (stop: string, side?: ExitSide | null): string => `${side ? stopCap(side) : 'Stop loss'} at ${stop}, estimated`,
  ahead: (what: 'stop' | 'target', price: string, side?: ExitSide | null): string =>
    `${what === 'stop' ? (side ? stopCap(side) : 'Stop loss') : 'Take profit'} at ${price}, estimated from now`,
  since: 'From your entry',
  limit: (price: string): string => `At the entry limit of ${price}`,
  opened: (price: string): string => `Loss at the stop loss if filled at ${price}`,
  reach: ({ forced, whole }: NonNullable<Preview['stopReach']>, price: string, side?: ExitSide | null): string =>
    forced
      ? `At worst, ${whole ? 'the whole trade ' : ''}closed by the exchange near ${price}`
      : `If the ${side ? stopNoun(side) : 'stop loss'} only fills at ${price}`,
  /** The same in one small line under the stop's own figure. `makes` null: nobody can count it, so only what happens is said. */
  beside: (reach: NonNullable<Preview['stopReach']>, makes: string | null, price: string, side?: ExitSide | null): string => {
    if (makes === null) return STOP_SAYS.reach(reach, price, side);
    if (!reach.forced) return `${makes} if it only fills at ${price}`;
    return `${makes} at worst, ${reach.whole ? 'the whole trade ' : ''}closed by the exchange near ${price}`;
  },
} as const;
type End = 'stop' | 'target';
const NAME = { stop: 'Stop', target: 'Take profit' } as const;
/** The name of one that isn't at the exchange yet, so that nobody takes it for one that protects already. `moves`: another one stands there until then. */
export const notSet = (what: End, moves = false, side?: ExitSide | null): string => {
  if (what === 'stop' && side) return `${moves ? `New ${stopNoun(side)}` : stopCap(side)}, not set yet`;
  return `${moves ? `New ${what === 'target' ? 'take profit' : 'stop'}` : NAME[what]}, not set yet`;
};
/** Over the field for its price. `mark`: the exchange fires it by the mark price, not by the last trade. For a coin our own service watches the price. */
export const endLabel = (what: End, long: boolean, mark: boolean): string => {
  const it = mark ? 'the mark price' : 'it';
  if (what === 'stop') return long ? `Sell if ${it} falls to` : `Buy back if ${it} rises to`;
  return `${long ? 'Sell' : 'Buy back'} when ${it} reaches`;
};
/** The words on its line in the chart. `makes`: what it makes there, as that screen writes it. */
export const onLine = (what: End, yet: { moves: boolean } | null, makes: string | null, now: boolean, side?: ExitSide | null): string =>
  `${yet ? notSet(what, yet.moves, side) : what === 'stop' && side ? stopCap(side) : NAME[what]}${makes ? `${yet ? ':' : ''} ${makes}${now ? ' from now' : ''}` : ''}`;
/** Where the exchange closes the trade by force, now and once this is through. Null: nobody can tell, and then nothing is said. */
export const endsAt = (v: Preview | null | undefined, say: (at: Dec) => string): string | null => {
  if (!v) return null;
  const { before, after } = v.liquidation;
  if (v.noLiquidationAfter) return 'None at this size';
  if (after === null) return null;
  return before === null || before === after ? say(after) : `${say(before)} → ${say(after)}`;
};
export const AHEAD_FOOT = 'Estimated from now, including the exit fee.';
