/**
 * Several targets on one trade, or one for a part of it. The exchange holds each as an order of its own, so nothing of ours has to run for them. Shares are of
 * the size that is known by then, in whole steps of the market. What rounding leaves over goes to the last one, and only where together they close all of it.
 */
import { canonical, MOST_TARGETS, type ExitLeg, type VenueOrder } from '../../../features/trade/plain';
import type { Aim, Dec, Side } from '../../plug';
import { add, compare, dec, SCALE, str, sub, sumOf, times, ZERO, type Scaled } from './amounts';
import { shown } from './words';

/** A target as it was written, under the number the person gave it. */
export interface Aimed extends Aim {
  /** "target 2", or "the target" where there is one. */
  readonly name: string;
}

/** The nearest first. A price that is no price yet keeps its place at the end. */
export function aimsOf({ target, targets, side }: { target: Dec | 'none'; targets?: readonly Aim[]; side: Side }): readonly Aimed[] {
  const all = targets?.length ? targets : target === 'none' ? [] : [{ at: target, share: '1' }];
  const at = (one: Aim) => dec(one.at) ?? ZERO;
  return all
    .map((one, i) => ({ ...one, name: all.length > 1 ? `target ${i + 1}` : 'the target' }))
    .sort((a, b) => (side === 'long' ? compare(at(a), at(b)) : compare(at(b), at(a))));
}
/** Whether they need an exchange that takes a target for a part. */
export const inParts = (aims: readonly Aim[]): boolean =>
  aims.length > 1 || aims.some((one) => compare(dec(one.share) ?? ZERO, SCALE) !== 0);

interface Wrong {
  readonly code: string;
  readonly words: string;
}
/** What is wrong with their shares, before any size is known. Their prices are judged like that of a single one. */
export function sharesWrong(aims: readonly Aimed[], offered: boolean): Wrong | null {
  if (!inParts(aims)) return null;
  if (!offered) return { code: 'next.several_not_offered', words: 'The exchange takes one target here, for all of the trade.' };
  if (aims.length > MOST_TARGETS) return { code: 'next.targets_too_many', words: `Set up to ${MOST_TARGETS} targets.` };
  const none = aims.find((one) => (dec(one.share) ?? ZERO) <= ZERO);
  if (none) return { code: 'next.target_share', words: `Say how much of the trade ${none.name} closes.` };
  // A share worked out from a size may be rounded up by one at the last digit.
  if (sumOf(aims.map((one) => dec(one.share)!)) > SCALE + BigInt(aims.length))
    return { code: 'next.targets_too_much', words: 'Together your targets close more than the whole trade. Make one of them smaller.' };
  const twice = aims.find((one, i) => i > 0 && compare(dec(one.at) ?? ZERO, dec(aims[i - 1]!.at) ?? ZERO) === 0 && dec(one.at));
  return twice ? { code: 'next.targets_same', words: 'Two of your targets are at the same price. Move one, or take it off.' } : null;
}

/** What each of them closes of this size. */
export function partsOf(aims: readonly Aim[], size: string, lot: string): readonly string[] {
  const [all, step] = [dec(size) ?? ZERO, dec(lot) ?? ZERO];
  if (step <= ZERO) return aims.map(() => '0');
  const shares = aims.map((one) => dec(one.share) ?? ZERO);
  const whole = sumOf(shares) >= SCALE;
  let left = all;
  return shares.map((share, i) => {
    const asked = (times(all, share) / step) * step;
    const part = whole && i === shares.length - 1 ? left : compare(asked, left) < 0 ? asked : left;
    left = sub(left, part);
    return canonical(str(part));
  });
}

/** The share that comes out as exactly this size again. */
export const shareOf = (size: string, all: string): Dec => {
  const [part, of] = [dec(size) ?? ZERO, dec(all) ?? ZERO];
  return of <= ZERO ? '0' : str((part * SCALE + of - 1n) / of);
};

/** The targets for a part that stand on a trade, and how much of it each closes. Null: there is none, or one of them is for all of it. */
export function standingShares(size: string, orders: readonly VenueOrder[], side: Side): readonly Aimed[] | null {
  const all = dec(size) ?? ZERO;
  if (orders.length === 0 || orders.some((one) => (dec(one.remaining) ?? ZERO) <= ZERO || (dec(one.remaining) ?? ZERO) >= all)) return null;
  return aimsOf({ target: 'none', targets: orders.map((one) => ({ at: one.trigger!.price, share: shareOf(one.remaining, size) })), side });
}

/** Whether they close all of it together. */
export const allOf = (parts: readonly string[], size: string): boolean =>
  parts.reduce<Scaled>((sum, one) => add(sum, dec(one) ?? ZERO), ZERO) >= (dec(size) ?? ZERO);

/** One whose order would be smaller than the exchange takes, when its price comes. */
export function tooSmallFor(
  aims: readonly Aimed[],
  parts: readonly string[],
  { least, coin }: { least: string | null; coin: string },
): Wrong | null {
  if (!inParts(aims)) return null;
  const at = aims.findIndex((one, i) => {
    const part = dec(parts[i]) ?? ZERO;
    return part <= ZERO || (least !== null && compare(times(part, dec(one.at) ?? ZERO), dec(least) ?? ZERO) < 0);
  });
  if (at < 0) return null;
  const { name } = aims[at]!;
  const closes = `${name[0]!.toUpperCase()}${name.slice(1)} would close ${shown(parts[at]!)} ${coin}`;
  return {
    code: 'next.target_too_small',
    words: `${closes}, less than the smallest order the exchange takes. Give it more, use fewer targets, or make the trade bigger.`,
  };
}

/** One entry of several that make up an order, with the exits that are its own. */
export interface EntryPart {
  readonly size: string;
  readonly target: Dec | null;
  readonly exits: readonly ExitLeg[];
}
/**
 * Where the exchange takes one target with an entry, for all of it (`targetsByPart`), an order with several leaves as one entry for each. Each has the stop
 * for its own size, so nothing of ours has to run: when a target fills, only its own stop goes with it. What has no target is an entry with the stop alone.
 */
export function entriesOf(exits: readonly ExitLeg[], size: string): readonly EntryPart[] {
  const stop = exits.filter(([kind]) => kind === 'stop_loss');
  const aims = exits.filter(([kind]) => kind === 'take_profit');
  const sized = aims.map(([kind, at, , part]): EntryPart => ({ size: part ?? size, target: at, exits: [...stop, [kind, at]] }));
  const rest = sub(dec(size) ?? ZERO, sumOf(sized.map((one) => dec(one.size) ?? ZERO)));
  return rest > ZERO ? [...sized, { size: canonical(str(rest)), target: null, exits: stop }] : sized;
}
/** One of them that is smaller than the smallest order, at the price it enters for. */
export function entryTooSmall(entries: readonly EntryPart[], price: string, least: string | null, coin: string): Wrong | null {
  const small = entries.find((one) => least !== null && compare(times(dec(one.size) ?? ZERO, dec(price) ?? ZERO), dec(least) ?? ZERO) < 0);
  if (!small) return null;
  const whose = small.target === null ? 'without a target' : `for the target at ${shown(small.target)}`;
  return {
    code: 'next.target_too_small',
    words: `Each target here is an order of its own, and the ${shown(small.size)} ${coin} ${whose} is less than the smallest one. Give it more, use fewer targets, or make the trade bigger.`,
  };
}

/** What a review says of the targets that go out with an order. */
export function targetWords(exits: readonly ExitLeg[], size: string, coin: string): string[] {
  const all = exits.filter(([kind]) => kind === 'take_profit').map(([, at, , part]) => ({ at, part: part ?? size }));
  const [one] = all;
  if (!one) return [];
  const parts = all.map(({ part }) => part);
  if (all.length === 1 && allOf(parts, size)) return [`Take profit at ${shown(one.at)}.`];
  const each = all.map(({ at, part }) => `${shown(part)} ${coin} at ${shown(at)}`);
  const said = each.length > 1 ? `${each.slice(0, -1).join(', ')} and ${each.at(-1)!}` : each[0]!;
  const rest = sub(dec(size) ?? ZERO, sumOf(parts.map((part) => dec(part) ?? ZERO)));
  return [
    `${all.length > 1 ? 'Take profits' : 'Take profit'}: ${said}.`,
    ...(rest > ZERO ? [`The other ${shown(canonical(str(rest)))} ${coin} has no target.`] : []),
  ];
}
