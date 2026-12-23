import { useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { useEventListener, useMounted, useTimeout } from '../../../../shared/outside';

/** A press shorter than this is a tap. */
const TAP_MS = 250;

export interface HeldPress {
  /** True from the moment a press is longer than a tap until it is let go, leaves the button or is ended. */
  readonly held: boolean;
  /** The same, readable inside work that began while it was held. */
  readonly holds: () => boolean;
  /** Ends it without letting go counting as anything: the work is done, or a person has to look first. */
  readonly end: () => void;
  readonly keys: {
    readonly onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
    readonly onPointerMove: (event: PointerEvent) => void;
    readonly onPointerUp: () => void;
    readonly onPointerCancel: () => void;
    readonly onLostPointerCapture: () => void;
    readonly onContextMenu: (event: MouseEvent) => void;
    readonly onClick: (event: MouseEvent) => void;
  };
}

const within = (area: DOMRect | null, { clientX, clientY }: PointerEvent) =>
  area !== null && clientX >= area.left && clientX <= area.right && clientY >= area.top && clientY <= area.bottom;

/**
 * A button that is tapped for one thing and held for another. Only a finger, a pen or the main mouse button can hold it: a key press is
 * always a tap, however long it is held down, and so is each half of a double tap.
 *
 * Holding Close on a position sends it without a review, because the owner decided so and it can only make a position smaller:
 * project-state decision PR #5527. Every other way to move money keeps its one review.
 */
export function useHeldPress({ onTap, onHold, onLetGo }: { onTap: () => void; onHold: () => void; onLetGo: () => void }): HeldPress {
  const [press, setPress] = useState<object | null>(null);
  const [held, setHeld] = useState(false);
  const now = useRef<'up' | 'down' | 'held'>('up');
  const spent = useRef(false);
  const area = useRef<DOMRect | null>(null);
  const mounted = useMounted();
  const to = (next: 'up' | 'down' | 'held') => {
    now.current = next;
    setPress(next === 'up' ? null : (was) => was ?? {});
    setHeld(next === 'held');
  };
  useTimeout(
    () => {
      if (now.current !== 'down') return;
      spent.current = true;
      to('held');
      onHold();
    },
    press !== null && !held ? TAP_MS : null,
    press,
  );
  const letGo = () => {
    const was = now.current;
    if (was === 'up') return;
    to('up');
    if (was === 'held') onLetGo();
  };
  useEventListener(typeof window === 'undefined' ? null : window, 'blur', letGo);
  useEventListener(typeof document === 'undefined' ? null : document, 'visibilitychange', letGo);
  return {
    held,
    holds: () => mounted.current === true && now.current === 'held',
    end: () => to('up'),
    keys: {
      onPointerDown: (event) => {
        spent.current = false;
        if (event.button !== 0 || !event.isPrimary) return;
        // Sliding off is measured from where the button was pressed: a table that moves under a finger that is still takes nothing back.
        area.current = event.currentTarget.getBoundingClientRect();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        to('down');
      },
      onPointerMove: (event) => {
        if (now.current === 'up' || within(area.current, event)) return;
        spent.current = true;
        letGo();
      },
      onPointerUp: letGo,
      onPointerCancel: letGo,
      onLostPointerCapture: letGo,
      onContextMenu: (event) => {
        if (now.current !== 'up') event.preventDefault();
      },
      onClick: (event) => {
        const afterHold = spent.current && event.detail !== 0;
        spent.current = false;
        if (!afterHold) onTap();
      },
    },
  };
}
