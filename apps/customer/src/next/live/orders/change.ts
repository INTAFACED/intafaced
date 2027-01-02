/**
 * Another price or size for an order that rests, by the rules of a new one. Its stop never leaves without a word: when it can't come
 * along, nothing is changed. The old order goes first, and the new one is placed only when the exchange shows that the old one is gone
 * and nothing more of it has filled: no exchange we use can do both in one step with our fee, and the rule against sending the same
 * order twice from two devices only knows new orders.
 */
import { canonical, entryKeyOf, keys, sentTogether, type ExitLeg, type OrderIntent, type VenueOrder } from '../../../features/trade/plain';
import type { Aim, Draft, Preview, Trail } from '../../plug';
import { add, compare, dec, str, sub, ZERO, type Scaled } from './amounts';
import { isCoin, judgeCoin } from './coin';
import { asideAt, freed } from './aside';
import { dollarsIn, freeAfter, positionIn, withMoreFree, type Facts } from './facts';
import { attachedExits, exitsOf, exitsOnceIn, isExit, kindOf, orderFill, waitsToEnter } from './guards';
import { owes } from './keep';
import { cancelStep, CHANGED, first, newDraft, no, plan, same, sameBehind, unchanged, type Planned, type Step } from './plan';
import { blank, judgeClose, judgeOpen, type Found, type OpenOrder } from './rules';
import { inParts, shareOf } from './targets';
import { legWith, trailOf, trailTo } from './trail';
import { coinOf, shown, type Refusal } from './words';

type Change = Extract<Draft, { do: 'change order' }>;
const GONE: Refusal = { refused: 'next.no_such_order', words: 'That order is no longer open. Nothing was sent.' };

export const orderIn = (f: Pick<Facts, 'orders'>, id: string): VenueOrder | null =>
  f.orders.find((o) => o.venueClientOrderId === id || o.venueOrderId === id) ?? null;

const UNREAD_EXITS = no(
  'next.stop_not_together',
  "What is to protect this order once it fills can't be read right now, so nothing is changed.",
);

const lessKept = (kept: Scaled, locked: Scaled): Scaled => (kept > locked ? sub(kept, locked) : ZERO);
/** The account as if this order had never been placed: the margin the exchange keeps for it is free. */
export function withoutIt(f: Facts, order: VenueOrder): Facts {
  const goes = [order, ...exitsOf(f, order.venueClientOrderId ?? '')];
  const locked = dec(order.locked) ?? ZERO;
  // A sale of a coin keeps the coin aside, and no dollars.
  const inCoin = isCoin(f) && order.side === 'sell';
  const summary = inCoin ? f.summary : withMoreFree(f, isCoin(f) ? locked : freed([order], f));
  const { coins } = f;
  const back =
    coins &&
    (inCoin
      ? { ...coins, coin: add(coins.coin, locked), kept: lessKept(coins.kept ?? ZERO, locked) }
      : { ...coins, dollars: add(coins.dollars, locked) });
  return {
    ...f,
    orders: f.orders.filter((o) => !goes.includes(o)),
    summary,
    ...(back ? { coins: back } : {}),
  };
}

export function planChange(draft: Change, f: Facts): Planned {
  const order = orderIn(f, draft.orderId);
  if (!order) return { ok: false, refusal: GONE };
  const { market, owner, status } = f;
  const coin = coinOf(market.symbol);
  const id = order.venueClientOrderId;
  if (!id) return no('next.order_not_ours', "This order wasn't placed here, so it can't be changed here. Cancel it and place a new one.");
  if (order.trigger && isExit(order)) return moveExit(draft, order, f);
  if (waitsToEnter(order)) return moveEntry(draft, order, f);
  /** Its price came, and it rests at its limit since. Our service sets its stop and its target, and the exchange holds none of them yet. */
  const fired = order.trigger !== null && order.trigger !== undefined;
  if (fired && f.owed === null) return UNREAD_EXITS;
  if (order.type !== 'limit') return no('next.not_here', 'Only a limit order can be changed.');
  const [filled, total] = [dec(order.filled) ?? ZERO, dec(order.amount) ?? ZERO];
  const price = draft.price ?? order.price;
  const size = draft.size === undefined ? total : (dec(draft.size) ?? ZERO);
  if (size <= ZERO) return no('next.size_missing', 'Set a size above zero.');
  if (order.fillUnverified && size !== total)
    return no('next.old_order_unsure', "How much of it was filled isn't known yet. You can change the price or cancel the order.");
  if (!order.fillUnverified && size <= filled)
    return no('next.size_filled', `${shown(order.filled)} of it has filled already. Cancel the order to keep only that.`);
  const left = order.fillUnverified ? order.remaining : str(sub(size, filled));
  const samePrice = compare(dec(price) ?? ZERO, dec(order.price)!) === 0;
  if (samePrice && size === total) return no('next.no_change', 'That is how it already is.');

  const exits = fired
    ? exitsOnceIn(f.owed ?? [], id).map(({ kind, triggerPrice }): VenueOrder => ({
        ...order,
        reduceOnly: true,
        waitsForEntry: true,
        trigger: { ...order.trigger!, role: kind, price: triggerPrice },
      }))
    : attachedExits(f, id);
  if (exits.some((o) => !o.waitsForEntry))
    return no(
      'next.stop_not_together',
      'An exit is already active for this order. Changing the rest would leave it without that exit. Cancel the rest instead.',
    );
  if (exits.length > 0 && filled > ZERO)
    return no(
      'next.stop_not_together',
      'Part of this order has filled, and changing it would take the stop off that part. Cancel the rest instead: your position keeps what protects it.',
    );
  const legOf = (role: 'stop' | 'target') => exits.find((o) => kindOf(o.trigger!.role) === role);
  const guard = legOf('stop');
  const trail = (guard && trailOf(guard)) ?? undefined;
  const at = (role: 'stop' | 'target') => legOf(role)?.trigger?.price;
  /** Each target keeps its share of the order, whatever size that becomes. */
  const targets = exits
    .filter((o) => kindOf(o.trigger!.role) === 'target')
    .map((o) => ({ at: o.trigger!.price, share: shareOf(o.amount, order.amount) }));
  const judged = judge(order, { price, left, stop: at('stop'), target: at('target'), targets, trail }, withoutIt(f, order));
  if ('refused' in judged) return { ok: false, refusal: judged };
  // One that follows the price begins behind the new price of its entry.
  const stopAt = trail ? (judged.preview.ownAt?.stop ?? judged.preview.exits?.stop) : at('stop');
  if (trail && !stopAt)
    return no('next.stop_not_together', 'Its stop follows the price, and where it would begin can’t be told now. Nothing is changed.');
  const legs: ExitLeg[] = [
    ...(stopAt ? [legWith('stop_loss', stopAt, trail)] : []),
    ...(judged.exits ?? []).filter(([kind]) => kind === 'take_profit'),
  ];

  const base = keys.replacement(owner, market.symbol, newDraft());
  const intent: OrderIntent = {
    kind: 'place_order',
    symbol: market.symbol,
    side: order.side,
    type: 'limit',
    amount: canonical(left),
    price: canonical(price),
    timeInForce: order.timeInForce,
    reduceOnly: order.reduceOnly,
    clientOrderKey: legs.length > 0 ? entryKeyOf(base) : base,
    builderFee: null,
  };
  const together = legs.length > 0 ? sentTogether(intent, legs, { status, market }) : null;
  if (legs.length > 0 && !together)
    return no(
      'next.stop_not_together',
      "The exchange can't take the changed order together with its stop right now, so nothing is changed.",
    );
  const says = [
    ...(samePrice ? [] : [`from ${shown(order.price)} to ${shown(price)}`]),
    ...(size === total ? [] : [`from ${shown(order.amount)} to ${shown(str(size))} ${coin}`]),
  ].join(', and ');
  const change = `Change your ${coin} order to ${order.side}: ${says}.`;
  const steps: Step[] = [
    { ...cancelStep(f, [id], `The old order at ${shown(order.price)} is cancelled.`, false), mustCancel: true },
    {
      do: 'order',
      words: `The new order rests at ${shown(price)}.`,
      without: "The new order wasn't placed.",
      intent,
      together,
      replaces: { id, filled: orderFill(order) },
    },
    // Only where a part fills while the old one is on its way out: the exchange drops the stop and the target of that part with it.
    ...(fired ? [] : legs)
      .filter(([, , , part]) => part === undefined)
      .map(
        ([role, at]) =>
          ({
            do: 'keep',
            words: '',
            entry: id,
            entrySide: order.side,
            entryAt: order.price,
            role,
            at,
            engine: owes(f, { role, at }),
          }) as const,
      ),
  ];
  /** What the smaller purchase of a coin leaves over. Where nothing was free it may first have to fill what a trade keeps back. */
  const withDollars = (made: Preview): Preview => {
    const [was, is] = [dec(made.before.free), dec(made.after.free)];
    if (!isCoin(f) || order.side === 'sell' || was === null || is === null) return made;
    return { ...made, after: { ...made.after, free: freeAfter([dollarsIn(f, sub(is, was))]) } };
  };
  const say = (preview: Preview) => {
    const made = withDollars(judged.before(preview));
    return {
      preview: made,
      words: [
        change,
        ...(order.fillUnverified
          ? [`${shown(order.remaining)} ${coin} remains. How much of it was filled isn't known yet.`]
          : filled > ZERO
            ? [`${shown(order.filled)} of it has filled already.`]
            : []),
        ...(legs.length > 0
          ? [
              `Its ${legs.map(([kind, trigger]) => `${kind === 'stop_loss' ? 'stop loss' : 'take profit'} at ${shown(trigger)}`).join(' and ')} ${legs.length > 1 ? 'stay' : 'stays'} with it.`,
            ]
          : []),
        'The old order is cancelled first, then the new one is placed.',
        ...made.problems.filter((one) => one.weight === 'warns').map((one) => one.words),
      ].join(' '),
    };
  };
  const { ending } = judged;
  return {
    ok: true,
    plan: {
      market: market.symbol,
      ...say(judged.preview),
      ...(ending ? { ending: (end) => say(ending(end)) } : {}),
      steps,
      spends: !order.reduceOnly,
      closes: false,
      again: (now) => {
        const there = orderIn(now, id);
        if (!there) return GONE;
        if (order.fillUnverified !== there.fillUnverified || (order.fillUnverified && dec(order.remaining) !== dec(there.remaining)))
          return CHANGED;
        if (!order.fillUnverified && compare(dec(there.filled) ?? ZERO, filled) !== 0)
          return { refused: 'next.account_changed', words: 'Part of it has filled since your review. Nothing was sent. Review it again.' };
        const moved = compare(dec(there.price) ?? ZERO, dec(order.price)!) !== 0 || compare(dec(there.amount) ?? ZERO, total) !== 0;
        // An add still depends on the exits that covered it. An unrelated bid can move independently.
        const [was, is] = [positionIn(f), positionIn(now)];
        if (moved || (order.reduceOnly || isCoin(f) ? !same(was, is) : !unchanged(f, now, true) || !sameBehind(was, is))) return CHANGED;
        const later = planChange(draft, now);
        return later.ok ? null : later.refusal;
      },
    },
  };
}

/**
 * An entry that waits at the exchange for its price, at another one or for another size. It is placed anew by all rules of such an entry, with the stop and the
 * target our service was to set. `draft.price` is the price it waits for; a limit keeps its distance from it.
 */
function moveEntry(draft: Change, order: VenueOrder, f: Facts): Planned {
  const coin = coinOf(f.market.symbol);
  const id = order.venueClientOrderId!;
  if (f.owed === null) return UNREAD_EXITS;
  const was = order.trigger!.price;
  const [to, size] = [canonical(draft.price ?? was), canonical(draft.size ?? order.amount)];
  const moved = sub(dec(to) ?? ZERO, dec(was)!);
  if (moved === ZERO && compare(dec(size) ?? ZERO, dec(order.amount)!) === 0) return no('next.no_change', 'That is how it already is.');
  const exits = exitsOnceIn(f.owed, id);
  const at = (kind: 'stop_loss' | 'take_profit') => exits.find((one) => one.kind === kind)?.triggerPrice ?? 'none';
  const open = {
    do: 'open',
    market: f.market.symbol,
    side: order.side === 'buy' ? 'long' : 'short',
    size: { in: 'base', amount: size },
    when: to,
    kind: order.type === 'limit' ? 'limit' : 'market',
    ...(order.type === 'limit' ? { price: str(add(dec(order.price)!, moved)) } : {}),
    stop: at('stop_loss'),
    target: at('take_profit'),
  } as const;
  const fresh = plan(open, withoutIt(f, order));
  if (!fresh.ok) return fresh;
  const { ending: _ending, ...made } = fresh.plan;
  const says = [
    ...(moved === ZERO ? [] : [`from ${shown(was)} to ${shown(to)}`]),
    ...(size === canonical(order.amount) ? [] : [`from ${shown(order.amount)} to ${shown(size)} ${coin}`]),
  ].join(', and ');
  const words = `Change your ${coin} order that waits for its price: ${says}. ${made.words} The old order is cancelled first, then the new one is placed.`;
  return {
    ok: true,
    plan: {
      ...made,
      words,
      steps: [
        { ...cancelStep(f, [id], `The old order at ${shown(was)} is cancelled.`, false), mustCancel: true },
        ...made.steps.map((step): Step =>
          step.do === 'order'
            ? {
                ...step,
                without: "The new order wasn't placed.",
                intent: { ...step.intent, clientOrderKey: keys.replacement(f.owner, f.market.symbol, newDraft()) },
                replaces: { id, filled: orderFill(order) },
              }
            : step,
        ),
      ],
      again: (now) => {
        const there = orderIn(now, id);
        if (!there) return GONE;
        if (!waitsToEnter(there) || dec(there.trigger!.price) !== dec(was) || dec(there.amount) !== dec(order.amount)) return CHANGED;
        return made.again(withoutIt(now, there));
      },
    },
  };
}

/** By the rules of a new order of the same kind. It has to keep waiting: one that would trade at once is a market order. */
export function judge(
  order: VenueOrder,
  {
    price,
    left,
    stop,
    target,
    targets = [],
    trail,
  }: { price: string; left: string; stop?: string; target?: string; targets?: readonly Aim[]; trail?: Trail | undefined },
  f: Facts,
): Refusal | { preview: Preview; before: (preview: Preview) => Preview; ending?: OpenOrder['ending']; exits?: readonly ExitLeg[] } {
  const market = f.market.symbol;
  const coin = coinOf(market);
  if (isCoin(f)) return judgeOwned(order, { price, left }, f);
  // It stays one that can only wait, and keeps the lower fee of that.
  const post = order.timeInForce === 'ALO' ? { lasts: 'maker only' as const } : {};
  const {
    problems,
    order: fine,
    preview,
  } = order.reduceOnly
    ? judgeClose({ do: 'close', market, share: '1', kind: 'limit', price, ...post }, f, left)
    : judgeOpen(
        {
          do: 'open',
          market,
          side: order.side === 'buy' ? 'long' : 'short',
          size: { in: 'base', amount: left },
          kind: 'limit',
          price,
          stop: stop ?? 'none',
          target: target ?? 'none',
          ...(inParts(targets) ? { targets } : {}),
          ...(trail ? { trail } : {}),
          ...post,
        },
        f,
      );
  const held = positionIn(f);
  if (problems.some((one) => one.code === 'next.opposite_position'))
    return {
      refused: 'next.opposite_position',
      words: `You are ${held?.side} ${coin}, and this order goes the other way. Cancel it, or close with a limit.`,
    };
  if (order.reduceOnly && held && compare(dec(left)!, dec(held.size)!) > 0 && compare(dec(left)!, dec(order.remaining) ?? ZERO) > 0)
    return { refused: 'next.closes_too_much', words: `You have ${shown(held.size)} ${coin} open, so it can't close more.` };
  if (!fine) return first(problems as readonly Found[])!;
  if (!fine.rests) return AT_ONCE(price);
  const now = blank(f);
  // The figures before the change are those with the order as it is.
  const [free, others, keeps] = [dec(now.before.free), dec(now.before.marginUsed), freed([order], { ...f, orders: [...f.orders, order] })];
  const had = free === null || keeps === null ? null : sub(free, keeps);
  // Below zero the exchange says zero.
  const was = { ...now.before, free: had === null ? null : str(had > ZERO ? had : ZERO) };
  const before = {
    ...was,
    marginUsed: others === null || keeps === null ? null : asideAt(add(others, keeps), was, dec(f.summary?.usedMargin), f),
  };
  return { preview, before: (made) => ({ ...made, before }), ...('ending' in fine ? { ending: fine.ending, exits: fine.exits } : {}) };
}

const AT_ONCE = (price: string): Refusal => ({
  refused: 'next.fills_at_once',
  words: `At ${shown(price)} it would trade at once. Use a market order for that.`,
});
/** The same for an order that buys or sells a coin. */
function judgeOwned(order: VenueOrder, { price, left }: { price: string; left: string }, f: Facts): ReturnType<typeof judge> {
  const {
    problems,
    order: fine,
    preview,
  } = judgeCoin(
    {
      do: 'open',
      market: f.market.symbol,
      side: order.side === 'buy' ? 'long' : 'short',
      size: { in: 'base', amount: left },
      kind: 'limit',
      price,
      stop: 'none',
      target: 'none',
    },
    f,
  );
  if (!fine) return first(problems)!;
  if (!fine.rests) return AT_ONCE(price);
  // The figures before the change are those with the order as it is: what it keeps aside is a coin for a sale, and dollars for a purchase.
  const [free, aside, locked] = [dec(preview.before.free), dec(preview.before.marginUsed), dec(order.locked) ?? ZERO];
  const before =
    free === null || aside === null || order.side === 'sell'
      ? preview.before
      : { ...preview.before, free: str(sub(free, locked)), marginUsed: str(add(aside, locked)) };
  return { preview, before: (made) => ({ ...made, before }) };
}

/** A stop or a target of a position: moving it has its own rules and its own way, and only one of each. */
function moveExit(draft: Change, order: VenueOrder, f: Facts): Planned {
  const kind = kindOf(order.trigger!.role);
  if (order.waitsForEntry)
    return no('next.not_here', `This ${kind} waits for its order to fill. Cancel that order and place it again with the ${kind} you want.`);
  if (draft.size !== undefined && compare(dec(draft.size) ?? ZERO, dec(order.amount) ?? ZERO) !== 0)
    return no('next.not_here', `A ${kind} covers the whole position. Close a part of the position instead.`);
  if (draft.price === undefined) return no('next.no_change', 'Say where it should go.');
  const to = draft.price;
  // Of several only the one that was taken hold of moves: the others keep their price and their part.
  const mine = f.orders.filter(
    (o) => o.symbol === order.symbol && o.trigger && isExit(o) && !o.waitsForEntry && kindOf(o.trigger.role) === kind,
  );
  const [trail, position] = [trailOf(order), positionIn(f)];
  // A target for a part goes on closing that part, also as the last one that stands.
  const part = kind === 'target' && position !== null && compare(dec(order.remaining) ?? ZERO, dec(position.size) ?? ZERO) < 0;
  const of = mine.length > 1 || part ? { of: draft.orderId } : {};
  if (trail && kind === 'stop' && position && f.market.mark.known) {
    // It keeps following: where it is put says how far behind.
    const next = trailTo(trail, position.side, f.market.mark.value, to);
    if (next) return plan({ do: 'protect', market: f.market.symbol, stop: to, trail: next, target: 'keep', ...of }, f);
  }
  return plan(
    { do: 'protect', market: f.market.symbol, stop: kind === 'stop' ? to : 'keep', target: kind === 'target' ? to : 'keep', ...of },
    f,
  );
}
