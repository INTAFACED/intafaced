import { useId, useRef } from 'react';
import { useEventListener } from '../../../shared/outside';

/**
 * A top bar popover's id and key: a press outside closes it, and so does Escape wherever focus is, which puts focus back on
 * the key when it was inside.
 */
export function usePopover(open: boolean, close: () => void) {
  const id = useId();
  const key = useRef<HTMLButtonElement | null>(null);
  useEventListener<KeyboardEvent>(typeof window === 'undefined' || !open ? null : window, 'keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    const box = document.getElementById(id);
    const inside = box !== null && e.composedPath().includes(box);
    close();
    if (inside) key.current?.focus();
  });
  useEventListener<PointerEvent>(typeof document === 'undefined' || !open ? null : document, 'pointerdown', (e) => {
    const box = document.getElementById(id);
    const path = e.composedPath();
    if (!(box && path.includes(box)) && !(key.current && path.includes(key.current))) close();
  });
  return { id, key };
}
