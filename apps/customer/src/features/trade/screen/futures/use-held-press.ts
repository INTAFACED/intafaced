import { useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useEventListener, useInterval, useMounted, useTimeout } from '../../../../shared/outside';

/** A press shorter than this is a tap. */
const TAP_MS = 250;
/** How often a press looks whether its button is still under the pointer: a page can move without any event. */
const LOOK_MS = 50;

export interface HeldPress {
  /** Whether it is held right now, looked up at this moment. Ask it last, in the same step as the send. */
  readonly holds: () => boolean;
  /** Ends it without letting go counting as anything: the work is done, or a person has to look first. */
  readonly end: () => void;
  readonly keys: {
    readonly onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    readonly onClick: (event: MouseEvent) => void;
  };
}

interface Press {
  readonly button: HTMLButtonElement;
  readonly pointerId: number;
  readonly mouse: boolean;
  readonly x: number;
  readonly y: number;
  /** Where the button stood when it was pressed. */
  readonly stood: Pick<DOMRect, 'left' | 'top'>;
}

const PRESSES = ['pointermove', 'pointerdown', 'mousedown'];
const ENDS = ['pointerup', 'pointercancel', 'lostpointercapture', 'wheel', 'keydown', 'visibilitychange'];
const HAPPENS = [...PRESSES, ...ENDS, 'contextmenu', 'scroll', 'focusin', 'blur'];

/** The button is still what the page draws under the pointer. A row that moved away or a window in front of it is not. */
const isUnder = ({ button, x, y }: Press) => button.contains(document.elementFromPoint(x, y));

/** The page moved the button. The person didn't leave it. */
function hasMoved({ button, stood }: Press): boolean {
  const { left, top } = button.getBoundingClientRect();
  return Math.abs(left - stood.left) > 1 || Math.abs(top - stood.top) > 1;
}

/** What a press that goes on brings along by itself. Anything else that happens while the button is down ends it. */
function goesOn(event: Event, { button, pointerId, mouse }: Press): boolean {
  const at = event.target instanceof Node ? event.target : null;
  if (event.type === 'contextmenu') return !mouse; // A long touch asks for this menu by itself.
  if (event.type === 'scroll') return !at?.contains(button); // A list elsewhere that scrolls doesn't move this button.
  if (event.type === 'focusin') return button.contains(at) || at?.contains(button) === true; // The press itself takes the focus.
  if (event.type === 'blur') return at !== null; // An element that loses the focus, not the window.
  if (!PRESSES.includes(event.type)) return false;
  const { buttons, pointerId: by = pointerId } = event as PointerEvent;
  return buttons === 1 && by === pointerId;
}

/**
 * A button that is tapped for one thing and held for another. Only a finger, a pen or the main mouse button can hold it: a key press is
 * always a tap, however long it is held down, and so is each half of a double tap.
 *
 * It is held only while the person does nothing else and the button stays under the pointer. Once ended, a new press has to start it.
 *
 * Holding Close on a position sends it, or half of it, without a review, because that can only make the position smaller. Every other
 * way to move money keeps its one review.
 */
export function useHeldPress({
  onTap,
  onHold,
  onStop,
  onBusy,
}: {
  onTap: () => void;
  onHold: () => void;
  /** `moved`: the list moved the button away, so it ends for a reason the person can't know, also before the press was a hold. */
  onStop: (moved: boolean) => void;
  /** Pressed while the button is disabled. That press stays without effect, also when the button is ready before it is let go. */
  onBusy: () => void;
}): HeldPress {
  const [press, setPress] = useState<object | null>(null);
  const [held, setHeld] = useState(false);
  const now = useRef<'up' | 'down' | 'held'>('up');
  const spent = useRef(false);
  const at = useRef<Press | null>(null);
  const mounted = useMounted();
  /** Enter pressed the button and is still down. What opened may have taken the focus, and the key goes on pressing whatever has it. */
  const [enterDown, setEnterDown] = useState(false);
  useEventListener<KeyboardEvent>(
    enterDown ? window : null,
    ['keydown', 'keyup'],
    (event) => {
      if (event.type === 'keydown' && event.repeat) event.preventDefault();
      else setEnterDown(false);
    },
    true,
  );
  const to = (next: 'up' | 'down' | 'held') => {
    now.current = next;
    setPress(next === 'up' ? null : (was) => was ?? {});
    setHeld(next === 'held');
  };
  const stop = (moved = false) => {
    const was = now.current;
    if (was === 'up') return;
    to('up');
    if (was === 'held' || moved) onStop(moved);
  };
  const look = () => {
    if (now.current === 'up' || (mounted.current && at.current && isUnder(at.current))) return;
    spent.current = true;
    stop(at.current !== null && hasMoved(at.current));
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
  useInterval(look, press !== null ? LOOK_MS : null);
  useEventListener(
    press !== null ? window : null,
    HAPPENS,
    (event) => {
      const down = at.current;
      if (now.current === 'up' || !down) return;
      if (event.type === 'contextmenu') event.preventDefault();
      if (goesOn(event, down)) {
        if (event.type === 'pointermove') at.current = { ...down, x: (event as PointerEvent).clientX, y: (event as PointerEvent).clientY };
        return look();
      }
      if (event.type !== 'pointerup') spent.current = true;
      stop(event.type === 'scroll' && hasMoved(down));
    },
    { capture: true },
  );
  return {
    holds: () => {
      look();
      return now.current === 'held';
    },
    end: () => to('up'),
    keys: {
      onPointerDown: (event) => {
        const button = event.currentTarget;
        spent.current = button.disabled;
        if (button.disabled) return onBusy();
        // A browser gives a finger that lands just beside a button to that button.
        const down = {
          button,
          pointerId: event.pointerId,
          mouse: event.pointerType === 'mouse',
          x: event.clientX,
          y: event.clientY,
          stood: button.getBoundingClientRect(),
        };
        if (event.button !== 0 || !event.isPrimary || !isUnder(down)) return;
        at.current = down;
        button.setPointerCapture?.(event.pointerId);
        to('down');
      },
      onClick: (event) => {
        const afterHold = spent.current && event.detail !== 0;
        spent.current = false;
        if (event.detail === 0) setEnterDown(true);
        if (!afterHold) onTap();
      },
    },
  };
}
