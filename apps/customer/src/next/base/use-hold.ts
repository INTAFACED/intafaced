/**
 * Press and hold until it fills, with a finger, the mouse or Enter. Letting go early sends nothing, also when the page stalls. What counts is the time the
 * hand was truly there, as the browser stamps its coming and its leaving, and not how many pictures the page could draw meanwhile. A busy machine tells the
 * page late that the hand has left, up to a second late. So where the page stood still or heard late during the hold, a full button waits for the hand to
 * leave, which says how long it truly was there, or for LATE without such news, counted anew when the page stands still again meanwhile: it never goes out
 * by itself after a short touch. Everywhere else it goes out the moment it is full. Sliding off it is letting go; the whole window is listened to for that,
 * because the browser may stop sending the moves to the button. What is sent is what stood there when the press began: a review that is read again meanwhile
 * ends the hold, and is never the one that goes out.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { composing } from './keys.ts';

export const HOLD = 650;
/** Pictures further apart than this: the page stood still between them. */
const STEP = 50;
/** How far a hand may slip over the edge, in px, before it has left. */
const SLIP = 14;
/** How long a full button waits for late news of the hand, and how much the page may have lost before it does, both in ms. */
const LATE = 1500,
  LOST = 80;
/** How many buttons a hand is holding now. */
let holds = 0;
/**
 * So long before a review is too old it is read again, in ms, and so long before that at the latest. Between the hold and the moment an order leaves, the
 * exchange is asked once more, which takes seconds on a slow day, and the review has to last that long: at 1.2 seconds an order held near the end of its
 * review came back as "The exchange is too slow".
 */
const EARLY = 6000,
  LAST = 150;
/** The next review takes about as long as the last one did, so it is asked for that much earlier: the old one is still good when the new one comes. */
export const soonEnough = (took: number): number => Math.min(20_000, Math.max(EARLY, took + 3000));
/**
 * Has a review read again shortly before its time is over, but never under a hand that is already holding: that hold ends well within the time, and
 * goes out as what was looked at. When the time is truly over it is read again all the same, which ends the hold. `early`: how long before that it is
 * asked for, see `soonEnough`. Gives back what stops it.
 */
export function renew(until: number, again: () => void, holding: () => boolean = () => holds > 0, early = EARLY): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const look = (): void => {
    if (holding() && Date.now() < until - LAST) timer = setTimeout(look, 50);
    else again();
  };
  timer = setTimeout(look, Math.max(1000, until - Date.now() - early));
  return () => clearTimeout(timer);
}
/**
 * The other half of that: the question for the new review can have left just before the hand came down. Its answer then waits until the hand has gone, as long
 * as the review that is held is still good. Put in its place at once, it ended the hold and nothing went out. Gives back what stops it.
 */
export function unheld(then: () => void, until: number, holding: () => boolean = () => holds > 0): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = (): void => {
    if (holding() && Date.now() < until - LAST) timer = setTimeout(look, 50);
    else then();
  };
  look();
  return () => clearTimeout(timer);
}
export interface Holding {
  held: boolean;
  on: {
    onPointerDown(e: PointerEvent): void;
    onPointerCancel(): void;
    onLostPointerCapture(): void;
    onBlur(): void;
    onKeyDown(e: KeyboardEvent): void;
    onKeyUp(e: KeyboardEvent): void;
  };
}
export function useHold(off: boolean, go: () => void, duration: number = HOLD): Holding {
  const [held, hold] = useState(false),
    run = useRef(go),
    shut = useRef(off),
    holdMs = Number.isFinite(duration) ? Math.max(HOLD, Math.round(duration)) : HOLD,
    now = useRef<{ end(): void; left(at: number): void } | null>(null);
  run.current = go;
  shut.current = off;
  const stop = (): void => {
    const h = now.current;
    if (!h) return;
    now.current = null;
    h.end();
    hold(false);
  };
  /** `began`: when the hand came down, on the clock of the events. `hand`: the button and the pointer on it; Enter has none. */
  const start = (began: number, hand?: { on: Element; id: number }): void => {
    if (off) return;
    stop();
    hold(true);
    const send = run.current,
      first = performance.now();
    let was = first,
      /** How long the page stood still so far. */
      still = 0,
      late = Math.max(0, was - began),
      frame = 0,
      wait: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      stop();
      send();
    };
    const heard = (e: Event): void => {
      late = Math.max(late, performance.now() - e.timeStamp);
    };
    const move = (e: globalThis.PointerEvent): void => {
      if (e.pointerId !== hand!.id) return;
      heard(e);
      const b = hand!.on.getBoundingClientRect();
      if (e.clientX < b.left - SLIP || e.clientX > b.right + SLIP || e.clientY < b.top - SLIP || e.clientY > b.bottom + SLIP) stop();
    };
    const left = (at: number): void => {
      if (at - began >= holdMs && !shut.current) done();
      else stop();
    };
    const up = (e: globalThis.PointerEvent): void => {
      if (e.pointerId !== hand!.id) return;
      if (e.type === 'pointerup') left(e.timeStamp);
      else stop();
    };
    const tick = (): void => {
      if (shut.current) {
        stop();
        return;
      }
      const t = performance.now();
      still += Math.max(0, t - was - STEP);
      was = t;
      if (t - first < holdMs) frame = requestAnimationFrame(tick);
      // Also when all is well it lets what already waits in line be told first.
      else full(late > LOST || still > LOST ? LATE : 0);
    };
    const full = (ms: number): void => {
      const from = performance.now();
      wait = setTimeout(() => {
        if (shut.current) stop();
        // The page stood still once more, and the hand may have left meanwhile.
        else if (performance.now() - from - ms > LOST) full(LATE);
        else done();
      }, ms);
    };
    if (hand) {
      addEventListener('pointermove', move, true);
      addEventListener('pointerup', up, true);
      addEventListener('pointercancel', up, true);
    }
    // No hand holds what nobody sees: a page that is put away may never hear that it left.
    const hidden = (): void => {
      if (document.hidden) stop();
    };
    addEventListener('blur', stop);
    addEventListener('pagehide', stop);
    document.addEventListener('visibilitychange', hidden);
    holds += 1;
    now.current = {
      left,
      end: () => {
        holds -= 1;
        cancelAnimationFrame(frame);
        clearTimeout(wait);
        removeEventListener('pointermove', move, true);
        removeEventListener('pointerup', up, true);
        removeEventListener('pointercancel', up, true);
        removeEventListener('blur', stop);
        removeEventListener('pagehide', stop);
        document.removeEventListener('visibilitychange', hidden);
      },
    };
    frame = requestAnimationFrame(tick);
  };
  useEffect(() => () => stop(), []);
  // A review that is read again, or refused, while it is held is no longer the one that was looked at.
  useEffect(() => {
    if (off) stop();
  }, [off]);
  const key = (e: KeyboardEvent): boolean => {
    const k = e.key === 'Enter' || e.key === ' ';
    if (k) e.preventDefault();
    return k;
  };
  return {
    held,
    on: {
      onPointerDown: (e) => {
        if (e.button) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start(e.timeStamp, { on: e.currentTarget, id: e.pointerId });
      },
      onPointerCancel: stop,
      onLostPointerCapture: stop,
      onBlur: stop,
      onKeyDown: (e) => {
        if (!composing(e.nativeEvent) && !e.defaultPrevented && key(e) && !e.repeat) start(e.timeStamp);
      },
      onKeyUp: (e) => {
        if (key(e)) now.current?.left(e.timeStamp);
      },
    },
  };
}
