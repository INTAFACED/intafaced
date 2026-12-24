/**
 * Press and hold until it fills, with a thumb, the mouse or Enter. What counts as held is decided in one place, base/use-hold.ts. The fill keeps the
 * same time, and its letters turn at its edge. Letting go early sends nothing and says so. Once it went out the plate stays lit while the answer comes.
 */
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { HOLD, useHold } from '../../base/use-hold.ts';

export function Hold({
  off,
  red,
  go,
  thumb,
  children,
}: {
  off: boolean;
  red?: boolean;
  go(): void;
  /** On the phone: sliding off it lets go, and it doesn't take the focus. */ thumb?: boolean;
  children: ReactNode;
}): JSX.Element {
  const [out, send] = useState(false),
    [short, tell] = useState(false),
    was = useRef(false),
    el = useRef<HTMLButtonElement>(null),
    { held, on } = useHold(off, () => {
      was.current = false;
      send(true);
      go();
    });
  useEffect(() => {
    if (!thumb) el.current?.focus({ preventScroll: true });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the hand is on it once, when it appears
  }, []);
  useEffect(() => {
    if (held) {
      was.current = true;
      send(false);
      tell(false);
      return;
    }
    const early = was.current && !off;
    was.current = false;
    if (!early) return;
    tell(true);
    const t = setTimeout(() => tell(false), 1600);
    return () => clearTimeout(t);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only letting go counts; that it can’t be pressed any more isn’t letting go
  }, [held]);
  const words = short && !off ? 'Keep holding until it is full' : children;
  return (
    <button
      ref={el}
      type="button"
      className={`hold hold-it${red ? ' red' : ''}${held ? ' held' : ''}${off && out ? ' out' : ''}`}
      aria-disabled={off || undefined}
      {...on}
      {...(thumb ? { onPointerLeave: on.onPointerCancel, onTouchEnd: (e: React.TouchEvent) => e.preventDefault() } : {})}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => e.preventDefault()}
    >
      <span>{words}</span>
      <i aria-hidden style={{ transitionDuration: held ? `${HOLD}ms` : '140ms' }}>
        <b>{words}</b>
      </i>
    </button>
  );
}
