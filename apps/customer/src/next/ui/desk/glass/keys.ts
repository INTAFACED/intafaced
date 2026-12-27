/**
 * One thing at a time has Enter, and only that shows the key. While an order is in its review, the button in the order column is that review's own button:
 * both send the one order, once.
 */
import { useEffect, useEffectEvent, useSyncExternalStore } from 'react';
import type { Preview } from '../../../plug';

type Holder = 'line' | 'review';
interface Placing {
  /** It can be sent now. */ readonly ready: boolean;
  readonly sends: boolean;
  /** What the review says it comes to: the column says the same, however far the price has gone since. */ readonly comesTo: Preview;
  readonly press: () => void;
}
const holders = new Set<Holder>(),
  watchers = new Set<() => void>();
let placing: Placing | null = null;
const tell = (): void => {
  for (const one of Array.from(watchers)) one();
};
const watch = (one: () => void) => {
  watchers.add(one);
  return () => void watchers.delete(one);
};
/** `on`: this has Enter while it stands there. */
export function useHoldsEnter(who: Holder, on: boolean): void {
  useEffect(() => {
    if (!on) return;
    holders.add(who);
    tell();
    return () => {
      holders.delete(who);
      tell();
    };
  }, [who, on]);
}
/** Whether the line or a review has it, and nothing on the desk. */
export const useEnterTaken = (): boolean => useSyncExternalStore(watch, () => holders.size > 0);

/** The review lends its button to the order column. */
export function useLendsButton(on: boolean, ready: boolean, sends: boolean, comesTo: Preview, press: () => void): void {
  const now = useEffectEvent(press);
  useEffect(() => {
    if (!on) return;
    placing = { ready, sends, comesTo, press: () => now() };
    tell();
    return () => {
      placing = null;
      tell();
    };
  }, [on, ready, sends, comesTo]);
}
export const usePlacing = (): Placing | null => useSyncExternalStore(watch, () => placing);

/** What the button of the order column carries while the review is open, so that a press on it is known behind the review's window. */
export const PLACES = 'data-places';
/** Longer than the slowest double click on "Review order", which stood on the same spot. */
const OPENS_MS = 700;
/** Longer than the second click of a double click on either button. */
const SENT_MS = 700;
/**
 * A press beside the review's window. On the column's button it is a press on the review's own. True: it was about the order, and the window stays.
 * `opened`: when the review came. `sent`: when the order was sent, or null.
 */
export function pressedBeside(at: { clientX: number; clientY: number }, opened: number, sent: number | null): boolean {
  const now = performance.now();
  if (sent !== null && now - sent < SENT_MS) return true;
  const r = document.querySelector(`.ticket [${PLACES}]`)?.getBoundingClientRect();
  if (!r || at.clientX < r.left || at.clientX > r.right || at.clientY < r.top || at.clientY > r.bottom) return false;
  // Its order is on its way or done: the press is about nothing that stands there any more.
  if (!placing) return sent === null;
  if (now - opened > OPENS_MS && placing.ready) placing.press();
  return true;
}
