import { useRef, useState, type FocusEvent, type PointerEvent } from 'react';

export function steadyOrder(shown: readonly string[], live: readonly string[], listed: { has(id: string): boolean }): string[] {
  const kept = shown.filter((id) => listed.has(id));
  const placed = new Set(kept);
  return [...kept, ...live.filter((id) => !placed.has(id))];
}

const ROWS = 'tbody, .pds-charts';
const inRows = (target: EventTarget | null) => target instanceof Element && target.closest(ROWS) !== null;
const byKeys = (target: EventTarget | null) => {
  try {
    return target instanceof Element && target.matches(':focus-visible');
  } catch {
    return false;
  }
};

export function useSteadyOrder(live: readonly string[], listed: { has(id: string): boolean }, scan: string) {
  const over = useRef({ pointer: false, keys: false });
  const [holding, setHolding] = useState(false);
  const last = useRef<{ scan: string; order: readonly string[] }>({ scan, order: live });
  const order = holding && last.current.scan === scan ? steadyOrder(last.current.order, live, listed) : live;
  last.current = { scan, order };
  const settle = (next: Partial<typeof over.current>) => {
    Object.assign(over.current, next);
    setHolding(over.current.pointer || over.current.keys);
  };
  return {
    order,
    waiting: order.length !== live.length || order.some((id, at) => id !== live[at]),
    rowsArea: {
      onPointerMove: (event: PointerEvent) => {
        if (event.pointerType !== 'touch') settle({ pointer: inRows(event.target) });
      },
      onPointerLeave: () => settle({ pointer: false }),
      onFocus: (event: FocusEvent) => settle({ keys: inRows(event.target) && byKeys(event.target) }),
      onBlur: (event: FocusEvent) => {
        if (!inRows(event.relatedTarget)) settle({ keys: false });
      },
    },
  };
}
