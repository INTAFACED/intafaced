import { useCallback, useRef, useState, type RefObject } from 'react';
import { useResizeObserver, useTimeout } from '../../../../shared/outside';

export function usePaced<T>(value: T, everyMs: number): T {
  const [shown, show] = useState(value);
  const at = useRef(0);
  const wait = Object.is(shown, value) ? null : Math.max(0, at.current + everyMs - Date.now());
  useTimeout(
    () => {
      at.current = Date.now();
      show(value);
    },
    wait,
    value,
  );
  return shown;
}

export interface Room {
  readonly height: number;
  readonly width: number;
  readonly rem: number;
}
export function useRoom(ref: RefObject<HTMLElement | null>, headRem: number): Room {
  const [room, setRoom] = useState<Room>({ height: 0, width: 0, rem: 16 });
  useResizeObserver(ref, () => {
    const height = ref.current?.clientHeight ?? 0;
    const width = ref.current?.clientWidth ?? 0;
    const rem = (ref.current?.querySelector('thead')?.clientHeight ?? 0) / headRem || 16;
    setRoom((had) => (had.height === height && had.width === width && had.rem === rem ? had : { height, width, rem }));
  });
  return room;
}

export interface Pointed {
  readonly pointing: boolean;
  readonly on: {
    onPointerEnter: (e: React.PointerEvent) => void;
    onPointerLeave: () => void;
    onFocus: () => void;
    onBlur: (e: React.FocusEvent) => void;
    onMouseDown: (e: React.MouseEvent) => void;
  };
}
export function usePointed(): Pointed {
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  return {
    pointing: over || focused,
    on: {
      onPointerEnter: (e) => setOver(e.pointerType !== 'touch'),
      onPointerLeave: () => setOver(false),
      onFocus: () => setFocused(true),
      onBlur: (e) => setFocused(e.currentTarget.contains(e.relatedTarget)),
      onMouseDown: (e) => e.preventDefault(),
    },
  };
}

export interface PricePick {
  readonly side: 'buy' | 'sell';
  readonly price: string;
}
const pickAt = (target: EventTarget | null): PricePick | null => {
  const key = target instanceof Element ? target.closest<HTMLElement>('[data-pick]') : null;
  const price = key?.dataset.at;
  return key && price ? { side: key.dataset.pick === 'sell' ? 'sell' : 'buy', price } : null;
};

export function usePricePicks(pick: (picked: PricePick) => void) {
  const [aim, setAim] = useState<PricePick | null>(null);
  const pressed = useRef<PricePick | null>(null);
  const aimAt = useCallback((target: EventTarget | null) => {
    const next = pickAt(target);
    setAim((had) => (had?.side === next?.side && had?.price === next?.price ? had : next));
  }, []);
  return {
    aim,
    on: {
      onPointerOver: (e: React.PointerEvent) => aimAt(e.target),
      onPointerOut: (e: React.PointerEvent) => aimAt(e.relatedTarget),
      onFocusCapture: (e: React.FocusEvent) => aimAt(e.target),
      onBlurCapture: () => setAim(null),
      onPointerDown: (e: React.PointerEvent) => {
        pressed.current = e.button === 0 ? pickAt(e.target) : null;
      },
      onClick: (e: React.MouseEvent) => {
        const under = pickAt(e.target);
        const chosen = under && e.detail > 0 ? (pressed.current ?? under) : under;
        pressed.current = null;
        if (chosen) pick(chosen);
      },
    },
  };
}

export function stepFocus(e: React.KeyboardEvent<HTMLElement>): 'top' | 'bottom' | null {
  const key = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-pick]') : null;
  if (!key) return null;
  const across = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
  const down = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
  if (!across && down === 0) return null;
  e.preventDefault();
  if (across) {
    key
      .closest('tr')
      ?.querySelector<HTMLElement>(`[data-pick='${e.key === 'ArrowLeft' ? 'buy' : 'sell'}']`)
      ?.focus();
    return null;
  }
  const lane = e.currentTarget.dataset.view === 'ladder' ? `[data-pick='${key.dataset.pick ?? ''}']` : '[data-pick]';
  const keys = [...e.currentTarget.querySelectorAll<HTMLElement>(lane)];
  const next = keys[keys.indexOf(key) + down];
  if (next) next.focus();
  else return down > 0 ? 'bottom' : 'top';
  return null;
}
