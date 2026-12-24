/** The browser's own Back and Forward walk through the rooms and the sheets, and never out of the app while something stands open. */
import { useEffect, useRef } from 'react';
import type { Visit } from '../../base/house.ts';
import { pageAt, type Page } from '../columns/trail.ts';
import type { Room } from './palette.tsx';

export interface Stand {
  room: Room;
  trail: readonly Page[];
}
const REVIEW: ReadonlySet<string> = new Set(['sure', 'suremoney', 'suresell']);
/** A review, an answer or a slip is never opened again by a reload or a link: what was looked at then is no longer so. */
const ONCE: ReadonlySet<string> = new Set([...REVIEW, 'done', 'sold', 'told']);
const ROOMS: ReadonlySet<string> = new Set(['markets', 'money', 'activity']);
/** Where a stand is, for the address: the coin that lies open, or else the room. */
export function visitOf(s: Stand): Visit {
  const p = s.trail.findLast((x) => x.k === 'coin');
  return p ? { room: 'coin', part: p.id } : { room: s.room };
}
/** Where the page opens: where this step of the browser's history stood, or else what the address asks for. */
export function standAt(at: Visit | undefined): Stand {
  const kept = history.state as { glass?: unknown; s?: Stand } | null;
  if (typeof kept?.glass === 'number' && kept.s) {
    const cut = kept.s.trail.findIndex((p) => ONCE.has(p.k));
    return cut < 0 ? kept.s : { room: kept.s.room, trail: kept.s.trail.slice(0, cut) };
  }
  const page = pageAt(at);
  return { room: at && ROOMS.has(at.room) ? (at.room as Room) : 'home', trail: page ? [page] : [] };
}
/** `href`: the address of a stand, where the house has addresses. */
export function useWayBack(now: Stand, restore: (s: Stand) => void, href?: (s: Stand) => string): void {
  const url = useRef(href);
  url.current = href;
  const put = useRef(restore);
  put.current = restore;
  const way = useRef<{ all: { key: string; s: Stand }[]; at: number; mute: number }>({ all: [], at: 0, mute: 0 }),
    key = JSON.stringify(now);
  useEffect(() => {
    const w = way.current;
    // After a reload the steps before this one still stand in the browser, so the count goes on from where it was.
    if (!w.all.length) {
      const n = Number((history.state as { glass?: number } | null)?.glass) || 0;
      w.all = Array.from({ length: n + 1 }, () => ({ key: '', s: now }));
      w.all[n] = { key, s: now };
      w.at = n;
      history.replaceState({ glass: n, s: now }, '', url.current?.(now));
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
    // A receipt takes the place of its review, so that Back never leads into something that was sent.
    if (REVIEW.has(cur.s.trail.at(-1)?.k ?? '')) {
      w.all = [...w.all.slice(0, w.at), { key, s: now }];
      history.replaceState({ glass: w.at, s: now }, '', url.current?.(now));
      return;
    }
    w.all = [...w.all.slice(0, w.at + 1), { key, s: now }];
    w.at++;
    history.pushState({ glass: w.at, s: now }, '', url.current?.(now));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a step is made when the place changed, which `key` says; the rest of it is new at every draw
  }, [key]);
  useEffect(() => {
    const f = (e: PopStateEvent): void => {
      const w = way.current,
        x = e.state as { glass: number; s: Stand } | null;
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
    return () => removeEventListener('popstate', f);
  }, []);
}
