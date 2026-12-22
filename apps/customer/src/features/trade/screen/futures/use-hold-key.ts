import { useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useEventListener, useTimeout, useWhenSet } from '../../../../shared/outside';

const HOLD_MS = 650;
const TAP_MS = 180;
const SAID_MS = 1_200;

const page = typeof document === 'undefined' ? null : document;
const room = typeof window === 'undefined' ? null : window;
const isPress = (key: string) => key === 'Enter' || key === ' ';

interface Begun {
  readonly pointer: number | null;
  readonly what: string;
  readonly at: number;
}

export interface HoldKeyAsk {
  readonly can: boolean;
  readonly what: string;
  readonly onPress: () => void;
  readonly onHold: () => void;
}

export function useHoldKey({ can, what, onPress, onHold }: HoldKeyAsk) {
  const key = useRef<HTMLButtonElement | null>(null);
  const begun = useRef<Begun | null>(null);
  const spent = useRef(false);
  const pressed = useRef(false);
  const [holding, setHolding] = useState<Begun | null>(null);
  const [cancelled, setCancelled] = useState(false);

  const put = (next: Begun | null) => {
    begun.current = next;
    setHolding(next);
  };
  const begin = (pointer: number | null, at: number) => {
    spent.current = false;
    setCancelled(false);
    if (can) put({ pointer, what, at });
  };
  const cancel = () => {
    if (!begun.current) return;
    put(null);
    spent.current = true;
    setCancelled(true);
  };
  const release = (e: { readonly timeStamp: number }) => {
    const was = begun.current;
    if (!was) return;
    if (e.timeStamp - was.at >= TAP_MS) cancel();
    else put(null);
  };

  useTimeout(
    () => {
      const was = begun.current;
      if (!was) return;
      if (!can || was.what !== what) return cancel();
      put(null);
      spent.current = true;
      onHold();
    },
    holding ? HOLD_MS : null,
    holding,
  );
  useTimeout(() => setCancelled(false), cancelled ? SAID_MS : null);
  useWhenSet(holding && (!can || holding.what !== what) ? holding : null, cancel);

  const at = holding ? page : null;
  useEventListener<globalThis.KeyboardEvent>(
    at,
    'keydown',
    (e) => {
      if (e.repeat || (isPress(e.key) && holding?.pointer === null)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
      cancel();
    },
    true,
  );
  useEventListener<globalThis.PointerEvent>(
    at,
    'pointerdown',
    (e) => {
      if (e.pointerId !== holding?.pointer) cancel();
    },
    true,
  );
  useEventListener(
    at,
    'scroll',
    (e) => {
      if (e.target instanceof Node && key.current && e.target.contains(key.current)) cancel();
    },
    { capture: true, passive: true },
  );
  useEventListener(at, 'visibilitychange', cancel);
  useEventListener(holding ? room : null, 'blur', cancel);

  return {
    holding: holding !== null,
    cancelled,
    keyProps: {
      ref: key,
      onPointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
        if (!e.isPrimary || e.button !== 0) return cancel();
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        begin(e.pointerId, e.timeStamp);
      },
      onPointerUp: release,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      onContextMenu(e: MouseEvent) {
        if (begun.current) e.preventDefault();
      },
      onKeyDown(e: KeyboardEvent) {
        if (!isPress(e.key)) return;
        e.preventDefault();
        if (e.repeat || pressed.current) return;
        pressed.current = true;
        begin(null, e.timeStamp);
      },
      onKeyUp(e: KeyboardEvent) {
        if (!isPress(e.key)) return;
        e.preventDefault();
        if (!pressed.current) return;
        pressed.current = false;
        release(e);
        if (!spent.current) onPress();
      },
      onBlur(_e: FocusEvent) {
        pressed.current = false;
        cancel();
      },
      onClick(e: MouseEvent) {
        if (e.detail > 0 && spent.current) {
          spent.current = false;
          return;
        }
        onPress();
      },
    },
  };
}
