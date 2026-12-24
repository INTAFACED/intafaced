/** Things that are made, or happen, only when something named becomes another one. Whatever else they read is taken as it is at that moment. */
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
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
/**
 * Asks for a review, and after a refusal once more, 4 seconds after that answer came. Counted from the question instead, an answer that took longer was thrown
 * away for the next one each time, and on a slow day the review never came back. `until`: how long the review that stands there now is good. A new one never
 * takes its place under a hand that holds it.
 */
export function askReview<R extends object>(
  ask: () => Promise<R | Refused>,
  wait: number,
  heard: { got(r: R): void; not(words: string, next?: Refused['next']): void; again(): void },
  until = 0,
): () => void {
  let on = true,
    t: ReturnType<typeof setTimeout>,
    drop = (): void => undefined;
  /** What is missing is given right here, and then the same is asked again at once: whoever just agreed doesn't wait for the next look. */
  const give = async (words: string, next: NonNullable<Refused['next']>): Promise<void> => {
    clearTimeout(t);
    if (on) heard.not(words, { words: 'Waiting for your wallet', start: async () => {} });
    await next.start().catch(() => {});
    if (on) heard.again();
  };
  const not = (words: string, next?: Refused['next']): void => {
    if (!on) return;
    heard.not(words, next && { ...next, start: () => give(words, next) });
    t = setTimeout(heard.again, AGAIN_MS);
  };
  t = setTimeout(() => {
    ask().then(
      (x) => {
        if ('refused' in x) not(x.words, x.next);
        else if (on) drop = unheld(() => heard.got(x), until);
      },
      () => not('No answer. Try again.'),
    );
  }, wait);
  return () => {
    on = false;
    clearTimeout(t);
    drop();
  };
}
