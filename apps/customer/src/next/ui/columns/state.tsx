/** Why a piece of a page is empty, in words. Only what was read and holds nothing may say "nothing", and reading never goes on for ever without a word. */
import { useEffect, useState, useSyncExternalStore, type JSX } from 'react';
import { missingOf } from '../../base/elsewhere.ts';
import { still } from '../../base/known.ts';
import { hadWords } from '../../base/locale.ts';
import { gapLine, lacks } from '../../base/total.ts';
import { usePart, whileSeen } from '../../base/use-live.ts';
import type { Live } from '../../plug.ts';
import type { CopyNow } from '../../plug/copy.ts';
import type { Gap } from '../../plug/money.ts';
import { seenOf, useKnown, usePlug } from './kit.tsx';
import { countedOf, type Counted } from '../sheet/rows.ts';
import { useKept } from './kept.ts';
import { known } from './trail.ts';

export { hadWords };
export type Source = Live<unknown> | undefined;
const LONG = 9000;
/** The engine's reason where it is a sentence for a person. The name of a call that failed tells nobody anything. */
export const forPeople = (why: string): boolean =>
  /^[A-Z].*[.!]$/.test(why) &&
  // A wallet's own name, such as MetaMask, is no name of a call (`live/wallet-shut.ts`).
  !/fail|fetch|[a-z][A-Z]|(?<![\d.,$])[45]\d\d(?![\d.,])/.test(why.replace(/^(?:.{1,24} isn’t connected, |Open .{1,24} to see it)/, ''));
export function stateOf(of: readonly Source[]): string {
  const all = of.map((l) => l?.read()),
    no = all.find((k) => k?.is === 'unknown');
  if (all.some((k) => !k) || (no?.is === 'unknown' && /^not (read )?here/i.test(no.why))) return 'not here';
  if (no?.is === 'unknown') return forPeople(no.why) ? `no ${no.why}` : 'no';
  if (all.some((k) => k!.is === 'loading')) return 'reading';
  return all.some((k) => k!.is === 'old') ? 'old' : '';
}
/** The reason, or null once all of it was read. `what` begins the sentence: "Your account". */
export const useWhy = (what: string, ...of: readonly Source[]): string | null => useWhyOr(null, what, of);
/** The same, for whoever has nothing to show: `none` is said only of what was read just now, since something may have come since the last reading. */
export function useWhyOr(none: string | null, what: string, of: readonly Source[], long?: string): string | null {
  const watch = useKept(of, () => (f: () => void) => {
    const off = of.map((l) => l && whileSeen(l.watch)(f));
    return () => off.forEach((x) => x?.());
  });
  const is = useSyncExternalStore(watch, () => stateOf(of)),
    [late, set] = useState(false);
  useEffect(() => {
    set(false);
    if (is !== 'reading') return;
    const t = setTimeout(() => set(true), LONG);
    return () => clearTimeout(t);
  }, [is]);
  return whyIs(is, none, what, late, long);
}
export function whyIs(is: string, none: string | null, what: string, late: boolean, long?: string): string | null {
  const small = `${what[0]!.toLowerCase()}${what.slice(1)}`;
  if (!is) return none;
  if (is === 'old') return none && `Checking ${small}…`;
  if (is === 'not here') return `${what} can’t be shown here.`;
  if (is === 'reading') return late ? (long ? `Reading ${small}… ${long}` : `Still reading ${small}…`) : `Reading ${small}…`;
  return is.slice(3) || `${what} can’t be read right now.`;
}
/** The reason as a line of words. `none` is what it says when everything was read and there is nothing, and `long` why the reading takes long, where that is known. */
export function Why({
  what,
  of,
  none,
  long,
  className = 'words',
}: {
  what: string;
  of: readonly Source[];
  none?: string;
  long?: string;
  className?: string;
}): JSX.Element | null {
  const w = useWhyOr(none ?? null, what, of, long);
  return w ? <p className={className}>{w}</p> : null;
}
const NO_COPY = { at: 'none' } as const satisfies CopyNow;
const NO_COPIES: Live<CopyNow> = still({ is: 'known', value: NO_COPY, at: 0 });
/** The past of a copied account arrives with the copy, or behind it while many are copied. */
const usePastComes = (): boolean =>
  known(usePart(usePlug().copy?.now ?? NO_COPIES, (c) => 'made' in c && c.made?.past?.state === 'coming')) === true;
/** What stands where the line of everything they have isn't there. */
export const useNoLine = (none: string): string => (usePastComes() ? 'Loading past values' : none);
/** Why the sum of a time that began before the copy isn't there. Nothing is wrong: its past is read behind it. */
export function WhatChanged({ of }: { of: readonly Source[] }): JSX.Element | null {
  const comes = usePastComes(),
    [came, set] = useState(comes);
  // once it is there the page still reads what it shows, and that is the last of the same wait
  if (comes && !came) set(true);
  return <Why what="What changed" of={of} {...(came ? { long: 'History from before the copy is still loading.' } : {})} />;
}
/** `countedOf`, for a page that says what a move of every price would make. */
export function useCounted(): Counted {
  const plug = usePlug(),
    watch = useKept([plug], () => (f: () => void) => {
      const off = [plug.account, plug.positions, plug.holdings, plug.money?.gaps, plug.also].map((l) => l && whileSeen(l.watch)(f));
      return () => off.forEach((x) => x?.());
    });
  return useSyncExternalStore(watch, () => countedOf(plug));
}
/** What stands where a figure isn't there: dots while it is being read, and a dash once it is clear that nobody can say it now. */
export function useGap(...of: readonly Source[]): '…' | '–' {
  const why = useWhy('It', ...of);
  return why === null || /^(Still r|R)eading /.test(why) ? '…' : '–';
}

/**
 * Whether trading has answered and the other places are still being read. What lies in trading never stands as the sum of all until then: on an
 * account whose dollars lie beside its futures that part is zero, and a new person would see "$0.00" where their money is.
 */
export function usePartOnly(): boolean {
  const plug = usePlug(),
    whole = known(usePart(seenOf(plug).account, (a) => a.everything !== undefined));
  return usePart(plug.holdings, () => true).is === 'loading' && whole === false;
}
/** A read that comes a little late is no visit ago. */
const VISIT_MS = 60_000;
/** The sum's name while it is the one from the last visit: "What you had at 14:30". Null once it is of now. Beside it stands `useWhy`: that the newest is being read, or why it can't be. */
export function useHad(): string | null {
  const now = usePart(seenOf(usePlug()).account, (a) => a.part === true),
    out = useLeftOut(),
    missing = missingOf(usePlug()),
    gaps = useWhy('It', missing),
    // nobody has said what is missing, and it takes too long to be a page that has just been opened
    isSilent = !!missing && gaps !== null && !/^(Read|Check)ing /.test(gaps);
  // with a place that doesn't answer the sum is of an earlier moment, however short ago
  if (now.is !== 'old' || (out === null && !isSilent && Date.now() - now.at < VISIT_MS)) return null;
  return hadTotal(now.at, now.value);
}
/** The name of a total from before. One that lacked a place is never what they had. */
export const hadTotal = (at: number, part: boolean | undefined): string => hadWords(at, part ? SOME : undefined);
/**
 * From when the amounts are that stand in the list of what somebody owns while a place couldn't be read: "as it was at 14:30". Null: all of them are of
 * now. Where the list itself is of now, only what lies in the place that fell silent is from before.
 */
export function useListedThen(): string | null {
  const seen = seenOf(usePlug()),
    list = usePart(seen.holdings, () => true),
    sum = usePart(seen.account, () => true);
  if (useLeftOut() === null) return null;
  return list.is === 'old' ? hadWords(list.at, 'as it was') : sum.is === 'old' ? hadWords(sum.at, 'some of it as it was') : null;
}
/** The total's name while a part of it couldn't be read. */
export const SOME = 'What could be read';
const UNREAD = ' couldn’t be read';
/** Each place that nobody could read, in the engine's own words. */
export function useUnread(): readonly Pick<Gap, 'id' | 'words' | 'why' | 'unconnected'>[] {
  return useKnown(missingOf(usePlug()))?.filter((g) => !g.aside && lacks(g.id)) ?? [];
}
/** Whether this wallet was never connected for trading, so that nothing its trading account holds can be seen here, however often it is asked. */
export const useUnconnected = (): boolean => useKnown(usePlug().money?.gaps)?.some((g) => g.unconnected) === true;
/** Several places at once are counted, and a press names them: a sentence with all of them in it runs out of its line. The engine goes on asking by itself. */
export function Unread({ all }: { all: readonly { id: string; words: string; why?: string }[] }): JSX.Element {
  const [on, set] = useState(false),
    unconnected = useUnconnected();
  return (
    <span className="unread">
      <button type="button" aria-expanded={on} onClick={() => set(!on)} onKeyDown={(e) => (e.key === 'Escape' && on ? set(false) : null)}>
        {all.length} places couldn’t be read
      </button>
      {on ? (
        <span className="unread-list" role="status">
          {all.map((g) => (
            <span key={g.id}>{gapLine(g)}</span>
          ))}
          {unconnected ? null : <span className="dim">Retrying automatically.</span>}
        </span>
      ) : null}
    </span>
  );
}
/** What the total leaves out because nobody could read it, or null when all of it is in there. */
export function useLeftOut(): string | null {
  const out = useUnread();
  return out.length ? leftOut(out) : null;
}
/** The same of the pieces that somebody names, for a sentence that is written without a screen. */
export function leftOut(out: readonly { words: string }[]): string {
  // one sentence: "Your wallet on Base, USDC on Arbitrum and what is on its way between your places couldn’t be read."
  const silent = / couldn’t be (read|valued)$/,
    all = out
      .filter((g) => silent.test(g.words))
      .map((g, i) => {
        const what = g.words.replace(silent, '');
        return i ? what.replace(/^(Your|What|Whether)\b/, (w) => w.toLowerCase()) : what;
      }),
    // "This wallet isn’t connected for trading. …" says it all itself
    own = out.filter((g) => !silent.test(g.words)).map((g) => `${g.words}.`);
  const read = all.length ? [`${all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]}${UNREAD}.`] : [];
  return [...read, ...own].join(' ');
}
