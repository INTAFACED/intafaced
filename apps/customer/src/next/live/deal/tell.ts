/**
 * One trade told from the lists that are there: the exchange's fills, orders and funding, and what this person signed through us. Nothing is written
 * down here, so it says the same after a reload and on another device, and what no list says is said to be missing.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import type { VenueOwnAction } from '@intafaced/contracts/trade-venue-own-actions-procedures';
import type { Dec, Hold, Position, Time, Told } from '../../plug';
import type { Deal, DealExit, DealOrder, DealState, DealStep } from '../../plug/deal';
import { ratio, sumOf } from '../../../data/decimal';
import { isDollar } from '../money/past';
import { add, compare, dec, str, sub, times, ZERO, type Scaled } from '../orders/amounts';
import type { Listed } from '../orders/record';
import type { Ended, Running, Step, Unshared } from '../trades-of';

/** A trade as the fills tell it. `end` null: it is open. */
export interface Run {
  readonly it: Ended | Running | Unshared;
  readonly end: Time | null;
}
export interface Known {
  readonly market: string;
  /** The oldest first. */
  readonly runs: readonly Run[];
  /** The oldest first. */
  readonly signed: readonly VenueOwnAction[];
  readonly listed: readonly Listed[];
  readonly holds: readonly Hold[];
  readonly told: readonly Told[];
  readonly position: Position | null;
  readonly now: Time;
}
type Placed = VenueOwnAction & { readonly did: Extract<VenueOwnAction['did'], { what: 'order' }> };

/** A leverage that was set for a trade goes out just before its first order. */
const BEFORE_MS = 60_000;
/** A new stop and the end of the old one leave one after the other. */
const PAIR_MS = 20_000;
/** For this long the exchange's list of fills may run behind its own answer. */
const BEHIND_MS = 60_000;

const orderOf = (one: Step): string => one.fill.venueClientOrderId ?? `fill:${one.fill.fillId}`;
const openerOf = (run: Run): string => orderOf(run.it.steps[0]!);
const isOrder = (one: VenueOwnAction): one is Placed => one.did.what === 'order';
const roleOf = (role: 'stop_loss' | 'take_profit'): 'stop' | 'target' => (role === 'stop_loss' ? 'stop' : 'target');
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
/** One that opened two trades is the address of the first of them, and the other has its first fill. */
export const nameOf = (runs: readonly Run[], run: Run): string => {
  const own = openerOf(run);
  return runs.find((one) => openerOf(one) === own) === run ? own : run.it.steps[0]!.fill.fillId;
};

/** An order as it was asked for, by whoever knows it: what was signed here, or what the exchange lists. */
interface Asked {
  readonly liquidation?: true;
  readonly remaining?: Dec;
  readonly cutTo?: Dec;
  readonly id: string;
  readonly at: Time;
  readonly side: 'buy' | 'sell';
  readonly size: Dec | null;
  readonly price: Dec | null;
  readonly closes: boolean;
  readonly exit: { readonly role: 'stop' | 'target'; readonly price: Dec } | null;
  readonly parent: string | null;
  readonly state: DealState;
  readonly why?: string;
  /** The order whose place it took. */
  readonly replaces: string | null;
  /** What was signed together has one key. */
  readonly key: string | null;
}
const none = (size: Dec): Dec | null => (compare(dec(size) ?? ZERO, ZERO) === 0 ? null : size);
const LISTED: Record<NonNullable<Listed['state']>, DealState> = {
  waits: 'waits',
  filled: 'reads',
  cancelled: 'cancelled',
  refused: 'refused',
  expired: 'cancelled',
  failed: 'refused',
};
const cutOf = (order: Listed['order'] | undefined): Pick<Asked, 'cutTo'> => (order?.sent === undefined ? {} : { cutTo: order.size });
function askedOf({ signed, listed, now }: Known): Asked[] {
  const lists = new Map(listed.map((one) => [one.order.id.toLowerCase(), one]));
  const gone = new Set(
    signed.flatMap(({ did, state }) => {
      if (state !== 'accepted') return [];
      if (did.what === 'cancel') return [did.venueClientOrderId];
      return did.what === 'order' && did.replaces ? [did.replaces] : [];
    }),
  );
  /** What an order asks for since it was changed in its place. */
  const amended = new Map(
    signed.flatMap(({ did, state }) => (did.what === 'amend' && state === 'accepted' ? [[did.venueClientOrderId, did] as const] : [])),
  );
  const own = signed.filter(isOrder).map((one): Asked => {
    const { order } = one.did;
    const seen = lists.get(order.venueClientOrderId.toLowerCase());
    const late = Date.parse(one.at) < now - BEHIND_MS;
    const answered: DealState =
      one.state === 'refused'
        ? 'refused'
        : seen?.state
          ? LISTED[seen.state]
          : one.state === 'unanswered'
            ? 'unanswered'
            : gone.has(order.venueClientOrderId)
              ? 'cancelled'
              : order.trigger || !late
                ? 'reads'
                : order.type === 'market'
                  ? 'nothing'
                  : 'unknown';
    const why = one.refusal?.detail || seen?.why;
    return {
      id: order.venueClientOrderId,
      ...(seen?.state === 'waits' && typeof seen.order.filled !== 'string' ? seen.order.filled : {}),
      ...cutOf(seen?.order),
      at: Date.parse(one.at),
      side: order.side,
      size: none(amended.get(order.venueClientOrderId)?.amount ?? order.amount),
      price: order.type === 'market' ? null : (amended.get(order.venueClientOrderId)?.price ?? order.price),
      closes: order.reduceOnly,
      exit: order.trigger && order.reduceOnly ? { role: roleOf(order.trigger.role), price: order.trigger.price } : null,
      parent: order.parentClientOrderId,
      state: answered,
      ...(why ? { why } : {}),
      replaces: one.did.replaces,
      key: one.key,
    };
  });
  const known = new Set(own.map((one) => one.id.toLowerCase()));
  const others = listed
    .filter(({ order }) => !known.has(order.id.toLowerCase()) && !order.undated)
    .map(({ order, state, why }): Asked => {
      const exit = order.closesOnly && order.trigger && (order.kind === 'stop' || order.kind === 'target');
      return {
        id: order.id,
        ...(order.liquidation === 'venue' && state === 'filled' && typeof order.filled === 'string' && dec(order.filled) === dec(order.size)
          ? { liquidation: true as const }
          : {}),
        ...(state === 'waits' && typeof order.filled !== 'string' ? order.filled : {}),
        ...cutOf(order),
        at: order.at,
        side: order.side,
        size: none(order.sent ?? order.size),
        price: order.price,
        closes: order.closesOnly,
        exit: exit ? { role: order.kind as 'stop' | 'target', price: order.trigger! } : null,
        parent: order.waitsFor ?? null,
        state: state ? LISTED[state] : 'unknown',
        ...(why ? { why } : {}),
        replaces: null,
        key: null,
      };
    });
  return [...own, ...others];
}

const average = (steps: readonly Step[]): Scaled | null =>
  ratio(sumOf(steps.map((one) => times(one.amount, one.price))), sumOf(steps.map((one) => one.amount)));
const BY: Record<NonNullable<Step['fill']['origin']>, DealOrder['by']> = {
  user: 'hand',
  stop: 'stop',
  take_profit: 'target',
  liquidation: 'liquidation',
  adl: 'liquidation',
};
/** One order of a trade, by its own part of it: one that turned a long into a short is told in each of the two with what it did there. */
function filledOf(id: string, steps: readonly Step[], run: Run, asked: Asked | undefined): DealOrder {
  const [first, last] = [steps[0]!, steps.at(-1)!];
  const closing = steps.filter((one) => !one.adds);
  const made = closing.map((one) => one.made);
  const fee = sumOf(steps.map((one) => one.fee));
  // A non-zero fee in a non-dollar asset (such as HYPE) cannot be subtracted from USD realised PnL.
  const priced = steps.every((one) => one.fee === ZERO || isDollar(coinName(one.fill.feeAsset.trim().toUpperCase())));
  const size = sumOf(steps.map((one) => one.amount));
  // What the exchange cut off never waited, so only what it stands at can still fill.
  const whole = asked?.cutTo ?? asked?.size;
  const more = whole != null && compare(dec(whole) ?? ZERO, size) > 0;
  const did =
    first === run.it.steps[0]
      ? 'opened'
      : run.end !== null && last === run.it.steps.at(-1)
        ? 'closed'
        : closing.length > 0
          ? 'made smaller'
          : 'added';
  return {
    id,
    what: 'order',
    at: first.at,
    // What still rests of one that filled in part, or was taken away, is said; one that filled whole is done.
    state: asked && more && (asked.state === 'waits' || asked.state === 'cancelled') ? asked.state : 'done',
    ...(asked?.why && more ? { why: asked.why } : {}),
    side: first.fill.side,
    ...(asked
      ? {
          asked: {
            size: asked.size,
            price: asked.price,
            ...(asked.remaining ? { remaining: asked.remaining } : {}),
            ...(asked.cutTo ? { cutTo: asked.cutTo } : {}),
          },
          sentAt: asked.at,
        }
      : {}),
    did,
    by: asked?.exit?.role ?? (first.fill.origin ? BY[first.fill.origin] : asked ? 'hand' : 'unknown'),
    size: str(size),
    price: str(average(steps) ?? ZERO),
    parts: steps.length,
    last: last.at,
    fee: str(fee),
    brings: closing.length === 0 || made.includes(null) || !priced ? null : str(sub(sumOf(made as Scaled[]), fee)),
    left: str(last.adds ? add(last.before, last.amount) : sub(last.before, last.amount)),
  };
}
const unfilled = (one: Asked): DealOrder => ({
  id: one.id,
  what: 'order',
  at: one.at,
  state: one.state,
  ...(one.why ? { why: one.why } : {}),
  side: one.side,
  asked: { size: one.size, price: one.price, ...(one.cutTo ? { cutTo: one.cutTo } : {}) },
  sentAt: one.at,
  did: null,
  by: 'hand',
  size: '0',
  price: null,
  parts: 0,
  last: one.at,
  fee: '0',
  brings: null,
  left: null,
});

/** The time a trade stands in: from its first order on, and until it was flat. */
interface Span {
  readonly from: Time;
  /** The trade before it ended then. */
  readonly after: Time;
  readonly to: Time;
  readonly open: boolean;
}
/** A stop or a target that was asked for with the order itself. */
const along = (one: Asked, opener: Asked | undefined): boolean =>
  !!opener && (one.parent === opener.id || (one.key !== null && one.key === opener.key));
/** What was open at a moment, by the fills. */
const openAt = (steps: readonly Step[], at: Time): Scaled | null => {
  const last = steps.findLast((one) => one.at <= at);
  return last ? (last.adds ? add(last.before, last.amount) : sub(last.before, last.amount)) : null;
};

/** Every stop and target of that time: set, moved and taken away. */
function exitsOf({ signed }: Known, asked: readonly Asked[], span: Span, steps: readonly Step[], opener: Asked | undefined): DealExit[] {
  const taken = new Set(signed.flatMap(({ did }) => (did.what === 'cancel' ? [did.venueClientOrderId.toLowerCase()] : [])));
  const price = new Map(asked.flatMap((one) => (one.exit ? [[one.id.toLowerCase(), one.exit] as const] : [])));
  const within = (at: Time): boolean => at >= span.from && at <= span.to;
  const sets = asked
    .filter((one) => one.exit && (within(one.at) || along(one, opener)))
    .map((one): DealExit & { with: boolean } => {
      const goesAlong = along(one, opener);
      const at = goesAlong && steps[0] ? Math.max(one.at, steps[0].at) : one.at;
      const open = openAt(steps, at);
      const part = one.size !== null && open !== null && compare(dec(one.size) ?? ZERO, open) < 0;
      return {
        id: one.id,
        what: one.exit!.role,
        at,
        state:
          one.state === 'refused' || one.state === 'unanswered'
            ? one.state
            : // Taken away, and not through us: that it no longer stands is known, and not since when.
              one.state === 'cancelled' && span.open && !taken.has(one.id.toLowerCase())
              ? 'cancelled'
              : 'done',
        ...(one.state === 'refused' && one.why ? { why: one.why } : {}),
        from: (one.replaces && price.get(one.replaces.toLowerCase())?.price) || null,
        to: one.exit!.price,
        ...(part ? { covers: one.size! } : {}),
        with: goesAlong,
      };
    });
  const [gone, moved]: [DealExit[], DealExit[]] = [[], []];
  // In the order they were signed: what is taken away stood where it was moved to.
  for (const one of signed) {
    if (one.did.what !== 'cancel' && one.did.what !== 'move trigger') continue;
    const [id, at] = [one.did.venueClientOrderId.toLowerCase(), Date.parse(one.at)];
    const was = price.get(id);
    if (!was || !within(at)) continue;
    const state = one.state === 'accepted' ? 'done' : one.state;
    if (one.did.what === 'cancel') {
      if (state !== 'refused') gone.push({ id: `off:${id}`, what: was.role, at, state, from: was.price, to: null });
      continue;
    }
    const why = one.refusal?.detail;
    moved.push({ id: `move:${id}:${one.at}`, what: was.role, at, state, ...(why ? { why } : {}), from: was.price, to: one.did.price });
    if (state === 'done') price.set(id, { ...was, price: one.did.price });
  }
  // The old one goes and the new one comes in two steps, and somebody moved one stop.
  const left = gone;
  const paired = sets.map(({ with: together, ...set }): DealExit => {
    const i =
      together || set.from || set.state === 'refused'
        ? -1
        : left.findIndex((off) => off.what === set.what && Math.abs(off.at - set.at) <= PAIR_MS);
    if (i < 0) return set;
    const [off] = left.splice(i, 1);
    return { ...set, from: off!.from };
  });
  // What still rested when the trade was over went with it, which is no change that somebody made.
  return [...paired, ...moved, ...left.filter((one) => one.at < span.to)];
}

function changesOf({ signed }: Known, span: Span): DealStep[] {
  return signed.flatMap((one, i): DealStep[] => {
    const at = Date.parse(one.at);
    const { did } = one;
    const state: DealState = one.state === 'accepted' ? 'done' : one.state;
    const base = { id: `${one.key}:${i}`, at, state, ...(one.refusal ? { why: one.refusal.detail } : {}) };
    if (did.what === 'leverage' && at >= span.from - BEFORE_MS && at > span.after && at <= span.to)
      return [{ ...base, what: 'leverage', leverage: str((dec(String(did.leverageBps)) ?? ZERO) / 10_000n), marginMode: did.marginMode }];
    if (did.what === 'margin' && at >= span.from && at <= span.to)
      return [{ ...base, what: 'margin', amount: did.direction === 'add' ? did.amount : `-${did.amount}` }];
    return [];
  });
}
/** What only the memory of this device knows: what never left it, and what was sent so lately that no list has it. */
function wordsOf({ holds, told }: Known, steps: readonly DealStep[], span: Span): DealStep[] {
  const within = (at: Time): boolean => at >= span.from && at <= span.to;
  const near = (at: Time, state: DealState): boolean => steps.some((one) => one.state === state && Math.abs(one.at - at) < 5_000);
  return [
    ...holds
      .filter((one) => within(one.since) && !near(one.since, 'unanswered') && !steps.some((s) => one.orderId && same(s.id, one.orderId)))
      .map((one): DealStep => ({ id: `hold:${one.since}`, what: 'words', at: one.since, state: 'unanswered', words: one.words })),
    ...told
      .filter((one) => !one.reached && within(one.at) && !near(one.at, 'refused'))
      .map((one): DealStep => ({ id: `told:${one.at}`, what: 'words', at: one.at, state: 'nothing', words: one.words })),
  ];
}
const RANK: Record<DealStep['what'], number> = { leverage: 0, order: 1, margin: 2, stop: 3, target: 4, words: 5 };
const inOrder = (steps: DealStep[]): DealStep[] => steps.sort((a, b) => a.at - b.at || RANK[a.what] - RANK[b.what]);

const openedBy = (one: Asked, asked: readonly Asked[], changes: readonly DealStep[]): NonNullable<Deal['asked']> => {
  const of = (role: 'stop' | 'target') => asked.find((x) => x.exit?.role === role && along(x, one))?.exit?.price ?? null;
  const set = changes.findLast((x) => x.what === 'leverage' && x.state === 'done' && x.at <= one.at);
  return {
    kind: one.price === null ? 'market' : 'limit',
    size: one.size,
    price: one.price,
    stop: of('stop'),
    target: of('target'),
    leverage: set?.what === 'leverage' ? set.leverage : null,
    at: one.at,
    ...(one.key === null ? { partly: true as const } : {}),
  };
};

/** An order without a fill belongs to the trade that was open when it was sent. One that would open something and outlives it doesn't. */
const inside = ({ end }: Run, one: Asked, now: Time): boolean =>
  one.at <= (end ?? now) && (end === null || one.closes || !(one.state === 'waits' || one.state === 'unanswered'));
/** After about twelve days the exchange has one sum of funding for a whole day, whichever trades paid it. */
const NOT_ITS_OWN =
  'The exchange lists older funding by the day, and this trade’s part of it can’t be told. So what it came to isn’t known.';
/** One that filled: everything from flat on. */
function ofRun(all: Known, run: Run, asked: readonly Asked[]): Deal {
  const { it, end } = run;
  const at = all.runs.indexOf(run);
  const { steps } = it;
  const by = new Map(asked.map((one) => [one.id.toLowerCase(), one]));
  const opener = by.get(openerOf(run).toLowerCase());
  const after = all.runs[at - 1]?.end ?? 0;
  // One that waited while another trade was open begins where that one ended.
  const from = Math.max(Math.min(opener?.at ?? Infinity, steps[0]!.at), after);
  const span: Span = { from, after, to: end ?? all.now, open: end === null };
  const groups = new Map<string, Step[]>();
  for (const one of steps) groups.set(orderOf(one), [...(groups.get(orderOf(one)) ?? []), one]);
  const filled = [...groups].map(([id, parts]) => filledOf(id, parts, run, by.get(id.toLowerCase())));
  // One that filled in another trade is told there.
  const elsewhere = new Set(all.runs.flatMap((one) => (one === run ? [] : one.it.steps.map((s) => orderOf(s).toLowerCase()))));
  // A forced order can have no client id. Only a complete set of confirmed forced fills at its own instant
  // replaces that listed order in the timeline. Pending and partial orders still stand on their own.
  const confirmed = (one: Asked) => {
    if (!one.liquidation || !one.size) return false;
    const parts = steps.filter(
      ({ fill, at, adds }) =>
        !adds && fill.origin === 'liquidation' && fill.venueClientOrderId === null && fill.side === one.side && at === one.at,
    );
    return parts.length > 0 && sumOf(parts.map((part) => part.amount)) === dec(one.size);
  };
  const idle = asked
    .filter((one) => !confirmed(one))
    .filter(
      (one) => !one.exit && !groups.has(one.id) && !elsewhere.has(one.id.toLowerCase()) && one.at >= from && inside(run, one, all.now),
    )
    .map(unfilled);
  const exits = exitsOf(all, asked, span, steps, opener);
  const changes = changesOf(all, span);
  const known: DealStep[] = [...filled, ...idle, ...exits, ...changes];
  const told = inOrder([...known, ...wordsOf(all, known, span)]);
  const [adds, takes] = [steps.filter((one) => one.adds), steps.filter((one) => !one.adds)];
  const trade = 'trade' in it ? it.trade : null;
  const open = end === null ? openAt(steps, Infinity) : ZERO;
  const [entry, exit] = [average(adds), average(takes)];
  const adjustment = sumOf(takes.map((one) => dec(one.fill.settlementAdjustment) ?? ZERO));
  return {
    id: nameOf(all.runs, run),
    market: all.market,
    side: trade?.side ?? (it as Running).side,
    is: end === null ? 'open' : 'closed',
    openedAt: steps[0]!.at,
    closedAt: end,
    ...(opener ? { asked: openedBy(opener, asked, changes) } : {}),
    size: str(sumOf(adds.map((one) => one.amount))),
    open: str(open ?? ZERO),
    // The exchange counts the entry of what is open its own way, and every other screen shows that one.
    entry: trade?.entry ?? all.position?.entry ?? (entry === null ? null : str(entry)),
    exit: trade?.exit ?? (exit === null ? null : str(exit)),
    made: str(sub(it.closed, adjustment)),
    ...(adjustment === ZERO ? {} : { settlementAdjustment: str(adjustment) }),
    fees: str(it.fees),
    funding: it.funding === null ? null : str(it.funding),
    net: it.funding === null ? null : str(add(sub(it.closed, it.fees), it.funding)),
    steps: told,
    fills: steps.map((one) => ({
      id: one.fill.fillId,
      at: one.at,
      price: str(one.price),
      size: str(one.amount),
      adds: one.adds,
    })),
    asks: told.some((one) => one.state === 'unanswered'),
    gaps: it.funding === null ? [NOT_ITS_OWN] : [],
  };
}

const IS: Partial<Record<DealState, Deal['is']>> = { unanswered: 'sent', reads: 'sent', waits: 'waits' };
/** An order that opened nothing yet, or never did. */
function ofOrder(all: Known, one: Asked, asked: readonly Asked[]): Deal {
  const waits = one.state === 'waits' || one.state === 'unanswered';
  const span: Span = { from: one.at, after: 0, to: waits ? all.now : one.at + PAIR_MS, open: waits };
  const exits = exitsOf(all, asked, span, [], one);
  const changes = changesOf(all, span);
  const order = unfilled(one);
  const steps = inOrder([order, ...exits, ...changes]);
  return {
    id: one.id,
    market: all.market,
    side: one.side === 'buy' ? 'long' : 'short',
    is: IS[one.state] ?? 'nothing',
    openedAt: null,
    closedAt: null,
    asked: openedBy(one, asked, changes),
    size: '0',
    open: '0',
    entry: null,
    exit: null,
    made: '0',
    fees: '0',
    funding: '0',
    net: '0',
    steps,
    fills: [],
    asks: steps.some((x) => x.state === 'unanswered'),
    gaps: [],
  };
}
/** Only this device knows of it yet, in words. */
function ofWords(all: Known, step: DealStep, id: string): Deal {
  return {
    id,
    market: all.market,
    side: null,
    is: step.state === 'unanswered' ? 'sent' : 'nothing',
    openedAt: null,
    closedAt: null,
    size: '0',
    open: '0',
    entry: null,
    exit: null,
    made: '0',
    fees: '0',
    funding: '0',
    net: '0',
    steps: [step],
    fills: [],
    asks: step.state === 'unanswered',
    gaps: [],
  };
}

/** The trade an id belongs to: of the order that opened it, of any other order or fill in it, or of a stop that stood in its time. */
function runOf({ runs, now }: Known, id: string, asked: readonly Asked[]): Run | null {
  const has = (run: Run, test: (one: Step) => boolean): boolean => run.it.steps.some(test);
  const found =
    runs.find((run) => same(openerOf(run), id)) ??
    runs.find((run) => run.it.steps[0]!.fill.fillId === id || ('trade' in run.it && run.it.trade.id === id)) ??
    runs.findLast((run) =>
      has(run, (one) => same(orderOf(one), id) || one.fill.fillId === id || `${one.fill.symbol}:${one.fill.fillId}` === id),
    );
  if (found) return found;
  const one = asked.find((x) => same(x.id, id));
  const with_ = one?.parent ? runs.find((run) => same(openerOf(run), one.parent!)) : undefined;
  if (with_ || !one) return with_ ?? null;
  return runs.findLast((run) => one.at >= run.it.steps[0]!.at && inside(run, one, now)) ?? null;
}

export const runAt = (all: Known, id: string): Run | null => runOf(all, id, askedOf(all));

/** Null: nothing of this person's has that id. `id` null: the trade that is open there now, else what was sent last, else the last one. */
export function dealOf(all: Known, id: string | null): Deal | null {
  const asked = askedOf(all);
  const filled = new Set(all.runs.flatMap((run) => run.it.steps.map((one) => orderOf(one).toLowerCase())));
  if (id !== null) {
    const run = runOf(all, id, asked);
    if (run) return ofRun(all, run, asked);
    const one = asked.find((x) => same(x.id, id) && !filled.has(x.id.toLowerCase()));
    if (one) return ofOrder(all, one.exit && one.parent ? (asked.find((x) => x.id === one.parent) ?? one) : one, asked);
    const held = all.holds.find((x) => x.orderId && same(x.orderId, id));
    return held ? ofWords(all, { id, what: 'words', at: held.since, state: 'unanswered', words: held.words }, id) : null;
  }
  const last = all.runs.at(-1);
  if (last?.end === null) return ofRun(all, last, asked);
  const since = last?.end ?? 0;
  const newest = asked
    .filter((x) => !x.exit && !x.closes && !filled.has(x.id.toLowerCase()) && x.at > since)
    .sort((a, b) => a.at - b.at)
    .at(-1);
  const words = wordsOf(all, newest ? [unfilled(newest)] : [], { from: since + 1, after: since, to: all.now, open: true }).at(-1);
  if (newest && !(words && words.at > newest.at)) return ofOrder(all, newest, asked);
  if (words) return ofWords(all, words, words.id);
  return last ? ofRun(all, last, asked) : null;
}
export const plantNow = (at: number | null) => at ?? Date.now();
