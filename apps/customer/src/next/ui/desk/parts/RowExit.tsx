import { useEffect, useRef, type PointerEvent } from 'react';
import type { Position } from '../../../plug';
import { base, usePlug, useShell } from '../core';
import { steady } from './steady';

export type RowHold = { position: Position; share: '0.5' | '1'; signal: AbortSignal; cancel: () => void };

/** A tap takes the ordinary route. Holding through the visible review can
 * confirm only that same reduction. Release anywhere disarms the gesture, and
 * time never does: a slow exchange has as long as the hand stays. */
export function RowExit({ position, share }: { position: Position; share: RowHold['share'] }) {
  const { review } = useShell(),
    p = usePlug(),
    end = useRef<(() => void) | null>(null);
  useEffect(() => () => end.current?.(), []);
  const draft = { do: 'close', kind: 'market', market: position.market, share } as const;
  function down(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || p.mode === 'watching') return;
    end.current?.();
    // The row has just slid under the hand: this is a tap at most, and its review says whose it is.
    if (!steady(e.currentTarget)) return;
    const element = e.currentTarget,
      doc = element.ownerDocument,
      win = doc.defaultView;
    if (!win || win !== window) return;
    const bounds = element.getBoundingClientRect(),
      pointer = e.pointerId;
    const controller = new AbortController(),
      signal = controller.signal,
      options = { signal, capture: true };
    const cancel = () => controller.abort();
    end.current = cancel;
    win.addEventListener(
      'pointermove',
      (evt) => {
        if (
          evt.pointerId !== pointer ||
          evt.buttons !== 1 ||
          evt.clientX < bounds.left ||
          evt.clientX > bounds.right ||
          evt.clientY < bounds.top ||
          evt.clientY > bounds.bottom
        )
          cancel();
      },
      options,
    );
    win.addEventListener(
      'pointerout',
      (evt) => {
        if (!evt.relatedTarget) cancel();
      },
      options,
    );
    for (const action of [
      'pointerdown',
      'pointerup',
      'pointercancel',
      'keydown',
      'blur',
      'wheel',
      'resize',
      'contextmenu',
      'dragstart',
      'offline',
    ])
      win.addEventListener(action, cancel, { signal, capture: action !== 'blur' });
    doc.addEventListener('visibilitychange', cancel, options);
    // Only what carries this row: another list of the desk scrolls by itself when something new comes in.
    win.addEventListener('scroll', (evt) => evt.target instanceof Node && evt.target.contains(element) && cancel(), options);
    const timer = win.setTimeout(() => {
      if (!element.isConnected || doc.hidden || doc.querySelector('dialog[open],:popover-open,[role=menu]')) {
        cancel();
        return;
      }
      review(draft, { position, share, signal, cancel });
    }, 300);
    signal.addEventListener(
      'abort',
      () => {
        win.clearTimeout(timer);
        end.current = null;
      },
      { once: true },
    );
  }
  const half = share === '0.5';
  return (
    <button
      className={half ? undefined : 'dangerAction'}
      onPointerDown={down}
      title="Click to review · Hold to close"
      aria-label={half ? 'Close half of ' + base(position.market) : undefined}
      onClick={() => review(draft)}
    >
      {half ? 'Half' : 'Close'}
    </button>
  );
}
