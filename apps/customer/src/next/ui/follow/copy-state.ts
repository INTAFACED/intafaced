/** Following somebody with practice money: which part of it lies open, what was said yes to, and the presses that begin a copy, let it go on and end it. */
import { useRef, useState } from 'react';
import { NOT_YET } from '../../base/known.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import type { AloneAnswer, AloneStep } from '../../plug/alone.ts';
import type { FollowAnswer, FollowLook, FollowPart } from '../../plug/follow.ts';
import type { FollowCopy } from '../../plug/follow-copy.ts';
import { known } from '../columns/trail.ts';
import { askFirst, notYet, type Try } from './copy-words.ts';
import type { Follow } from './state.ts';

type View = 'form' | 'copy' | null;
const BROKE = 'That didn’t work. Try again: nothing is done twice.';

/** Null: nobody can be followed here, or no answer lies open that a copy could rest on. */
export function useCopy(part: FollowPart, f: Follow) {
  const { copies } = part,
    who = known(useLive(part.whose)) ?? '',
    may = known(useLive(copies?.may ?? NOT_YET)),
    all = known(useLive(copies?.all ?? NOT_YET)) ?? [],
    clock = useNow(60_000),
    look: FollowLook | null = f.example || f.begins || f.now?.isDrawn ? null : f.now,
    answer: FollowAnswer | null = look?.state.is === 'ready' ? look.state.answer : null,
    /** Whose page about whom this is. What was pressed or said on another one counts for nothing here. */ at = `${who} ${look?.id ?? ''}`;
  const [opened, setOpened] = useState<{ at: string; view: View } | null>(null),
    /** The copy they saw running here. */ [ran, setRan] = useState<string | null>(null),
    [knows, setKnows] = useState<string | null>(null),
    [said, setSaid] = useState<{ at: string; words: string } | null>(null),
    [busy, setBusy] = useState<{ at: string; step: AloneStep | null; is: 'start' | 'stop' | 'back' | 'on' } | null>(null),
    /** The number of a start is made once for each answer, so that a second press finds what the first one did. */ ids = useRef(
      new Map<string, string>(),
    );
  if (!copies || !look || !who) return null;
  const theirs = all.filter((one) => one.address.toLowerCase() === look.address.toLowerCase()),
    copy: FollowCopy | null = theirs.find((one) => one.state === 'running') ?? theirs.find((one) => one.state === 'over') ?? null,
    isOn = copy !== null && (copy.state === 'running' || copy.closing),
    begun = copies.begun(look.id),
    end = async (is: 'stop' | 'back' | 'on', id: string, work: (id: string) => Promise<AloneAnswer>): Promise<void> => {
      if (busy) return;
      setSaid(null);
      setBusy({ at, step: null, is });
      const done = await work(id).catch(() => ({ ok: false, words: BROKE }) as const);
      setBusy(null);
      setSaid(done.ok ? null : { at, words: done.words });
    },
    first = answer && askFirst(answer),
    not = answer && notYet(look, clock);
  // One that trades lies open by itself: it matters more than the days that are over. It stays open when it ends before their eyes: why, and the press that
  // brings its money home, stand there.
  if (isOn && ran !== copy.id) setRan(copy.id);
  const view: View = opened?.at === at ? opened.view : isOn || (copy !== null && ran === copy.id) ? 'copy' : null;
  const open = (next: View): void => {
    setOpened({ at, view: next });
    setSaid(null);
  };
  return {
    copies,
    look,
    answer,
    copy,
    isOn,
    may: may === true,
    begun: begun !== null,
    first,
    not,
    knows: first === null || knows === at,
    said: said?.at === at ? said.words : null,
    busy: busy?.at === at ? busy : null,
    /** Another one is just being started or ended. */
    waits: busy !== null,
    view: view === 'form' && (!answer || not) ? null : view === 'copy' && !copy ? null : view,
    open,
    know: (): void => setKnows(knows === at ? null : at),
    does: (one: Try): void => (one.set === 'again' ? f.again() : f.set(one.set)),
    async start(): Promise<void> {
      if (busy || !answer || not || (first && knows !== at)) return;
      const id = begun ?? ids.current.get(at) ?? crypto.randomUUID();
      ids.current.set(at, id);
      setSaid(null);
      setBusy({ at, step: null, is: 'start' });
      const end = await copies
        .start({ id, look, yes: { verdict: answer.verdict, few: answer.few } }, (step) => setBusy({ at, step, is: 'start' }))
        .catch(() => ({ is: 'unanswered', words: BROKE }) as const);
      setBusy(null);
      if (end.is === 'trades') return setOpened({ at, view: 'copy' });
      // Nothing of it stands anywhere, so the next press is another start.
      if (end.is !== 'unanswered' && !end.begun) ids.current.delete(at);
      setSaid({ at, words: end.is === 'asks' ? end.says : end.words });
    },
    stop: async (): Promise<void> => (copy ? end('stop', copy.id, copies.stop) : undefined),
    /** One that was begun and never traded: it ends, and what lies on its account can go home. */
    takeBack: async (): Promise<void> => (begun ? end('stop', begun, copies.stop) : undefined),
    renew: async (): Promise<void> => (copy ? end('on', copy.id, copies.renew) : undefined),
    bringBack: async (closes = false): Promise<void> => (copy ? end('back', copy.id, (id) => copies.bringBack(id, closes)) : undefined),
  };
}
export type Copying = NonNullable<ReturnType<typeof useCopy>>;
