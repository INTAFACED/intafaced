import { noBetter } from '../../../base/cents.ts';
import { useBegins } from '../../../base/first-order.ts';
import { lossStop, NO_RANGE } from '../../../base/loss.ts';
import { useLossUnit, type TicketUnit } from '../../../base/use-loss-unit.ts';
import { isTestMoneyPage } from '../../../base/one-line.ts';
import { leastOf } from '../../../base/smaller-next.ts';
import { sentBeside, useSmallerNext } from '../../../base/use-smaller-next.ts';
import { readSize } from '../look/number';
import { useTicketOptions } from './Preferences';
import { ticketStop } from '../../../base/ticket-terms';
import { ticketTerms } from '../../../base/ticket-begins';
import { useMargins } from '../margins';
import { coverage } from '../protection';
import { useCallback, useRef, useEffect, useEffectEvent, useInsertionEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { Dec, Draft, Market, Plug, Quote, Side, Size, Trail } from '../../../plug';
import { FROZEN_LIMIT, FROZEN_NEW, useFrozen } from '../../../base/frozen';
import { rateOf } from '../../../base/aside';
import { freeAt, freeIn } from '../../../base/free-in';
import { NOT_YET } from '../../../base/known';
import { whenLaidOut } from '../../../base/rest';
import { heldBy } from '../../../base/held-by';
import { beginReview } from '../../../base/warm-review';
import { startsAt, stopFor } from '../../../base/their-stop';
import { ONE_TARGET } from '../../../base/targets';
import { useTargets } from '../../../base/use-targets';
import { NO_TRAILS, trailIn, trailStart, trailTo } from '../../../base/trail';
import { partOf } from '../../../base/part-of';
import type { Counts } from '../../../base/command/field-number';
import { cmp, div, isDec, min, max, mul, round, sign, toStep } from '../../../base/dec';
import { useDeskEvents, useFeed, useOnline, usePlug, usePosition, useQuote, units, useShell, val } from '../core';
import { useOverdue } from '../overdue';
import { useDrafts, useEmptied, type CloseIn, type Seat, type Typed } from '../drafts';

/** Every order that opens asks about the part it adds to a trade that has a stop: that part gets it too, unless somebody says no. */
export const asMeant = (d: Draft): Draft =>
  ((d.do === 'open' && !d.closesOnly) || d.do === 'ladder') && !d.cover ? { ...d, cover: 'as meant' } : d;
export const valid = (v: string) => isDec(v) && cmp(v, '0') > 0;
export const times = (a: Dec, b: Dec) => mul(a, b, 'half-up');
export const shifted = (m: Market, mark: Dec, factor: Dec) => {
  const v = times(mark, factor);
  return toStep(v, m.priceStep(v), 'half-up');
};
export const stopPrice = ticketStop;
/** How many orders a ladder may have, as `Draft` says it, and how many it starts with. */
export const RUNGS = { fewest: 2, most: 10, first: 3 } as const;
/**
 * Where a ladder starts: from one to three percent away from the price of now, on the side where every one of its orders waits. Where the mark lies so
 * far off the book that this would fill at once, it is counted from the best price on our own side.
 */
export function bandOf(m: Market, side: Side, q: Pick<Quote, 'mark' | 'bid' | 'ask'> | undefined): { from: Dec; to: Dec } | null {
  if (!q || !valid(q.mark)) return null;
  const buys = side === 'long',
    best = buys ? q.bid : q.ask,
    near = (at: Dec) => shifted(m, at, buys ? '0.99' : '1.01');
  const past = !!best && valid(best) && cmp(near(q.mark), best) === (buys ? 1 : -1),
    at = past ? best : q.mark;
  return { from: near(at), to: shifted(m, at, buys ? '0.97' : '1.03') };
}
export function suggested(free: Dec, m: Market) {
  const least = leastOf(m);
  // Nothing left to trade with: the smallest order still shows what it would do.
  if (cmp(free, m.minValue) < 0) return least;
  return min(noBetter(times(free, '0.96')), max(least, min('500', round(times(free, '0.1'), 0, 'floor'))));
}

/** The ways to fill and to wait that this exchange's engine takes. */
interface Ways {
  market: string;
  once: boolean;
  time: boolean;
}
/** Where the exchange says nothing of them, no ticket offers one. */
const NO_STOP_ENTRIES = ONE_TARGET;
const cachedWays = new WeakMap<Plug, Map<string, Ways>>();
function readWays(p: Plug, id: string): Ways | null {
  return cachedWays.get(p)?.get(id) ?? null;
}
function saveWays(p: Plug, w: Ways): void {
  let byMarket = cachedWays.get(p);
  if (!byMarket) {
    byMarket = new Map();
    cachedWays.set(p, byMarket);
  }
  byMarket.set(w.market, w);
}
/**
 * The engine itself is asked, with the smallest order that passes: what it turns down only with that way in it isn't on offer here, and
 * what it learns later is there by itself. Null: not known yet, and then nothing is offered.
 */
function useWays(p: Plug, m: Market, mark: Dec | undefined, ready: boolean): Ways | null {
  const [ways, know] = useState<Ways | null>(() => readWays(p, m.id)),
    known = ways?.market === m.id ? ways : readWays(p, m.id);
  const ask = useCallback(() => {
    if (known || !ready || !mark || !valid(mark)) return;
    const at = shifted(m, mark, '1.01'),
      small = {
        do: 'open',
        market: m.id,
        side: 'long',
        size: { in: 'quote', amount: max('24', times(m.minValue, '2')) },
        stop: 'none',
        target: 'none',
      } as const;
    const order = { ...small, kind: 'limit', price: at } as const;
    const base = p.preview(order);
    if (!base.size) return;
    const stops = (res: ReturnType<Plug['preview']>) => res.problems.filter((x) => x.weight === 'stops').map((x) => x.words);
    const plain = stops(base),
      takes = (d: Draft) => stops(p.preview(d)).every((words) => plain.includes(words));
    const found: Ways = {
      market: m.id,
      once: takes({ ...order, lasts: 'now or never' }),
      time: takes({ ...order, lasts: { until: Date.now() + 86400000 } }),
    };
    saveWays(p, found);
    know(found);
  }, [known, ready, mark, m, p]);
  // A desk that is built behind Home has no effects yet, and its first press would wait for these five answers.
  useInsertionEffect(() => whenLaidOut(ask), [ask]);
  useEffect(ask, [ask]);
  return known;
}

/** Only the fields displaced by a close. Kept with the same position-bound draft, never in a second store. */
type Opening = Pick<Typed, 'kind' | 'limit' | 'size' | 'unit' | 'laddered' | 'from' | 'to' | 'count'>;
type TicketDraft = Typed & { readonly opening?: Opening };

/** The desk can still hold the last click after a new account or tab has replaced the ticket that answered it. */
const answeredPrices = new WeakSet<object>();

/** `seat`: which ticket this is. What a hand puts here is never read by another ticket of the same market. */
export function usePlan(m: Market, seat: Seat = '') {
  const p = usePlug(),
    online = useOnline(),
    shell = useShell(),
    events = useDeskEvents(seat),
    q = useQuote(m.id),
    account = useFeed(p.account),
    who = useFeed(p.who),
    trails = val(useFeed(p.trails ?? NO_TRAILS)) === true,
    severalTargets = val(useFeed(p.manyTargets ?? ONE_TARGET)) === true,
    /** The exchange holds an entry until the price breaks through. */ breaks =
      val(useFeed(p.stopEntries ?? NO_STOP_ENTRIES)) === true && m.kind === 'perp',
    holds = useFeed(p.holds),
    frozen = useFrozen(p);
  const quote = val(q),
    a = val(account),
    pos = usePosition(m.id);
  const [options] = useTicketOptions();
  const drafts = useDrafts();
  /** What a hand had left here before the desk went to another market. A share of a trade that has gone or was opened anew since means nothing. */
  const [kept, keptTo] = useState(() => {
    const one = drafts?.read(m.id, seat) ?? null;
    return one?.typed.reduce && !(pos && one.beside.side === pos.side && one.beside.openedAt === pos.openedAt) ? null : one;
  });
  const [found] = useState(() => !!drafts?.read(m.id, seat));
  const [was] = useState<TicketDraft | null>(kept?.typed ?? null);
  const [side, sideTo] = useState<Side>(was?.side ?? pos?.side ?? 'long'),
    /** A hand chose that side. */
    [sided, sides] = useState(was?.sided ?? false),
    [kind, kinds] = useState<'market' | 'limit'>(was?.kind ?? options.kind);
  const preference = useLossUnit(p, 'desk', m.kind === 'perp');
  const [size, sizeTo] = useState<string | null>(was?.size ?? null),
    [pickedUnit, unitTo] = useState<TicketUnit | 'free' | null>(was?.unit ?? null);
  const picked = useMargins(m.id);
  const [begunWith, beginWith] = useState(was?.begunWith ?? options.leverage);
  const [limit, limitTo] = useState<Dec | null>(was?.limit ?? null);
  const [stop, stopTo] = useState<Dec | null>(was?.stop ?? null),
    /** Undefined: nobody chose, so it does as the stop of the trade it adds to. */ [trail0, trailBy] = useState<Trail | null | undefined>(
      was?.trail,
    ),
    [target, targetTo] = useState<Dec | null>(was?.target ?? null);
  const [targetEnabled, enableTarget] = useState(was?.targetEnabled ?? (!!pos && coverage(pos, 'target').full));
  const [when, triggers] = useState<string | null>(was?.when ?? null);
  const [lasts, lastsFor] = useState<Typed['lasts']>(was?.lasts ?? 'rests');
  const [expiry, expires] = useState(was?.expiry ?? '');
  const until = Date.parse(expiry);
  const [protected0, protectTo] = useState<boolean | null>(was?.protect ?? null),
    [opening, keepOpening] = useState(was?.opening),
    [closeIn, closeTo] = useState<CloseIn>(was?.closeIn ?? 'percent'),
    reduce = !!opening;
  // Several orders across a price band, in the place of the one limit price. What was typed for it goes when it does.
  const [laddered, ladders] = useState(was?.laddered ?? false),
    [from0, fromTo] = useState<Dec | null>(was?.from ?? null),
    [to0, toTo] = useState<Dec | null>(was?.to ?? null),
    [count, counts] = useState<number>(was?.count ?? RUNGS.first),
    /** Where its untouched ends stand: worked out when it is asked for, and forgotten with it. */
    [band, bandTo] = useState<{ side: Side; from: Dec; to: Dec } | null>(null);
  const unit = pickedUnit ?? (preference.preferred === 'loss' && (laddered || when != null) ? 'quote' : preference.preferred);
  const [schedule, scheduleTo] = useState<import('../../../plug').SpreadTerms | null>(was?.spread ?? null);
  const canSpread =
    !!p.spreads && p.replayAt === undefined && m.kind === 'perp' && kind === 'market' && when === null && !reduce && !p.borrowed;
  const spread = canSpread && unit !== 'risk' && unit !== 'loss' ? schedule : null;
  const byLoss = unit === 'loss';
  /** The very first order, as on the phone: how much to buy, and one sentence about its stop. Who picks a unit, a spread or another kind knows the ticket. */
  const [chosen, chose] = useState(false);
  const asFirst = useBegins(preference.first, size !== null),
    plain = kind === 'market' && when === null && !laddered && !reduce && !pos && schedule === null,
    firstOrder = asFirst && plain && unit === 'quote' && !chosen;
  const leaveLoss = () => {
    if (!byLoss) return;
    unitTo('quote');
    sizeTo('');
  };
  const ladderTo = (on: boolean) => {
    ladders(on);
    fromTo(null);
    toTo(null);
    bandTo(null);
    counts(RUNGS.first);
    if (on) leaveLoss();
    // All of its orders wait: a way to fill that it doesn't have never stands beside it.
    if (on && lasts !== 'maker only') lastsFor('rests');
  };
  const reduceTo = (on: boolean) => {
    if (on && !reduce && pos) {
      // What somebody typed stays, and in its unit. A share of the free money, or a loss, says nothing of a close: of those stay the coins they came to.
      const typed = size && valid(sizeValue) ? size : null,
        kept = typed && (unit === 'base' || unit === 'quote') ? { in: unit, size: typed } : null,
        coins = typed && !kept ? preview?.size : null;
      keepOpening({ kind, limit, size, unit: pickedUnit, laddered, from: from0, to: to0, count });
      ladderTo(false);
      unitTo('quote');
      closeTo(kept?.in ?? (coins ? 'base' : 'percent'));
      sizeTo(kept?.size ?? coins ?? '50');
    } else if (!on && opening) {
      kinds(opening.kind);
      limitTo(opening.limit);
      sizeTo(opening.size);
      unitTo(opening.unit);
      ladders(opening.laddered);
      fromTo(opening.from);
      toTo(opening.to);
      counts(opening.count);
      keepOpening(undefined);
    }
  };
  const kindTo = (next: typeof kind) => {
    kinds(next);
    if (next !== 'limit') ladderTo(false);
  };
  const waitFor = (at: string | null) => {
    triggers(at);
    if (at != null) {
      ladderTo(false);
      leaveLoss();
    }
  };
  /** Where a stop entry starts: a percent past the price of now, on the side where it waits. */
  const beyond = (of: Side): string => (quote && valid(quote.mark) ? shifted(m, quote.mark, of === 'long' ? '1.01' : '0.99') : '');
  /** Limit, market, or an order that the exchange holds until the price breaks through. */
  const wayTo = (next: 'limit' | 'market' | 'stop entry') => {
    lastsFor('rests');
    if (next === 'stop entry') {
      kindTo('market');
      if (when == null) waitFor(beyond(side));
    } else {
      waitFor(null);
      kindTo(next);
    }
  };
  /** A price is taken once: a ticket that comes back, from another market or a tab, never takes it a second time over what was typed since. */
  const [heard] = useState(() => ({
    limit: events.limit && answeredPrices.has(events.limit) ? events.limit : (kept?.heard.limit ?? null),
    instruction: kept?.heard.instruction ?? null,
  }));
  const taken = useRef(heard.limit);
  const takeOver = useEffectEvent(() => {
    if (events.limit?.market === m.id && events.limit !== taken.current) {
      taken.current = events.limit;
      answeredPrices.add(events.limit);
      if (laddered) {
        shell.tell('Ladder unchanged. Choose − Ladder, then pick a price for one order.', false, 'ticket');
        return;
      }
      if (events.limit.breaks) {
        if (reduce) {
          shell.tell('Ticket unchanged. It closes a position. Enter a size to open, then pick the price again.', false, 'ticket');
          return;
        }
        if (events.limit.side) sideChange(events.limit.side);
        kindTo('market');
        waitFor(events.limit.price);
        lastsFor('rests');
        return;
      }
      kindTo('limit');
      limitTo(events.limit.price);
      // A price for the close must not turn the opening order round or clear its exits.
      if (reduce) return;
      if (events.limit.side) sideChange(events.limit.side);
      waitFor(null);
      if (lasts !== 'maker only') lastsFor('rests');
    }
  });
  // Apply the price before paint so the ticket can focus Size before the next digit.
  useLayoutEffect(() => takeOver(), [events.limit, m.id]);
  // Who goes to Home and comes back finds what they typed. Only the prices that were proposed to them, and never touched, are worked out again.
  useEffect(
    () => () => {
      restTo(null);
      bandTo(null);
    },
    [],
  );
  const mark = quote?.mark;
  const ways = useWays(p, m, mark, q.is === 'known' && account.is === 'known');
  const settingRead = useFeed((m.kind === 'perp' && p.setting?.(m.id)) || NOT_YET),
    setting = settingRead.is === 'known' ? settingRead.value : null,
    { marginMode: mode, leverage: lev } = ticketTerms(m, pos, picked, begunWith, setting),
    orders = val(useFeed(p.orders)) ?? null,
    anyFree = a && freeIn(a, m.id, mode, side),
    /** What a new trade here may use, once it has set its leverage. */
    free =
      !anyFree || pos || m.kind !== 'perp'
        ? anyFree
        : freeAt(anyFree, m.id, {
            orders,
            set: setting?.leverage ?? null,
            picked: lev,
            side,
            adds: p.mode === 'practice',
            rate: rateOf(a, { market: m.id }),
          });
  const testMoney = useMemo(() => isTestMoneyPage(), []);
  // Only a proposal to begin with, a small part of the account: it also stands while nobody can say yet what its leverage leaves free.
  const proposed = free ?? anyFree,
    usual = useSmallerNext(p, m.quote, a?.equity, m.kind === 'perp' && !laddered && !reduce),
    /** Money left trading: their usual size made smaller, where the exchange takes such a small one. */
    smaller = usual.smaller && cmp(usual.smaller.next, leastOf(m)) >= 0 ? usual.smaller : null,
    /** The size to begin with, only where what is free carries it. */
    first =
      proposed && smaller && cmp(smaller.next, mul(mul(proposed, lev, 'floor'), '0.96', 'floor')) <= 0
        ? smaller.next
        : proposed && suggested(proposed, m),
    // A new page has no draft. A suggestion must not become a new order when the default unit changes after the first trade.
    chooseSize =
      testMoney && p.mode === 'practice' && p.replayAt === undefined && m.kind === 'perp' && !reduce && val(who)?.as !== 'visitor',
    offer = unit === 'quote' && !usual.waits && !firstOrder ? first : null,
    sizeText = size ?? (chooseSize ? '' : (offer ?? ''));
  const sizeIn = reduce ? closeIn : unit,
    sizeStep = sizeIn === 'base' ? m.sizeStep : '1';
  const sizeCounts =
    sizeIn === 'percent'
      ? undefined
      : sizeIn !== 'base'
        ? 'dollars'
        : { most: reduce ? pos?.size : free && mark && sign(mark) > 0 ? div(mul(free, lev || '1', 'floor'), mark, 'floor') : null };
  const sizeValue = readSize(sizeText, sizeStep === '1' && sizeIn !== 'base' ? '0.01' : sizeStep) ?? '';
  // The same quote budget as a bare percentage in Search. Freeze the amount, not a moving share of buying power.
  function orderValue(share: Dec) {
    unitTo('quote');
    sizeTo(free == null ? '' : noBetter(mul(free, share, 'floor')));
  }
  function typeSize(raw: string) {
    // A late first-trade answer must never reinterpret an amount already being edited.
    if (preference.enabled) unitTo(unit);
    if (raw.endsWith('%') && valid(raw.slice(0, -1))) {
      // As a risk it is a part of the equity, as the buttons under the field count it. Never silently another unit.
      if ((unit === 'risk' || byLoss) && !reduce) {
        if (a && a.equity !== null) sizeTo(noBetter(mul(a.equity, div(raw.slice(0, -1), '100', 'floor'), 'floor')));
        return;
      }
      if (!reduce && m.kind === 'perp' && !ladder && unit !== 'percent') {
        const pct = raw.slice(0, -1);
        if (cmp(pct, '100') > 0) sizeTo(raw);
        else orderValue(div(pct, '100', 'floor'));
        return;
      }
      if (reduce) closeTo('percent');
      else unitTo('percent');
      sizeTo(raw.slice(0, -1));
    } else sizeTo(raw);
  }
  // An untouched limit starts on our side of the spread and stays there, so later prices don't move a field under the cursor. Only
  // when the other side is chosen, or the market came to it and it would fill at once, does it start again.
  const buy = reduce && pos ? pos.side === 'short' : side === 'long';
  const best = buy ? quote?.bid : quote?.ask;
  const start =
    kind === 'limit' && limit == null && best && valid(best) ? toStep(best, m.priceStep(best), buy ? 'floor' : 'ceil') : undefined;
  const [rest, restTo] = useState<{ buy: boolean; price: Dec } | null>(null);
  const other = buy ? quote?.ask : quote?.bid,
    waits0 = rest && rest.buy === buy && !(other && (buy ? cmp(rest.price, other) >= 0 : cmp(rest.price, other) <= 0));
  useEffect(() => {
    if (start && q.is === 'known' && !waits0) restTo({ buy, price: start });
  }, [start, q.is, waits0, buy]);
  /** The ladder is there only where every part of it is: no figure of it is ever used, or sent, while its fields aren't shown. */
  const canLadder = m.kind === 'perp' && kind === 'limit' && when == null && !(reduce && pos),
    ladder = laddered && canLadder;
  // As the untouched limit: its two ends stand still under the cursor, and start again for the other side or once the market came to them.
  const begins = ladder ? bandOf(m, side, quote) : null,
    bandWaits = band?.side === side && !(other && (buy ? cmp(band.from, other) >= 0 : cmp(band.from, other) <= 0));
  const beginFrom = begins?.from,
    beginTo = begins?.to;
  useEffect(() => {
    if (beginFrom && beginTo && q.is === 'known' && !bandWaits) bandTo({ side, from: beginFrom, to: beginTo });
  }, [beginFrom, beginTo, q.is, bandWaits, side]);
  const between = bandWaits ? band : begins,
    from = from0 ?? between?.from ?? '',
    to = to0 ?? between?.to ?? '';
  /** The end that the price meets first, and the one that it meets last. */
  const ends = valid(from) && valid(to) ? (cmp(from, to) > 0 === buy ? { near: from, far: to } : { near: to, far: from }) : null;
  // The limit of a stop entry starts at the price it waits for.
  const ref = ladder ? ends?.near : kind === 'limit' ? (limit ?? (when != null ? when : waits0 ? rest.price : start)) : mark;
  /** Where the order starts, and the first of a ladder's: a limit that would trade at once starts at the price now. */
  const starts = ref && valid(ref) && kind === 'limit' && !ladder ? startsAt(side, ref, quote) : ref;
  // A stop for all of its orders lies behind the last of them.
  const reference = when ?? (ladder ? ends?.far : starts);
  // A stop that comes after the liquidation is none to follow: the ticket starts with one that works.
  const theirStop = pos?.side === side ? coverage(pos) : null;
  // Where the stop there is for a part, a new part gets one only from somebody who says so: here, or in the review, which offers it.
  const protect =
    byLoss ||
    (protected0 ??
      (m.kind === 'perp' &&
        (!theirStop?.status.startsWith('Partial') || !!theirStop.lateToo) &&
        (p.replayAt === undefined || !pos || !!theirStop?.all)));
  const oldStop =
    theirStop?.status === 'After liquidation' || theirStop?.lateToo
      ? null
      : (theirStop?.trigger ?? (theirStop?.all ? pos?.stop?.trigger : null));
  // It may lie before the price this order waits for, or between the orders of a ladder, where it would fire before all of them filled.
  const nextStop = stopFor(oldStop, side, (kind === 'limit' || when != null) && reference && valid(reference) ? reference : null);
  const stopValue =
    stop ??
    nextStop ??
    (byLoss
      ? (lossStop(m, q.is === 'known' ? quote : undefined, reference, side, lev) ?? '')
      : reference && valid(reference)
        ? stopPrice(m, reference, side)
        : '');
  // Several orders have no one entry for a stop to follow from. A distance typed before the exchange stopped offering it stays typed and isn't sent.
  const offersTrail = !spread && trails && m.kind === 'perp' && !ladder && when == null,
    theirTrail = stop === null && !byLoss && theirStop && theirStop.status !== 'After liquidation' ? pos?.stop?.trail : null,
    trail = protect && offersTrail ? ((trail0 === undefined ? theirTrail : trail0) ?? null) : null,
    trailFrom = trail && kind === 'limit' && starts && mark && cmp(starts, mark) < 0 === (side === 'long') ? starts : mark,
    trailAt = trail ? trailStart(trail, side, trailFrom, (x) => m.priceStep(x)) : null;
  const trailUnit = (by: Trail['by']) => trail && trailBy(trailIn(by, trail, side, trailFrom, trailAt));
  /** The stop somebody pulls on the chart. One that follows goes on following from there. */
  const pulls = useRef<(to: Dec) => void>(() => {});
  pulls.current = (to) => {
    const next = trail && trailFrom ? trailTo(trail, side, trailFrom, to) : null;
    if (next) trailBy(next);
    else {
      trailBy(null);
      stopTo(to);
    }
  };
  const pullStop = useCallback((to: Dec) => pulls.current(to), []);
  const targets = useTargets({
    offered: !spread && severalTargets && targetEnabled && m.kind === 'perp' && !ladder && when == null,
    side,
    from: starts,
    step: (x) => m.priceStep(x),
    first: was?.targets,
    one: targetTo,
  });
  const pullsTarget = useRef<(to: Dec) => void>(() => {});
  pullsTarget.current = (to) => {
    enableTarget(true);
    if (targets.fields.length > 0) targets.pull(to);
    else targetTo(to);
  };
  const pullTarget = useCallback((to: Dec) => pullsTarget.current(to), []);
  const targetValue = !spread && targetEnabled ? (target ?? (pos?.side === side ? coverage(pos, 'target').trigger : null) ?? '') : '';
  // The position took its target with it: the ticket doesn't go on asking for one.
  const theirs = !!pos && pos.side === side && coverage(pos, 'target').full;
  const letGo = useEffectEvent(() => {
    if (!theirs && target === null && targets.fields.length === 0) enableTarget(false);
  });
  // Only when the position's own target goes, never while one is typed.
  useEffect(() => letGo(), [theirs]);
  const sideChange = (v: Side) => {
    sides(true);
    turnTo(v);
  };
  const turnTo = (v: Side) => {
    if (v !== side) {
      sideTo(v);
      stopTo(null);
      trailBy(undefined);
      targetTo(null);
      targets.clear();
      enableTarget(!!pos && pos.side === v && coverage(pos, 'target').full);
      // What was typed for a purchase would sell at once: then both ends start again. Ends that can wait on the new side stay as they were typed.
      const meets = v === 'long' ? quote?.ask : quote?.bid,
        fills = (at: Dec | null) => !!at && !!meets && valid(at) && cmp(at, meets) !== (v === 'long' ? -1 : 1);
      if (fills(from0) || fills(to0)) {
        fromTo(null);
        toTo(null);
      }
      // A breakout on the other side lies on the other side of the price.
      if (when != null) {
        triggers(beyond(v));
        limitTo(null);
      }
    }
  };
  // An account may answer after the ticket stands: the first time it says what is open here, the ticket starts on that side, unless a hand was first.
  const standing = useFeed(p.positions),
    answered = !!val(standing),
    begun = useRef(answered || !!was);
  const begin = useEffectEvent(() => {
    if (!answered || begun.current) return;
    begun.current = true;
    if (pos && !sided) {
      sideTo(pos.side);
      enableTarget(coverage(pos, 'target').full);
    }
  });
  useEffect(() => begin(), [answered]);
  // Turned round: the ticket goes with the position.
  const held = useRef(kept ? (kept.beside.side ?? undefined) : pos?.side);
  const turn = useEffectEvent(() => {
    if (pos && held.current && held.current !== pos.side) turnTo(pos.side);
    held.current = pos?.side;
  });
  useEffect(() => turn(), [pos?.side]);
  const setPct = (s: Dec) => {
    if (reduce) {
      closeTo('percent');
      sizeTo(times(s, '100'));
      return;
    }
    if (!a) return;
    if (m.kind === 'perp' && !ladder) {
      if (s !== '1') {
        orderValue(s);
        return;
      }
    } else if (unit === 'percent') {
      unitTo('percent');
      sizeTo(times(s, '100'));
      return;
    }
    // How much that is, the engine says: with the fee, the worst price and the stop in it. The dollars then stand still while the price moves.
    const most = ref && valid(ref) ? p.preview(asks({ in: 'free', amount: s })).value : null;
    if (most) {
      unitTo('quote');
      sizeTo(noBetter(most));
    } else {
      unitTo('percent');
      sizeTo(times(s, '100'));
    }
  };
  const selected = reduce && pos;
  const beside = useMemo(() => ({ side: pos?.side ?? null, openedAt: pos?.openedAt ?? null }), [pos?.side, pos?.openedAt]);
  const reducing = useRef(was?.reduce ? kept?.beside : undefined);
  const forgetClose = useEffectEvent(() => {
    // Neither a close price nor the order behind it belongs to a replacement position.
    startAgain();
    sizeTo('');
  });
  useLayoutEffect(() => {
    const prior = reducing.current;
    if (reduce && (!beside.side || (prior && (prior.side !== beside.side || prior.openedAt !== beside.openedAt)))) {
      forgetClose();
      reducing.current = undefined;
    } else reducing.current = reduce ? beside : undefined;
  }, [reduce, beside]);
  const sentWith = useEffectEvent((d: Draft) => {
    // A share of what is free, or a loss, can't be compared with it.
    if (smaller && d.do === 'open') sentBeside(p, smaller.next, d, d.size.in === 'base' && mark ? mul(d.size.amount, mark, 'floor') : null);
  });
  const noTargets = useEffectEvent(() => targets.clear());
  const emptied = useEmptied(m.id, seat),
    processed = useRef(emptied);
  useEffect(() => {
    const d = emptied;
    if (d && d !== processed.current && (d.do === 'open' || d.do === 'ladder' || d.do === 'close') && d.market === m.id) {
      sentWith(d);
      keptTo(null);
      sides(false);
      sizeTo('');
      limitTo(null);
      restTo(null);
      stopTo(null);
      trailBy(undefined);
      targetTo(null);
      noTargets();
      triggers(null);
      lastsFor('rests');
      expires('');
      keepOpening(undefined);
      enableTarget(false);
      scheduleTo(null);
      kinds(options.kind);
      ladders(false);
      fromTo(null);
      toTo(null);
      bandTo(null);
      counts(RUNGS.first);
      unitTo(preference.enabled ? null : 'quote');
      protectTo(null);
      processed.current = d;
    }
  }, [emptied, m.id, m.kind, options.kind, preference.enabled]);
  const timed = kind === 'limit' && !selected && when == null && lasts === 'time';
  function stepProblem(label: string, v: string | undefined | null) {
    if (!v || !valid(v)) return null;
    const step = m.priceStep(v);
    return cmp(toStep(v, step, 'half-up'), v) !== 0 ? label + ' · Use steps of ' + step : null;
  }
  /** What this close takes of the trade. Dollars count at the price of the order, and at the market at the mark. */
  const part =
    !selected || !valid(sizeValue) || !ref || !valid(ref)
      ? null
      : closeIn === 'percent'
        ? { share: div(sizeValue, '100', 'half-up') }
        : partOf(selected.size, sizeValue, closeIn === 'base' ? '1' : kind === 'limit' ? ref : (quote?.mark ?? ref), m.sizeStep);
  const invalid =
    reduce && !pos
      ? 'Position closed · Reset size'
      : !valid(sizeValue)
        ? sizeText.startsWith('=')
          ? 'Check the calculation'
          : 'Enter a size above zero'
        : (selected ? closeIn : unit) === 'percent' && cmp(sizeValue, '100') > 0
          ? 'Choose 0 to 100%'
          : !ref || !valid(ref)
            ? ladder
              ? 'Enter both prices'
              : 'Enter a valid price'
            : part && 'not' in part
              ? part.not === 'over'
                ? `Your position is only ${selected && units(selected.size)} ${m.base}`
                : `Size · At least ${m.sizeStep} ${m.base}`
              : !selected && when != null && !valid(when)
                ? 'Enter a trigger price'
                : !selected && trail && !trailAt
                  ? 'Enter how far behind the price'
                  : !selected && protect && !trail && !valid(stopValue)
                    ? byLoss && stop === null
                      ? NO_RANGE
                      : 'Enter a stop price'
                    : !selected && targets.fields.some((one) => !valid(one.at))
                      ? 'Enter a price for each take profit'
                      : !selected && targets.fields.some((one) => !valid(one.percent))
                        ? 'Enter the size of each take profit'
                        : !selected && !targets.draft && targetValue && !valid(targetValue)
                          ? 'Enter a take profit price'
                          : timed && !(until > Date.now())
                            ? 'Choose a future expiry'
                            : sizeIn === 'base' && cmp(toStep(sizeValue, m.sizeStep, 'floor'), sizeValue) !== 0
                              ? 'Size · Use steps of ' + m.sizeStep
                              : ((ladder
                                  ? (stepProblem('From', from) ?? stepProblem('To', to))
                                  : kind === 'limit'
                                    ? stepProblem('Limit', ref)
                                    : null) ??
                                (!selected
                                  ? (stepProblem('Trigger', when) ??
                                    (protect && !trail ? stepProblem('Stop', stopValue) : null) ??
                                    (targets.draft
                                      ? targets.fields.reduce<string | null>(
                                          (was, one, i) => was ?? stepProblem(`Take profit ${i + 1}`, one.at),
                                          null,
                                        )
                                      : !spread && targetEnabled
                                        ? stepProblem('Take profit', targetValue)
                                        : null))
                                  : null));
  const order = { market: m.id, kind, ...(kind === 'limit' ? { price: ref } : {}) };
  // It also keeps this market in front: without that nobody reads its day, which the stop is worked out from.
  useFeed(byLoss && !selected ? p.book(m.id) : NOT_YET);
  const requested: Size = byLoss
    ? { in: 'risk', amount: sizeValue }
    : unit === 'percent'
      ? { in: 'free', amount: invalid ? '0' : div(sizeValue, '100', 'floor') }
      : { in: unit, amount: sizeValue };
  const margin = { leverage: lev, ...(m.kind === 'perp' && mode ? { marginMode: mode } : {}) };
  const opens = (size: Size): Draft => ({
    ...order,
    do: 'open',
    side,
    size,
    ...margin,
    ...(when != null ? { when } : kind === 'limit' ? { lasts: lasts === 'time' ? { until } : lasts } : {}),
    stop: trailAt ?? (protect ? stopValue : 'none'),
    ...(trail ? { trail } : {}),
    target: targetValue || 'none',
    ...(spread ? { spread, cover: 'no' as const } : targets.draft),
    ...(!byLoss && protected0 === false && m.kind === 'perp' ? { cover: 'no' } : {}),
  });
  const asks = (size: Size): Draft =>
    ladder
      ? {
          do: 'ladder',
          market: m.id,
          side,
          size,
          from,
          to,
          count,
          ...margin,
          lasts: lasts === 'maker only' ? 'maker only' : 'rests',
          stop: protect ? stopValue : 'none',
          target: targetValue || 'none',
          ...(protected0 === false ? { cover: 'no' } : {}),
        }
      : opens(size);
  const draft: Draft | null = invalid
    ? null
    : part && 'share' in part
      ? { ...order, do: 'close', share: part.share, ...(kind === 'limit' && lasts === 'maker only' ? { lasts } : {}) }
      : asks(requested);
  const hold = val(holds)?.find((h) => h.market === m.id);
  // What a hand put here is there again when the desk comes back to this market. What the ticket only proposes isn't: that is worked out anew.
  const theirTarget = !!pos && coverage(pos, 'target').full,
    byHand =
      sided ||
      kind !== options.kind ||
      !!(size || limit || stop || trail0 !== undefined || target || targets.fields.length > 0 || from0 || to0) ||
      (target !== null && targetEnabled !== theirTarget) ||
      when != null ||
      lasts !== 'rests' ||
      protected0 !== null ||
      reduce ||
      laddered ||
      !!spread;
  const written = !!(size || limit || stop || target || targets.fields.length > 0 || from0 || to0);
  // The settings are for the next order: one that is being written keeps the leverage it was begun with.
  if (!written && begunWith !== options.leverage) beginWith(options.leverage);
  const typedNow: TicketDraft = {
    ...(opening && { opening, closeIn }),
    ...(spread ? { spread } : {}),
    side,
    sided,
    kind,
    size,
    // What a size counts can change by itself, so the one that stands here keeps what it meant.
    unit: size ? unit : pickedUnit,
    limit,
    stop,
    ...(trail0 !== undefined && { trail: trail0 }),
    target,
    targetEnabled,
    ...(targets.fields.length > 0 && { targets: targets.fields }),
    when,
    lasts,
    expiry,
    protect: protected0,
    reduce,
    laddered,
    from: from0,
    to: to0,
    count,
    begunWith,
  };
  const typedKey = byHand && p.mode !== 'watching' ? JSON.stringify(typedNow) : '',
    wrote = useRef(was ? JSON.stringify(was) : '');
  const keeps = () => (typedKey ? { typed: typedNow, beside, heard: { limit: events.limit, instruction: events.instruction } } : null);
  const keep = useEffectEvent(() => {
    if (typedKey === wrote.current) return;
    wrote.current = typedKey;
    // It may be this very order that is on its way. Only what is changed after its answer is a new one.
    const waits = val(holds)?.some((h) => h.market === m.id && h.orderId && !drafts?.elsewhere(h.review ?? h.orderId, seat));
    if (!waits) drafts?.keep(m.id, seat, keeps());
  });
  useLayoutEffect(() => keep(), [typedKey]);
  useLayoutEffect(() => drafts?.beside(m.id, seat, beside), [drafts, m.id, seat, beside]);
  useLayoutEffect(() => (p.mode === 'watching' ? undefined : drafts?.stands(m.id, seat)), [drafts, m.id, seat, p.mode]);
  const look = useEffectEvent(() => {
    if (!found && !typedKey && p.mode !== 'watching' && drafts?.read(m.id, seat)) drafts.missed();
  });
  useLayoutEffect(() => look(), [drafts, m.id, seat]);
  /** Everything as the ticket starts here by itself. */
  const startAgain = () => {
    keptTo(null);
    sideTo(pos?.side ?? 'long');
    sides(false);
    scheduleTo(null);
    kinds(options.kind);
    sizeTo(null);
    unitTo(null);
    limitTo(null);
    restTo(null);
    stopTo(null);
    trailBy(undefined);
    targetTo(null);
    targets.clear();
    enableTarget(theirTarget);
    triggers(null);
    lastsFor('rests');
    expires('');
    protectTo(null);
    keepOpening(undefined);
    ladderTo(false);
  };
  const overdue = useOverdue(val(holds));
  const waits =
    q.is !== 'known'
      ? 'Waiting for fresh prices'
      : account.is !== 'known'
        ? 'Waiting for account'
        : !selected && m.kind === 'perp' && standing.is !== 'known'
          ? 'Waiting for open trades'
          : null;
  // Our service places nothing new for a frozen account, and allows no browser to trade. A close at the market goes on: the wallet signs it itself,
  // so it waits for no other permission and for no answer about one.
  // In another browser the wallet is opened first: without it nobody sees the trade they came to close.
  const stopped = !frozen ? null : !selected || m.kind !== 'perp' ? FROZEN_NEW : kind === 'limit' ? FROZEN_LIMIT : null,
    asked = val(who),
    bare = frozen && asked?.as === 'person' && !asked.next?.wallet && !asked.noWalletYet,
    step = bare ? undefined : asked?.next;
  const barred = stopped ?? (bare ? undefined : asked?.blocked);
  const blocked =
    !online && !selected
      ? 'Offline · Reconnect to trade'
      : p.mode === 'watching'
        ? 'Leave public view to trade'
        : (barred ??
          (hold && (overdue.includes(hold) ? hold.words : 'Sent. Waiting for the exchange')) ??
          (!m.open
            ? (m.closed ?? 'Market closed')
            : !selected && (m.unread?.includes('maxLeverage') || (m.kind === 'perp' && !pos && m.maxLeverage === null))
              ? 'Waiting for market rules'
              : waits));
  // At a price that isn't fresh, or with a permission still to give, the figures stand there all the same, and nothing can be sent.
  const preview = draft && (!blocked || ((blocked === waits || blocked === barred) && val(q) && val(account))) ? p.preview(draft) : null;
  // Warm the historical replay only for the actual ticket draft (not synthetic level/depth probes) so it settles before Review opens.
  const warmDraft = draft?.do === 'open' && !draft.closesOnly ? asMeant(draft) : null;
  const warmKey = warmDraft ? JSON.stringify(warmDraft) : null;
  const warmLatest = useEffectEvent(() => {
    if (warmDraft) p.warmLasts?.(warmDraft);
  });
  useEffect(() => {
    if (warmKey) warmLatest();
  }, [p, warmKey]);
  const wrong = preview?.problems.find((i) => i.weight === 'stops'),
    issue = blocked ?? invalid ?? wrong?.words,
    fits = blocked || invalid || byLoss ? undefined : wrong?.fits;
  const warning = preview?.problems.find((i) => i.weight === 'warns')?.words;
  // The last permission can arrive between two prices. While the preview stops the ticket, recheck it on that answer too.
  useFeed(wrong && !blocked ? (p.previewChanges ?? NOT_YET) : NOT_YET);
  // A personal limit or pause can take hold while the ticket is ready, without waiting for another price.
  useFeed(!blocked ? (p.rest?.rules ?? NOT_YET) : NOT_YET);
  return {
    p,
    options,
    online,
    account,
    q,
    quote,
    a,
    pos,
    /** What is missing before anything goes, or before this order does: a stop on an order that waits needs a permission of its own. */
    next: stopped
      ? step?.wallet
        ? step
        : undefined
      : (step ?? (blocked || invalid || wrong?.weight !== 'stops' ? undefined : wrong.next)),
    /** When what stands here was typed, if it was brought back. Null: it wasn't. */
    keptFrom: kept?.at ?? null,
    /** What the desk had asked of it by then, and was done. */
    heard,
    /** The last order that emptied it. */
    emptied,
    /** What was brought back holds more than a side, a size and a price. */
    keptMore:
      !!was &&
      (was.stop !== null || was.target !== null || was.protect !== null || was.lasts !== 'rests' || was.laddered || was.when !== null),
    startAgain,
    side,
    sideChange,
    kind,
    kindTo,
    canSpread,
    spread,
    scheduleTo,
    unit,
    unitTo,
    /** It asks how much to buy, and says the rest in one sentence. */
    firstOrder,
    offerLoss: preference.enabled && !ladder && when == null,
    chooseUnit: (next: typeof unit) => {
      chose(true);
      unitTo(next);
      if (next === 'loss' || next === 'risk') scheduleTo(null);
      if (next !== 'free') preference.remember(next);
      if (next === 'loss' && !protect) stopTo(null);
    },
    lev,
    /** The margin the next order uses, as it stands on the screen. Null: neither read nor picked. */
    mode,
    /** Picks the leverage and the margin in this market. They stay picked. */
    pick: picked.pick,
    /** How this market is set now. Null: not known. */
    setting,
    free,
    limitTo,
    ref,
    starts,
    /** Several orders across a band, instead of one. */
    ladder,
    canLadder,
    ladderTo,
    from,
    to,
    // The end that stands there already is no wish of theirs: going through the field with Tab leaves it free to start again.
    fromTo: (at: Dec) => fromTo(at === between?.from ? null : at),
    toTo: (at: Dec) => toTo(at === between?.to ? null : at),
    count,
    countTo: (n: number) => counts(Math.max(RUNGS.fewest, Math.min(RUNGS.most, n))),
    /** Something stands in it that they typed or picked, and not only what is suggested. */
    typed: !!(size || limit || stop || target || from0 || to0),
    sizeText,
    /** Under a size in dollars: the smaller one, and whether its line has its place. */
    smaller:
      unit === 'quote' && usual.place ? { of: smaller, on: !!smaller && valid(sizeValue) && cmp(sizeValue, smaller.next) === 0 } : null,
    sizeStep,
    /** "1.000" is asked where it can be one and a thousand: always of dollars, and of a coin where there is that much of it. */
    sizeCounts: sizeCounts as Counts | undefined,
    sizeValue,
    sizeTo,
    typeSize,
    protect,
    protectTo,
    stopValue: trailAt ?? stopValue,
    /** The same stop for an order at another price: one that was typed or stands on the trade stays, and only the proposed one moves along. */
    stopAt: (at: Dec): Dec => {
      const from = startsAt(side, at, quote);
      return stop ?? stopFor(oldStop, side, at) ?? (byLoss ? stopValue : stopPrice(m, from, side));
    },
    stopTo,
    trail,
    trailBy,
    trailAt,
    offersTrail,
    trailUnit,
    pullStop,
    targetValue,
    targetTo,
    targetEnabled,
    /** Several of them, in the place of the one field. */
    targets,
    enableTarget: (on: boolean) => {
      enableTarget(on);
      if (!on) targets.clear();
    },
    pullTarget,
    ways,
    breaks,
    when,
    waitFor,
    wayTo,
    lasts,
    lastsFor,
    expiry,
    expires,
    selected,
    reduceTo,
    closeIn,
    closeTo,
    setPct,
    draft,
    preview,
    issue,
    /** It is written out, and their own daily limit or "done" holds it. The button is off and still hears that they wanted it to go. */
    shut: !!draft && !blocked && !invalid && !!heldBy(wrong?.code),
    /** Nothing else is in the way: only the order as it stands can't be placed. */
    turnedDown: !blocked && !invalid && !!wrong,
    fits,
    warning,
    submit: () => {
      if (!draft || issue || !preview) return draft && heldBy(wrong?.code) ? p.tried?.(asMeant(draft)) : undefined;
      drafts?.asks(draft, seat, keeps());
      shell.review(draft);
    },
    /** The finger is down on that button: what the review asks goes out now. */
    begins: () => {
      if (draft && !issue && preview) beginReview(p, asMeant(draft), 'lasts');
    },
  };
}
export type Plan = ReturnType<typeof usePlan>;
