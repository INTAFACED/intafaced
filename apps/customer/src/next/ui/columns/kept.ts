/** Things that are made, or happen, only when something named becomes another one. Whatever else they read is taken as it is at that moment. */
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { unheld } from '../../base/use-hold.ts';
import type { Refused } from '../../plug.ts';

/** Made once and kept until one of `by` is another one: an order of lines has to stand still under a hand, though the prices in it move all the time. */
export function useKept<T>(by: readonly unknown[], make: () => T): T {
  const kept = useRef<{ by: readonly unknown[]; is: T } | null>(null);
  let now = kept.current;
  if (!now || now.by.length !== by.length || by.some((x, i) => !Object.is(x, now?.by[i]))) kept.current = now = { by, is: make() };
  return now.is;
}
type Run = () => void | (() => void);
/** Runs after the draw in which one of `by` became another one. What it gives back is called before the next time, and at the end. */
export function useOn(by: readonly unknown[], run: Run): void {
  const time = useKept(by, () => ({})),
    go = useEffectEvent(run);
  useEffect(() => go(), [time]);
}
/** The same, before the eye sees that draw. */
export function useOnLayout(by: readonly unknown[], run: Run): void {
  const time = useKept(by, () => ({})),
    go = useEffectEvent(run);
  useLayoutEffect(() => go(), [time]);
}

/** What stood there last before it became still, for as long as it is. */
export function useStill<T>(now: T, still: boolean): T {
  const was = useRef(now);
  if (!still) was.current = now;
  return was.current;
}

const AGAIN_MS = 4000;
/** Where nobody said no, and something just couldn't be read: the next try may well have it. */
const SOON_MS = 1200;
/** An answer takes less than a second. After this long the person hears that it is the exchange, and that nothing is lost. */
const SLOW_MS = 3000;
/** What a person wants to know first while there is no answer: that nothing has happened. A stop says it by its name. */
export const NOT_SENT = 'Nothing is sent yet.';
/** Whether somebody waits longer than an answer usually takes. `turn`: asked anew, so the wait begins again. */
export function useSlow(waits: boolean, turn = 0): boolean {
  const [slow, set] = useState(false);
  useEffect(() => {
    set(false);
    if (!waits) return;
    const t = setTimeout(() => set(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [waits, turn]);
  return slow;
}
/** What stands in the place of a review for as long as there is none. */
export function waitsWords(slow: boolean, none = NOT_SENT): string {
  return slow ? `This takes longer than usual. ${none}` : 'Reading the price and the rules…';
}
/** The refusal of something that couldn't be read. It is asked again by itself, so nobody is told to do that. */
export const triesAgain = (no: string, none = NOT_SENT): string =>
  `${no
    .replace(/, so nothing was sent\./i, '.')
    .replace(/ ?Nothing (?:left|was sent)\.(?= ?(?:Please )?try again|$)/i, '')
    .replace(/ ?(?:Please )?try again(?: in a (?:moment|minute)| when the connection returns)?\.$/i, '')
    .trim()} ${none} Trying again…`;
/**
 * Asks for a review, and after a refusal once more, some seconds after that answer came. Counted from the question instead, an answer that took longer was thrown
 * away for the next one each time, and on a slow day the review never came back. `until`: how long the review that stands there now is good. A new one never
 * takes its place under a hand that holds it. `away`: nobody said no, there was only no answer. `none`: what hasn't happened yet, in words.
 */
export function askReview<R extends object>(
  ask: () => Promise<R | Refused>,
  wait: number,
  heard: { got(r: R): void; not(words: string, next?: Refused['next'], away?: boolean): void; again(): void },
  until = 0,
  none = NOT_SENT,
): () => void {
  let on = true,
    t: ReturnType<typeof setTimeout> | undefined,
    drop = (): void => undefined;
  /** What is missing is given right here, and then the same is asked again at once: whoever just agreed doesn't wait for the next look. */
  const give = async (words: string, next: NonNullable<Refused['next']>): Promise<void> => {
    clearTimeout(t);
    if (on) heard.not(words, { words: next.waits ?? 'Waiting for your wallet', start: async () => {} });
    await next.start().catch(() => {});
    if (on) heard.again();
  };
  const not = (words: string, next?: Refused['next'], tries = false): void => {
    if (!on) return;
    if (tries) heard.not(triesAgain(words, none), { words: 'Try again now', start: async () => heard.again() }, true);
    else heard.not(words, next && { ...next, start: () => give(words, next) });
    t = setTimeout(heard.again, tries ? SOON_MS : AGAIN_MS);
  };
  const start = (): void => {
    if (!on) return;
    ask().then(
      (x) => {
        // Said only once, so it stands until the person asks for another review.
        if ('refused' in x && x.refused === 'next.arrived') {
          if (on) heard.not(x.words, { words: 'Review again', start: async () => heard.again() });
        } else if ('refused' in x) not(x.words, x.next, x.again);
        else if (on) drop = unheld(() => heard.got(x), until);
      },
      () => not('No answer. Try again.', undefined, true),
    );
  };
  if (wait > 0) t = setTimeout(start, wait);
  else queueMicrotask(start);
  return () => {
    on = false;
    clearTimeout(t);
    drop();
  };
}
