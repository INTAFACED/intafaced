import { readSize } from '../look/number';
import { useTicketOptions } from './Preferences';
import { useMargins } from '../margins';
import { coverage } from '../protection';
import { useRef, useEffect, useEffectEvent, useState } from 'react';
import type { Dec, Draft, Market, Plug, Side, Size } from '../../../plug';
import { NOT_YET } from '../../../base/known';
import { cmp, div, isDec, min, max, mul, round, toStep } from '../../../base/dec';
import { useDeskEvents, useFeed, useOnline, usePlug, usePosition, useQuote, useShell, val } from '../core';

/** Every order that opens asks about the part it adds to a trade that has a stop: that part gets it too, unless somebody says no. */
export const asMeant = (d: Draft): Draft => (d.do === 'open' && !d.closesOnly && !d.cover ? { ...d, cover: 'as meant' } : d);
export const valid = (v: string) => isDec(v) && cmp(v, '0') > 0;
export const times = (a: Dec, b: Dec) => mul(a, b, 'half-up');
export const shifted = (m: Market, mark: Dec, factor: Dec) => {
  const v = times(mark, factor);
  return toStep(v, m.priceStep(v), 'half-up');
};
export function stopPrice(m: Market, mark: Dec, side: Side) {
  return shifted(m, mark, side === 'long' ? '0.98' : '1.02');
}
export function suggested(free: Dec, m: Market) {
  const least = max('12', times(m.minValue, '1.2'));
  // Nothing left to trade with: the smallest order still shows what it would do.
  if (cmp(free, m.minValue) < 0) return least;
  return min(round(times(free, '0.96'), 2, 'floor'), max(least, min('500', round(times(free, '0.1'), 0, 'floor'))));
}

/** The ways to fill and to wait that this exchange's engine takes. */
interface Ways {
  market: string;
  once: boolean;
  time: boolean;
  when: boolean;
}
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
  useEffect(() => {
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
      when: takes({ ...small, kind: 'market', when: at }),
    };
    saveWays(p, found);
    know(found);
  }, [known, ready, mark, m, p]);
  return known;
}

export function usePlan(m: Market) {
  const p = usePlug(),
    online = useOnline(),
    shell = useShell(),
    events = useDeskEvents(),
    q = useQuote(m.id),
    account = useFeed(p.account),
    who = useFeed(p.who),
    holds = useFeed(p.holds);
  const quote = val(q),
    a = val(account),
    pos = usePosition(m.id);
  const [options] = useTicketOptions();
  const [side, sideTo] = useState<Side>(pos?.side ?? 'long'),
    [kind, kindTo] = useState<'market' | 'limit'>(options.kind);
  const [size, sizeTo] = useState<string | null>(null),
    [unit, unitTo] = useState<Size['in'] | 'percent'>('quote');
  const picked = useMargins(m.id);
  const [limit, limitTo] = useState<Dec | null>(null);
  const [stop, stopTo] = useState<Dec | null>(null),
    [target, targetTo] = useState<Dec | null>(null);
  const [targetEnabled, enableTarget] = useState(!!pos && coverage(pos, 'target').full);
  const [when, waitFor] = useState<string | null>(null);
  const [lasts, lastsFor] = useState<'rests' | 'maker only' | 'now or never' | 'time'>('rests');
  const [expiry, expires] = useState('');
  const until = Date.parse(expiry);
  const [protected0, protectTo] = useState<boolean | null>(null),
    [reduce, reduceTo] = useState(false);
  const takeOver = useEffectEvent(() => {
    if (events.limit?.market === m.id) {
      kindTo('limit');
      limitTo(events.limit.price);
      if (events.limit.side) sideChange(events.limit.side);
      waitFor(null);
      lastsFor('rests');
    }
  });
  // A price that was pressed is taken over once.
  useEffect(() => takeOver(), [events.limit, m.id]);
  const mark = quote?.mark;
  const ways = useWays(p, m, mark, q.is === 'known' && account.is === 'known');
  const sizeText = size ?? (a && unit === 'quote' ? suggested(a.free, m) : '');
  const sizeStep = !reduce && unit === 'base' ? m.sizeStep : '1';
  const sizeValue = readSize(sizeText, sizeStep === '1' && unit !== 'base' ? '0.01' : sizeStep) ?? '';
  function typeSize(raw: string) {
    if (raw.endsWith('%') && valid(raw.slice(0, -1))) {
      // As a risk it is a part of the equity, as the buttons under the field count it. Never silently another unit.
      if (unit === 'risk' && !reduce) {
        if (a) sizeTo(round(mul(a.equity, div(raw.slice(0, -1), '100', 'floor'), 'floor'), 2, 'floor'));
        return;
      }
      if (!reduce) unitTo('percent');
      sizeTo(raw.slice(0, -1));
    } else sizeTo(raw);
  }
  // What is open keeps its margin and its leverage until a review of its own changes them.
  const lev = pos?.leverage ?? String(Math.min(Number(picked.leverage ?? options.leverage), m.maxLeverage ?? 1));
  const setting = val(useFeed((m.kind === 'perp' && p.setting?.(m.id)) || NOT_YET)) ?? null,
    // Nobody picked one and none was read: then it isn't known, and the order names none.
    mode = pos?.marginMode ?? (m.isolatedOnly ? 'isolated' : (picked.marginMode ?? setting?.marginMode ?? null));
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
  const ref = kind === 'limit' ? (limit ?? (waits0 ? rest.price : start)) : mark;
  const reference = when ?? ref;
  // A stop that comes after the liquidation is none to follow: the ticket starts with one that works.
  const theirStop = pos?.side === side ? coverage(pos) : null;
  // Where the stop there is for a part, a new part gets one only from somebody who says so: here, or in the review, which offers it.
  const protect = protected0 ?? (m.kind === 'perp' && !theirStop?.status.startsWith('Partial'));
  const stopValue =
    stop ??
    (theirStop?.status === 'After liquidation' ? null : (theirStop?.trigger ?? (theirStop?.all ? pos?.stop?.trigger : null))) ??
    (reference && valid(reference) ? stopPrice(m, reference, side) : '');
  const targetValue = targetEnabled ? (target ?? (pos?.side === side ? coverage(pos, 'target').trigger : null) ?? '') : '';
  // The position took its target with it: the ticket doesn't go on asking for one.
  const theirs = !!pos && pos.side === side && coverage(pos, 'target').full;
  const letGo = useEffectEvent(() => {
    if (!theirs && target === null) enableTarget(false);
  });
  // Only when the position's own target goes, never while one is typed.
  useEffect(() => letGo(), [theirs]);
  const touched = useRef(false);
  const sideChange = (v: Side) => {
    touched.current = true;
    if (v !== side) {
      sideTo(v);
      stopTo(null);
      targetTo(null);
      enableTarget(!!pos && pos.side === v && coverage(pos, 'target').full);
    }
  };
  // An account may answer after the ticket stands: the first time it says what is open here, the ticket starts on that side, unless a hand was first.
  const answered = !!val(useFeed(p.positions)),
    begun = useRef(answered);
  const begin = useEffectEvent(() => {
    if (!answered || begun.current) return;
    begun.current = true;
    if (pos && !touched.current) {
      sideTo(pos.side);
      enableTarget(coverage(pos, 'target').full);
    }
  });
  useEffect(() => begin(), [answered]);
  // Turned round: the ticket goes with the position.
  const held = useRef(pos?.side);
  const turn = useEffectEvent(() => {
    if (pos && held.current && held.current !== pos.side) sideChange(pos.side);
    held.current = pos?.side;
  });
  useEffect(() => turn(), [pos?.side]);
  const setPct = (s: Dec) => {
    if (reduce) {
      sizeTo(times(s, '100'));
      return;
    }
    if (!a) return;
    if (unit === 'percent') {
      sizeTo(times(s, '100'));
      return;
    }
    // How much that is, the engine says: with the fee, the worst price and the stop in it. The dollars then stand still while the price moves.
    const most = ref && valid(ref) ? p.preview(opens({ in: 'free', amount: s })).value : null;
    if (most) {
      unitTo('quote');
      sizeTo(round(most, 2, 'floor'));
    } else {
      unitTo('percent');
      sizeTo(times(s, '100'));
    }
  };
  const selected = reduce && pos;
  useEffect(() => {
    if (reduce && !pos) {
      reduceTo(false);
      sizeTo('');
    }
  }, [reduce, pos]);
  const processed = useRef(events.accepted);
  useEffect(() => {
    const d = events.accepted;
    if (d && d !== processed.current && (d.do === 'open' || d.do === 'close') && d.market === m.id) {
      sizeTo('');
      limitTo(null);
      restTo(null);
      stopTo(null);
      targetTo(null);
      waitFor(null);
      lastsFor('rests');
      expires('');
      reduceTo(false);
      enableTarget(false);
      kindTo(options.kind);
      unitTo('quote');
      protectTo(null);
      processed.current = d;
    }
  }, [events.accepted, m.id, m.kind, options.kind]);
  const timed = kind === 'limit' && !selected && when == null && lasts === 'time';
  function stepProblem(label: string, v: string | undefined | null) {
    if (!v || !valid(v)) return null;
    const step = m.priceStep(v);
    return cmp(toStep(v, step, 'half-up'), v) !== 0 ? label + ' · Use steps of ' + step : null;
  }
  const invalid =
    reduce && !pos
      ? 'Position closed · Reset size'
      : !valid(sizeValue)
        ? sizeText.startsWith('=')
          ? 'Check the calculation'
          : 'Enter a size above zero'
        : (selected || unit === 'percent') && cmp(sizeValue, '100') > 0
          ? 'Choose 0 to 100%'
          : !ref || !valid(ref)
            ? 'Enter a valid price'
            : !selected && when != null && !valid(when)
              ? 'Enter a trigger price'
              : !selected && protect && !valid(stopValue)
                ? 'Enter a stop price'
                : !selected && targetValue && !valid(targetValue)
                  ? 'Enter a target price'
                  : timed && !(until > Date.now())
                    ? 'Choose a future expiry'
                    : !selected && unit === 'base' && cmp(toStep(sizeValue, m.sizeStep, 'floor'), sizeValue) !== 0
                      ? 'Size · Use steps of ' + m.sizeStep
                      : ((kind === 'limit' ? stepProblem('Limit', ref) : null) ??
                        (!selected
                          ? (stepProblem('Trigger', when) ??
                            (protect ? stepProblem('Stop', stopValue) : null) ??
                            (targetEnabled ? stepProblem('Target', targetValue) : null))
                          : null));
  const order = { market: m.id, kind, ...(kind === 'limit' ? { price: ref } : {}) };
  const requested: Size =
    unit === 'percent' ? { in: 'free', amount: invalid ? '0' : div(sizeValue, '100', 'floor') } : { in: unit, amount: sizeValue };
  const opens = (size: Size): Draft => ({
    ...order,
    do: 'open',
    side,
    size,
    leverage: lev,
    ...(m.kind === 'perp' && mode ? { marginMode: mode } : {}),
    ...(when != null ? { when } : kind === 'limit' ? { lasts: lasts === 'time' ? { until } : lasts } : {}),
    stop: protect ? stopValue : 'none',
    target: targetValue || 'none',
    ...(protected0 === false && m.kind === 'perp' ? { cover: 'no' } : {}),
  });
  const draft: Draft | null = invalid
    ? null
    : selected
      ? { ...order, do: 'close', share: div(sizeValue, '100', 'half-up') }
      : opens(requested);
  const hold = val(holds)?.find((h) => h.market === m.id);
  const waits = q.is !== 'known' ? 'Waiting for fresh prices' : account.is !== 'known' ? 'Waiting for account' : null;
  const barred = val(who)?.blocked;
  const blocked =
    !online && !selected
      ? 'Offline · Reconnect to trade'
      : p.mode === 'watching'
        ? 'Leave public view to trade'
        : (barred ??
          hold?.words ??
          (!m.open ? (m.closed ?? 'Market closed') : !selected && m.unread?.includes('maxLeverage') ? 'Waiting for market rules' : waits));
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
    fits = blocked || invalid ? undefined : wrong?.fits;
  const warning = preview?.problems.find((i) => i.weight === 'warns')?.words;
  // The last permission can arrive between two prices. While the preview stops the ticket, recheck it on that answer too.
  useFeed(wrong && !blocked ? (p.previewChanges ?? NOT_YET) : NOT_YET);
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
    next: val(who)?.next ?? (blocked || invalid || wrong?.weight !== 'stops' ? undefined : wrong.next),
    side,
    sideChange,
    kind,
    kindTo,
    unit,
    unitTo,
    lev,
    /** The margin the next order uses, as it stands on the screen. Null: neither read nor picked. */
    mode,
    /** Picks the leverage and the margin in this market. They stay picked. */
    pick: picked.pick,
    /** How this market is set now. Null: not known. */
    setting,
    limitTo,
    ref,
    /** Something stands in it that they typed or picked, and not only what is suggested. */
    typed: !!(size || limit || stop || target),
    sizeText,
    sizeStep,
    sizeValue,
    sizeTo,
    typeSize,
    protect,
    protectTo,
    stopValue,
    stopTo,
    targetValue,
    targetTo,
    targetEnabled,
    enableTarget,
    ways,
    when,
    waitFor,
    lasts,
    lastsFor,
    expiry,
    expires,
    selected,
    reduceTo,
    setPct,
    draft,
    preview,
    issue,
    fits,
    warning,
    submit: () => {
      if (draft && !issue && preview) shell.review(draft);
    },
  };
}
export type Plan = ReturnType<typeof usePlan>;
