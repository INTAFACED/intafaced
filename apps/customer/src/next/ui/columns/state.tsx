/** Why a piece of a page is empty, in words. Only what was read and holds nothing may say "nothing", and reading never goes on for ever without a word. */
import { useCallback, useEffect, useState, useSyncExternalStore, type JSX } from 'react';
import { add } from '../../base/dec.ts';
import { whileSeen } from '../../base/use-live.ts';
import type { Dec, Live } from '../../plug.ts';
import { cash, tone, useKnown, usePlug } from './kit.tsx';

type Source = Live<unknown> | undefined;
const LONG = 9000;
/** The engine's reason where it is a sentence for a person. The name of a call that failed tells nobody anything. */
const forPeople = (why: string): boolean => /^[A-Z].*[.!]$/.test(why) && !/fail|fetch|[a-z][A-Z]|\d{3}/.test(why);
function stateOf(of: readonly Source[]): string {
  const all = of.map((l) => l?.read()),
    no = all.find((k) => k?.is === 'unknown');
  if (all.some((k) => !k) || (no?.is === 'unknown' && /^not (read )?here/i.test(no.why))) return 'not here';
  if (no?.is === 'unknown') return forPeople(no.why) ? `no ${no.why}` : 'no';
  return all.some((k) => k!.is === 'loading') ? 'reading' : '';
}
/** The reason, or null once all of it was read. `what` begins the sentence: "Your account". */
export function useWhy(what: string, ...of: readonly Source[]): string | null {
  const watch = useCallback((f: () => void) => {
    const off = of.map((l) => l && whileSeen(l.watch)(f));
    return () => off.forEach((x) => x?.());
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the sources are the list itself, always as many as at the first draw
  }, of);
  const is = useSyncExternalStore(watch, () => stateOf(of)),
    [late, set] = useState(false);
  useEffect(() => {
    set(false);
    if (is !== 'reading') return;
    const t = setTimeout(() => set(true), LONG);
    return () => clearTimeout(t);
  }, [is]);
  if (!is) return null;
  if (is === 'not here') return `${what} can’t be shown here yet.`;
  if (is === 'reading') return `Reading ${what[0]!.toLowerCase()}${what.slice(1)}…${late ? ' It takes longer than usual.' : ''}`;
  return is.slice(3) || `${what} can’t be read right now.`;
}
/** The reason as a line of words. `none` is what it says when everything was read and there is nothing. */
export function Why({ what, of, none }: { what: string; of: readonly Source[]; none?: string }): JSX.Element | null {
  const w = useWhy(what, ...of) ?? none;
  return w ? <p className="words">{w}</p> : null;
}
/** What some lines did together. Null as soon as one of them isn't known: a sum without it would be wrong. */
export function summed(of: readonly { effect: Dec | null }[]): Dec | null {
  let n: Dec = '0';
  for (const l of of) {
    if (l.effect === null) return null;
    n = add(n, l.effect);
  }
  return n;
}
/** What a line did to everything somebody has, or that nobody knows it. */
export const Did = ({ of }: { of: Dec | null }): JSX.Element =>
  of === null ? <span className="dim">not known</span> : <span className={tone(of)}>{cash(of, true)}</span>;
/** What stands where a figure isn't there: dots while it is being read, and a dash once it is clear that nobody can say it now. */
export function useGap(...of: readonly Source[]): '…' | '–' {
  const why = useWhy('It', ...of);
  return why === null || why.startsWith('Reading') ? '…' : '–';
}

/** The total's name while a part of it couldn't be read. */
export const SOME = 'What could be read';
/** What the total leaves out because nobody could read it, in the engine's own words, or null when all of it is in there. */
export function useLeftOut(): string | null {
  const out = useKnown(usePlug().money?.gaps)?.filter((g) => /^(trading|spending|between)$|^wallet-/.test(g.id)) ?? [];
  return out.length ? out.map((g) => `${g.words}.`).join(' ') : null;
}
