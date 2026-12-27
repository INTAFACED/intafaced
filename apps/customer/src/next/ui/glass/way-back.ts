/** The browser's own Back and Forward walk through the rooms and the sheets, and never out of the app while something stands open. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Visit } from '../../base/house.ts';
import { invitedTo } from '../../base/invited.ts';
import { pageAt, type Page } from '../columns/trail.ts';
import { dealOfPage, pressedIn } from '../columns/landed.ts';
import type { Room } from './palette.tsx';
import { useOn } from '../columns/kept.ts';

export interface Stand {
  room: Room;
  trail: readonly Page[];
}
const REVIEW: ReadonlySet<string> = new Set(['sure', 'suremoney', 'suresell']);
/** A review, an answer or a slip is never opened again by a reload or a link: what was looked at then is no longer so. A trade that came as a link opens itself. */
const ONCE: ReadonlySet<string> = new Set([...REVIEW, 'done', 'sold', 'told', 'lost', 'taken']);
const ROOMS: ReadonlySet<string> = new Set(['markets', 'money', 'activity', 'account', 'replay', 'group']);
/** Where a stand is, for the address: the trade or the coin that lies open, or else the room. */
export function visitOf(s: Stand): Visit {
  const p = s.trail.findLast((x) => x.k === 'coin' || dealOfPage(x)),
    deal = p && dealOfPage(p);
  if (deal) return { room: 'deal', market: deal.market, ...(deal.id ? { part: deal.id } : {}) };
  if (p?.k === 'coin') return { room: 'coin', part: p.id };
  const code = s.room === 'group' ? invitedTo() : null;
  return { room: s.room, ...(code ? { part: code } : {}) };
}
/** Where the page opens: where this step of the browser's history stood, or else what the address asks for. */
export function standAt(at: Visit | undefined): Stand {
  // Under the door the address says nothing about whose link it was.
  invitedTo(at);
  const kept = history.state as { glass?: unknown; s?: Stand } | null;
  if (typeof kept?.glass === 'number' && kept.s) {
    const cut = kept.s.trail.findIndex((p) => ONCE.has(p.k));
    if (cut < 0) return kept.s;
    // What was sent has a page that stands: it says what became of it, and never sends it again.
    const before = kept.s.trail.slice(0, cut),
      deal = pressedIn(history.state) ?? dealOfPage(kept.s.trail.at(-1)!),
      there = before.at(-1);
    return { room: kept.s.room, trail: !deal || (there?.k === 'deal' && there.market === deal.market) ? before : [...before, deal] };
  }
  const page = pageAt(at);
  return { room: at && ROOMS.has(at.room) ? (at.room as Room) : 'home', trail: page && (page.k !== 'account' || page.act) ? [page] : [] };
}
/** `href`: the address of a stand, where the house has addresses. `under`: the door lies over this page, and the address is its own. */
export function useWayBack(
  now: Stand,
  restore: (s: Stand) => void,
  href?: (s: Stand) => string,
  under = false,
  hold?: { readonly current: boolean },
): void {
  const url = useRef(href);
  url.current = href;
  const put = useRef(restore);
  put.current = restore;
  const way = useRef<{ all: { key: string; s: Stand }[]; at: number; mute: number; under: boolean }>({ all: [], at: 0, mute: 0, under }),
    key = JSON.stringify(now);
  useOn([key, under], () => {
    if (hold?.current) return;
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
    if (cur.s.room === now.room && now.trail.length < cur.s.trail.length)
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
  useEffect(() => {
    const w = way.current;
    const f = (e: PopStateEvent): void => {
      const x = e.state as { glass: number; s: Stand } | null;
      if (w.mute) {
        w.mute--;
        return;
      }
      if (typeof x?.glass !== 'number') return;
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

/** Room + sheet trail kept alive across Desk visits (`<Activity>`) and sign-in Door overlays (`under`), synced to `useWayBack`. */
export function useGlassStand(
  at: Visit | undefined,
  under: boolean,
  href?: (v: Visit) => string,
): {
  room: Room;
  trail: readonly Page[];
  go: React.Dispatch<React.SetStateAction<Room>>;
  set: React.Dispatch<React.SetStateAction<readonly Page[]>>;
} {
  const [begun] = useState(() => standAt(at)),
    [trail, set] = useState<readonly Page[]>(begun.trail),
    [room, go] = useState<Room>(begun.room);
  const atRef = useRef(at);
  atRef.current = at;
  const standRef = useRef({ room, trail });
  standRef.current = { room, trail };
  const wasUnder = useRef(under);
  const underAt = useRef<string | null>(under ? JSON.stringify(at) : null);
  const catchingUp = useRef(false);
  catchingUp.current = false;
  // Runs each time Home comes to be seen, also the first time of one that was built hidden: it may have been built for another room than the one they go to.
  useLayoutEffect(() => {
    const next = standAt(atRef.current);
    if (next.room === standRef.current.room && JSON.stringify(next.trail) === JSON.stringify(standRef.current.trail)) return;
    catchingUp.current = true;
    go(next.room);
    set(next.trail);
  }, []);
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
      if (before !== key) {
        const next = standAt(at);
        if (next.room !== standRef.current.room || JSON.stringify(next.trail) !== JSON.stringify(standRef.current.trail)) {
          catchingUp.current = true;
          go(next.room);
          set(next.trail);
        }
      }
    }
  }, [under, at]);
  useWayBack(
    useMemo(() => ({ room, trail }), [room, trail]),
    (s) => {
      go(s.room);
      set(s.trail);
    },
    href && ((s) => href(visitOf(s))),
    under,
    catchingUp,
  );
  return { room, trail, go, set };
}
