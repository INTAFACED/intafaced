import type { SpreadRequest } from '@intafaced/contracts/trade-spread-procedures';
import { rarerNow } from './rarer-later';
import { add, compare, dec, div2, str, sub, ZERO } from './amounts';
import { asideAt, asideBefore, freed } from './aside';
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
import type { VenuePreview } from '../../../features/trade/venue-api';
import type { Aim, Draft, Order, Preview, Side, Trail } from '../../plug';
import { stopCap, stopNoun } from '../../base/stop-words';
import type { Depth } from './cost';
import { dollarsIn, freeAfter, freesIn, keepMore, positionIn, shifted, type Facts, type Frees } from './facts';
import { exitsOf, exitsOnceIn, isExit, kindOf, waitsToEnter } from './guards';
import { amongWords, keepSteps, restsOf, restWords } from './keep';
import {
  blank,
  coverWords,
  heldTooMuch,
  judgeClose,
  judgeOpen,
  judgeProtect,
  leverageFor,
  leveragePreview,
  protectionIn,
  reachOf,
  riskAt,
  standing,
  stopsOn,
  type ExitChange,
  type Found,
  type KeptShares,
  type OpenOrder,
} from './rules';
import { getsCents, paysCents } from '../moves/coin-figures';
import { wayOf } from '../our-fee';
import { noBetter } from '../../base/cents';
import { nearStep } from './so-far';
import { OVER_TIME } from '../../base/spread';
import { entriesOf, targetWords, type EntryPart } from './targets';
import { stillWords, trailOf, trailWords } from './trail';
import { paidIn } from './names';
import { cents, coinOf, shown, type Refusal } from './words';

/** One order of several that move in one press: the two steps that move it share this. Whatever becomes of it holds up no other. */
export interface Moving {
  readonly id: string;
  /** "buy 0.1 BTC at 44,310", as it was reviewed. */
  readonly name: string;
  /** "44,355" */
  readonly to: string;
  /** "buy 0.1 BTC at 44,355", the one that takes its place. */
  readonly fresh: string;
  /** What of it had filled when it was reviewed. */
  readonly filled: Order['filled'];
  /** The new order itself, by what makes two orders the same. */
  readonly terms: string;
  /** Asked right before the old one goes. Null: it is as it was reviewed, and the new one may be placed. */
  readonly still: (now: Facts) => Refusal | null;
}

/**
 * One order of a ladder, or of an entry that leaves in one part for each target: which one it is, and what the review called it ("buy 0.01 BTC at 49,500").
 * It leaves only once every one before it was taken.
 */
export interface RungOf {
  readonly index: number;
  readonly of: number;
  readonly name: string;
}
/** What an order of a ladder is called wherever it is told what became of it. */
export const rungName = ({ index, of, name }: RungOf): string => `Order ${index} of ${of} (${name})`;

/** What sending does, one step after another. Each may leave the browser once, and each gets an answer of its own. */
export type Step = {
  readonly words: string;
  readonly moves?: Moving;
  readonly rung?: RungOf;
  /** What is true when it doesn't go out: it was refused, or something before it was. */
  readonly without?: string;
} & (
  | {
      readonly do: 'order';
      readonly intent: OrderIntent;
      readonly together: SentTogether | null;
      readonly spread?: SpreadRequest;
      /** Goes only when this order is gone and nothing more of it has filled. Else one press would trade twice. */
      readonly replaces?: { readonly id: string; readonly filled: Order['filled'] };
      /** Goes only when nothing is open in this market any more. */
      readonly onceFlat?: true;
      /** The exchange must confirm this setting after a change and before each order of a ladder. */
      readonly onceSet?: Standing;
    }
  | {
      readonly do: 'act';
      readonly intent: VenueIntent;
      readonly key: string;
      /** The orders that are gone when it worked. */
      readonly gone: readonly string[];
      /** The review said that a stop goes with it. */
      readonly removesStop: boolean;
      /** The person asked for this cancel itself: they hear it when an order was gone already, and one never waits for another. */
      readonly asked?: true;
      /** A new order takes its place, so it isn't enough that the old one is gone: this has to be what ended it. */
      readonly mustCancel?: true;
    }
  /** `after`: once less than this is open, for what is still open then. */
  | {
      readonly do: 'exit';
      readonly role: ExitLeg[0];
      readonly side: 'buy' | 'sell';
      readonly size: string;
      readonly at: string;
      /** It follows the price from there, and the exchange moves it. */
      readonly trail?: Trail;
      /** The ones whose place it takes. They are cancelled by a step of its own, once this one stands. */
      readonly replaces?: string | readonly string[];
      /** It guards what the orders before it in this press opened: for no more than what filled of them. */
      readonly ofFilled?: true;
      readonly after?: string;
      /** One of several targets that keep their shares: which one, and all of them, so that it closes its share of what is open by then. */
      readonly share?: { readonly at: number; readonly of: readonly Aim[]; readonly lot: string };
    }
  | { readonly do: 'move'; readonly order: VenueOrder; readonly at: string; readonly after?: string }
  /** After a cancel: the part of that order that filled keeps this stop or target. It looks first, and sets only what isn't there. */
  | {
      readonly do: 'keep';
      readonly role: ExitLeg[0];
      readonly at: string;
      readonly trail?: Trail;
      /** One of several targets, or one for a part: how much it closes. */
      readonly part?: string;
      readonly entry: string;
      readonly entrySide: 'buy' | 'sell';
      readonly entryAt: string;
      /** Our engine has it on its list, so setting it is its job first. */
      readonly engine: boolean;
    }
  /** After a close: what it leaves behind goes too, so that no old stop sits on the next position. */
  | { readonly do: 'sweep'; readonly orders: 'cancel' | 'keep'; /** Nothing should be open any more. */ readonly whole: boolean }
);

export interface Plan {
  readonly market: string;
  readonly preview: Preview;
  /** Only where money lies apart: the part that the account's figures in this review are of (`behindMarket`), and its dollar. */
  readonly behind?: {
    readonly part: string;
    readonly asset: string;
    /** Its figures were brought into dollars with this. Null: not known. */ readonly rate?: string | null;
  };
  /** What a close or a cancel sets free, for a review that adds up several markets. */
  readonly frees?: Frees;
  readonly words: string;
  /** What a cancel leaves open, for a review that says one thing about several markets. */
  readonly keeps?: readonly string[];
  /** Waiting exits that end together with cancelled entries, for a review across several markets. */
  readonly attached?: readonly string[];
  readonly steps: readonly Step[];
  /** It uses money that another order may use at the same moment, so such orders go one after another. */
  readonly spends: boolean;
  /** It can only make a position smaller: a read that fails never stops it. */
  readonly closes: boolean;
  /** Judged again on what is true just before sending. Null: it still holds. */
  readonly again: (now: Facts) => Refusal | null;
  /** Only for the most of a margin: what goes now, asked once, right before it is sent. Under the key of the review, and never more than it said. */
  readonly goesNow?: (now: Facts) => Pick<Plan, 'steps' | 'words'> | Refusal;
  /** The same review where the exchange itself says at which price it would close the position by force afterwards. Null: at none. */
  readonly ending?: (end: string | null) => Pick<Plan, 'preview' | 'words'>;
  /** Only for a coin: the same review with what the exchange itself says it takes, or why it can't go. */
  readonly coinQuote?: VenuePreview;
  readonly priced?: (its: VenuePreview, now?: Facts) => Pick<Plan, 'preview' | 'words'> | Refusal;
}

type Standing = NonNullable<Facts['leverage']>;
export const sameSetting = (a: Standing | null, b: Standing | null): boolean =>
  a?.leverageBps === b?.leverageBps && a?.marginMode === b?.marginMode;

let counter = 0;
export const newDraft = () => draftId(Date.now(), counter++);

export const first = (problems: readonly Found[]): Refusal | null => {
  const worst = problems.find((one) => one.weight === 'stops');
  return worst ? { refused: worst.code, words: worst.words, ...(worst.allow ? { allow: worst.allow } : {}) } : null;
};

export const MOVED: Refusal = {
  refused: 'next.price_moved',
  words: 'The price has moved too far since your review. Nothing was sent. Review it again.',
};
export const CHANGED: Refusal = {
  refused: 'next.account_changed',
  words: 'Your account has changed since your review. Nothing was sent. Review it again.',
};
/** Check the starting setting even when a later step will change it. The position can move before the market read catches up. */
export function settingMoved(then: Facts, now: Facts, sets = false): Refusal | null {
  if (!now.leverage && (then.leverage || sets))
    return { refused: 'next.leverage_unread', words: "The leverage can't be read right now. Nothing was sent. Try again in a moment." };
  return sameSetting(then.leverage, now.leverage) && sameSetting(positionIn(then), positionIn(now)) ? null : CHANGED;
}

/**
 * A market order may still go while the best price kept half of the way to its worst price free. Past that, the review no
 * longer describes what would happen.
 */
export function pastHalf(side: 'buy' | 'sell', worst: string, then: VenueBestPrices, now: VenueBestPrices): boolean {
  const at = (best: VenueBestPrices) => dec(side === 'buy' ? best.ask : best.bid);
  const before = at(then);
  const today = at(now);
  if (before === null || today === null) return true;
  const middle = div2(add(before, dec(worst) ?? ZERO));
  return side === 'buy' ? today > middle : today < middle;
}

export const same = (a: VenuePosition | null, b: VenuePosition | null) =>
  a === null || b === null ? a === b : a.side === b.side && compare(dec(a.size) ?? ZERO, dec(b.size) ?? ZERO) === 0;
/**
 * The same position with the same money behind it. Money that went into one with its own margin, or out of it, moves the price at which the exchange
 * closes it. Asked only of what adds to a position: a close or a stop never waits for this.
 */
export const sameBehind = (a: VenuePosition | null, b: VenuePosition | null) =>
  same(a, b) &&
  (a === null ||
    b === null ||
    (a.marginMode === b.marginMode && (a.marginMode === 'cross' || compare(dec(a.margin) ?? ZERO, dec(b.margin) ?? ZERO) === 0)));
const restingIds = (f: Facts, exitsOnly = false) =>
  f.orders
    .filter((o) => o.symbol === f.market.symbol && (!exitsOnly || o.trigger))
    .map((o) => {
      // A fired exit can still be open for its full size, but it no longer guards the position.
      const exit = o.trigger
        ? [canonical(o.trigger.price), o.trigger.state, o.trigger.role, o.side, o.reduceOnly, !!o.waitsForEntry].join(':')
        : '';
      return `${o.venueClientOrderId ?? o.venueOrderId}:${canonical(o.remaining)}:${exit}`;
    })
    .sort()
    .join();
export const unchanged = (then: Facts, now: Facts, exitsOnly = false) =>
  same(positionIn(then), positionIn(now)) && restingIds(then, exitsOnly) === restingIds(now, exitsOnly);

export type Planned = { readonly ok: true; readonly plan: Plan } | { readonly ok: false; readonly refusal: Refusal };
export const no = (refused: string, words: string): Planned => ({ ok: false, refusal: { refused, words } });

/** A draft that needs no other one. `planOf` also knows those that are made of these. */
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

export const cancelStep = (f: Facts, ids: readonly string[], words: string, removesStop: boolean): Extract<Step, { do: 'act' }> => ({
  do: 'act',
  words,
  intent: { kind: 'cancel_orders', orders: ids.map((id) => ({ symbol: f.market.symbol, venueClientOrderId: id })) },
  key: keys.cancelBatch(f.owner, newDraft()),
  gone: ids,
  removesStop,
});
const leverageSaid = ({ leverageBps, marginMode }: Omit<NonNullable<Facts['leverage']>, 'symbol'>): string =>
  `${leverageBps / 10_000}×, ${marginMode} margin`;
/** The leverage and the margin an order that opens goes out with, also where it changes neither. `again` holds the order to them. */
export function leverageWords(f: Facts, { leverage, changes }: ReturnType<typeof leverageFor>): string {
  const goes = changes ? leverage : (positionIn(f) ?? leverage);
  const its = `Your leverage in ${coinOf(f.market.symbol)}`;
  return goes ? `${its} ${changes ? 'becomes' : 'stays'} ${leverageSaid(goes)}.` : `${its} can't be read right now.`;
}
const setsLeverage = (step: Step): boolean => step.do === 'act' && step.intent.kind === 'update_leverage';
const leverageStep = (f: Facts, { leverageBps, marginMode }: NonNullable<Facts['leverage']>): Step => ({
  do: 'act',
  words: `Set your leverage in ${coinOf(f.market.symbol)} to ${leverageSaid({ leverageBps, marginMode })}.`,
  intent: { kind: 'update_leverage', symbol: f.market.symbol, leverageBps, marginMode },
  key: keys.leverage(f.owner, f.market.symbol, marginMode, leverageBps, newDraft()),
  gone: [],
  removesStop: false,
});

/** What another leverage does to the own orders that wait there already, whatever becomes of a new one. */
function keepsThen(f: Facts, to: NonNullable<Facts['leverage']>): string[] {
  const { many, more } = keepMore(f, to);
  const one = many === 1;
  const those = `Your ${one ? '' : `${many} `}resting ${coinOf(f.market.symbol)} ${one ? 'order then keeps' : 'orders then keep'}`;
  if (more === null) return [`${those} another amount aside, and only the exchange knows how much.`];
  const said = more > ZERO ? paysCents(more) : getsCents(-more);
  return said === '0.00' ? [] : [`${those} ${said} ${paidIn(f.market)} ${more > ZERO ? 'more' : 'less'} aside.`];
}

/** Why less is taken than the margin of an order that waits: the exchange counts the larger side of a market only. */
export function sharesSaid({ shares }: Pick<Preview, 'shares'>, side: 'buy' | 'sell', quote: string): string[] {
  const said = shares ? getsCents(dec(shares)!) : '0.00';
  return said === '0.00'
    ? []
    : [`${said} ${quote} of its margin is already kept aside for your waiting ${side === 'buy' ? 'sales' : 'purchases'}.`];
}

/** What only closes and rests although nothing is open: left over from a position that is gone. It would close a part of the next one. */
export const leftovers = (f: Pick<Facts, 'orders' | 'market'>): VenueOrder[] =>
  f.orders.filter((o) => o.symbol === f.market.symbol && o.reduceOnly && !o.waitsForEntry && (!o.trigger || o.trigger.state === 'waiting'));

/** What goes before an order that opens something: what an old trade left behind here is cancelled, and the leverage is set. */
export function goesFirst(
  draft: Parameters<typeof leverageFor>[0],
  f: Facts,
): { steps: Step[]; wanted: ReturnType<typeof leverageFor>; keeps: string[] } | Refusal {
  const coin = coinOf(f.market.symbol);
  const steps: Step[] = [];
  const old = positionIn(f) ? [] : leftovers(f);
  const oldIds = namesOf(old);
  if (oldIds.length < old.length)
    return {
      refused: 'next.exit_not_ours',
      words: `An old stop still rests in ${coin} and wasn't set here. Cancel it where you set it, or it would sit on this trade.`,
    };
  if (old.length > 0)
    steps.push(
      cancelStep(
        f,
        oldIds,
        old.every(isExit)
          ? `The old ${old.length === 1 ? 'stop or target' : 'stops and targets'} in ${coin} ${old.length === 1 ? 'goes' : 'go'} first.`
          : `${old.length === 1 ? 'An old order that only closes' : `${old.length} old orders that only close`} ${coin} ${old.length === 1 ? 'goes' : 'go'} first.`,
        true,
      ),
    );
  const wanted = leverageFor(draft, f);
  const to = wanted.changes ? wanted.leverage : null;
  if (to) steps.push(leverageStep(f, to));
  return { steps, wanted, keeps: to ? keepsThen(f, to) : [] };
}

export function planOpen(draft: Extract<Draft, { do: 'open' }>, f: Facts, depth: Depth | null): Planned {
  const { problems, order, preview } = judgeOpen(draft, f, depth);
  if (!order) return { ok: false, refusal: first(problems)! };
  const { market, status, owner } = f;
  const coin = coinOf(market.symbol);
  const base = keys.order(owner, market.symbol, newDraft());
  const when = draft.when === undefined ? null : canonical(draft.when);
  const signsExits = !draft.spread && when === null && order.exits.length > 0;
  // Where a stop that follows the price goes out alone, a plain one leaves with the order and stands until that one does.
  const lead = order.exits.find(([kind]) => kind === 'stop_loss');
  const later = signsExits && status.trailsStopsAlone === true ? lead?.[2] : undefined;
  const exits = later ? order.exits.map((leg): ExitLeg => (leg === lead ? [leg[0], leg[1]] : leg)) : order.exits;
  const split = signsExits && status.targetsByPart === true && exits.some((leg) => leg[3] !== undefined);
  const parts: readonly EntryPart[] = split ? entriesOf(exits, order.size) : [{ size: order.size, target: null, exits }];
  const entries = parts.map((part, i) => {
    const name = split ? `${base}:p${i + 1}` : base;
    const intent: OrderIntent = {
      kind: 'place_order',
      symbol: market.symbol,
      side: order.side,
      type: order.type,
      amount: part.size,
      price: order.price,
      timeInForce: order.type === 'market' ? 'IOC' : draft.lasts === 'maker only' ? 'ALO' : 'GTC',
      reduceOnly: false,
      clientOrderKey: part.exits.length > 0 && when === null ? entryKeyOf(name) : name,
      ...(when === null ? {} : waitsThere(when, part.exits)),
      builderFee: null,
    };
    return { part, intent, together: signsExits && part.exits.length > 0 ? sentTogether(intent, part.exits, { status, market }) : null };
  });
  const { intent } = entries[0]!;
  if (signsExits && entries.some((one) => one.part.exits.length > 0 && !one.together))
    return no(
      'next.stop_not_together',
      "The exchange can't take this order together with its stop right now, so it isn't sent without one.",
    );
  const stop = order.exits.find(([kind]) => kind === 'stop_loss')?.[1];
  const targets = targetWords(order.exits, order.size, coin);
  const buys = order.side === 'buy' ? 'Buy' : 'Sell';
  const terms = draft.spread ? rarerNow()?.describeSpread(draft, order, f, newDraft()) : null;
  if (draft.spread && !terms?.spread) return no('next.spread', terms?.error ?? 'Check the spread terms again.');
  const spread = terms?.spread;
  const entry =
    terms?.description ??
    (when !== null ? whenWords(order, when, coin) : null) ??
    (order.type === 'market'
      ? `${buys} ${shown(order.size)} ${coin} at market, ${order.side === 'buy' ? 'at no more' : 'at no less'} than ${shown(order.price)}.`
      : `${buys} ${shown(order.size)} ${coin} at ${shown(order.price)} or better${intent.timeInForce === 'ALO' ? ', post only: the exchange turns it down if it would trade at once' : ''}.`);
  const sooner = goesFirst(draft, f);
  if ('refused' in sooner) return { ok: false, refusal: sooner };
  const { steps, wanted, keeps } = sooner;
  // They asked for the order, so the review says that first. What it does to their leverage stands behind it, though it is sent before it.
  const before = steps.filter((step) => !setsLeverage(step)).map((step) => step.words);
  const sets = [leverageWords(f, wanted), ...keeps];
  const lost = order.atStop?.money ? cents(order.atStop.money).replace('-', '') : null;
  const fees = order.atStop?.afterFees ? 'fees included' : "before fees: what you pay in fees can't be read right now";
  // Counted with the worst price it may get in at. At the price that is shown it is less, and with a stop close by far less.
  const near = preview.filled?.ifStop && preview.price ? cents(preview.filled.ifStop) : null;
  const different = near !== null && near.startsWith('-') && near.replace('-', '') !== lost;
  // A stop is no limit: where the price leaps over it, it fills at what is there.
  const leaps = ({ stopReach: reach }: Preview): string =>
    reach?.forced
      ? `. If the price leaps past it, the exchange closes the trade near ${shown(reach.price)}`
      : reach?.makes?.startsWith('-')
        ? `. If the price leaps past it, it may fill ${order.side === 'buy' ? 'down' : 'up'} to ${shown(reach.price)}, for a loss of about ${cents(reach.makes).replace('-', '')} ${paidIn(market)}`
        : '';
  // The loss at the price that is shown leads, as in the rows beside it. Whoever typed what they want to risk hears that amount first.
  const byRisk = draft.size.in === 'risk' && draft.size.atReach !== false;
  const inAt = (price: string) => `if the order gets in at ${shown(str(nearStep(dec(price)!, market)))}`;
  const [leads, beside] = !different
    ? [lost, '']
    : byRisk
      ? [lost, `, or about ${near.replace('-', '')} ${paidIn(market)} ${inAt(preview.price!)}`]
      : [near.replace('-', ''), `, or about ${lost} ${paidIn(market)} ${inAt(order.price)}`];
  const costs = (made: Preview): string =>
    lost
      ? `: if it fires there, ${preview.effect === 'adds' ? 'this order loses' : 'you lose'} about ${leads} ${paidIn(market)}, ${fees}${beside}${leaps(made)}`
      : '';
  for (const [i, one] of entries.entries()) {
    const aim = one.part.target === null ? 'no target' : `target ${shown(one.part.target)}`;
    const rung: RungOf = { index: i + 1, of: entries.length, name: `${order.side} ${shown(one.part.size)} ${coin}, ${aim}` };
    steps.push({
      do: 'order',
      words: entry,
      intent: one.intent,
      together: one.together,
      ...(split ? { rung, without: `${rungName(rung)} wasn't sent.` } : {}),
      ...(spread ? { spread } : {}),
      ...(wanted.changes && wanted.leverage ? { onceSet: wanted.leverage } : {}),
    });
  }
  if (later && lead) {
    const plain = entries.flatMap(({ together }) => (together?.exits ?? []).filter(({ kind }) => kind === 'stop_loss').map(({ id }) => id));
    const name = stopNoun(draft.side);
    steps.push(
      {
        do: 'exit',
        role: 'stop_loss',
        side: order.side === 'buy' ? 'sell' : 'buy',
        size: order.size,
        at: lead[1],
        trail: { by: later.by, away: later.retracement },
        replaces: plain,
        ofFilled: true,
        words: `The ${name} follows the price.`,
        without: `Your ${name} stands at ${shown(lead[1])} and doesn't follow the price.`,
      },
      {
        ...cancelStep(f, plain, `The ${name} that left with the order is off: the one that follows stands.`, true),
        without: `The ${name} at ${shown(lead[1])} that left with the order still stands beside it.`,
      },
    );
  }
  const guard = stopNoun(draft.side);
  const Guard = stopCap(draft.side);
  const brings = (made: Preview): string => {
    const { stops, cover } = made;
    // However the size was asked for: a stop that follows the price never reads like one that stays.
    const trail = cover?.trail ?? draft.trail;
    const from = trail ? 'from' : 'at';
    const onward = trail ? ` ${trailWords(trail, draft.side, coin)}${order.rests ? ' It begins once the order fills.' : ''}` : '';
    if (draft.size.in === 'risk' && draft.size.atReach === false && lost) {
      const jump = made.stopReach;
      const more =
        jump?.makes?.startsWith('-') && !jump.whole && !jump.forced
          ? `If the price jumps past ${shown(stop!)}, you could lose more, about ${cents(jump.makes).replace('-', '')} ${paidIn(market)} at ${shown(jump.price)}.`
          : `If the price jumps past ${shown(stop!)}, you could lose more.`;
      if (order.lossEntry && different)
        return `${Guard} ${from} ${shown(stop!)}. At current prices, this order would lose about ${near.replace('-', '')} ${paidIn(market)} including fees. You could lose more if you enter at the limit or the price jumps past your ${guard}.${onward}`;
      return `${Guard} ${from} ${shown(stop!)}. At that price, this order loses about ${lost} ${paidIn(market)} including fees. ${more}${onward}`;
    }
    if (draft.size.in === 'risk' && draft.size.atReach && lost)
      return `${Guard} ${from} ${shown(stop!)}. At that price, this order loses about ${lost} ${paidIn(market)} including fees. If the price jumps past your ${guard}, you can lose more than ${shown(f.rate ? noBetter(draft.size.amount) : draft.size.amount)} ${paidIn(market)}.${onward}`;
    if (cover?.trail)
      return `The added ${shown(cover.adds)} ${coin} gets a ${guard} of its own from ${shown(stop!)}${costs(made)}.${onward}`;
    if (draft.trail) return `${Guard} from ${shown(stop!)}${costs(made)}.${onward}`;
    if (!cover || !stops) return `${Guard} at ${shown(stop!)}${costs(made)}.`;
    const both = { closes: dec(stops.covers) ?? ZERO, of: dec(stops.of) ?? ZERO };
    return `The added ${shown(cover.adds)} ${coin} gets your ${guard} at ${shown(stop!)} too${costs(made)}. ${coverWords(both, coin, order.rests, 'it fills', draft.side)}${cover.still ? ` ${stillWords(guard)}` : ''}`;
  };
  const say = (made: Preview) => {
    const full = stop ? brings(made) : '';
    const itemized =
      stop &&
      !spread &&
      !draft.trail &&
      !made.cover &&
      made.effect === 'opens' &&
      made.exits?.stop === stop &&
      made.ifStop != null &&
      order.atStop?.afterFees &&
      made.stopReach?.makes != null &&
      !made.stopReach.forced &&
      !(draft.size.in === 'risk' && draft.size.atReach === true);
    const brief = 'Estimates include fees. A stop loss can fill at a worse price or fail to fill.';
    const words = [
      ...before,
      entry,
      stop ? (spread ? 'At full size, ' : '') + full : spread ? '' : bareWords(made, coin, order.rests, paidIn(market), draft.side),
      ...(made.cover?.why ? [made.cover.why] : []),
      ...targets,
      ...(split
        ? [`The exchange gets ${entries.length} orders, each with its own ${stop ? `${guard} and target` : 'target'}, and holds them all.`]
        : []),
      ...sharesSaid(made, order.side, paidIn(market)),
      ...sets,
      ...(when !== null && order.exits.length > 0 ? [setsOnFill(order.exits, draft.side)] : []),
    ].join(' ');
    if (!itemized) return { preview: made, words };
    // Only replace the routine terms when all of them appear in the price rows. Keep changes to existing orders and positions in full.
    const leverage = wanted.leverage;
    const marketTerms =
      order.type === 'market' &&
      when === null &&
      !positionIn(f) &&
      leverage &&
      made.price &&
      made.worst &&
      !before.length &&
      !keeps.length &&
      !targets.length &&
      !made.shares &&
      !made.stops &&
      !made.problems?.length
        ? {
            terms: words,
            title: `${buys} ${shown(order.size)} ${coin} · Market`,
            leverage: `${leverage.leverageBps / 10_000}× ${leverage.marginMode === 'cross' ? 'Cross' : 'Isolated'}`,
          }
        : undefined;
    return { preview: { ...made, riskSummary: { full, brief, ...(marketTerms ? { market: marketTerms } : {}) } }, words };
  };
  const { cover: _asked, ...asked } = draft;
  /** What was reviewed: the size and the stop don't follow the account on the way out. */
  const follows = stop && preview.cover?.taken && preview.cover.trail;
  const fixed = {
    ...asked,
    size: { in: 'base', amount: order.size },
    stop: stop ?? 'none',
    ...(follows ? { trail: follows } : {}),
  } as const;
  return {
    ok: true,
    plan: {
      market: market.symbol,
      ...say(preview),
      ending: (end) => say(order.ending(end)),
      steps,
      spends: true,
      closes: false,
      again: (now) => {
        if (!unchanged(f, now) || !sameBehind(positionIn(f), positionIn(now))) return CHANGED;
        // The fixed order keeps the reviewed size. Its allowance must still cover that many lots at the reviewed entry.
        if (draft.size.in === 'risk' && draft.size.atReach !== undefined) {
          const reach = stop ? reachOf(order.side === 'buy' ? 'sell' : 'buy', stop, now) : null;
          if (!reach) return CHANGED;
          const { sized } = riskAt(
            when === null ? now : shifted(now, when),
            order.side,
            order.lossEntry ?? order.price,
            draft.size.atReach ? reach : stop!,
            draft.size.amount,
            wayOf(draft),
          );
          if (!sized?.ok || dec(sized.size)! < dec(order.size)!) return CHANGED;
        }
        const set = settingMoved(f, now, wanted.changes);
        if (set) return set;
        if (when === null && order.type === 'market' && (!f.best || !now.best || pastHalf(order.side, order.price, f.best, now.best)))
          return MOVED;
        return first(judgeOpen(fixed, now).problems);
      },
    },
  };
}

/** What makes an order wait at the exchange for a breakout: it buys above the market or sells below it. Its exits are ours to set once it fills. */
export const waitsThere = (when: string, exits: readonly ExitLeg[]): Pick<OrderIntent, 'trigger' | 'exitsOnFill'> => ({
  trigger: { price: when, source: 'mark', role: 'stop_loss' },
  ...(exits.length > 0 ? { exitsOnFill: exits.map(([role, price]) => ({ role, price: canonical(price), source: 'mark' })) } : {}),
});
/** The order as the exchange holds it until the price gets there. */
const whenWords = (
  { side, type, size, price }: Pick<OpenOrder, 'side' | 'type' | 'size' | 'price'>,
  when: string,
  coin: string,
): string => {
  const buys = side === 'buy';
  const how = type === 'market' ? `at market, at no ${buys ? 'more' : 'less'} than ${shown(price)}` : `at ${shown(price)} or better`;
  return `Once the price ${buys ? 'rises' : 'falls'} to ${shown(when)}: ${buys ? 'buy' : 'sell'} ${shown(size)} ${coin} ${how}. The exchange holds it and it goes by itself, also with this page closed.`;
};
const setsOnFill = (exits: readonly ExitLeg[], side: Side): string => {
  const names = exits.map(([role]) => (role === 'stop_loss' ? stopNoun(side) : 'target'));
  return `We set the ${names.join(' and the ')} the moment it fills.`;
};

/** What stands behind an order that brings no stop of its own: nothing, or the stops of the position it adds to. */
function bareWords({ stops, ifStop }: Preview, coin: string, rests: boolean, quote: string, side: Side): string {
  const [closes, of] = [dec(stops?.covers) ?? ZERO, dec(stops?.of) ?? ZERO];
  const guard = stopNoun(side);
  if (closes <= ZERO) return `It has no ${guard}.`;
  const what = closes < of ? 'what they close' : 'the whole trade';
  const makes = ifStop
    ? [
        `If they fire, ${what} ${ifStop.startsWith('-') ? 'loses' : 'makes'} about ${cents(ifStop).replace('-', '')} ${quote}, fees included.`,
      ]
    : [];
  return [`It brings no ${guard} of its own.`, coverWords({ closes, of }, coin, rests, 'it fills', side), ...makes].join(' ');
}

export function planClose(draft: Extract<Draft, { do: 'close' }>, f: Facts): Planned {
  const { problems, order, preview } = judgeClose(draft, f);
  if (!order) return { ok: false, refusal: first(problems)! };
  const { market, owner } = f;
  const coin = coinOf(market.symbol);
  const { position, rests, shares } = order;
  if (order.moves.some(stuck)) return notOurs(coin);
  const intent: OrderIntent = {
    kind: 'place_order',
    symbol: market.symbol,
    side: order.side,
    type: order.type,
    amount: order.size,
    price: order.price,
    timeInForce: order.lasts,
    reduceOnly: true,
    ...(f.status.venue.practice && order.type === 'market' ? { practiceCloseSpread: order.whole } : {}),
    clientOrderKey: keys.close(owner, market.symbol, newDraft()),
    builderFee: null,
  };
  const limit = draft.kind === 'limit';
  const how = limit
    ? `at ${shown(order.price)} or better`
    : `at market, ${order.side === 'sell' ? 'at no less' : 'at no more'} than ${shown(order.price)}`;
  const close = order.whole
    ? `Close all of your ${coin} ${position.side}, ${shown(order.size)} ${coin}, ${how}.`
    : `Close ${shown(order.size)} of your ${shown(position.size)} ${coin} ${position.side} ${how}.`;
  const orders = draft.orders ?? 'keep';
  const resting = f.orders.filter((o) => o.symbol === market.symbol && !o.reduceOnly).length;
  const made = order.earns?.amount ?? order.result;
  const fees = order.earns === null ? 'before fees' : order.earns?.whole ? 'fees included' : 'the fee of closing included';
  const then = order.moves.filter((one) => !replaced(one, order.moves));
  const words = [
    close,
    // While it rests, `exits` is what stands on the whole trade now: the same figure the review writes below this sentence.
    ...(rests
      ? [`Nothing closes until the price gets there${preview.exits?.stop ? `, and your ${stopNoun(position.side)} stays as it is` : ''}.`]
      : []),
    `At ${rests ? 'that price' : 'the price now'} ${order.earns?.whole ? 'the whole trade' : rests ? 'it' : 'that'} ${made.startsWith('-') ? 'loses' : 'makes'} about ${cents(made).replace('-', '')} ${paidIn(market)}, ${fees}.`,
    ...then.map((one) => `Once it has closed: ${sayExit(one, position).replace(/^./, (first) => first.toLowerCase())}`),
    ...sayGone(order.moves, position.side),
    ...(shares ? [sayShares(shares, coin)] : []),
    ...(preview.removes?.length
      ? [
          `Its ${preview.removes.map((r) => (r === 'stop' ? stopNoun(position.side) : r)).join(' and ')} ${preview.removes.length > 1 ? 'go' : 'goes'} with it.`,
        ]
      : []),
    ...(resting > 0
      ? [
          orders === 'cancel'
            ? `Your ${resting} resting ${coin} ${resting === 1 ? 'order is' : 'orders are'} cancelled too.`
            : `Your ${resting} resting ${coin} ${resting === 1 ? 'order stays' : 'orders stay'}, and can open a new position.`,
        ]
      : []),
    ...problems.filter((one) => one.weight === 'warns').map((one) => one.words),
  ].join(' ');
  /** The prices that were reviewed: they don't move with the market on the way out. */
  const at = (role: ExitLeg[0]) => order.moves.flatMap((one) => (one.role === role && one.kind !== 'drop' ? [one.at] : []))[0];
  const [stopTo, targetTo] = [at('stop_loss'), at('take_profit')];
  const { stopTo: _stop, targetTo: _target, ...plain } = draft;
  const fixed = { ...plain, ...(stopTo ? { stopTo } : {}), ...(targetTo ? { targetTo } : {}) };
  const alone = order.moves.length === 0;
  const summary: Preview['orderSummary'] =
    alone && !shares && preview.earns && !resting && problems.every((one) => one.code === OVER_TIME) && preview.price
      ? {
          terms: words,
          title: `Close ${order.whole ? shown(order.size) : `${shown(order.size)} of ${shown(position.size)}`} ${coin} ${position.side} · ${limit ? 'Limit' : 'Market'}`,
          rows: [],
          notes: [
            ...(rests
              ? [
                  preview.exits?.stop
                    ? 'The limit must fill to close the position. Your stop loss is unchanged.'
                    : 'The limit must fill to close the position.',
                ]
              : []),
            ...(preview.removes?.length
              ? [`Closing cancels the ${preview.removes.map((r) => (r === 'stop' ? 'stop loss' : 'take profit')).join(' and ')}.`]
              : []),
          ],
        }
      : undefined;
  return {
    ok: true,
    plan: {
      market: market.symbol,
      preview: summary ? { ...preview, orderSummary: summary } : preview,
      frees: order.frees,
      words,
      ...(shares ? { keeps: [sayShares(shares, coin)] } : {}),
      steps: [
        { do: 'order', words: rests ? `Your order to close rests at ${shown(order.price)}.` : close, intent, together: null },
        ...order.moves.map((one) => exitStep(one, position, f, position.size)),
        ...(shares ? shareSteps(shares, position, f) : []),
        ...((order.whole && !rests) || orders === 'cancel'
          ? [
              {
                do: 'sweep',
                words: `What still rested in ${coin} is cancelled.`,
                ...(orders === 'cancel' && resting > 0
                  ? { without: `Your resting ${coin} ${resting === 1 ? 'order stays' : 'orders stay'}.` }
                  : {}),
                orders,
                whole: order.whole && !rests,
              } as const,
            ]
          : []),
      ],
      spends: false,
      closes: !limit && alone,
      again: (now) => {
        if (alone ? !same(positionIn(f), positionIn(now)) : !unchanged(f, now)) return CHANGED;
        if (!limit && f.best && now.best && pastHalf(order.side, order.price, f.best, now.best)) return MOVED;
        const later = judgeClose(fixed, now);
        // Its targets were moved since: what was read of their shares isn't true any more.
        if (shares && JSON.stringify(later.order?.shares?.aims) !== JSON.stringify(shares.aims)) return CHANGED;
        // It was said that it waits, and now it would trade at once: that is another order.
        if (later.order && later.order.rests !== rests) return MOVED;
        return first(later.problems);
      },
    },
  };
}

/**
 * What a cancel calls these orders. One placed on the exchange's own site often has no client id, and goes by the exchange's number. One
 * cancel takes only one kind of name, so with such an order among them all go by their numbers.
 */
export const namesOf = (orders: readonly VenueOrder[]): readonly string[] => {
  const ours = orders.every((o) => o.venueClientOrderId !== null);
  return orders.map((o) => (ours ? o.venueClientOrderId : o.venueOrderId)).filter((id) => id !== null);
};
/** The exchange moves a stop only by its client id. Taking one off works by its number too. */
const stuck = (one: ExitChange) =>
  one.kind === 'move' ? one.order.venueClientOrderId === null : one.kind === 'drop' && namesOf([one.order]).length === 0;
const notOurs = (coin: string) =>
  no('next.exit_not_ours', `One of the stops on ${coin} wasn't set here, so it can't be moved here. Take it off and set a new one.`);

const nameOf = (role: ExitLeg[0], side?: Side) => (role === 'stop_loss' ? stopNoun(side) : 'take profit');
/** An old one that goes because another stands in its place: that is one change, not two. */
const replaced = (one: ExitChange, all: readonly ExitChange[]) =>
  one.kind === 'drop' && all.some((other) => other.kind !== 'drop' && other.role === one.role);
function sayExit(one: ExitChange, position: VenuePosition): string {
  const coin = coinOf(position.symbol);
  const what = `the ${nameOf(one.role, position.side)} of your ${coin} ${position.side}`;
  if (one.kind === 'move' && one.role === 'take_profit')
    return `Move take profit for ${coin} ${position.side} from ${shown(one.order.trigger!.price)} to ${shown(one.at)}.`;
  if (one.kind === 'move') return `Move ${what} from ${shown(one.order.trigger!.price)} to ${shown(one.at)}.`;
  if (one.kind === 'place' && one.trail)
    return `Set ${what} to follow the price, for ${one.size === undefined ? 'all' : shown(one.size)} of it. It begins at ${shown(one.at)}. ${trailWords(one.trail, position.side, coin)}`;
  if (one.kind === 'place' && one.size !== undefined)
    return `Set ${one.role === 'stop_loss' ? `a ${stopNoun(position.side)}` : 'take profit'} on ${shown(one.size)} of your ${shown(position.size)} ${coin} ${position.side} at a mark price of ${shown(one.at)}.`;
  if (one.kind === 'place') return `Set ${what} at a mark price of ${shown(one.at)}, for all of it.`;
  return `Take the ${nameOf(one.role, position.side)} at ${shown(one.order.trigger!.price)} off your ${coin} ${position.side}.`;
}
const andOf = (all: readonly string[]): string => (all.length > 2 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all.join(' and '));
/** Every old one that goes is named, so that nobody finds out afterwards. */
function sayGone(all: readonly ExitChange[], side?: Side): string[] {
  return (['stop_loss', 'take_profit'] as const).flatMap((role) => {
    const gone = all.flatMap((one) => (one.kind === 'drop' && one.role === role && replaced(one, all) ? [one.order] : []));
    const where = [...new Set(gone.map((order) => shown(order.trigger!.price)))];
    // New ones for a part can stand at the same prices, so these have to be told apart.
    const old = all.some((one) => one.kind === 'place' && one.role === role && one.size !== undefined) ? 'old ' : '';
    const [name, are] =
      gone.length > 1 ? [`${old}${nameOf(role, side)}${role === 'stop_loss' ? 'es' : 's'}`, 'are'] : [old + nameOf(role, side), 'is'];
    if (gone.length === 0) return [];
    // Whoever takes a fixed price for one that followed reads that it stays there now.
    const stays = gone.some(trailOf) && !all.some((one) => one.kind === 'place' && one.role === role && one.trail);
    return [
      ...(stays ? [`Your ${nameOf(role, side)} no longer follows the price.`] : []),
      `After that the ${name} at ${andOf(where)} ${are} cancelled.`,
    ];
  });
}
/** What becomes of several targets when a part of the trade closes. */
const sayShares = ({ aims, parts }: KeptShares, coin: string): string =>
  aims.length === 1
    ? `Your target keeps its share: ${shown(parts[0]!)} ${coin} at ${shown(aims[0]!.at)}.`
    : `Your targets keep their shares: ${andOf(aims.map(({ at }, i) => `${shown(parts[i]!)} ${coin} at ${shown(at)}`))}.`;
/** The new ones stand before the old ones go. Each says what is true when it doesn't go out. */
function shareSteps({ aims, parts, old, of }: KeptShares, position: VenuePosition, f: Facts): Step[] {
  const coin = coinOf(f.market.symbol);
  const side = position.side === 'long' ? 'sell' : 'buy';
  // The exchange takes only so many in one signed action. Whatever stops on the way, these still rest there, and the words say so: also when
  // some of the new ones stand beside them by then.
  const goes = batches(old, f).map((some): Step => {
    const several = some.length > 1;
    const where = `at ${andOf(some.map((one) => shown(one.trigger!.price)))}`;
    return {
      ...cancelStep(f, namesOf(some), `The old ${several ? 'targets' : 'target'} ${where} ${several ? 'are' : 'is'} cancelled.`, false),
      without: `Your ${several ? 'targets' : 'target'} from before, ${where}, ${several ? 'stay' : 'stays'}.`,
    };
  });
  return [
    ...aims.map(({ at }, i): Step => ({
      do: 'exit',
      role: 'take_profit',
      side,
      size: parts[i]!,
      at,
      after: position.size,
      share: { at: i, of: aims, lot: f.market.lotSize },
      words: `Set take profit on ${shown(parts[i]!)} of your ${shown(of)} ${coin} ${position.side} at a mark price of ${shown(at)}.`,
    })),
    ...goes,
  ];
}
/** `after`: only once less than this is open. */
function exitStep(one: ExitChange, position: VenuePosition, f: Facts, after?: string): Step {
  const words = sayExit(one, position);
  const later = after === undefined ? {} : { after, without: `The ${nameOf(one.role, position.side)} stayed where it was.` };
  const side = position.side === 'long' ? 'sell' : 'buy';
  if (one.kind === 'place') {
    const { role, at, trail, replaces, size } = one;
    return {
      do: 'exit',
      words,
      role,
      side,
      size: size ?? position.size,
      at,
      ...(trail ? { trail } : {}),
      ...(replaces ? { replaces } : {}),
      ...later,
    };
  }
  if (one.kind === 'move') return { do: 'move', words, order: one.order, at: one.at, ...later };
  return cancelStep(f, namesOf([one.order]), words, one.role === 'stop_loss');
}

function planProtect(draft: Extract<Draft, { do: 'protect' }>, f: Facts): Planned {
  const { problems, order, preview } = judgeProtect(draft, f);
  if (!order) return { ok: false, refusal: first(problems)! };
  const { market } = f;
  const { position, changes } = order;
  const coin = coinOf(market.symbol);
  if (changes.some(stuck)) return notOurs(coin);
  const bare = draft.stop === 'none' && preview.removes?.includes('stop');
  const even = draft.stop === 'entry' ? preview.exits?.stop : null;
  /** The price that was reviewed: it doesn't move with a funding payment on the way out. */
  const fixed = even ? { ...draft, stop: even } : draft;
  const words = [
    ...changes.filter((one) => !replaced(one, changes)).map((one) => sayExit(one, position)),
    ...sayGone(changes, position.side),
    ...(even ? ['If it fills there, the whole trade loses nothing: its fees and the funding so far are paid.'] : []),
    ...(bare ? [`Your position then has no ${stopNoun(position.side)}.`] : []),
    ...problems.map((one) => one.words),
  ].join(' ');
  const change = changes.length === 1 ? changes[0] : null;
  const summary: Preview['orderSummary'] =
    change && !even && !(change.kind === 'place' && change.trail) && !(change.kind !== 'place' && change.order.remaining !== position.size)
      ? {
          terms: words,
          title: `${change.kind === 'place' ? 'Set' : change.kind === 'move' ? 'Move' : 'Remove'} ${change.role === 'stop_loss' ? 'stop loss' : 'take profit'} · ${coin} ${position.side}`,
          rows: [
            ['Size', `${change.kind === 'place' && change.size ? `${shown(change.size)} of ` : ''}${shown(position.size)} ${coin}`],
            [
              'Mark trigger',
              change.kind === 'move'
                ? `${shown(change.order.trigger!.price)} → ${shown(change.at)}`
                : shown(change.kind === 'drop' ? change.order.trigger!.price : change.at),
            ],
          ],
          notes: bare ? ['This position will have no stop loss.'] : [],
        }
      : undefined;
  return {
    ok: true,
    plan: {
      market: market.symbol,
      preview: summary ? { ...preview, orderSummary: summary } : preview,
      words,
      steps: changes.map((one) => exitStep(one, position, f)),
      spends: false,
      closes: false,
      again: (now) => (unchanged(f, now) ? first(judgeProtect(fixed, now).problems) : CHANGED),
    },
  };
}

/** What the exchange takes in one signed action. */
export function batches<T>(ids: readonly T[], { status }: Pick<Facts, 'status'>): readonly (readonly T[])[] {
  const most = Math.max(1, status.cancelsPerAction ?? ids.length);
  return ids.length === 0 ? [] : [ids.slice(0, most), ...batches(ids.slice(most), { status })];
}

/** The dollars that waiting orders keep aside are free again once they are cancelled. */
function givesBack(f: Facts, orders: readonly VenueOrder[]): { sums: Pick<Preview, 'before' | 'after'>; frees: Frees } {
  const all = blank(f).before;
  // Only what lies free on the side for coins can buy one.
  const before = f.market.kind === 'spot' ? { ...all, free: f.coins ? str(f.coins.dollars) : null } : all;
  const back = freed(orders, f);
  const frees = f.market.kind === 'spot' ? dollarsIn(f, back) : freesIn(f, back);
  const [used, free] = [asideBefore(f), freeAfter([frees])];
  const marginUsed = used === null || back === null ? null : asideAt(sub(used, back), { ...before, free }, dec(f.summary?.usedMargin), f);
  return { sums: { before, after: { ...before, free, marginUsed } }, frees };
}

/** Waiting exits that the exchange cancels when their resting entry is cancelled without filling. */
function attachedEndedWords(f: Facts, wanted: readonly VenueOrder[], rests: ReturnType<typeof restsOf>, namedMarket = false): string[] {
  const rested = new Set(rests.map((one) => one.order.venueClientOrderId?.toLowerCase()).filter(Boolean));
  const coin = coinOf(f.market.symbol);
  const entries = new Set<string>();
  const items: string[] = [];
  let ends = 0;
  for (const order of wanted) {
    const id = order.venueClientOrderId;
    if (isExit(order) || !id || rested.has(id.toLowerCase())) continue;
    const waits = exitsOf(f, id).filter((exit) => !wanted.includes(exit));
    if (waits.length === 0) continue;
    entries.add(id.toLowerCase());
    const side: Side = order.side === 'buy' ? 'long' : 'short';
    for (const role of ['stop_loss', 'take_profit'] as const) {
      const prices = waits.flatMap((exit) => (exit.trigger?.role === role ? [shown(exit.trigger.price)] : []));
      if (prices.length === 0) continue;
      const what = `${namedMarket ? `${coin} ` : ''}${nameOf(role, side)}${prices.length > 1 ? (role === 'stop_loss' ? 'es' : 's') : ''}`;
      items.push(`${what} at ${andOf(prices)}`);
      ends += prices.length;
    }
  }
  if (items.length === 0) return [];
  if (!namedMarket && wanted.length === 1) return [`Its waiting ${items.join(' and ')} also ${ends > 1 ? 'end' : 'ends'}.`];
  if (items.length === 1) return [`The waiting ${items[0]} on a cancelled entry also ${ends > 1 ? 'end' : 'ends'}.`];
  if (items.length === 2)
    return [`The waiting ${items[0]} and ${items[1]} on ${entries.size === 1 ? 'that entry' : 'cancelled entries'} also end.`];
  return [`${ends} waiting${namedMarket ? ` ${coin}` : ''} exits attached to cancelled entries also end.`];
}

/** Resting entries left without a stop or target when a waiting exit is cancelled on its own. */
function waitingExitParentWords(wanted: readonly VenueOrder[], others: readonly VenueOrder[], coin: string): string[] {
  const notes: string[] = [];
  const seen = new Set<string>();
  for (const order of wanted) {
    if (!order.waitsForEntry || !isExit(order) || !order.trigger) continue;
    const parentId = order.parentClientOrderId?.toLowerCase();
    if (parentId && wanted.some((one) => !isExit(one) && one.venueClientOrderId?.toLowerCase() === parentId)) continue;
    const parent = parentId ? others.find((one) => !isExit(one) && one.venueClientOrderId?.toLowerCase() === parentId) : undefined;
    const role = order.trigger.role;
    if (role !== 'stop_loss' && role !== 'take_profit') continue;
    if (
      parent &&
      others.some((one) => one.waitsForEntry && one.trigger?.role === role && one.parentClientOrderId?.toLowerCase() === parentId)
    )
      continue;
    const side: Side = parent ? (parent.side === 'buy' ? 'long' : 'short') : order.side === 'sell' ? 'long' : 'short';
    const what = nameOf(role, side);
    const line = parent
      ? `Your waiting ${coin} ${parent.side} at ${shown(parent.price)} then has no ${what}.`
      : `Its waiting entry then has no ${what}.`;
    if (!seen.has(line)) {
      seen.add(line);
      notes.push(line);
    }
  }
  return notes;
}

function planCancel(draft: Extract<Draft, { do: 'cancel' }>, f: Facts): Planned {
  const { market } = f;
  const coin = coinOf(market.symbol);
  const wanted = f.orders.filter(
    (o) =>
      o.symbol === market.symbol &&
      (draft.orders === 'all' ? !isExit(o) : draft.orders.some((id) => id === o.venueClientOrderId || id === o.venueOrderId)),
  );
  const ids = namesOf(wanted);
  if (wanted.length === 0) return no('next.no_such_order', 'That order is no longer open.');
  if (ids.length !== wanted.length)
    return no('next.order_not_ours', "One of these orders wasn't placed here, so it can't be cancelled here.");
  const position = positionIn(f);
  const others = f.orders.filter((o) => !wanted.includes(o));
  const left = position ? protectionIn({ ...f, orders: others }, position) : [];
  // One of several stops can go, and the others keep their own size.
  const then = position && stopsOn(position, others);
  const less = position !== null && compare(then!.closes, stopsOn(position, f.orders).closes) < 0;
  const removes = position ? protectionIn(f, position).filter((kind) => !left.includes(kind)) : [];
  const found = restsOf(f, wanted);
  // Only what the exchange leaves there protects the part that filled, when nothing can be set anew.
  const rests = f.setsNone ? found.map((one) => ({ ...one, exits: one.exits.filter(({ back }) => back <= ZERO) })) : found;
  const lost =
    f.setsNone && found.some(({ exits }) => exits.some(({ back }) => back > ZERO))
      ? ['If its stop or target ends with the order, no new one can be set for the part that filled. You can close that part.']
      : [];
  const keeps = [...rests.flatMap(amongWords), ...lost];
  const attached = attachedEndedWords(f, wanted, rests);
  const attachedAcross = attachedEndedWords(f, wanted, rests, true);
  const bareWaiting = waitingExitParentWords(wanted, others, coin);
  /** What our service was to set once an entry that waits for its price fills. It ends with that entry. */
  const unset = wanted.length === 1 && waitsToEnter(wanted[0]!) ? exitsOnceIn(f.owed ?? [], wanted[0]!.venueClientOrderId ?? '') : [];
  const single = `${coin} ${isExit(wanted[0]!) ? kindOf(wanted[0]!.trigger!.role) : 'order'} at ${shown(wanted[0]!.trigger?.price ?? wanted[0]!.price)}`;
  /** What else follows from it: said in the review, and again once it is done. */
  const follows = [
    ...attached,
    ...(unset.length > 0
      ? [
          `Its ${unset.map((one) => `${nameOf(one.kind, wanted[0]!.side === 'buy' ? 'long' : 'short')} at ${shown(one.triggerPrice)}`).join(' and ')} ${unset.length > 1 ? 'go' : 'goes'} with it.`,
        ]
      : []),
    ...bareWaiting,
    ...(draft.orders === 'all' && position && left.length > 0
      ? [
          `The ${left.map((k) => (k === 'stop' ? stopNoun(position.side) : k)).join(' and ')} on your position ${left.length > 1 ? 'stay' : 'stays'}.`,
        ]
      : []),
    ...(removes.includes('stop')
      ? [`Your position then has no ${stopNoun(position?.side)}.`]
      : less
        ? [
            `Your ${stopNoun(position?.side)}es then cover ${shown(str(then!.closes))} of ${shown(str(then!.of))} ${coin}. The rest has no ${stopNoun(position?.side)}.`,
          ]
        : []),
  ];
  const words = [
    ids.length > 1
      ? [`Cancel ${ids.length} ${coin} orders.`, ...keeps].join(' ')
      : rests[0]
        ? [restWords(rests[0]), ...lost].join(' ')
        : isExit(wanted[0]!)
          ? `Cancel your ${single}.`
          : // Several can wait at one price, so the size says which.
            `Cancel your order: ${wanted[0]!.side} ${shown(wanted[0]!.remaining)} ${coin} ${waitsToEnter(wanted[0]!) ? `once the price ${wanted[0]!.side === 'buy' ? 'rises' : 'falls'} to ${shown(wanted[0]!.trigger!.price)}` : `at ${shown(wanted[0]!.price)}`}.`,
    ...follows,
  ].join(' ');
  const holds = f.setsNone ? [] : keepSteps(f, rests);
  const { sums, frees } = givesBack(f, wanted);
  /** What the receipt says once it is done, never the instruction. Each exit it keeps gets an answer of its own, so the cancel answers for itself alone. */
  const cancelled = (some: readonly string[]) => {
    const counted = some.length === 1 ? `1 ${coin} order is cancelled.` : `${some.length} ${coin} orders are cancelled.`;
    if (some.length !== ids.length || (holds.length > 0 && some.length > 1)) return counted;
    if (holds.length > 0) return `${shown(wanted[0]!.remaining)} ${coin} at ${shown(wanted[0]!.price)} is cancelled.`;
    // More can fill on the way, so a part that filled gets no amount here.
    const done = some.length > 1 ? counted : `${rests[0] ? 'The rest of your' : 'Your'} ${single} is cancelled.`;
    return [done, ...follows].join(' ');
  };
  const wantedWaiting = new Set(
    wanted.filter((o) => o.waitsForEntry && isExit(o)).map((o) => o.venueClientOrderId ?? o.venueOrderId ?? ''),
  );
  return {
    ok: true,
    plan: {
      market: market.symbol,
      preview: { ...blank(f), ...sums, removes, ...(wantedWaiting.size ? { waitingExits: [...wantedWaiting] } : {}) },
      frees,
      words,
      ...(keeps.length > 0 ? { keeps } : {}),
      ...(attachedAcross.length > 0 ? { attached: attachedAcross } : {}),
      steps: [
        ...batches(ids, f).map((some) => ({
          // The review says word for word how much is left without a stop, and that is what they confirm.
          ...cancelStep(f, some, cancelled(some), removes.includes('stop') || less),
          asked: true as const,
        })),
        ...holds,
      ],
      spends: false,
      closes: false,
      again: (now) => {
        const open = now.orders.filter((o) => ids.includes(o.venueClientOrderId ?? '') || ids.includes(o.venueOrderId ?? ''));
        if (open.length === 0) return { refused: 'next.no_such_order', words: 'That order is no longer open. Nothing was sent.' };
        if (wantedWaiting.size > 0 && open.some((o) => wantedWaiting.has(o.venueClientOrderId ?? o.venueOrderId ?? '') && !o.waitsForEntry))
          return {
            refused: 'next.account_changed',
            words: 'Its entry filled since your review, so this exit now covers an open position. Nothing was sent. Review it again.',
          };
        return less && !removes.includes('stop')
          ? coversLess(
              then!,
              now.orders.filter((o) => !open.includes(o)),
              now,
            )
          : null;
      },
    },
  };
}
/** Another stop filled or went since the review, so this cancel would leave more without one than was confirmed. Null: it keeps what was said. */
function coversLess(said: ReturnType<typeof stopsOn>, others: readonly VenueOrder[], now: Facts): Refusal | null {
  const position = positionIn(now);
  if (!position) return null;
  const left = stopsOn(position, others);
  const bare = sub(left.of, left.closes);
  if (bare <= ZERO || (compare(left.closes, said.closes) >= 0 && compare(bare, sub(said.of, said.closes)) <= 0)) return null;
  const coin = coinOf(now.market.symbol);
  const guard = stopNoun(position.side);
  const words =
    left.closes > ZERO
      ? `Your ${guard}es would now cover ${shown(str(left.closes))} of ${shown(str(left.of))} ${coin}, and the rest would have no ${guard}.`
      : `Your ${coin} position would now have no ${guard} at all.`;
  return {
    refused: 'next.account_changed',
    words: `Your ${guard}es have changed since your review. ${words} Nothing was sent. Review it again.`,
  };
}

function planLeverage(draft: Extract<Draft, { do: 'leverage' }>, f: Facts): Planned {
  const { market } = f;
  const coin = coinOf(market.symbol);
  if (!/^[1-9]\d{0,3}$/.test(draft.leverage)) return no('next.leverage_whole', 'Leverage is a whole number, 1 or more.');
  const leverageBps = Number(draft.leverage) * 10_000;
  if (market.maxLeverageBps !== null && leverageBps > market.maxLeverageBps)
    return no('next.leverage_too_high', `${coin} allows up to ${market.maxLeverageBps / 10_000}×.`);
  if (!market.marginModes.includes(draft.marginMode)) return no('next.margin_mode', `${coin} doesn't offer ${draft.marginMode} margin.`);
  // External: Hyperliquid answers "Cannot switch leverage type with open position." (its test network, 25 Dec 2026).
  const open = positionIn(f);
  if (open && open.marginMode !== draft.marginMode)
    return no('next.margin_mode_open', `Isolated or cross can only be changed while you have nothing open in ${coin}.`);
  const to = { symbol: market.symbol, leverageBps, marginMode: draft.marginMode };
  const short = heldTooMuch(f, to);
  if (short) return no(...short);
  const step = leverageStep(f, to);
  return {
    ok: true,
    plan: {
      market: market.symbol,
      preview: leveragePreview(f, to),
      words: [step.words, ...keepsThen(f, to)].join(' '),
      steps: [step],
      spends: true,
      closes: false,
      again: (now) => {
        const held = positionIn(f),
          current = positionIn(now);
        return same(held, current) &&
          // Cross margin follows the mark even when the position is unchanged.
          (held?.marginMode === 'cross' || held?.margin === current?.margin) &&
          held?.marginMode === current?.marginMode &&
          held?.leverageBps === current?.leverageBps &&
          keepsThen(f, to).join() === keepsThen(now, to).join()
          ? null
          : CHANGED;
      },
    },
  };
}

/** What a stop has to cover once an order is in: the whole position, less what its resting stops cover already. */
export function stillOpen(position: VenuePosition, orders: readonly VenueOrder[]): string | null {
  const { bare } = standing(position, orders, 'stop_loss');
  return bare > ZERO ? str(bare) : null;
}
