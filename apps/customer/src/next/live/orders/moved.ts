/**
 * What changed since the last review of the same draft, for a person who then has to say yes again.
 *
 * Only what somebody would decide on counts. What doesn't follow the price (the position, its stops and targets, the leverage, a warning)
 * counts as soon as it differs. What does follow it counts once it is noticeably worse: the price when half of the room the first review
 * left is used up, which is where `send` stops too, and a size or a fee by more than a twentieth. So a tick is no change, and many ticks
 * in one direction are: a review is held against the first one, not against the one before it.
 */
import type { VenuePosition } from '../../../features/trade/plain';
import { sizeWent } from '../../base/resized';
import type { Draft } from '../../plug';
import { paysCents } from '../moves/coin-figures';
import { compare, dec, SCALE, sub, ZERO, type Scaled } from './amounts';
import { positionIn, type Facts } from './facts';
import { pastHalf, same, type Plan } from './plan';
import type { Turned } from './plans';
import { leverageFor, PASSED, standing } from './rules';
import { paidIn } from './names';
import { coinOf, shown } from './words';

/** After this long a review is a first look again. */
const FORGOTTEN_MS = 10 * 60_000;

/** One market's part of a review, with what it was judged on. */
interface Judged {
  readonly made: { readonly draft: Draft; readonly plan: Plan; readonly owner: string; readonly stands: number };
  readonly facts: Facts;
}

const held = (one: VenuePosition): string => `${one.side} ${shown(one.size)}`;

function positionMoved(was: Facts, is: Facts): string[] {
  const [before, now] = [positionIn(was), positionIn(is)];
  const coin = coinOf(is.market.symbol);
  if (same(before, now)) return [];
  if (!now) return [`Your ${coin} position is no longer open.`];
  return [before ? `Your ${coin} position went from ${held(before)} to ${held(now)}.` : `You have a ${coin} position now: ${held(now)}.`];
}

/** Every stop, or every target, that stands on a position, with its size where it closes only a part. */
function exitsMoved(was: Facts, is: Facts): string[] {
  const coin = coinOf(is.market.symbol);
  const at = (f: Facts, role: 'stop_loss' | 'take_profit') => {
    const position = positionIn(f);
    const parts = position ? standing(position, f.orders, role).parts : [];
    return parts
      .map((one) => (same(position, { ...position!, size: one.size }) ? shown(one.at) : `${shown(one.at)} for ${shown(one.size)}`))
      .join(' and ');
  };
  return (['stop_loss', 'take_profit'] as const).flatMap((role) => {
    const name = role === 'stop_loss' ? 'stop' : 'target';
    const [before, now] = [at(was, role), at(is, role)];
    if (before === now) return [];
    if (!now) return [`Your ${coin} position no longer has a ${name}.`];
    return [
      before
        ? `The ${name} of your ${coin} position went from ${before} to ${now}.`
        : `Your ${coin} position has a ${name} now, at ${now}.`,
    ];
  });
}

function leverageMoved(draft: Draft, was: Facts, is: Facts): string[] {
  if (draft.do !== 'open' && draft.do !== 'flip' && draft.do !== 'ladder') return [];
  const uses = (f: Facts) => (draft.do === 'flip' ? f.leverage : leverageFor(draft, f).leverage);
  const [before, now] = [uses(was), uses(is)];
  if (!before || !now || (before.leverageBps === now.leverageBps && before.marginMode === now.marginMode)) return [];
  const said = (one: typeof now) => `${one.leverageBps / 10_000}× ${one.marginMode}`;
  return [`The leverage in ${coinOf(is.market.symbol)} went from ${said(before)} to ${said(now)}.`];
}

/** Whether this is more than a twentieth away from what it was. */
const far = (before: Scaled, now: Scaled): boolean => (now > before ? sub(now, before) : sub(before, now)) * 20n > before;

function pricesMoved({ plan: before }: Judged['made'], { plan: now }: Judged['made'], was: Facts, is: Facts): string[] {
  const { symbol, lotSize } = is.market;
  const lines: string[] = [];
  const [size, sized] = [dec(before.preview.size), dec(now.preview.size)];
  // On its smallest steps a size can only jump.
  if (
    size !== null &&
    sized !== null &&
    far(size, sized) &&
    compare(size > sized ? sub(size, sized) : sub(sized, size), dec(lotSize) ?? ZERO) > 0
  )
    lines.push(sizeWent(shown(before.preview.size!), shown(now.preview.size!), coinOf(symbol)));
  const { best: then } = was;
  const { best: today } = is;
  const orders = before.steps.flatMap((step) => (step.do === 'order' && step.intent.timeInForce === 'IOC' ? [step.intent] : []));
  const worse = then && today && orders.find((one) => pastHalf(one.side, one.price, then, today));
  if (worse) {
    const side = worse.side === 'buy' ? 'ask' : 'bid';
    lines.push(`The price went from ${shown(then[side]!)} to ${shown(today[side]!)}.`);
  }
  const [fee, fees] = [dec(before.preview.fee), dec(now.preview.fee)];
  if (fee !== null && fees !== null && fees > fee && far(fee, fees) && paysCents(fee) !== paysCents(fees))
    lines.push(`The fee went from ${paysCents(fee)} to ${paysCents(fees)} ${paidIn(is.market)}.`);
  return lines;
}

/** A warning that wasn't there. Its own words may hold figures that follow the price, so its code tells whether it is new. An order that
 * waited for a price and gets it, or a better one, does what was asked: that is no warning to stop for. */
function newWarnings({ plan: before }: Judged['made'], { plan: now }: Judged['made']): string[] {
  const warns = ({ preview }: Plan) =>
    preview.problems
      .filter((one) => one.weight === 'warns' && !('code' in one && one.code === PASSED))
      .map((one) => ({ id: 'code' in one ? String(one.code) : one.words, words: one.words }));
  const known = new Set(warns(before).map((one) => one.id));
  return warns(now).flatMap((one) => (known.has(one.id) ? [] : [one.words]));
}

function movedIn(was: Judged, is: Judged, wide: boolean): string[] {
  const position = positionMoved(was.facts, is.facts);
  // Everything else follows from it.
  if (position.length > 0) return position;
  return [
    ...exitsMoved(was.facts, is.facts),
    ...leverageMoved(is.made.draft, was.facts, is.facts),
    ...pricesMoved(was.made, is.made, was.facts, is.facts).map((one) => (wide ? `${coinOf(is.made.plan.market)}: ${one}` : one)),
    ...newWarnings(was.made, is.made),
  ];
}

/** Each account behind the same wallet starts with a first look, even when a previous account returns. */
export function reviewMemory() {
  /** Null: something of ours went out in that market since, so what it changed there is no news. */
  const seen = new Map<string, { readonly at: number; readonly each: Map<string, Judged | null> }>();
  const accountOf = ({ owner, stands }: Judged['made']) => `${owner} ${stands} `;

  function changed(
    before: ReadonlyMap<string, Judged | null>,
    each: readonly Judged[],
    turned: readonly Turned[],
    wide: boolean,
    partial: boolean,
  ): string[] {
    const now = new Map(each.map((one) => [one.made.plan.market, one]));
    const gone = [...before].flatMap(([market, was]) => {
      if (!was || now.has(market)) return [];
      const why = turned.find((one) => one.market === market)?.why.words;
      return [why ? `${coinOf(market)} stays open: ${why}` : `Your ${coinOf(market)} position is no longer open.`];
    });
    const others = [...now].flatMap(([market, is]) => {
      const was = before.get(market);
      if (was === null) return [];
      const position = positionIn(is.facts);
      if (!was) return position ? [`This also ${partial ? 'reduces' : 'closes'} your ${coinOf(market)} ${held(position)} now.`] : [];
      return movedIn(was, is, wide);
    });
    return [...gone, ...others];
  }

  return {
    /** What is different now, in words. It then counts as said. */
    since(draft: Draft, each: readonly Judged[], turned: readonly Turned[] = []): readonly string[] {
      // What is cancelled is named, and nothing about it follows from the account.
      if (draft.do === 'cancel' || draft.do === 'leave') return [];
      const at = Date.now();
      for (const [key, one] of seen) if (at - one.at > FORGOTTEN_MS) seen.delete(key);
      const key = accountOf(each[0]!.made) + JSON.stringify(draft);
      const before = seen.get(key);
      const partial = draft.do === 'close all' && draft.share !== undefined && (dec(draft.share) ?? SCALE) < SCALE;
      const lines = before ? changed(before.each, each, turned, draft.do === 'close all', partial) : [];
      if (!before || lines.length > 0) seen.set(key, { at, each: new Map(each.map((one) => [one.made.plan.market, one])) });
      else for (const one of each) if (!before.each.get(one.made.plan.market)) before.each.set(one.made.plan.market, one);
      return lines;
    },
    /** Something left this browser in this market. */
    sent(made: Judged['made']): void {
      const account = accountOf(made);
      for (const [key, one] of seen) if (key.startsWith(account)) one.each.set(made.plan.market, null);
    },
  };
}
