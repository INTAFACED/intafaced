import { add, compare, dec, div2, str, sub, ZERO } from './amounts';
import {
  canonical,
  draftId,
  entryKeyOf,
  keys,
  sentTogether,
  type ExitLeg,
  type OrderIntent,
  type SentTogether,
  type VenueBestPrices,
  type VenueIntent,
  type VenueOrder,
  type VenuePosition,
} from '../../../features/trade/plain';
import type { Draft, Preview } from '../../plug';
import type { Depth } from './cost';
import { positionIn, type Facts } from './facts';
import { blank, exitsOn, judgeClose, judgeOpen, judgeProtect, leverageFor, protectionIn, type ExitChange, type Found } from './rules';
import { cents, coinOf, shown, type Refusal } from './words';

/** What sending does, one step after another. Each may leave the browser once, and each gets an answer of its own. */
export type Step = { readonly words: string } & (
  | { readonly do: 'order'; readonly intent: OrderIntent; readonly together: SentTogether | null }
  | {
      readonly do: 'act';
      readonly intent: VenueIntent;
      readonly key: string;
      /** The orders that are gone when it worked. */
      readonly gone: readonly string[];
      /** The review said that a stop goes with it. */
      readonly removesStop: boolean;
    }
  | { readonly do: 'exit'; readonly role: ExitLeg[0]; readonly side: 'buy' | 'sell'; readonly size: string; readonly at: string }
  | { readonly do: 'move'; readonly order: VenueOrder; readonly at: string }
  /** After a close: what it leaves behind goes too, so that no old stop sits on the next position. */
  | { readonly do: 'sweep'; readonly orders: 'cancel' | 'keep'; /** Nothing should be open any more. */ readonly whole: boolean }
);

export interface Plan {
  readonly market: string;
  readonly preview: Preview;
  readonly words: string;
  readonly steps: readonly Step[];
  /** It uses money that another order may use at the same moment, so such orders go one after another. */
  readonly spends: boolean;
  /** It can only make a position smaller: a read that fails never stops it. */
  readonly closes: boolean;
  /** Judged again on what is true just before sending. Null: it still holds. */
  readonly again: (now: Facts) => Refusal | null;
}

let counter = 0;
const newDraft = () => draftId(Date.now(), counter++);

export const first = (problems: readonly Found[]): Refusal | null => {
  const worst = problems.find((one) => one.weight === 'stops');
  return worst ? { refused: worst.code, words: worst.words } : null;
};

const MOVED: Refusal = {
  refused: 'next.price_moved',
  words: 'The price has moved too far since your review. Nothing was sent. Review it again.',
};
const CHANGED: Refusal = {
  refused: 'next.account_changed',
  words: 'Your account has changed since your review. Nothing was sent. Review it again.',
};

/**
 * A market order may still go while the best price kept half of the way to its worst price free. Past that, the review no
 * longer describes what would happen.
 */
function pastHalf(side: 'buy' | 'sell', worst: string, then: VenueBestPrices, now: VenueBestPrices): boolean {
  const at = (best: VenueBestPrices) => dec(side === 'buy' ? best.ask : best.bid);
  const before = at(then);
  const today = at(now);
  if (before === null || today === null) return true;
  const middle = div2(add(before, dec(worst) ?? ZERO));
  return side === 'buy' ? today > middle : today < middle;
}

const same = (a: VenuePosition | null, b: VenuePosition | null) =>
  a === null || b === null ? a === b : a.side === b.side && compare(dec(a.size) ?? ZERO, dec(b.size) ?? ZERO) === 0;
const restingIds = (f: Facts) =>
  f.orders
    .filter((o) => o.symbol === f.market.symbol)
    .map((o) => `${o.venueClientOrderId ?? o.venueOrderId}:${canonical(o.remaining)}:${o.trigger ? canonical(o.trigger.price) : ''}`)
    .sort()
    .join();
const unchanged = (then: Facts, now: Facts) => same(positionIn(then), positionIn(now)) && restingIds(then) === restingIds(now);

type Planned = { readonly ok: true; readonly plan: Plan } | { readonly ok: false; readonly refusal: Refusal };
const no = (refused: string, words: string): Planned => ({ ok: false, refusal: { refused, words } });

export function plan(draft: Draft, f: Facts, depth: Depth | null = null): Planned {
  switch (draft.do) {
    case 'open':
      return planOpen(draft, f, depth);
    case 'close':
      return planClose(draft, f);
    case 'protect':
      return planProtect(draft, f);
    case 'cancel':
      return planCancel(draft, f);
    case 'leverage':
      return planLeverage(draft, f);
    default:
      return no('next.not_here', "This page can't do that.");
  }
}

const cancelStep = (f: Facts, ids: readonly string[], words: string, removesStop: boolean): Step => ({
  do: 'act',
  words,
  intent: { kind: 'cancel_orders', orders: ids.map((id) => ({ symbol: f.market.symbol, venueClientOrderId: id })) },
  key: keys.cancelBatch(f.owner, newDraft()),
  gone: ids,
  removesStop,
});
const leverageStep = (f: Facts, { leverageBps, marginMode }: NonNullable<Facts['leverage']>): Step => ({
  do: 'act',
  words: `Set your leverage in ${coinOf(f.market.symbol)} to ${leverageBps / 10_000}x, ${marginMode} margin.`,
  intent: { kind: 'update_leverage', symbol: f.market.symbol, leverageBps, marginMode },
  key: keys.leverage(f.owner, f.market.symbol, marginMode, leverageBps, newDraft()),
  gone: [],
  removesStop: false,
});

/** Stops and targets that rest although nothing is open: left over from a position that is gone. */
export const leftovers = (f: Pick<Facts, 'orders' | 'market'>): VenueOrder[] =>
  f.orders.filter((o) => o.symbol === f.market.symbol && o.reduceOnly && o.trigger?.state === 'waiting' && !o.waitsForEntry);

function planOpen(draft: Extract<Draft, { do: 'open' }>, f: Facts, depth: Depth | null): Planned {
  const { problems, order, preview } = judgeOpen(draft, f, depth);
  if (!order) return { ok: false, refusal: first(problems)! };
  const { market, status, owner } = f;
  const coin = coinOf(market.symbol);
  const base = keys.order(owner, market.symbol, newDraft());
  const intent: OrderIntent = {
    kind: 'place_order',
    symbol: market.symbol,
    side: order.side,
    type: order.type,
    amount: order.size,
    price: order.price,
    timeInForce: order.type === 'market' ? 'IOC' : 'GTC',
    reduceOnly: false,
    clientOrderKey: order.exits.length > 0 ? entryKeyOf(base) : base,
    builderFee: null,
  };
  const together = order.exits.length > 0 ? sentTogether(intent, order.exits, { status, market }) : null;
  if (order.exits.length > 0 && !together)
    return no(
      'next.stop_not_together',
      "The exchange can't take this order together with its stop right now, so it isn't sent without one.",
    );
  const stop = order.exits.find(([kind]) => kind === 'stop_loss')?.[1];
  const target = order.exits.find(([kind]) => kind === 'take_profit')?.[1];
  const buys = order.side === 'buy' ? 'Buy' : 'Sell';
  const entry =
    order.type === 'market'
      ? `${buys} ${shown(order.size)} ${coin} at market, ${order.side === 'buy' ? 'at no more' : 'at no less'} than ${shown(order.price)}.`
      : `${buys} ${shown(order.size)} ${coin} at ${shown(order.price)} or better.`;
  const steps: Step[] = [];
  const old = positionIn(f) ? [] : leftovers(f);
  const oldIds = old.map((o) => o.venueClientOrderId).filter((id) => id !== null);
  if (oldIds.length < old.length)
    return no(
      'next.exit_not_ours',
      `An old stop still rests in ${coin} and wasn't set here. Cancel it where you set it, or it would sit on this trade.`,
    );
  if (old.length > 0)
    steps.push(
      cancelStep(
        f,
        oldIds,
        `The old ${old.length === 1 ? 'stop or target' : 'stops and targets'} in ${coin} ${old.length === 1 ? 'goes' : 'go'} first.`,
        true,
      ),
    );
  const wanted = leverageFor(draft, f);
  if (wanted.changes && wanted.leverage) steps.push(leverageStep(f, wanted.leverage));
  const before = steps.map((step) => step.words);
  const lost = order.atStop?.money ? cents(order.atStop.money).replace('-', '') : null;
  const fees = order.atStop?.afterFees ? 'fees included' : "before fees: what you pay in fees can't be read right now";
  const costs = lost
    ? `: if it fires there, ${preview.effect === 'adds' ? 'this order loses' : 'you lose'} about ${lost} ${market.quoteAsset}, ${fees}`
    : '';
  steps.push({ do: 'order', words: entry, intent, together });
  const words = [
    ...before,
    entry,
    stop ? `Stop at ${shown(stop)}${costs}.` : 'It has no stop.',
    ...(target ? [`Target at ${shown(target)}.`] : []),
  ].join(' ');
  const fixed = { ...draft, size: { in: 'base', amount: order.size } } as const;
  return {
    ok: true,
    plan: {
      market: market.symbol,
      preview,
      words,
      steps,
      spends: true,
      closes: false,
      again: (now) => {
        if (!unchanged(f, now)) return CHANGED;
        if (order.type === 'market' && (!f.best || !now.best || pastHalf(order.side, order.price, f.best, now.best))) return MOVED;
        return first(judgeOpen(fixed, now).problems);
      },
    },
  };
}

function planClose(draft: Extract<Draft, { do: 'close' }>, f: Facts): Planned {
  const { problems, order, preview } = judgeClose(draft, f);
  if (!order) return { ok: false, refusal: first(problems)! };
  const { market, owner } = f;
  const coin = coinOf(market.symbol);
  const intent: OrderIntent = {
    kind: 'place_order',
    symbol: market.symbol,
    side: order.side,
    type: order.type,
    amount: order.size,
    price: order.price,
    timeInForce: 'IOC',
    reduceOnly: true,
    clientOrderKey: keys.close(owner, market.symbol, newDraft()),
    builderFee: null,
  };
  const bound = order.side === 'sell' ? 'at no less' : 'at no more';
  const close = order.whole
    ? `Close all of your ${coin} ${order.position.side}, ${shown(order.size)} ${coin}, at market, ${bound} than ${shown(order.price)}.`
    : `Close ${shown(order.size)} of your ${shown(order.position.size)} ${coin} ${order.position.side} at market, ${bound} than ${shown(order.price)}.`;
  const orders = draft.orders ?? 'keep';
  const resting = f.orders.filter((o) => o.symbol === market.symbol && !o.reduceOnly).length;
  const made = order.earns?.amount ?? order.result;
  const fees = order.earns === null ? 'before fees' : order.earns?.whole ? 'fees included' : 'the fee of closing included';
  const words = [
    close,
    `At the price now ${order.earns?.whole ? 'the whole trade' : 'that'} ${made.startsWith('-') ? 'loses' : 'makes'} about ${cents(made).replace('-', '')} ${market.quoteAsset}, ${fees}.`,
    ...(preview.removes?.length ? [`Its ${preview.removes.join(' and ')} ${preview.removes.length > 1 ? 'go' : 'goes'} with it.`] : []),
    ...(resting > 0
      ? [
          orders === 'cancel'
            ? `Your ${resting} resting ${coin} ${resting === 1 ? 'order is' : 'orders are'} cancelled too.`
            : `Your ${resting} resting ${coin} ${resting === 1 ? 'order stays' : 'orders stay'}, and can open a new position.`,
        ]
      : []),
  ].join(' ');
  return {
    ok: true,
    plan: {
      market: market.symbol,
      preview,
      words,
      steps: [
        { do: 'order', words: close, intent, together: null },
        ...(order.whole || orders === 'cancel'
          ? [{ do: 'sweep', words: `What still rested in ${coin} is cancelled.`, orders, whole: order.whole } as const]
          : []),
      ],
      spends: false,
      closes: true,
      again: (now) => {
        if (!same(positionIn(f), positionIn(now))) return CHANGED;
        if (f.best && now.best && pastHalf(order.side, order.price, f.best, now.best)) return MOVED;
        return first(judgeClose(draft, now).problems);
      },
    },
  };
}

const idOf = (order: VenueOrder) => order.venueClientOrderId;

function planProtect(draft: Extract<Draft, { do: 'protect' }>, f: Facts): Planned {
  const { problems, order, preview } = judgeProtect(draft, f);
  if (!order) return { ok: false, refusal: first(problems)! };
  const { market } = f;
  const { position, changes } = order;
  const coin = coinOf(market.symbol);
  const nameless = changes.some((one) => one.kind !== 'place' && idOf(one.order) === null);
  if (nameless) return no('next.exit_not_ours', `One of the stops on ${coin} wasn't set here, so it can't be changed here.`);
  const side = position.side === 'long' ? 'sell' : 'buy';
  const name = (role: ExitLeg[0]) => (role === 'stop_loss' ? 'stop' : 'target');
  const say = (one: ExitChange): string => {
    const what = `the ${name(one.role)} of your ${coin} ${position.side}`;
    if (one.kind === 'move') return `Move ${what} from ${shown(one.order.trigger!.price)} to ${shown(one.at)}.`;
    if (one.kind === 'place') return `Set ${what} at ${shown(one.at)}, for all of it.`;
    return `Take the ${name(one.role)} at ${shown(one.order.trigger!.price)} off your ${coin} ${position.side}.`;
  };
  const replaced = (one: ExitChange) => one.kind === 'drop' && changes.some((other) => other.kind === 'place' && other.role === one.role);
  const step = (change: ExitChange): Step => {
    if (change.kind === 'place') return { do: 'exit', words: say(change), role: change.role, side, size: position.size, at: change.at };
    if (change.kind === 'move') return { do: 'move', words: say(change), order: change.order, at: change.at };
    return cancelStep(f, [idOf(change.order)!], say(change), change.role === 'stop_loss');
  };
  const bare = draft.stop === 'none' && preview.removes?.includes('stop');
  return {
    ok: true,
    plan: {
      market: market.symbol,
      preview,
      words: [...changes.filter((one) => !replaced(one)).map(say), ...(bare ? ['Your position then has no stop.'] : [])].join(' '),
      steps: changes.map(step),
      spends: false,
      closes: false,
      again: (now) => (unchanged(f, now) ? first(judgeProtect(draft, now).problems) : CHANGED),
    },
  };
}

function planCancel(draft: Extract<Draft, { do: 'cancel' }>, f: Facts): Planned {
  const { market } = f;
  const coin = coinOf(market.symbol);
  const wanted = f.orders.filter(
    (o) =>
      o.symbol === market.symbol &&
      (draft.orders === 'all'
        ? !o.trigger && !o.reduceOnly
        : draft.orders.some((id) => id === o.venueClientOrderId || id === o.venueOrderId)),
  );
  const ids = wanted.map(idOf).filter((id) => id !== null);
  if (wanted.length === 0) return no('next.no_such_order', 'That order is no longer open.');
  if (ids.length !== wanted.length)
    return no('next.order_not_ours', "One of these orders wasn't placed here, so it can't be cancelled here.");
  const position = positionIn(f);
  const left = position ? protectionIn({ ...f, orders: f.orders.filter((o) => !wanted.includes(o)) }, position) : [];
  const removes = position ? protectionIn(f, position).filter((kind) => !left.includes(kind)) : [];
  const words = [
    ids.length === 1
      ? `Cancel your ${coin} order at ${shown(wanted[0]!.trigger?.price ?? wanted[0]!.price)}.`
      : `Cancel ${ids.length} ${coin} orders.`,
    ...(draft.orders === 'all' && position && left.length > 0
      ? [`The ${left.join(' and ')} on your position ${left.length > 1 ? 'stay' : 'stays'}.`]
      : []),
    ...(removes.includes('stop') ? ['Your position then has no stop.'] : []),
  ].join(' ');
  return {
    ok: true,
    plan: {
      market: market.symbol,
      preview: { ...blank(f), removes },
      words,
      steps: [cancelStep(f, ids, words, removes.includes('stop'))],
      spends: false,
      closes: false,
      again: (now) => {
        const open = now.orders.filter((o) => ids.includes(o.venueClientOrderId ?? ''));
        return open.length === 0 ? { refused: 'next.no_such_order', words: 'That order is no longer open. Nothing was sent.' } : null;
      },
    },
  };
}

function planLeverage(draft: Extract<Draft, { do: 'leverage' }>, f: Facts): Planned {
  const { market } = f;
  const coin = coinOf(market.symbol);
  if (!/^[1-9]\d{0,3}$/.test(draft.leverage)) return no('next.leverage_whole', 'Leverage is a whole number, 1 or more.');
  const leverageBps = Number(draft.leverage) * 10_000;
  if (market.maxLeverageBps !== null && leverageBps > market.maxLeverageBps)
    return no('next.leverage_too_high', `${coin} allows up to ${market.maxLeverageBps / 10_000}x.`);
  if (!market.marginModes.includes(draft.marginMode)) return no('next.margin_mode', `${coin} doesn't offer ${draft.marginMode} margin.`);
  const step = leverageStep(f, { symbol: market.symbol, leverageBps, marginMode: draft.marginMode });
  return {
    ok: true,
    plan: { market: market.symbol, preview: blank(f), words: step.words, steps: [step], spends: true, closes: false, again: () => null },
  };
}

/** What a stop has to cover once an order is in: the whole position, less what its resting stops cover already. */
export function stillOpen(position: VenuePosition, orders: readonly VenueOrder[]): string | null {
  const resting = exitsOn(position, orders, 'stop_loss').reduce((sum, o) => add(sum, dec(o.remaining) ?? ZERO), ZERO);
  const rest = sub(dec(position.size) ?? ZERO, resting);
  return rest > ZERO ? str(rest) : null;
}
