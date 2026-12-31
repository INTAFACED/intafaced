import { useEffectEvent, useLayoutEffect, useState } from 'react';
import { current } from '../../../base/command/suggestion';
import type { MarketId, Plug } from '../../../plug';
import { useBench } from '../boxes/Boxes';
import type { Store } from '../boxes/store';
import { scanSample } from './scan-matches';
import { scannerFeed } from './scanner-feed';
import { alike, type Scan, useScans } from './scans';

interface Watch {
  scan: Scan;
  missed: Set<MarketId>;
}

interface Session {
  owner: { p: Plug; store: Store; key: string };
  watches: readonly Watch[];
}

function scope(p: Plug, store: Store) {
  const who = current(p.who);
  if (!who || p.borrowed || p.mode === 'watching' || p.replayAt !== undefined) return null;
  const { setUp } = store.read();
  return JSON.stringify([p.mode, who.as, who.name, current(p.noticeScope), setUp.research?.from ?? setUp.id]);
}

const same = (a: Scan, b: Scan) => a.id === b.id && a.name === b.name && alike(a.set, b.set);

/** A listing has to be seen outside the scan before it can enter. A gap never counts as leaving. */
function arrivals(p: Plug, { scan, missed }: Watch, sample = scanSample(p, scan)): string[] {
  if (typeof sample === 'string') return [];
  // An individual listing may be stale even when the whole feed is current.
  for (const id of sample.missed) if (!missed.has(id) && current(p.quote(id))) missed.add(id);
  return sample.matched.filter(({ id }) => missed.delete(id)).map(({ name }) => name);
}

/** Mount once under the desk, so closing Search doesn't stop an opt-in watch. Nothing is saved or sent. */
export function useScanWatch(p: Plug, note: (s: string, good?: boolean, hint?: 'scan') => void) {
  const { store } = useBench(),
    { scans, newest } = useScans(),
    [session, set] = useState<Session | null>(null),
    owner = session?.owner;
  const active = owner?.p === p && owner.store === store ? session : null;
  if (session && !active) set(null);
  const check = useEffectEvent((sample: boolean) => {
    if (!active) return;
    if (scope(p, store) !== active.owner.key) {
      set(null);
      return;
    }
    const saved = newest();
    const valid = active.watches.filter(({ scan }) => saved.some((one) => same(one, scan)));
    if (valid.length !== active.watches.length) set(valid.length ? { owner: active.owner, watches: valid } : null);
    if (!sample) return;
    // One notice per tick. Separate calls to the desk would replace each other.
    const lines: string[] = [];
    for (const watch of valid) {
      const names = arrivals(p, watch);
      if (names.length) lines.push(`${watch.scan.name} · ${names.join(', ')}`);
    }
    if (lines.length) note('New matches · ' + lines.join(' / '), false, 'scan');
  });

  useLayoutEffect(() => check(false), [scans]);
  useLayoutEffect(() => {
    if (!owner) return;
    const moved = () => {
      if (scope(p, store) !== owner.key) set(null);
    };
    const off = [p.who.watch(moved), p.noticeScope?.watch(moved), store.watch(moved), scannerFeed(p).watch(() => check(true))];
    return () => off.forEach((stop) => stop?.());
  }, [p, store, owner]);

  return {
    watching: (scan: Scan) => active?.watches.some((w) => same(w.scan, scan)) ?? false,
    toggle(scan: Scan) {
      const here = scope(p, store);
      if (here === null) return note('Open your own desk to watch a saved scan.');
      const saved = newest().find((one) => same(one, scan));
      if (!saved || saved.set.unsupported) return note('This scan changed or is unavailable. Open Search again.');
      const before = here === active?.owner.key ? active.watches : [];
      const rest = before.filter((w) => w.scan.id !== scan.id);
      if (active && before.some((w) => same(w.scan, saved))) {
        set(rest.length ? { owner: active.owner, watches: rest } : null);
        return note(`Stopped watching ${saved.name}.`);
      }
      const watch: Watch = { scan: saved, missed: new Set() };
      const initial = scanSample(p, saved);
      arrivals(p, watch, initial);
      const coverage = typeof initial === 'string' ? initial : initial.unknown ? initial.unknown + ' unknown.' : '';
      set({ owner: here === owner?.key ? owner : { p, store, key: here }, watches: [...rest, watch] });
      note(`Watching ${saved.name} for new matches while this desk stays open.` + (coverage ? ' ' + coverage : ''));
    },
  };
}
