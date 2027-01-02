import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { begunOrder } from '../../base/begun-order';
import { NOT_YET } from '../../base/known';
import type { Unsent, UnsentPart } from '../../plug/unsent';
import type { CopyNow } from '../../plug/copy';
import type { Wallets } from '../../plug/person';
import type { RunsNow } from '../../plug/runs';
import { readTargets, type TargetField } from '../../base/targets';
import type { TicketUnit } from '../../base/use-loss-unit';
import type { Dec, Draft, MarketId, Side, Trail } from '../../plug';
import { useDeskEvents, useFeed, usePlug, val, type DeskEventState } from './core';

/** What a hand put into the ticket of one market. No price that was only proposed, no answer of a review and nothing that could send it. */
export type CloseIn = 'percent' | 'base' | 'quote';
export interface Typed {
  readonly side: Side;
  /** Somebody chose that side, and not the ticket. */
  readonly sided: boolean;
  readonly kind: 'market' | 'limit';
  readonly size: string | null;
  readonly unit: TicketUnit | 'free' | null;
  readonly limit: Dec | null;
  readonly stop: Dec | null;
  /** The stop follows the price, this far behind it. */
  readonly trail?: Trail | null;
  readonly target: Dec | null;
  readonly targetEnabled: boolean;
  /** Several targets, each with its percent of the trade. */
  readonly targets?: readonly TargetField[];
  readonly when: string | null;
  readonly lasts: 'rests' | 'maker only' | 'now or never' | 'time';
  readonly expiry: string;
  readonly protect: boolean | null;
  readonly reduce: boolean;
  /** What the size of a close counts. Left out: percent of the trade. */
  readonly closeIn?: CloseIn;
  readonly spread?: import('../../plug').SpreadTerms;
  readonly laddered: boolean;
  readonly from: Dec | null;
  readonly to: Dec | null;
  readonly count: number;
  /** The leverage of a new trade as the settings had it when this was begun. Another one in the settings is for the next order. Left out: kept before that was. */
  readonly begunWith?: Dec;
}
/** The trade that was open in that market while it was typed. */
export interface Beside {
  readonly side: Side | null;
  readonly openedAt: number | null;
}
export interface KeptDraft {
  readonly typed: Typed;
  readonly beside: Beside;
  /** What the desk had asked of the ticket until then. It was carried out, and is never carried out again. */
  readonly heard: Pick<DeskEventState, 'limit' | 'instruction'>;
  readonly at: number;
}
/** Whose ticket this is. A part that isn't known yet is left out: it never counts as another account. */
export interface Whose {
  readonly who?: string | undefined;
  readonly wallet?: string | undefined;
  readonly copy?: string | undefined;
  readonly run?: string | undefined;
}
const VISITOR = 'visitor';

/** Which ticket it was typed in: two tickets can show the same market, each with an order of its own. */
export type Seat = string;

const placeOf = (market: MarketId, seat: Seat): string => `desk/${seat}/${market}`;
const seatOf = (place: string, market: MarketId): Seat | null =>
  place.startsWith('desk/') && place.endsWith(`/${market}`) ? place.slice(5, -market.length - 1) : null;
/** What was kept, if all of it can still be read. An order that came back with a part missing would be another one. */
function readTyped(is: unknown): Typed | null {
  if (!is || typeof is !== 'object') return null;
  const one = is as Typed,
    text = (x: unknown): boolean => x === null || typeof x === 'string',
    yes = (x: unknown): boolean => typeof x === 'boolean',
    of = (x: unknown, all: readonly unknown[]): boolean => all.includes(x),
    whole =
      of(one.side, ['long', 'short']) &&
      of(one.kind, ['market', 'limit']) &&
      of(one.unit, ['quote', 'base', 'percent', 'risk', 'loss', 'free', null]) &&
      of(one.lasts, ['rests', 'maker only', 'now or never', 'time']) &&
      [one.size, one.limit, one.stop, one.target, one.when, one.from, one.to].every(text) &&
      [one.sided, one.targetEnabled, one.laddered].every(yes) &&
      (one.protect === null || yes(one.protect)) &&
      one.reduce === false &&
      typeof one.expiry === 'string' &&
      typeof one.count === 'number' &&
      (one.begunWith === undefined || typeof one.begunWith === 'string') &&
      (!one.trail || (of(one.trail.by, ['percent', 'price']) && typeof one.trail.away === 'string')) &&
      (!one.spread || (typeof one.spread.minutes === 'number' && yes(one.spread.vary))) &&
      (!one.targets || readTargets(one.targets) !== null);
  return whole ? one : null;
}

/**
 * One unsent order for each market in each ticket, for as long as the account stays the same. `kept` holds what a hand typed for a new trade in this browser,
 * so that a page that is loaded again still has it (`plug/unsent.ts`); it never goes to a server. A share of an open trade stays in this page alone: what it
 * is a share of may be another trade by then. An order that went out, or whose answer is awaited, is no longer here.
 */
export function makeDrafts(kept?: Pick<UnsentPart, 'keep'>) {
  const all = new Map<MarketId, Map<Seat, KeptDraft>>(),
    /** What stood there as an order left for that market, by the name of its press (`Hold.review`): only that one's refusal brings it back. */
    away = new Map<MarketId, Map<string, Map<Seat, KeptDraft>>>(),
    tickets = new Map<MarketId, Map<Seat, number>>(),
    hiddenTickets = new Map<MarketId, Map<Seat, number>>(),
    /** Which ticket the order of a press was typed in. A press that isn't here came from somewhere else on the desk, or nobody can tell. */
    from = new Map<string, Seat>(),
    /** Presses whose ticket was free before their answer came: what is typed there since is another order. */
    freed = new Set<string>(),
    /** The last order that went through and emptied a ticket: one ticket's own, or all of them where nobody can tell whose it was. */
    emptied = new Map<MarketId, { all: Draft | null; own: Map<Seat, Draft> }>(),
    watchers = new Set<() => void>();
  const put = (market: MarketId, seat: Seat, draft: KeptDraft) => {
      const seats = all.get(market) ?? new Map<Seat, KeptDraft>();
      all.set(market, seats.set(seat, draft));
    },
    remove = (market: MarketId, seat: Seat) => void all.get(market)?.delete(seat),
    drop = (market: MarketId) => {
      all.delete(market);
      away.delete(market);
    };
  /** Markets that were given a whole new order before anybody knew what was kept: nothing older slips into that. */
  const anew = new Set<MarketId>();
  const store = (market: MarketId, seat: Seat, typed: Typed | null): void =>
    kept?.keep(placeOf(market, seat), typed && !typed.reduce ? { market, typed } : null);
  /** Whose kept orders are in here. */
  let loaded: string | null = null;
  let whose: Whose = {},
    epoch = 0,
    /** The orders that tickets asked a review for, each with its ticket and what was typed for it: null where the ticket's own proposal was. */
    asked = new WeakMap<Draft, { seat: Seat; draft: KeptDraft | null }>();
  return {
    read: (market: MarketId, seat: Seat): KeptDraft | null => all.get(market)?.get(seat) ?? null,
    /** What was typed for `market` in the tickets that show `on` now, or in any where none can be seen. */
    behind: (market: MarketId, on: MarketId): readonly KeptDraft[] => {
      const seen = tickets.get(on);
      return [...(all.get(market) ?? [])].flatMap(([seat, draft]) => (!seen?.size || seen.has(seat) ? [draft] : []));
    },
    keep: (market: MarketId, seat: Seat, draft: Omit<KeptDraft, 'at'> | null) => {
      if (draft) put(market, seat, { ...draft, at: Date.now() });
      else remove(market, seat);
      begunOrder.set(placeOf(market, seat), !!draft);
      store(market, seat, draft && draft.typed);
    },
    /**
     * What this browser kept for the account `of`, taken in once. What was typed here meanwhile is newer and stays. A ticket that already stands there starts
     * again with it: until now it only showed its own proposal.
     */
    load: (of: string, orders: Readonly<Record<string, Unsent>>) => {
      if (loaded === of) return;
      const other = loaded !== null;
      if (other) {
        all.clear();
        away.clear();
      }
      loaded = of;
      const here = [...all].flatMap(([market, seats]) => [...seats].map(([seat, { typed }]) => ({ market, seat, typed })));
      let stands = other;
      for (const [place, one] of Object.entries(orders)) {
        const seat = seatOf(place, one.market),
          typed = readTyped(one.typed);
        if (seat === null || !typed || anew.has(one.market) || all.get(one.market)?.has(seat)) continue;
        put(one.market, seat, { typed, beside: { side: null, openedAt: null }, heard: { limit: null, instruction: null }, at: one.at });
        stands ||= !!tickets.get(one.market)?.has(seat) || !!hiddenTickets.get(one.market)?.has(seat);
      }
      // Typed before anybody knew whose account this is.
      for (const { market, seat, typed } of here) store(market, seat, typed);
      anew.clear();
      if (!stands) return;
      epoch++;
      for (const run of watchers) run();
    },
    /** The trade beside it changed. It never brings a draft back that is gone. */
    beside: (market: MarketId, seat: Seat, beside: Beside) => {
      const was = all.get(market)?.get(seat);
      if (!was) return;
      // Never rebind a percentage of the previous position to a new one on the next visit.
      if (was.typed.reduce && (!beside.side || beside.side !== was.beside.side || beside.openedAt !== was.beside.openedAt))
        remove(market, seat);
      else put(market, seat, { ...was, beside });
    },
    /** In every ticket: a whole new order takes their place. */
    drop: (market: MarketId) => {
      for (const seat of all.get(market)?.keys() ?? []) store(market, seat, null);
      if (loaded === null) anew.add(market);
      drop(market);
    },
    /** A ticket asks for the review of `of`. It isn't kept as unsent by that: it says whose order it is, and is there for when this very order is refused. */
    asks: (of: Draft, seat: Seat, draft: Omit<KeptDraft, 'at'> | null) =>
      void asked.set(of, { seat, draft: draft && { ...draft, at: Date.now() } }),
    /** That press is about to send the order that was asked for as `of`. */
    sends: (press: string, of: Draft) => {
      const one = asked.get(of);
      if (one) from.set(press, one.seat);
    },
    /** What stands in this ticket isn't the order of that press: it was typed in another one, or this one is free again. False where nobody can tell. */
    elsewhere: (press: string, seat: Seat) => freed.has(press) || (from.has(press) && from.get(press) !== seat),
    /**
     * The order of that press is on its way, and what stands in its ticket may be it: it is out of reach until the exchange has said no to it.
     * So is every ticket where nobody can tell which one it was typed in.
     */
    leaves: (market: MarketId, press: string) => {
      if (freed.has(press)) return;
      const here = [...(all.get(market) ?? [])].filter(([seat]) => !from.has(press) || from.get(press) === seat);
      if (!here.length) return;
      const presses = away.get(market) ?? new Map<string, Map<Seat, KeptDraft>>();
      away.set(market, presses.set(press, new Map([...(presses.get(press) ?? []), ...here])));
      for (const [seat] of here) remove(market, seat);
    },
    /** The order of that press went through. It empties the ticket it was typed in, and every one where nobody can tell which that was. */
    went: (market: MarketId, press: string, of: Draft) => {
      const seat = from.get(press);
      if (seat === undefined) {
        drop(market);
        emptied.set(market, { all: of, own: new Map() });
      } else {
        remove(market, seat);
        for (const left of away.get(market)?.values() ?? []) left.delete(seat);
        const was = emptied.get(market);
        emptied.set(market, { all: was?.all ?? null, own: new Map(was?.own).set(seat, of) });
      }
      for (const run of watchers) run();
    },
    /**
     * The order of that press has left and nobody waits at it any more: its ticket is free for the next one from now on. What was typed for it comes back with
     * a no to it alone, and only where nothing new was typed.
     */
    frees: (market: MarketId, press: string, of: Draft) => {
      const seat = from.get(press),
        was = emptied.get(market);
      freed.add(press);
      if (seat === undefined) all.delete(market);
      else remove(market, seat);
      emptied.set(
        market,
        seat === undefined ? { all: of, own: new Map() } : { all: was?.all ?? null, own: new Map(was?.own).set(seat, of) },
      );
      for (const run of watchers) run();
    },
    /** It went through after all, long after its ticket was free: what is written there by now is another order. */
    settled: (market: MarketId, press: string) => void away.get(market)?.delete(press),
    /** The last order that emptied this ticket. A ticket that was hidden meanwhile still finds it when it is back. */
    emptied: (market: MarketId, seat: Seat): Draft | null => emptied.get(market)?.own.get(seat) ?? emptied.get(market)?.all ?? null,
    /**
     * The exchange said no to the order of that press, which was asked for as `of`: nothing of it went out, so what was typed for it is still unsent.
     * What left with another order stays away: that one may have arrived.
     */
    refused: (market: MarketId, press: string, of: Draft) => {
      const back = new Map(away.get(market)?.get(press));
      away.get(market)?.delete(press);
      // A second order from a ticket that stood as it was: nothing was typed anew, so nothing was kept for it.
      const one = asked.get(of);
      if (one?.draft && !back.has(one.seat)) back.set(one.seat, one.draft);
      for (const [seat, draft] of back) if (!all.get(market)?.has(seat)) put(market, seat, draft);
    },
    /** The order book and its ticket can be tabs of the same panel. */
    stands: (market: MarketId, seat: Seat, hidden = false) => {
      const registry = hidden ? hiddenTickets : tickets;
      const here = registry.get(market) ?? new Map<Seat, number>();
      registry.set(market, here.set(seat, (here.get(seat) ?? 0) + 1));
      return () => {
        const left = (here.get(seat) ?? 1) - 1;
        if (left > 0) here.set(seat, left);
        else here.delete(seat);
      };
    },
    seats: (market: MarketId) => {
      const visible = tickets.get(market);
      return [...((visible?.size ? visible : hiddenTickets.get(market))?.keys() ?? [])];
    },
    /** Something that a hand typed stands in one of them. */
    any: () => [...all.values()].some((seats) => seats.size > 0),
    has: (market: MarketId) => !!tickets.get(market)?.size,
    /** Another account, copy or practice run: nothing that was typed for the last one stays, also not in the ticket that stands. */
    belongs: (next: Whose) => {
      const other = (['who', 'wallet', 'copy', 'run'] as const).some(
        (k) => whose[k] !== undefined && next[k] !== undefined && whose[k] !== next[k] && whose[k] !== VISITOR,
      );
      whose = other ? next : { ...whose, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) };
      if (!other) return;
      all.clear();
      away.clear();
      from.clear();
      freed.clear();
      emptied.clear();
      asked = new WeakMap();
      epoch++;
      for (const run of watchers) run();
    },
    /** A ticket was drawn just before its kept order was there, and stands only now: `load` couldn't know of it, so it starts again with that order. */
    missed: () => {
      epoch++;
      for (const run of watchers) run();
    },
    epoch: () => epoch,
    watch: (run: () => void) => {
      watchers.add(run);
      return () => void watchers.delete(run);
    },
  };
}
export type Drafts = ReturnType<typeof makeDrafts>;
export const useDrafts = (): Drafts | null => useDeskEvents().drafts ?? null;
const still = () => () => {},
  first = () => 0;
/** Changes with the account: a ticket under another number starts from nothing. */
export function useDraftEpoch(): number {
  const drafts = useDrafts();
  return useSyncExternalStore(drafts?.watch ?? still, drafts?.epoch ?? first);
}
/** The last order that went through and empties this ticket. A ticket that stands alone hears of every order. */
export function useEmptied(market: MarketId, seat: Seat): Draft | null {
  const { drafts, accepted } = useDeskEvents(),
    own = useSyncExternalStore(drafts?.watch ?? still, () => drafts?.emptied(market, seat) ?? null);
  return drafts ? own : accepted;
}
/** Says whose desk this is, and takes away what was typed for an order that may already be on its way. */
export function DraftKeeper() {
  const p = usePlug(),
    drafts = useDrafts(),
    who = val(useFeed(p.who)),
    wallets = val(useFeed<Wallets | null>(p.person?.wallets ?? NOT_YET)),
    copy = useFeed<CopyNow | null>(p.copy?.now ?? NOT_YET),
    run = val(useFeed<RunsNow | null>(p.runs?.now ?? NOT_YET))?.now.id;
  const name = !who ? undefined : who.as === 'visitor' ? VISITOR : (who.name ?? undefined),
    wallet = wallets?.used?.toLowerCase(),
    made = val(copy),
    copied =
      made === undefined ? undefined : made && 'made' in made && made.made ? made.made.copied + ':' + (made.made.address ?? '') : 'own';
  const whose = useMemo<Whose>(() => ({ who: name, wallet, copy: copied, run }), [name, wallet, copied, run]);
  useLayoutEffect(() => drafts?.belongs(whose), [drafts, whose]);
  const unsent = useFeed((p.mode !== 'watching' && p.unsent?.all) || NOT_YET);
  useLayoutEffect(() => {
    if (unsent.is === 'known' && unsent.value) drafts?.load(unsent.value.of, unsent.value.orders);
  }, [drafts, unsent, whose]);
  useEffect(() => {
    if (!drafts) return;
    // Only an order: a change of the leverage or a cancel leaves an unsent order unsent.
    const look = () => val(p.holds.read())?.forEach((h) => h.orderId && drafts.leaves(h.market, h.review ?? h.orderId));
    look();
    return p.holds.watch(look);
  }, [p, drafts]);
  return null;
}
