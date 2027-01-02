/**
 * What stays when somebody cancels the rest of an order that filled in part. The exchange drops the stop and the target that wait for an
 * entry together with it, also for the part that filled. Where INTAFACED may set stops, our engine covers each part that fills, also
 * after the cancel. So the cancel looks at what the exchange holds afterwards, waits for our engine where the job is its own, and sets
 * only what nobody else will: a second stop for the same coins would close a part that was left without one on purpose.
 */
import type { ExitLeg, VenueOrder, VenuePosition } from '../../../features/trade/plain';
import { add, compare, dec, str, sub, ZERO, type Scaled } from './amounts';
import { positionIn, type Facts } from './facts';
import { exitsOf, kindOf, type OwedExit } from './guards';
import type { Step } from './plan';
import { endBefore, exitsOn, pastEnd, standing } from './rules';
import { aimsOf, partsOf, shareOf } from './targets';
import { trailOf } from './trail';
import { coinOf, shown } from './words';
import { trailShown } from '../../base/trail-same';
import type { Trail } from '../../plug';

export type KeepStep = Extract<Step, { do: 'keep' }>;
type Role = ExitLeg[0];
const ROLES = ['stop_loss', 'take_profit'] as const;
const least = (...all: readonly Scaled[]): Scaled => all.reduce((a, b) => (compare(b, a) < 0 ? b : a));
const nameOf = (role: Role) => (role === 'stop_loss' ? 'stop' : 'target');
const filledOf = (order: Pick<VenueOrder, 'filled'>) => dec(order.filled) ?? ZERO;

interface Entry {
  readonly side: VenueOrder['side'];
  readonly filled: Scaled;
}
/** How much of what this order filled is still open. */
function openOf({ side, filled }: Entry, position: VenuePosition | null): Scaled {
  if (!position || (position.side === 'long') !== (side === 'buy')) return ZERO;
  return least(filled, dec(position.size) ?? ZERO);
}

/** Our engine's own line about this exit. It names no order, so two orders with the same stop price share theirs. */
const owedAt = (f: Facts, role: Role, at: string): OwedExit[] =>
  (f.owed ?? []).filter(
    (one) => one.symbol === f.market.symbol && one.kind === role && compare(dec(one.triggerPrice) ?? ZERO, dec(at)!) === 0,
  );

/**
 * One exit that came with an order of which a part filled. `back`: what of that part has none now. `by`: where nothing is missing, the
 * price of what covers it, which its owner may have moved. Null: there are several.
 */
interface Kept {
  readonly role: Role;
  readonly at: string;
  /** It follows the price, and goes on doing so where it is put back. */
  readonly trail?: Trail;
  readonly back: Scaled;
  readonly by: string | null;
  /** One of several targets, or one for a part: what it closes of what filled. */
  readonly part?: Scaled;
  /** The exchange would close the position here by force, before this stop is met. */
  readonly end: string | null;
}
export interface Rest {
  readonly order: VenueOrder;
  readonly open: Scaled;
  readonly exits: readonly Kept[];
  /** Targets whose share of what filled is less than one step of the market: they end with the order. */
  readonly ends?: readonly string[];
}

/** What a cancel of these orders leaves open, order by order. Only what fills into a position is here. */
export function restsOf(f: Facts, orders: readonly VenueOrder[]): readonly Rest[] {
  const position = positionIn(f);
  const used = new Map<Role, Scaled>();
  return orders.flatMap((order): Rest[] => {
    const id = order.venueClientOrderId;
    const filled = filledOf(order);
    if (order.reduceOnly || order.trigger || !id || filled <= ZERO) return [];
    const open = openOf({ side: order.side, filled }, position);
    if (!position || open <= ZERO) return [{ order, open: ZERO, exits: [] }];
    const waits = exitsOf(f, id);
    const exits = ROLES.flatMap((role): Kept[] => {
      const came = waits.find((one) => kindOf(one.trigger!.role) === nameOf(role));
      if (came && role === 'take_profit' && partly(order, waits)) return [];
      const at = came?.trigger?.price;
      if (!came || at === undefined) return [];
      const trail = trailOf(came);
      const bare = sub(standing(position, f.orders, role).bare, used.get(role) ?? ZERO);
      const back = bare <= ZERO ? ZERO : bareOfIt(f, { role, at, bare, open, position });
      used.set(role, add(used.get(role) ?? ZERO, back));
      const by = coveredBy(f, position, role, at, open);
      return [{ role, at, ...(trail ? { trail } : {}), back, by, end: endFor(f, position, role, back > ZERO ? at : by) }];
    });
    const own = targetsOf(order, waits);
    if (!own) return [{ order, open, exits }];
    // A target for a part never grows into what the others were for: each is put back for its share of what filled.
    const parts = partsOf(own, str(open), f.market.lotSize).map((one) => dec(one)!);
    let without = standing(position, f.orders, 'take_profit').bare;
    const kept = own.flatMap(({ at }, i): Kept[] => {
      const part = parts[i]!;
      if (part <= ZERO) return [];
      const lacks = sub(part, least(part, restsAt(f, position, 'take_profit', at)));
      const back = least(lacks, without);
      without = sub(without, back);
      return [{ role: 'take_profit', at, part, back, by: at, end: null }];
    });
    const ends = own.filter((_, i) => parts[i]! <= ZERO).map(({ at }) => at);
    return [{ order, open, exits: [...exits, ...kept], ...(ends.length > 0 ? { ends } : {}) }];
  });
}

const waitingTargets = (waits: readonly VenueOrder[]) => waits.filter((one) => kindOf(one.trigger!.role) === 'target');
/** Whether the targets that came with this order close it in parts. */
const partly = (order: VenueOrder, waits: readonly VenueOrder[]): boolean => {
  const all = waitingTargets(waits);
  return all.length > 1 || all.some((one) => compare(dec(one.amount) ?? ZERO, dec(order.amount) ?? ZERO) < 0);
};
/** Those targets with their shares, the nearest first. Null: one for all of it, or none. */
function targetsOf(order: VenueOrder, waits: readonly VenueOrder[]) {
  if (!partly(order, waits)) return null;
  const targets = waitingTargets(waits).map((one) => ({ at: one.trigger!.price, share: shareOf(one.amount, order.amount) }));
  return aimsOf({ target: 'none', targets, side: order.side === 'buy' ? 'long' : 'short' });
}

/** What of the part that filled has no such exit. The position may be larger, and a part of it may have been left bare on purpose. */
function bareOfIt(
  f: Facts,
  { role, at, bare, open, position }: { role: Role; at: string; bare: Scaled; open: Scaled; position: VenuePosition },
): Scaled {
  const most = least(bare, open);
  // Nothing was open before this order, so whatever is bare is of this order.
  if (compare(dec(position.size) ?? ZERO, open) <= 0) return most;
  const ours = owedAt(f, role, at);
  return ours.length === 0
    ? most
    : least(
        most,
        ours.reduce((sum, one) => add(sum, dec(one.unprotected) ?? ZERO), ZERO),
      );
}

/** How much rests at exactly this price. */
const restsAt = (f: Facts, position: VenuePosition, role: Role, at: string): Scaled =>
  exitsOn(position, f.orders, role)
    .filter((one) => compare(dec(one.trigger?.price) ?? ZERO, dec(at)!) === 0)
    .reduce((sum, one) => add(sum, dec(one.remaining) ?? ZERO), ZERO);
/** Where the exits stand that cover this much. An exchange writes one for the whole position with size 0. Null: at several prices. */
function coveredBy(f: Facts, position: VenuePosition, role: Role, at: string, open: Scaled): string | null {
  if (compare(restsAt(f, position, role, at), open) >= 0) return at;
  const { parts } = standing(position, f.orders, role);
  return parts.length > 0 && parts.every((one) => compare(dec(one.at)!, dec(parts[0]!.at)!) === 0) ? parts[0]!.at : null;
}

/** Where the position ends by force before this stop is met; `at` null: before one of its stops. A target lies on the other side. */
function endFor(f: Facts, position: VenuePosition, role: Role, at: string | null): string | null {
  if (role !== 'stop_loss') return null;
  const all = at === null ? exitsOn(position, f.orders, role).map((one) => one.trigger!.price) : [at];
  return all.map((one) => endBefore(position, one)).find((end) => end !== null) ?? null;
}

const isAre = (amount: Scaled) => (compare(amount, dec('1')!) <= 0 ? 'is' : 'are');
const named = (role: Role, at: string | null, trail?: Trail) =>
  trail
    ? `${trailShown(trail, shown)} trailing stop`
    : at === null
      ? role === 'stop_loss'
        ? 'stop losses'
        : 'take profits'
      : `${role === 'stop_loss' ? 'stop loss' : 'take profit'} at ${shown(at)}`;
function exitWords(exits: readonly Kept[], whose: 'Your' | 'its', open: Scaled): string[] {
  const stays = exits.filter((one) => one.back <= ZERO);
  const back = exits.filter((one) => one.back > ZERO);
  const what = `on the ${shown(str(open))}`;
  const part = (one: Kept) => (one.part === undefined ? '' : ` for ${shown(str(one.part))}`);
  const [stay, put] = [
    stays.map((one) => named(one.role, one.by) + part(one)),
    back.map((one) => named(one.role, one.at, one.trail) + part(one)),
  ];
  const several = stays.length > 1 || stays.some((one) => one.by === null);
  return [
    ...(stay.length > 0 ? [`${whose} ${stay.join(' and ')} ${several ? 'stay' : 'stays'} ${what}`] : []),
    ...(put.length > 0 ? [`${whose} ${put.join(' and ')} ${put.length > 1 ? 'are' : 'is'} put back ${what}`] : []),
  ];
}

const endWords = (ends: readonly string[]): string[] =>
  ends.map((at) => `The take profit at ${shown(at)} ends with the order: its share of the fill is below the minimum.`);
const tooLate = (exits: readonly Kept[]): string[] => exits.flatMap((one) => (one.end === null ? [] : [pastEnd(one.end)]));

/** One order whose rest is cancelled: what goes, what stays, and what protects that. */
export function restWords({ order, open, exits, ends = [] }: Rest): string {
  const filled = shown(order.filled);
  const stays =
    open <= ZERO
      ? `The ${filled} that filled ${isAre(filledOf(order))} no longer open.`
      : compare(open, filledOf(order)) === 0
        ? `Keep the ${filled} that filled.`
        : `Of the ${filled} that filled, keep the ${shown(str(open))} that ${isAre(open)} still open.`;
  return [
    `Cancel ${shown(order.remaining)} ${coinOf(order.symbol)} at ${shown(order.price)}.`,
    stays,
    ...exitWords(exits, 'Your', open).map((one) => `${one}.`),
    ...endWords(ends),
    ...tooLate(exits),
  ].join(' ');
}

/** The same inside a cancel of several orders, where only what is protected needs a word. */
export const amongWords = ({ order, open, exits, ends = [] }: Rest): string[] =>
  exits.length === 0
    ? []
    : [
        `Of the ${coinOf(order.symbol)} order at ${shown(order.price)}, ${shown(order.filled)} filled: ${exitWords(exits, 'its', open).join(', and ')}.`,
        ...endWords(ends),
        ...tooLate(exits),
      ];

/** After the cancel, one step for each exit: the stop first. */
export function keepSteps(f: Facts, rests: readonly Rest[]): KeepStep[] {
  return ROLES.flatMap((role) =>
    rests.flatMap(({ order, open, exits }) =>
      exits
        .filter((one) => one.role === role)
        .map(({ at, trail, part }): KeepStep => {
          const what = `The ${named(role, at, trail)}`;
          const all = `${shown(str(part ?? open))} ${coinOf(order.symbol)}`;
          return {
            do: 'keep',
            words: `${what} covers ${part === undefined ? `the ${all} you keep` : `its ${all}`}.`,
            without: `${what} on ${part === undefined ? `the ${all} that filled` : `its ${all}`} isn't confirmed.`,
            entry: order.venueClientOrderId!,
            entrySide: order.side,
            entryAt: order.price,
            role,
            at,
            ...(trail ? { trail } : {}),
            ...(part === undefined ? {} : { part: str(part) }),
            engine: owedAt(f, role, at).length > 0,
          };
        }),
    ),
  );
}

/** Our engine has this one on its list. */
export const owes = (f: Facts, { role, at }: Pick<KeepStep, 'role' | 'at'>): boolean => owedAt(f, role, at).length > 0;

/** What one look at the account says once the order is gone. */
export type Seen =
  | { readonly is: 'closed' }
  /** `end`: the exchange would close the position there by force, before this stop is met. */
  | { readonly is: 'covered'; readonly open: string; readonly by: string | null; readonly end: string | null }
  /** It is our engine's to set, or something can't be read: look again. */
  | { readonly is: 'wait'; readonly open: string }
  | { readonly is: 'bare'; readonly open: string; readonly size: string };

/** `engine`: our engine had this one on its list, so without a line it has done what it had to. */
export function lookAt(f: Facts, step: Pick<KeepStep, 'role' | 'at' | 'entrySide' | 'part'>, filled: string, engine: boolean): Seen {
  const position = positionIn(f);
  const all = openOf({ side: step.entrySide, filled: dec(filled) ?? ZERO }, position);
  if (!position || all <= ZERO) return { is: 'closed' };
  const open = step.part === undefined ? all : least(all, dec(step.part)!);
  const says = str(open);
  const { bare } = standing(position, f.orders, step.role);
  const covers = (by: string | null): Seen => ({ is: 'covered', open: says, by, end: endFor(f, position, step.role, by) });
  if (bare <= ZERO) return covers(coveredBy(f, position, step.role, step.at, open));
  // The other parts may be without one on purpose, so for a part only what stands at its own price counts.
  const stands = step.part === undefined ? ZERO : restsAt(f, position, step.role, step.at);
  if (step.part !== undefined && compare(stands, open) >= 0) return covers(step.at);
  if (f.owed === null) return { is: 'wait', open: says };
  const ours = owedAt(f, step.role, step.at);
  const works = ours.some((one) => one.status === 'waiting');
  if (works && f.stopsAllowed !== false) return { is: 'wait', open: says };
  if (ours.length === 0 && engine) {
    // Our engine is done with it. What the exchange holds at this price says whether that still stands.
    const there = restsAt(f, position, step.role, step.at);
    if (compare(there, open) >= 0) return covers(step.at);
    return { is: 'bare', open: says, size: str(least(bare, sub(open, there))) };
  }
  const size = bareOfIt(f, { role: step.role, at: step.at, bare, open: sub(open, stands), position });
  return size <= ZERO ? { is: 'wait', open: says } : { is: 'bare', open: says, size: str(size) };
}

/** What stands once this one was set again. */
export const setOn = (f: Facts, { role, at }: Pick<KeepStep, 'role' | 'at'>, open: string): Extract<Seen, { is: 'covered' }> => {
  const position = positionIn(f);
  return { is: 'covered', open, by: at, end: position && endFor(f, position, role, at) };
};

/** What became of one exit, each time from what the exchange shows. */
export function keepLine(
  { role, at, trail, entryAt, part }: Pick<KeepStep, 'role' | 'at' | 'trail' | 'entryAt' | 'part'>,
  what:
    | Extract<Seen, { is: 'covered' }>
    | { readonly is: 'closed' }
    | { readonly is: 'resting' }
    | { readonly is: 'refused'; readonly open: string; readonly why: string }
    | { readonly is: 'unseen'; readonly open: string | null },
): string {
  const its = named(role, at, trail);
  switch (what.is) {
    case 'covered':
      if (what.end !== null)
        return `The ${named(role, what.by)} ${what.by === null ? 'stand' : 'stands'} on the ${shown(what.open)} you keep, but this trade would be liquidated near ${shown(what.end)}, before ${what.by === null ? 'they are all' : 'it is'} reached.`;
      return `The ${named(role, what.by)} ${what.by === null ? 'cover' : 'covers'} ${part === undefined ? `the ${shown(what.open)} you keep` : `its ${shown(what.open)}`}.`;
    case 'closed':
      return `What filled is no longer open, so its ${its} isn't needed.`;
    case 'resting':
      return `We can't see yet that the order at ${shown(entryAt)} is gone, so its ${its} wasn't set on what filled.`;
    case 'refused':
      return `You hold ${shown(what.open)} without its ${its}: ${what.why}`;
    case 'unseen':
      return what.open === null
        ? `Your account can't be read right now, so we can't see whether the ${its} covers what filled.`
        : `We can't see the ${its} on all of the ${shown(what.open)} you keep yet.`;
  }
}
