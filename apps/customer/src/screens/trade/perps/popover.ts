import { useId, useRef } from 'react';
import { useEventListener } from '../../../shared/outside';

/**
 * A top bar popover's id and key: Escape closes it wherever focus is, and puts focus back on the key when it was inside
 * (#12293).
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
  return { id, key };
}
