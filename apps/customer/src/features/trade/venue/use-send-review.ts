import { useRef, useState } from 'react';
import { useTimeout, useWhenSet } from '../../../shared/outside';

const REVIEW_MAX_AGE_MS = 30_000;
const REVIEW_SETTLE_MS = 700;

export type ReviewRead<T> = { readonly ok: true; readonly value: T | null } | { readonly ok: false; readonly why: string };
export type ReviewCheck = 'same' | 'changed' | { readonly why: string };

export interface ReviewDoor<A, T> {
  readonly scope: string;
  readonly read: (ask: A) => Promise<ReviewRead<T>>;
  readonly check: (reviewed: T) => Promise<ReviewCheck>;
  readonly send: (reviewed: T) => Promise<void>;
  readonly noAnswer: string;
}

type Stage = 'idle' | 'reading' | 'checking' | 'sending';
type Shown<A, T> = { readonly ask: A; readonly value: T; readonly readAt: number; readonly changed: boolean };

export interface SendReview<A, T> {
  readonly shown: T | null;
  readonly leaving: T | null;
  readonly changed: boolean;
  readonly armed: boolean;
  readonly stage: Stage;
  readonly problem: string | null;
  readonly open: (ask: A) => Promise<void>;
  readonly confirm: () => Promise<void>;
  readonly close: () => void;
}

export function useSendReview<A, T>({ scope, read, check, send, noAnswer }: ReviewDoor<A, T>): SendReview<A, T> {
  const [openedIn, setOpenedIn] = useState<string | null>(null);
  const [held, setShown] = useState<Shown<A, T> | null>(null);
  const shown = openedIn === scope ? held : null;
  const [armedFor, setArmedFor] = useState<Shown<A, T> | null>(null);
  const [leaving, setLeaving] = useState<T | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const shownNow = useRef<Shown<A, T> | null>(null);
  const stageNow = useRef<Stage>('idle');
  const turn = useRef(0);
  const put = (next: Shown<A, T> | null) => {
    shownNow.current = next;
    setShown(next);
  };
  const to = (next: Stage) => {
    stageNow.current = next;
    setStage(next);
  };
  useTimeout(() => setArmedFor(shown), shown && armedFor !== shown ? REVIEW_SETTLE_MS : null, shown);

  async function readFor(ask: A, changed: boolean) {
    const mine = turn.current;
    const readAt = Date.now();
    const facts = await read(ask).catch((): ReviewRead<T> => ({ ok: false, why: noAnswer }));
    if (turn.current !== mine) return;
    to('idle');
    setProblem(facts.ok ? null : facts.why);
    put(facts.ok && facts.value !== null ? { ask, value: facts.value, readAt, changed } : null);
  }

  async function open(ask: A) {
    if (stageNow.current !== 'idle' || shownNow.current) return;
    turn.current += 1;
    setOpenedIn(scope);
    to('reading');
    setProblem(null);
    await readFor(ask, false);
  }

  async function confirm() {
    const review = shownNow.current;
    if (!review || openedIn !== scope || armedFor !== review || stageNow.current !== 'idle') return;
    const tooOld = () => Date.now() - review.readAt > REVIEW_MAX_AGE_MS;
    const mine = turn.current;
    to('checking');
    setProblem(null);
    const found = tooOld() ? 'changed' : await check(review.value).catch((): ReviewCheck => ({ why: noAnswer }));
    if (turn.current !== mine) return;
    if (found === 'changed' || tooOld()) return readFor(review.ask, true);
    if (found !== 'same') {
      to('idle');
      return setProblem(found.why);
    }
    to('sending');
    put(null);
    setLeaving(review.value);
    try {
      await send(review.value);
    } finally {
      setLeaving(null);
      to('idle');
    }
  }

  function close() {
    if (stageNow.current === 'sending') return;
    turn.current += 1;
    setOpenedIn(null);
    to('idle');
    put(null);
    setProblem(null);
  }

  useWhenSet(openedIn !== scope ? openedIn : null, close);

  return {
    shown: shown?.value ?? null,
    leaving,
    changed: shown?.changed ?? false,
    armed: shown !== null && armedFor === shown,
    stage,
    problem,
    open,
    confirm,
    close,
  };
}
