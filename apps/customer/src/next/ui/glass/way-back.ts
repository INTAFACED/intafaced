/** The browser's own Back and Forward walk through the rooms and the sheets, and never out of the app while something stands open. */
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Visit } from '../../base/house.ts';
import { keyOf, pageAt, type Compared, type Page } from '../columns/trail.ts';
import { dealOfPage, pressedIn } from '../columns/landed.ts';
import type { Room } from './palette.tsx';
import { useOn } from '../columns/kept.ts';

/** A new one each time, so that the same words can come back twice. */
export interface Again {
  words: string | null;
}
export interface Stand {
  room: Room;
  /** Where in `more`: "card/limits". */ part?: string | undefined;
  trail: readonly Page[];
}
const REVIEW: ReadonlySet<string> = new Set(['leave', 'sure', 'suremoney', 'suresell', 'surepay']);
/** A review, an answer or a slip is never opened again by a reload or a link: what was looked at then is no longer so. A trade that came as a link opens itself. */
const ONCE: ReadonlySet<string> = new Set([...REVIEW, 'done', 'sold', 'told', 'lost', 'taken', 'collect']);
/** What says how something ended. */
const ENDED: ReadonlySet<string> = new Set(['done', 'sold', 'told', 'lost', 'paid']);
/** The comparison the coin at the start of this way was chosen from. None once something was sent on the way: that is over. */
export function comparedIn(trail: readonly Page[]): Compared | null {
  const first = trail[0];
  return first?.k === 'coin' && first.asked && !trail.some((p) => ENDED.has(p.k)) ? first.asked : null;
}
/** A coin chosen from a comparison lies over what was open, and that comes back with it. A review doesn't: what was looked at then is no longer so. */
export function overWhat(page: Page, trail: readonly Page[]): Page {
  if (page.k !== 'coin' || !page.asked) return page;
  const cut = trail.findIndex((p) => ONCE.has(p.k));
  return { ...page, asked: { ...page.asked, before: cut < 0 ? trail : trail.slice(0, cut) } };
}
const ROOMS: ReadonlySet<string> = new Set(['markets', 'money', 'activity', 'account', 'replay', 'lab', 'follow', 'more']);
/** Where a stand is, for the address: the trade or the coin that lies open, or else the room. */
export function visitOf(s: Stand): Visit {
  const p = s.trail.findLast((x) => x.k === 'coin' || dealOfPage(x)),
    deal = p && dealOfPage(p);
  if (deal) return { room: 'deal', market: deal.market, ...(deal.id ? { part: deal.id } : {}) };
  return p?.k === 'coin' ? { room: 'coin', part: p.id } : { room: s.room, ...(s.part ? { part: s.part } : {}) };
}
/** Where the page opens: where this step of the browser's history stood, or else what the address asks for. */
export function standAt(at: Visit | undefined): Stand {
  const kept = history.state as { glass?: unknown; s?: Stand } | null;
  if (typeof kept?.glass === 'number' && kept.s) {
    const cut = kept.s.trail.findIndex((p) => ONCE.has(p.k));
    if (cut < 0) return kept.s;
    // What was sent has a page that stands: it says what became of it, and never sends it again.
    const before = kept.s.trail.slice(0, cut),
      deal = pressedIn(history.state) ?? dealOfPage(kept.s.trail.at(-1)!),
      there = before.at(-1);
    return { ...kept.s, trail: !deal || (there?.k === 'deal' && there.market === deal.market) ? before : [...before, deal] };
  }
  const page = pageAt(at);
  return {
    ...stoodIn(at && ROOMS.has(at.room) ? (at.room as Room) : 'home', at?.part),
    trail: page && (page.k !== 'account' || page.act) ? [page] : [],
  };
}
/** The page of a payment that isn't there any more stays until it is closed, and doesn't open again where they come back to. */
export function forgetPaid(id: string): void {
  const kept = history.state as { glass?: unknown; s?: Stand } | null;
  if (typeof kept?.glass !== 'number' || !kept.s?.trail.some((p) => p.k === 'paid' && p.id === id)) return;
  history.replaceState({ ...kept, s: { ...kept.s, trail: kept.s.trail.filter((p) => p.k !== 'paid' || p.id !== id) } }, '');
}
/** Only `more` has parts that are steps of their own. */
const stoodIn = (room: Room, part?: string): Omit<Stand, 'trail'> => (room === 'more' && part ? { room, part } : { room });
interface Steps {
  /** They went back to what lay open before a comparison, which can be as long as what they left. */
  closing: boolean;
  /** The browser's own last step was one back. */
  back: boolean;
}
/** `href`: the address of a stand, where the house has addresses. `under`: the door lies over this page, and the address is its own. */
export function useWayBack(
  now: Stand,
  restore: (s: Stand) => void,
  href?: (s: Stand) => string,
  under = false,
  hold?: { readonly current: boolean },
  steps?: { readonly current: Steps },
): void {
  const url = useRef(href);
  url.current = href;
  const put = useRef(restore);
  put.current = restore;
  const way = useRef<{ all: { key: string; s: Stand }[]; at: number; mute: number; under: boolean }>({ all: [], at: 0, mute: 0, under }),
    key = JSON.stringify(now);
  useOn([key, under], () => {
    if (hold?.current) return;
    const closed = steps?.current.closing ?? false;
    if (steps) steps.current.closing = false;
    const w = way.current,
      through = w.under && !under;
    w.under = under;
    if (under) return;
    // After a reload the steps before this one still stand in the browser, so the count goes on from where it was.
    if (!w.all.length) {
      const n = Number((history.state as { glass?: number } | null)?.glass) || 0;
      w.all = Array.from({ length: n + 1 }, () => ({ key: '', s: now }));
      w.all[n] = { key, s: now };
      w.at = n;
      history.replaceState({ glass: n, s: now }, '', url.current?.(now));
      return;
    }
    // They came through the door: the step it stood on is this page's next one now. The browser's own Back leads to a step that is known already.
    if (through && typeof (history.state as { glass?: number } | null)?.glass !== 'number') {
      w.all = [...w.all.slice(0, w.at + 1), { key, s: now }];
      w.at++;
      history.replaceState({ glass: w.at, s: now }, '', url.current?.(now));
      return;
    }
    const cur = w.all[w.at]!;
    if (cur.key === key) return;
    // Something was closed: the way goes back to where it was opened, instead of growing.
    if (cur.s.room === now.room && (closed || now.trail.length < cur.s.trail.length))
      for (let i = w.at - 1; i >= 0 && w.all[i]!.s.room === now.room; i--)
        if (w.all[i]!.key === key) {
          w.mute++;
          history.go(i - w.at);
          w.at = i;
          return;
        }
    // The same trade under its own address, where it was opened by another one.
    const [last, next] = [cur.s.trail.at(-1), now.trail.at(-1)];
    if (last?.k === 'deal' && next?.k === 'deal' && last.market === next.market && cur.s.trail.length === now.trail.length) {
      w.all[w.at] = { key, s: now };
      history.replaceState({ glass: w.at, s: now }, '', url.current?.(now));
      return;
    }
    // The page of a move leads on to its payment once the money is here. Back would lead there again, and at once here again.
    if (next && last?.k === 'move' && last.pays && keyOf(last.pays) === keyOf(next)) {
      w.all[w.at] = { key, s: now };
      history.replaceState({ glass: w.at, s: now }, '', url.current?.(now));
      return;
    }
    // A receipt takes the place of its review, so that Back never leads into something that was sent.
    if (REVIEW.has(cur.s.trail.at(-1)?.k ?? '')) {
      w.all = [...w.all.slice(0, w.at), { key, s: now }];
      history.replaceState({ glass: w.at, s: now }, '', url.current?.(now));
      return;
    }
    w.all = [...w.all.slice(0, w.at + 1), { key, s: now }];
    w.at++;
    history.pushState({ glass: w.at, s: now }, '', url.current?.(now));
  });
  const stepped = useEffectEvent((back: boolean): void => {
    if (steps) steps.current.back = back;
  });
  useEffect(() => {
    const w = way.current;
    const f = (e: PopStateEvent): void => {
      const x = e.state as { glass: number; s: Stand } | null;
      if (w.mute) {
        w.mute--;
        return;
      }
      if (typeof x?.glass !== 'number') return;
      stepped(x.glass < w.at);
      w.at = x.glass;
      if (w.all[w.at]) w.all[w.at] = { key: JSON.stringify(x.s), s: x.s };
      else {
        w.all.length = 0;
        w.at = 0;
        for (let i = 0; i <= x.glass; i++) w.all.push({ key: '', s: x.s });
        w.all[x.glass] = { key: JSON.stringify(x.s), s: x.s };
        w.at = x.glass;
      }
      put.current(x.s);
    };
    addEventListener('popstate', f);
    return () => {
      removeEventListener('popstate', f);
      // Reset stack when <Glass> hides in <Activity> (e.g. while on Desk) so return re-anchors cleanly to history.state.
      w.all = [];
      w.at = 0;
      w.mute = 0;
    };
  }, []);
}

const same = (a: Stand, b: Stand): boolean => a.room === b.room && a.part === b.part && JSON.stringify(a.trail) === JSON.stringify(b.trail);
/** Room + sheet trail kept alive across Desk visits (`<Activity>`) and sign-in Door overlays (`under`), synced to `useWayBack`. */
export function useGlassStand(
  at: Visit | undefined,
  under: boolean,
  href?: (v: Visit) => string,
): {
  room: Room;
  part: string | undefined;
  trail: readonly Page[];
  go: (room: Room, part?: string) => void;
  set: React.Dispatch<React.SetStateAction<readonly Page[]>>;
  /** Goes back until so many pages are left. From a coin that was chosen in a comparison it leads to that one. */
  back: (keep: number) => void;
  /** The words the line stands open with again. Null: a step of the browser led elsewhere, and the line goes with what it lay over. */
  again: Again | null;
} {
  const [begun] = useState(() => standAt(at)),
    [trail, set] = useState<readonly Page[]>(begun.trail),
    [{ room, part }, stand] = useState<Omit<Stand, 'trail'>>(() => stoodIn(begun.room, begun.part)),
    [again, say] = useState<Again | null>(null);
  const go = useCallback((to: Room, its?: string): void => {
    stand((was) => (was.room === to && was.part === (to === 'more' ? its || undefined : undefined) ? was : stoodIn(to, its)));
  }, []);
  const atRef = useRef(at);
  atRef.current = at;
  const now = useMemo<Stand>(() => ({ ...stoodIn(room, part), trail }), [room, part, trail]);
  const standRef = useRef(now);
  standRef.current = now;
  const wasUnder = useRef(under);
  const underAt = useRef<string | null>(under ? JSON.stringify(at) : null);
  const catchingUp = useRef(false);
  catchingUp.current = false;
  const steps = useRef<Steps>({ closing: false, back: false });
  const back = useCallback((keep: number): void => {
    const { trail: now } = standRef.current,
      first = now[0],
      from = keep < 1 && first?.k === 'coin' ? first.asked : undefined;
    if (!from) return set((t) => t.slice(0, keep));
    const words = comparedIn(now)?.words;
    steps.current.closing = true;
    set(from.before);
    if (words !== undefined) say({ words });
  }, []);
  // Runs each time Home comes to be seen, also the first time of one that was built hidden: it may have been built for another room than the one they go to.
  useLayoutEffect(() => {
    const next = standAt(atRef.current);
    if (same(next, standRef.current)) return;
    catchingUp.current = true;
    go(next.room, next.part);
    set(next.trail);
  }, [go]);
  useLayoutEffect(() => {
    const key = JSON.stringify(at);
    if (under) {
      if (!wasUnder.current) underAt.current = key;
      wasUnder.current = true;
      return;
    }
    if (wasUnder.current) {
      wasUnder.current = false;
      const before = underAt.current;
      underAt.current = null;
      // A payment link that waited for them to sign in is what they came for: its page stays, and taking it away would forget the link.
      if (before !== key && !standRef.current.trail.some((p) => p.k === 'collect')) {
        const next = standAt(at);
        if (!same(next, standRef.current)) {
          catchingUp.current = true;
          go(next.room, next.part);
          set(next.trail);
        }
      }
    }
  }, [under, at, go]);
  useWayBack(
    now,
    (s) => {
      const now = standRef.current,
        from = steps.current.back && s.room === now.room ? comparedIn(now.trail) : null;
      go(s.room, s.part);
      set(s.trail);
      say({ words: from && JSON.stringify(from.before) === JSON.stringify(s.trail) ? from.words : null });
    },
    href && ((s) => href(visitOf(s))),
    under,
    catchingUp,
    steps,
  );
  return { room, part, trail, go, set, back, again };
}
