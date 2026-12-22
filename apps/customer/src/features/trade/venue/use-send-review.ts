import { useRef, useState } from 'react';
import { pageShown, useInterval, useTimeout, useWhenSet } from '../../../shared/outside';
import { venueCopy } from './venue-copy';

const REVIEW_MAX_AGE_MS = 30_000;
const REVIEW_SETTLE_MS = 700;
const REVIEW_RETRY_MS = 5_000;
const REVIEW_SAYS_IT_READS_MS = 4_000;
const REVIEW_LOOK_MS = 250;

export type ReviewRead<T> = { readonly ok: true; readonly value: T | null } | { readonly ok: false; readonly why: string };
export type ReviewCheck = 'same' | 'changed' | { readonly why: string };

export interface ReviewDoor<A, T> {
  readonly scope: string;
  readonly read: (ask: A) => Promise<ReviewRead<T>>;
  readonly check: (reviewed: T) => Promise<ReviewCheck>;
  readonly send: (reviewed: T) => Promise<void>;
  readonly noAnswer: string;
  readonly differs?: (reviewed: T, now: T) => boolean;
  readonly movesNothing?: (facts: T) => boolean;
}

type Stage = 'idle' | 'reading' | 'checking' | 'sending';
export type ReviewPhase = 'waits' | 'ready' | 'updating' | 'checking' | 'sending';
type Shown<A, T> = {
  readonly ask: A;
  readonly value: T;
  readonly was: T | null;
  readonly readAt: number;
  readonly changed: boolean;
  readonly unreadAt: number | null;
};

const dueAt = ({ readAt, unreadAt }: Shown<unknown, unknown>) =>
  unreadAt === null ? readAt + REVIEW_MAX_AGE_MS : unreadAt + REVIEW_RETRY_MS;
const tooOld = ({ readAt }: Shown<unknown, unknown>) => Date.now() - readAt >= REVIEW_MAX_AGE_MS;

export interface SendReview<A, T> {
  readonly shown: T | null;
  readonly leaving: T | null;
  readonly changed: boolean;
  readonly was: T | null;
  readonly armed: boolean;
  readonly stage: Stage;
  readonly phase: ReviewPhase;
  readonly problem: string | null;
  readonly open: (ask: A) => Promise<void>;
  readonly confirm: () => Promise<void>;
  readonly close: () => void;
}

export function useSendReview<A, T>({ scope, read, check, send, noAnswer, differs, movesNothing }: ReviewDoor<A, T>): SendReview<A, T> {
  const { t } = venueCopy.useCopy();
  const [openedIn, setOpenedIn] = useState<string | null>(null);
  const [held, setShown] = useState<Shown<A, T> | null>(null);
  const shown = openedIn === scope ? held : null;
  const [armedFor, setArmedFor] = useState<Shown<A, T> | null>(null);
  const [leaving, setLeaving] = useState<T | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [pressed, setPressed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shownNow = useRef<Shown<A, T> | null>(null);
  const stageNow = useRef<Stage>('idle');
  const armedNow = useRef<Shown<A, T> | null>(null);
  const turn = useRef(0);
  const put = (next: Shown<A, T> | null) => {
    shownNow.current = next;
    setShown(next);
  };
  const to = (next: Stage) => {
    stageNow.current = next;
    setStage(next);
  };
  const arm = () => {
    armedNow.current = shown;
    setArmedFor(shown);
    if (stageNow.current === 'checking') to('idle');
  };
  useTimeout(arm, shown?.unreadAt === null && armedFor !== shown ? REVIEW_SETTLE_MS : null, shown);
  useInterval(() => void refresh(), shown ? REVIEW_LOOK_MS : null);
  useTimeout(() => setProblem(t('Review reads again')), shown && stage === 'checking' ? REVIEW_SAYS_IT_READS_MS : null, shown);

  const checked = (review: Shown<A, T>) => check(review.value).catch((): ReviewCheck => ({ why: noAnswer }));

  async function open(ask: A) {
    if (stageNow.current !== 'idle' || shownNow.current) return;
    turn.current += 1;
    const mine = turn.current;
    setOpenedIn(scope);
    to('reading');
    setProblem(null);
    const readAt = Date.now();
    const facts = await read(ask).catch((): ReviewRead<T> => ({ ok: false, why: noAnswer }));
    if (turn.current !== mine) return;
    setProblem(facts.ok ? null : facts.why);
    if (!facts.ok || facts.value === null) return to('idle');
    if (movesNothing?.(facts.value)) return sendNow(facts.value);
    to('idle');
    put({ ask, value: facts.value, was: null, readAt, changed: false, unreadAt: null });
  }

  function notRead(review: Shown<A, T>, why: string) {
    to('idle');
    setProblem(`${why} ${t('Review waits for a read')}`);
    put({ ...review, unreadAt: Date.now() });
  }

  async function readAgain(review: Shown<A, T>, found: ReviewCheck, pressed: boolean) {
    if (typeof found === 'object') return notRead(review, found.why);
    const mine = turn.current;
    const readAt = Date.now();
    const facts = await read(review.ask).catch((): ReviewRead<T> => ({ ok: false, why: noAnswer }));
    if (turn.current !== mine) return;
    if (!facts.ok) return notRead(review, facts.why);
    if (facts.value === null) {
      to('idle');
      setProblem(null);
      return put(null);
    }
    const changed = found === 'changed' || (differs?.(review.value, facts.value) ?? false);
    setProblem(pressed && !changed ? t('Review read again') : null);
    put({
      ask: review.ask,
      value: facts.value,
      was: changed ? review.value : review.was,
      readAt,
      changed: changed || review.changed,
      unreadAt: null,
    });
  }

  async function refresh() {
    const review = shownNow.current;
    if (!review || openedIn !== scope || stageNow.current !== 'idle' || !pageShown() || Date.now() < dueAt(review)) return;
    if (review.unreadAt === null && armedNow.current !== review) return;
    const mine = turn.current;
    setPressed(false);
    to('checking');
    const found = await checked(review);
    if (turn.current === mine) await readAgain(review, found, false);
  }

  async function confirm() {
    const review = shownNow.current;
    if (!review || openedIn !== scope || armedFor !== review || stageNow.current !== 'idle') return;
    const mine = turn.current;
    setPressed(true);
    to('checking');
    setProblem(null);
    const found = await checked(review);
    if (turn.current !== mine) return;
    if (found === 'changed' || tooOld(review)) return readAgain(review, found, true);
    if (found !== 'same') {
      to('idle');
      return setProblem(found.why);
    }
    setProblem(null);
    put(null);
    await sendNow(review.value);
  }

  async function sendNow(value: T) {
    to('sending');
    setLeaving(value);
    try {
      await send(value);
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

  const armed = shown !== null && armedFor === shown;
  const settles = shown !== null && !armed && shown.unreadAt === null;
  function phase(): ReviewPhase {
    if (stage === 'sending') return 'sending';
    if (stage === 'checking' && !settles) return pressed ? 'checking' : 'updating';
    return armed && stage === 'idle' ? 'ready' : 'waits';
  }

  return {
    shown: shown?.value ?? null,
    leaving,
    changed: shown?.changed ?? false,
    was: shown?.was ?? null,
    armed,
    stage,
    phase: phase(),
    problem,
    open,
    confirm,
    close,
  };
}
