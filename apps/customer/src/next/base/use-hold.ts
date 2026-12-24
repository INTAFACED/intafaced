/**
 * Press and hold until it fills, with a finger, the mouse or Enter. Letting go early sends nothing, also when the page stalls: only pictures drawn
 * while it was held count, so a page that stood still for a moment never takes a short touch for a long one.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

export const HOLD = 650;
/** The most one picture can count for. A stall of a second is one picture. */
const STEP = 50;
export interface Holding {
  held: boolean;
  on: {
    onPointerDown(e: PointerEvent): void;
    onPointerUp(): void;
    onPointerCancel(): void;
    onBlur(): void;
    onKeyDown(e: KeyboardEvent): void;
    onKeyUp(e: KeyboardEvent): void;
  };
}
export function useHold(off: boolean, go: () => void): Holding {
  const [held, hold] = useState(false),
    frame = useRef(0),
    run = useRef(go);
  run.current = go;
  const stop = (): void => {
      cancelAnimationFrame(frame.current);
      hold(false);
    },
    start = (): void => {
      if (off) return;
      cancelAnimationFrame(frame.current);
      hold(true);
      let was = performance.now(),
        sum = 0;
      const tick = (): void => {
        const now = performance.now();
        sum += Math.min(STEP, now - was);
        was = now;
        if (sum < HOLD) {
          frame.current = requestAnimationFrame(tick);
          return;
        }
        hold(false);
        run.current();
      };
      frame.current = requestAnimationFrame(tick);
    };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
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
        start();
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onBlur: stop,
      onKeyDown: (e) => {
        if (key(e) && !e.repeat) start();
      },
      onKeyUp: (e) => {
        if (key(e)) stop();
      },
    },
  };
}
