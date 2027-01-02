/**
 * Every draft as one plan, or as one for each market it touches. "Close everything" and "cancel all" are one review and one press, and
 * each market in it is judged, sent, held and answered on its own: one that refuses keeps its position and its stop, and is named.
 */
import type { VenueOrder, VenuePosition, VenueUp } from '../../../features/trade/plain';
import type { Draft, Outcome, Preview, Problem } from '../../plug';
import { atRate } from '../../base/aside';
import { percentOf } from '../../base/cents.ts';
import { partsInCents } from '../../base/exits-of';
import { add, dec, SCALE, str, times, ZERO, type Scaled } from './amounts';
import { kept, once, partOf } from './aside';
import { ofCoin } from './coin-kind';
import type { Depth } from './cost';
import { freeAfter, type Facts } from './facts';
import { isExit } from './guards';
import { dearer, inCoin } from './in-dollars';
import { isRarer, rarerNow } from './rarer-later';
import { planMargin } from './margin';
import { plan, type Plan, type Planned } from './plan';
import { OVER_TIME } from '../../base/spread';
import { scheduled, type Schedules } from './still-trades';
import { isLeaveHere } from './leave-here';
import { cents, coinOf, shown, tradesCoins, type Refusal } from './words';

export function planOf(asked: Draft, f: Facts, depth: Depth | null = null): Planned {
  const draft = inCoin(asked, f);
  if ('refused' in draft) return { ok: false, refusal: draft };
  const planned = planIn(draft, f, depth);
  if (!planned.ok) return planned;
  const { part, asset = '' } = f.summary ?? {};
  const { again } = planned.plan;
  const plan = {
    ...planned.plan,
    // Its size came from dollars, at the rate of the review.
    ...(draft === asked ? {} : { again: (now: Facts) => (dearer(f.rate, now.rate) ? RATE_MOVED : again(now)) }),
    ...(part === undefined ? {} : { behind: { part, asset } }),
  };
  return { ...planned, plan };
}
function planIn(draft: Draft, f: Facts, depth: Depth | null): Planned {
  const coin = ofCoin(draft, f);
  const rarer = rarerNow();
  if (!rarer && (coin || isRarer(draft))) return { ok: false, refusal: RARER_AWAY };
  if (coin) return rarer!.planCoin(coin, f);
  if (draft.do === 'flip') return rarer!.planFlip(f, depth);
  if (draft.do === 'change order') return rarer!.planChange(draft, f);
  if (draft.do === 'move orders') return rarer!.planMoves(draft, f);
  if (draft.do === 'margin') return planMargin(draft, f);
  if (draft.do === 'ladder') return rarer!.planLadder(draft, f);
  if (isLeaveHere(draft)) return rarer!.planLeave(draft, f);
  return plan(draft, f, depth);
}

/** A press that names no market: it is about every market where something is open or rests. */
export type Wide = Extract<Draft, { do: 'close all' } | { do: 'protect all' } | { do: 'cancel' } | { do: 'leave' }>;
export const isWide = (draft: Draft): draft is Wide =>
  draft.do === 'close all' || draft.do === 'protect all' || ((draft.do === 'cancel' || draft.do === 'leave') && !draft.market);

/** The account at one moment. Null: that list couldn't be read. */
export interface Whole extends Schedules {
  readonly positions: readonly VenuePosition[] | null;
  readonly orders: readonly VenueOrder[] | null;
  /** Every market the exchange has: a name that isn't one is a mistake, never a position that may close. */
  readonly listed: readonly string[] | null;
}

const open = (positions: readonly VenuePosition[]) => positions.filter((one) => (dec(one.size) ?? ZERO) > ZERO);
export const refusal = (refused: string, words: string): Refusal => ({ refused, words });
const RATE_MOVED = refusal(
  'next.dollar_moved',
  'The dollar coin this market counts in is worth more than at your review. Nothing was sent. Review it again.',
);
const RARER_AWAY = refusal('next.part_away', "A part of the app didn't load. Nothing was sent. Try again.");

/** The same press, once for each market it touches. */
export function onesOf(draft: Wide, { positions, orders, listed }: Whole): readonly (Draft & { market: string })[] | Refusal {
  if (draft.do === 'cancel') {
    if (orders === null) return refusal('next.account_unread', "Your orders can't be read right now. Nothing was sent.");
    const { orders: ids } = draft;
    const wanted = orders.filter((o) =>
      ids === 'all' ? !isExit(o) : ids.some((id) => id === o.venueClientOrderId || id === o.venueOrderId),
    );
    if (wanted.length === 0)
      return refusal('next.no_such_order', ids === 'all' ? 'You have no order that waits.' : 'That order is no longer open.');
    return [...new Set(wanted.map((o) => o.symbol))].map((market) => ({ do: 'cancel', orders: ids, market }));
  }
  if (draft.do === 'leave') {
    const { orders: ids, stops } = draft;
    if (new Set(stops.map((one) => one.market)).size !== stops.length)
      return refusal('next.no_market', 'Which trades get a stop? Name each of them once.');
    if (ids.length > 0 && orders === null) return refusal('next.account_unread', "Your orders can't be read right now. Nothing was sent.");
    // A stop or a target is never among what goes, whoever wrote the list.
    const going = (orders ?? []).filter((o) => !isExit(o) && ids.some((id) => id === o.venueClientOrderId || id === o.venueOrderId));
    const markets = [...new Set([...stops.map((one) => one.market), ...going.map((o) => o.symbol)])];
    if (markets.length === 0) return refusal('next.nothing_to_do', 'None of these orders is open any more. Nothing was sent.');
    return markets.map((market) => ({
      do: 'leave',
      market,
      orders: going.filter((o) => o.symbol === market).flatMap((o) => o.venueClientOrderId ?? o.venueOrderId ?? []),
      stops: stops.filter((one) => one.market === market),
    }));
  }
  if (positions === null) return refusal('next.account_unread', "Your positions can't be read right now. Nothing was sent.");
  const held = open(positions);
  if (draft.do === 'protect all') {
    if (held.length === 0) return refusal('next.nothing_open', 'You have no open position.');
    // The same trade named twice would be two stops for it, and nobody could say which was meant.
    if (draft.stops.length === 0 || new Set(draft.stops.map((one) => one.market)).size !== draft.stops.length)
      return refusal('next.no_market', 'Which trades get a stop? Name each of them once.');
    return draft.stops.map(({ market, stop }) => ({ do: 'protect', market, stop, target: 'keep', nearer: true }));
  }
  const named = [...(draft.except ?? []), ...(draft.only ?? [])];
  if (named.some((one) => !one.trim())) return refusal('next.market_unknown', 'Except what? Name the position that stays.');
  // What is open is a market, also while the list of all of them can't be read.
  const odd = named.find((one) => !held.some((position) => position.symbol === one) && !listed?.includes(one));
  if (odd !== undefined)
    return listed === null
      ? refusal('next.market_unknown', "The list of markets can't be read right now, so the name can't be checked. Nothing was sent.")
      : refusal('next.market_unknown', `There is no market called ${coinOf(odd)}.`);
  const shareScaled = draft.share === undefined ? SCALE : dec(draft.share);
  if (shareScaled === null || shareScaled <= ZERO || shareScaled > SCALE)
    return refusal('next.invalid_share', 'Choose a share between 0% and 100%.');
  const share = draft.share ?? '1';
  const partial = shareScaled < SCALE;
  const markets = held.map((one) => one.symbol).filter((one) => (!draft.only || draft.only.includes(one)) && !draft.except?.includes(one));
  const clears = draft.orders === 'cancel' && !partial;
  if (clears && orders === null)
    return refusal('next.account_unread', "Your orders can't be read right now, so they can't be cancelled with it. Nothing was sent.");
  // Where a trade closes, its own orders go with it. These wait where nothing is open.
  const idle = clears
    ? [...new Set((orders ?? []).filter((o) => !isExit(o)).map((o) => o.symbol))].filter(
        (one) => !held.some(({ symbol }) => symbol === one) && (!draft.only || draft.only.includes(one)) && !draft.except?.includes(one),
      )
    : [];
  if (markets.length === 0 && idle.length === 0)
    return refusal('next.nothing_open', held.length > 0 ? 'Nothing else is open.' : 'You have no open position.');
  return [
    ...markets.map((market) => ({ do: 'close', market, share, kind: 'market', orders: partial ? 'keep' : 'cancel' }) as const),
    ...idle.map((market) => ({ do: 'cancel', market, orders: 'all' }) as const),
  ];
}

export interface Turned {
  readonly market: string;
  readonly why: Refusal;
}

export const list = (names: readonly string[]): string =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
const some = (count: number, what: string) => `${count} ${what}${count === 1 ? '' : 's'}`;
/** Null as soon as one of them isn't known: a sum that leaves something out is wrong. */
const total = (amounts: readonly (string | null | undefined)[]): string | null => {
  const each = amounts.map(dec);
  return each.some((one) => one === null) ? null : str(each.reduce<bigint>((sum, one) => add(sum, one!), ZERO));
};

type Figure = 'equity' | 'free' | 'marginUsed';
/**
 * The account once all of them are done: what each of them changes, added up. Null as soon as one of them isn't known. `rest`: nothing stays
 * open, and this is what orders in other markets keep.
 */
function afterAll(plans: readonly Plan[], rest: Scaled | null = null): Preview['after'] {
  const of = (key: Figure): string | null => {
    const each = plans.map(({ preview: { before, after } }) => [dec(before[key]), dec(after[key])] as const);
    if (each.some(([was, is]) => was === null || is === null)) return null;
    const began = each[0]![0]!;
    const change = each.reduce<bigint>((sum, [was, is]) => sum + (is! - was!), ZERO);
    if (key !== 'marginUsed') return str(add(began, change));
    const left = once(began, -change, rest ?? ZERO, rest !== null);
    return left === null ? null : str(left);
  };
  // What each of them says is free stops at zero, so their figures don't add up where more was kept than there is.
  const frees = plans.flatMap((one) => (one.frees ? [one.frees] : []));
  const free = frees.length === plans.length ? freeAfter(frees) : of('free');
  return { equity: of('equity'), free, marginUsed: of('marginUsed'), ...(plans[0]?.behind ? { apart: true } : {}) };
}
type Behind = Plan['behind'];
/** The account before and after all of them. Where money lies apart, each part is reckoned by itself, and these are the parts that they touch. */
function accountIn(plans: readonly Plan[], rest: (behind: Behind) => Scaled | null): Pick<Preview, 'before' | 'after'> {
  const parts = [...new Set(plans.map((one) => one.behind?.part))].map((part) => {
    const own = plans.filter((one) => one.behind?.part === part);
    return { before: own[0]!.preview.before, after: afterAll(own, rest(own[0]!.behind)) };
  });
  if (parts.length === 1) return parts[0]!;
  // Two kinds of dollars are no sum.
  const same = new Set(plans.map((one) => one.behind?.asset.replace(/-PERP$/, ''))).size === 1;
  const all = (at: 'before' | 'after'): Preview['after'] => {
    const of = (key: Figure) => (same ? total(parts.map((one) => one[at][key])) : null);
    return { equity: of('equity'), free: of('free'), marginUsed: of('marginUsed'), apart: true };
  };
  return { before: all('before'), after: all('after') };
}

/** What the orders in every other market keep of the same money. */
const restOf = (orders: Whole['orders'], going: readonly string[], status: VenueUp | undefined, behind: Behind): Scaled | null => {
  const others = orders?.filter((o) => !going.includes(o.symbol) && (!behind || partOf(o.symbol) === behind.part));
  const coins = others && status ? kept({ summary: null, orders: others, positions: [], status }) : null;
  return coins === null || behind?.rate === undefined ? coins : dec(atRate(str(coins), behind.rate));
};

/** An order for a coin opens no position. */
const opensOne = (o: VenueOrder): boolean => !o.reduceOnly && !tradesCoins(o.symbol);
/** The orders in markets where nothing is open: no close touches them. */
function leaves(others: readonly VenueOrder[]): readonly string[] {
  const [first] = others;
  if (!first) return [];
  const at = first.trigger?.price ?? first.price;
  return [
    others.length === 1
      ? `Your order to ${first.side} ${coinOf(first.symbol)}${at ? ` at ${shown(at)}` : ''} stays, and can open a new position.`
      : `${others.length} orders in ${list([...new Set(others.map((o) => coinOf(o.symbol)))])} stay, and can open new positions.`,
  ];
}

type Cancelled = NonNullable<Preview['cancels']>[number];
/** What waits and goes with this press, each by its own name. What a close takes along in its own market is among it (`sweeps`). */
function cancelled(plans: readonly Plan[], orders: readonly VenueOrder[], sweeps: boolean): readonly Cancelled[] {
  const gone = new Set(plans.flatMap(({ steps }) => steps.flatMap((step) => (step.do === 'act' && step.asked ? step.gone : []))));
  const swept = new Set(sweeps ? plans.filter((one) => one.closes).map((one) => one.market) : []);
  return orders.flatMap((o) => {
    const id = o.venueClientOrderId ?? o.venueOrderId;
    const goes = gone.has(o.venueClientOrderId ?? '') || gone.has(o.venueOrderId ?? '') || (swept.has(o.symbol) && !o.reduceOnly);
    return id && goes ? [{ id, market: o.symbol, side: o.side, size: o.remaining, price: o.trigger?.price ?? o.price }] : [];
  });
}
const orderSaid = ({ side, size, market, price }: Cancelled): string =>
  `${side} ${shown(size)} ${coinOf(market)}${price ? ` at ${shown(price)}` : ''}`;
const afterCancels = (plans: readonly Plan[]): readonly string[] => [
  ...plans.flatMap((one) => one.keeps ?? []),
  ...plans.flatMap((one) => one.attached ?? []),
  'No position is closed.',
];

/** What one review says about all of it. A market that refuses is named with its reason, and the others still go. */
export function together(
  draft: Wide,
  { positions, orders, overTime, spreads }: Whole,
  plans: readonly Plan[],
  turned: readonly Turned[],
  quote: string,
  /** Of the exchange all of them are at. */
  status: VenueUp | undefined,
): { readonly preview: Preview; readonly words: string } | Refusal {
  const closing = draft.do === 'close all';
  const going = plans.map((one) => one.market);
  const leavingNow = draft.do === 'leave';
  const guarding = draft.do === 'protect all' || (leavingNow && plans.some((one) => one.preview.exits?.stop));
  /** Of a press that closes, what only cancels where nothing is open. */
  const shut = closing ? plans.filter((one) => one.closes) : plans;
  const shareScaled = closing && draft.share !== undefined ? dec(draft.share) : null;
  const partial = shareScaled !== null && shareScaled < SCALE;
  const partLabel = partial ? (shareScaled === SCALE / 2n ? 'half of ' : `${shown(percentOf(str(shareScaled), 'half-up'))}% of `) : '';
  const first = plans[0];
  if (!first)
    return refusal(turned[0]?.why.refused ?? 'next.failed', turned.map((one) => `${coinOf(one.market)}: ${one.why.words}`).join(' '));
  const problems: Problem[] = turned.map(({ market, why }) => ({
    field: 'market',
    weight: 'warns',
    words: `${coinOf(market)} ${closing && (positions ?? []).some(({ symbol }) => symbol === market) ? 'stays open' : 'stays as it is'}: ${why.words}`,
  }));
  problems.push(...plans.flatMap((one) => one.lacks ?? []).map((words) => ({ field: 'market', weight: 'warns', words }) as const));
  if (closing || guarding) {
    const own = plans.flatMap(({ preview }) => preview.problems.filter((one) => 'code' in one && one.code === OVER_TIME));
    problems.push(...own);
    // No market exit is sent for an idle market, so its spread can still open a position.
    if (closing && !partial && !draft.only) {
      const idle = new Set([...(overTime ?? []), ...(spreads?.rows ?? [])].map((one) => one.market));
      for (const one of idle)
        if (!tradesCoins(one) && !(positions ?? []).some(({ symbol }) => symbol === one))
          problems.push(...scheduled({ overTime, spreads }, one, null, 'untouched'));
    }
  }
  const byMarket = new Map(plans.map((one) => [one.market, one]));
  const held = open(positions ?? []);
  const names = held
    .filter((one) => going.includes(one.symbol))
    .map((one) => `${coinOf(one.symbol)} ${one.side} ${shown((partial ? sizeOf(byMarket.get(one.symbol)!) : null) ?? one.size)}`);
  const stays = held.filter((one) => !going.includes(one.symbol) && !turned.some((other) => other.market === one.symbol));
  const resting = (orders ?? []).filter(
    (o) => going.includes(o.symbol) && (closing ? !o.reduceOnly && shut.some((one) => one.market === o.symbol) : !isExit(o)),
  ).length;
  // What can still open one once everything is closed: said here, because nobody who presses "close everything" expects it.
  const others =
    closing && !partial && !draft.only
      ? (orders ?? []).filter((o) => opensOne(o) && !going.includes(o.symbol) && !held.some((one) => one.symbol === o.symbol))
      : [];
  const reductions = closing && !partial ? (orders ?? []).filter((o) => going.includes(o.symbol) && o.reduceOnly && !o.trigger) : [];
  const hasStops = (orders ?? []).some((o) => going.includes(o.symbol) && isExit(o));
  const cancels = leavingNow || (closing && draft.orders === 'cancel') ? cancelled(plans, orders ?? [], closing && !partial) : undefined;
  const earned = total(shut.map((one) => one.preview.earns?.amount));
  const whole = shut.every((one) => one.preview.earns?.whole === true);
  const guards = !guarding
    ? undefined
    : partsInCents(
        plans.flatMap(({ market, preview: { exits, stood, aheadIfStop } }) => {
          const side = held.find((one) => one.symbol === market)?.side;
          return side && exits?.stop ? [{ market, side, stop: exits.stop, was: stood?.stop ?? null, makes: aheadIfStop ?? null }] : [];
        }),
      );
  const atStops = guards && total(guards.map((one) => one.makes));
  const exitsText = { a: 'a stop loss', each: 'stop loss', plural: 'stop losses', withTargets: 'stop losses and take profits' };
  const ends = cancels?.length
    ? [`Cancel ${some(cancels.length, 'waiting order')}${leavingNow ? '' : `: ${list(cancels.map(orderSaid))}`}.`]
    : [];
  const words = guards
    ? [
        // Every screen lists them under this sentence, each with its own tick.
        leavingNow
          ? `Set ${exitsText.a} on ${guards.length === 1 ? 'one open trade' : `${guards.length} open trades`}, for all of it.`
          : `Set ${exitsText.a} on ${guards.length === 1 ? 'one open trade' : `${guards.length} open trades`}: ${list(guards.map((one) => `${coinOf(one.market)} ${one.side} at ${shown(one.stop)}`))}, each for all of it.`,
        atStops == null
          ? "What that would lose can't be worked out right now."
          : draft.do === 'protect all' && draft.stops.every((one) => one.stop === 'entry')
            ? // What counts at breakeven is that no trade ends at a loss there. From here it gives back what stands open.
              `There each trade ends without a loss, its fees included. From the prices now that ${atStops.startsWith('-') ? 'gives back' : 'makes'} about ${cents(atStops).replace('-', '')} ${quote}.`
            : `If ${guards.length === 1 ? 'it is' : 'all of them are'} hit, that ${atStops.startsWith('-') ? 'loses' : 'makes'} about ${cents(atStops).replace('-', '')} ${quote} from the prices now, the fees of closing included.`,
        ...(leavingNow ? [...ends, ...afterCancels(plans)] : []),
      ]
    : closing && shut.length > 0
      ? [
          `Close ${partLabel}${some(shut.length, 'position')} at market: ${list(names)}.`,
          ...(stays.length > 0 ? [`${list(stays.map((one) => coinOf(one.symbol)))} ${stays.length === 1 ? 'stays' : 'stay'} open.`] : []),
          earned === null
            ? "What that makes or loses can't be worked out right now."
            : `At the prices now that ${earned.startsWith('-') ? 'loses' : 'makes'} about ${cents(earned).replace('-', '')} ${quote}, ${whole ? 'fees included' : 'the fees of closing included'}.`,
          ...(resting > 0 && !cancels
            ? [
                partial
                  ? `${some(resting, 'resting order')} ${resting === 1 ? 'stays' : 'stay'}, and can open a new position.`
                  : `${some(resting, 'resting order')} ${resting === 1 ? 'is' : 'are'} cancelled too.`,
              ]
            : []),
          ...reductions.map(
            (o) =>
              `The waiting close for ${shown(o.remaining)} ${coinOf(o.symbol)}${o.price ? ` at ${shown(o.price)}` : ''} is cancelled when the position closes.`,
          ),
          ...(cancels?.length ? [`Also cancel ${some(cancels.length, 'waiting order')}: ${list(cancels.map(orderSaid))}.`] : []),
          ...leaves(others),
          ...(partial ? plans.flatMap((one) => one.keeps ?? []) : []),
          ...(partial
            ? hasStops
              ? [`Your ${exitsText.plural} stay in place.`]
              : []
            : [`Each ${exitsText.each} stays until its position is closed.`]),
        ]
      : cancels
        ? [...ends, ...afterCancels(plans)]
        : [
            draft.do === 'cancel' && draft.orders === 'all'
              ? [
                  `Cancel ${some(resting, 'order')} in ${list(going.map(coinOf))}.`,
                  ...(held.length ? [`Your ${exitsText.withTargets} on open positions stay.`] : []),
                  ...plans.flatMap((one) => one.keeps ?? []),
                  ...plans.flatMap((one) => one.attached ?? []),
                ].join(' ')
              : plans.map((one) => one.words).join(' '),
          ];
  return {
    words: [...words, ...problems.map((one) => (one.words.endsWith('.') ? one.words : `${one.words}.`))].join(' '),
    preview: {
      ...first.preview,
      problems,
      effect: closing && shut.length > 0 ? (partial ? 'shrinks' : 'closes') : undefined,
      closes: closing
        ? plans.flatMap((one) => {
            const size = sizeOf(one);
            return size === null ? [] : [{ market: one.market, size, brings: one.preview.earns?.amount ?? null }];
          })
        : undefined,
      guards,
      // The screens list each stop and each order with its own tick. Only what no line says stays a sentence there.
      ...(leavingNow
        ? {
            riskSummary: {
              full: words.join(' '),
              brief: [...(atStops == null ? [] : ['Losses are from the prices now, closing fees included.']), ...afterCancels(plans)].join(
                ' ',
              ),
            },
          }
        : {}),
      ...(cancels ? { cancels } : {}),
      waitingExits: plans.flatMap((one) => one.preview.waitingExits ?? []),
      removes: partial ? [] : [...new Set(plans.flatMap((one) => one.preview.removes ?? []))],
      // Clear single-market fields inherited from `first.preview` so one leg's exits never stand for all of them.
      targets: undefined,
      restIfStop: undefined,
      restIfTarget: undefined,
      carriedByRest: undefined,
      aheadIfStop: atStops,
      aheadIfTarget: undefined,
      stopReach: undefined,
      filled: undefined,
      stops: undefined,
      cover: undefined,
      ownAt: undefined,
      ownIfStop: undefined,
      ownIfTarget: undefined,
      inAndOut: undefined,
      arrives: undefined,
      bare: undefined,
      stood: undefined,
      noLiquidationAfter: undefined,
      size: null,
      price: null,
      worst: null,
      value: closing ? total(shut.map((one) => one.preview.value)) : null,
      fee: closing ? total(shut.map((one) => one.preview.fee)) : null,
      liquidation: { before: null, after: null },
      exits: partial || guarding ? undefined : null,
      ifStop: null,
      ifTarget: null,
      earns: earned === null || !closing || shut.length === 0 ? undefined : { amount: earned, whole },
      fromEntry: undefined,
      ...accountIn(plans, (behind) =>
        closing && !partial && stays.length === 0 && turned.length === 0 ? restOf(orders, going, status, behind) : null,
      ),
    },
  };
}

type Accepted = Extract<Outcome, { result: 'accepted' }>;
type Part = NonNullable<Accepted['parts']>[number];

const sizeOf = ({ steps }: Plan): string | null => steps.flatMap((step) => (step.do === 'order' ? [step.intent.amount] : []))[0] ?? null;
/** Its position is closed, all of it. */
export const closedAll = (plan: Plan, answer: Accepted): boolean =>
  plan.closes && (dec(answer.filled) ?? ZERO) >= (dec(sizeOf(plan)) ?? ZERO);

/**
 * What became of all of it. A market is only called done when its own answer says so. `results`: what each trade that is over earned, by
 * its market, as far as the exchange has shown it.
 */
export function answered(plans: readonly Plan[], answers: readonly Outcome[], results: ReadonlyMap<string, string> | null = null): Outcome {
  const named = (one: Exclude<Outcome, Accepted>, i: number) => `${coinOf(plans[i]!.market)}: ${one.words}`;
  const without = answers.flatMap((one, i) => (one.result === 'accepted' ? [] : [named(one, i)])).join(' ');
  const taken = answers.filter((one) => one.result === 'accepted');
  const first = answers[0]!;
  if (taken.length === 0 && first.result !== 'accepted') {
    const lost = answers.filter((one) => one.result === 'unanswered');
    if (lost.length === 0) {
      const codes = answers.flatMap((one) => (one.result === 'refused' ? [one.code] : []));
      // That a file didn't come says for a screen that nothing of it was sent, so it has to be so for every one of them.
      return { result: 'refused', code: codes.find((code) => code !== 'next.not_loaded') ?? codes[0] ?? 'next.failed', words: without };
    }
    const atOnce = answers.flatMap((one, i) => (one.result === 'refused' ? [named(one, i)] : [])).join(' ');
    return {
      result: 'unanswered',
      words: without,
      // One without a name leaves all of it unknown: the named ones alone are not the whole press.
      ...(lost.every((one) => one.presses?.length) ? { presses: lost.flatMap((one) => one.presses!) } : {}),
      ...(atOnce ? { atOnce } : {}),
    };
  }
  const worth = (one: Accepted) => (one.price === null ? ZERO : times(dec(one.filled) ?? ZERO, dec(one.price) ?? ZERO));
  const closed: string[] = [];
  const earns = (market: string) => {
    const result = results?.get(market);
    return result === undefined ? {} : { result };
  };
  const parts = answers.flatMap((one, i): Part | Part[] => {
    const { market, closes } = plans[i]!;
    if (one.result !== 'accepted') {
      const press = one.result === 'unanswered' && one.presses?.length === 1 ? one.presses[0]! : null;
      return { market, words: named(one, i), state: one.result, ...(press === null ? {} : { press }) };
    }
    const odd = one.parts?.find((part) => part.state !== 'done');
    // What became of each step, never what was meant: between the two the position can change.
    if (!closes) {
      if (one.parts?.length) return one.parts.map((part) => ({ ...part, market }));
      // A cancel says on its step that it is done. The plan's own words are still what was asked for.
      const cancel = plans[i]!.steps.find((step) => step.do === 'act' && step.asked);
      return { market, words: cancel?.words ?? plans[i]!.did ?? plans[i]!.words, state: 'done' };
    }
    const all = plans[i]!.steps.find((step) => step.do === 'order');
    const size = sizeOf(plans[i]!) ?? one.filled;
    const name = `${coinOf(market)} ${all?.do === 'order' && all.intent.side === 'sell' ? 'long' : 'short'}`;
    if (!closedAll(plans[i]!, one))
      return {
        market,
        words: `${name}: only ${shown(one.filled)} of ${shown(size)} closed. The rest is still open.`,
        state: 'refused',
        ...((dec(one.filled) ?? ZERO) > ZERO ? { filled: one.filled } : {}),
      };
    closed.push(market);
    return odd
      ? { market, words: `${name} ${shown(size)} closed. ${odd.words}`, state: odd.state, ...earns(market) }
      : { market, words: `${name} ${shown(size)} closed`, state: 'done', ...earns(market) };
  });
  // A sum that leaves out one that closed, or may have, is no sum.
  const earned = parts.some((one) => one.state === 'unanswered') ? null : total(closed.map((market) => results?.get(market)));
  return {
    result: 'accepted',
    // The coins differ, so this counts what they were worth.
    filled: str(taken.reduce((sum, one) => add(sum, worth(one)), ZERO)),
    price: null,
    orders: taken.flatMap((one) => one.orders),
    protected: taken.every((one) => one.protected),
    parts,
    ...(closed.length > 0 && earned !== null ? { earned } : {}),
  };
}
