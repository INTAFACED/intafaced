/**
 * What a list doesn't tell, in one calm line under it: from when it is, what is still being read, and what nobody will ever list. A press names them.
 * They used to stand above the lines, each on its own, and eight of them pushed the list away under the hand (a walk on the beta, 25 Dec 2026).
 */
import { useState, type JSX } from 'react';
import { CATCHING_UP, stillLoading } from '../../base/still-loading.ts';
import { useLive } from '../../base/use-live.ts';
import type { Known, Live } from '../../plug.ts';
import type { Activity } from '../../plug/money.ts';
import { day, hour } from './kit.tsx';
import './rest.css';

/** A read that comes a little late is of now. */
const LATE_MS = 60_000;
/** "14:18", or "24 Dec, 14:18" once it is another day. Null while it is as good as of now. */
export const sinceWhen = (now: Known<unknown>): string | null =>
  now.is !== 'old' || Date.now() - now.at < LATE_MS
    ? null
    : new Date(now.at).toDateString() === new Date().toDateString()
      ? hour(now.at)
      : `${day(now.at)}, ${hour(now.at)}`;

/** What is still being asked for, in one sentence without its full stop. */
export const stillComes = (coming: readonly string[]): string =>
  coming.includes(CATCHING_UP)
    ? CATCHING_UP
    : coming.length === 1 && stillLoading(coming[0]!)
      ? coming[0]!
      : `Loading ${coming.length === 1 ? 'one more list' : `${coming.length} more lists`}`;
/** `seen`: what stands in the list where it can't answer yet. */
export function Rest({ of, seen }: { of: Live<Activity>; seen?: Known<{ readonly gaps: readonly string[] }> }): JSX.Element | null {
  const now = useLive(of),
    [on, set] = useState(false),
    here = 'value' in now ? now : seen,
    from = here && sinceWhen(here),
    coming = 'value' in now ? (now.value.coming ?? []) : [],
    gaps = here && 'value' in here ? here.value.gaps : [],
    names = [...coming, ...gaps],
    waits = !('value' in now) && here ? 'Reading the newest.' : null,
    words = coming.length
      ? `${stillComes(coming)}.`
      : (waits ?? (gaps.length === 1 ? `${gaps[0]}.` : gaps.length ? `${gaps.length} gaps in this list.` : null));
  if (!from && !words) return null;
  // one that says all of it has nothing to open
  const more = names.length > 1 || (coming.length === 1 && coming[0] !== CATCHING_UP && !stillLoading(coming[0]!));
  return (
    <div className="rest" onKeyDown={(e) => (e.key === 'Escape' && on ? (e.stopPropagation(), set(false)) : undefined)}>
      <span role="status">
        {from ? `From ${from}. ` : null}
        {more ? null : words}
      </span>
      {more ? (
        <button type="button" aria-expanded={on} onClick={() => set(!on)}>
          {words}
        </button>
      ) : null}
      {on && more ? (
        <div>
          {names.map((one) => (
            <span key={one}>{one}.</span>
          ))}
          {coming.length ? <span>What is shown is correct. The rest is still loading.</span> : null}
        </div>
      ) : null}
    </div>
  );
}
