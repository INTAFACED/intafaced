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
import { trailOf } from './trail';
import { coinOf, shown } from './words';
import { trailShown } from '../../base/trail';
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
  /** The exchange would close the position here by force, before this stop is met. */
  readonly end: string | null;
}
export interface Rest {
  readonly order: VenueOrder;
  readonly open: Scaled;
  readonly exits: readonly Kept[];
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
      // A target for a part never grows into what the others were for: those that started stay, and none is made larger.
      const came = waits.find(
        (one) =>
          kindOf(one.trigger!.role) === nameOf(role) &&
          (role === 'stop_loss' || compare(dec(one.amount) ?? ZERO, dec(order.amount) ?? ZERO) >= 0),
      );
      const at = came?.trigger?.price;
      if (!came || at === undefined) return [];
      const trail = trailOf(came);
      const bare = sub(standing(position, f.orders, role).bare, used.get(role) ?? ZERO);
      const back = bare <= ZERO ? ZERO : bareOfIt(f, { role, at, bare, open, position });
      used.set(role, add(used.get(role) ?? ZERO, back));
      const by = coveredBy(f, position, role, at, open);
      return [{ role, at, ...(trail ? { trail } : {}), back, by, end: endFor(f, position, role, back > ZERO ? at : by) }];
    });
    return [{ order, open, exits }];
  });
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
    ? `${nameOf(role)} that follows by ${trailShown(trail, shown)}`
    : at === null
      ? `${nameOf(role)}s`
      : `${nameOf(role)} at ${shown(at)}`;
function exitWords(exits: readonly Kept[], whose: 'Your' | 'its', open: Scaled): string[] {
  const stays = exits.filter((one) => one.back <= ZERO);
  const back = exits.filter((one) => one.back > ZERO);
  const what = `on the ${shown(str(open))}`;
  const [stay, put] = [stays.map((one) => named(one.role, one.by)), back.map((one) => named(one.role, one.at, one.trail))];
  const several = stays.length > 1 || stays.some((one) => one.by === null);
  return [
    ...(stay.length > 0 ? [`${whose} ${stay.join(' and ')} ${several ? 'stay' : 'stays'} ${what}`] : []),
    ...(put.length > 0 ? [`${whose} ${put.join(' and ')} ${put.length > 1 ? 'are' : 'is'} put back ${what}`] : []),
  ];
}

const tooLate = (exits: readonly Kept[]): string[] => exits.flatMap((one) => (one.end === null ? [] : [pastEnd(one.end)]));

/** One order whose rest is cancelled: what goes, what stays, and what protects that. */
export function restWords({ order, open, exits }: Rest): string {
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
    ...tooLate(exits),
  ].join(' ');
}

/** The same inside a cancel of several orders, where only what is protected needs a word. */
export const amongWords = ({ order, open, exits }: Rest): string[] =>
  exits.length === 0
    ? []
    : [
        `Of the ${coinOf(order.symbol)} order at ${shown(order.price)}, ${shown(order.filled)} filled: ${exitWords(exits, 'its', open).join(', and ')}.`,
        ...tooLate(exits),
      ];

/** After the cancel, one step for each exit: the stop first. */
export function keepSteps(f: Facts, rests: readonly Rest[]): KeepStep[] {
  return ROLES.flatMap((role) =>
    rests.flatMap(({ order, open, exits }) =>
      exits
        .filter((one) => one.role === role)
        .map(({ at, trail }): KeepStep => {
          const what = `The ${named(role, at, trail)}`;
          return {
            do: 'keep',
            words: `${what} covers the ${shown(str(open))} ${coinOf(order.symbol)} you keep.`,
            without: `${what} on the ${shown(str(open))} ${coinOf(order.symbol)} that filled isn't confirmed.`,
            entry: order.venueClientOrderId!,
            entrySide: order.side,
            entryAt: order.price,
            role,
            at,
            ...(trail ? { trail } : {}),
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
export function lookAt(f: Facts, step: Pick<KeepStep, 'role' | 'at' | 'entrySide'>, filled: string, engine: boolean): Seen {
  const position = positionIn(f);
  const open = openOf({ side: step.entrySide, filled: dec(filled) ?? ZERO }, position);
  if (!position || open <= ZERO) return { is: 'closed' };
  const says = str(open);
  const { bare } = standing(position, f.orders, step.role);
  const covers = (by: string | null): Seen => ({ is: 'covered', open: says, by, end: endFor(f, position, step.role, by) });
  if (bare <= ZERO) return covers(coveredBy(f, position, step.role, step.at, open));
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
  const size = bareOfIt(f, { role: step.role, at: step.at, bare, open, position });
  return size <= ZERO ? { is: 'wait', open: says } : { is: 'bare', open: says, size: str(size) };
}

/** What stands once this one was set again. */
export const setOn = (f: Facts, { role, at }: Pick<KeepStep, 'role' | 'at'>, open: string): Extract<Seen, { is: 'covered' }> => {
  const position = positionIn(f);
  return { is: 'covered', open, by: at, end: position && endFor(f, position, role, at) };
};

/** What became of one exit, each time from what the exchange shows. */
export function keepLine(
  { role, at, trail, entryAt }: Pick<KeepStep, 'role' | 'at' | 'trail' | 'entryAt'>,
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
        return `The ${named(role, what.by)} ${what.by === null ? 'stand' : 'stands'} on the ${shown(what.open)} you keep, but the exchange would close this trade near ${shown(what.end)}, before ${what.by === null ? 'they are all' : 'it is'} reached.`;
      return `The ${named(role, what.by)} ${what.by === null ? 'cover' : 'covers'} the ${shown(what.open)} you keep.`;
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
