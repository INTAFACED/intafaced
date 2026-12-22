import { useId, useRef } from 'react';
import { useEventListener } from '../../../../shared/outside';

export function usePopover(open: boolean, close: () => void, keep?: string) {
  const id = useId();
  const key = useRef<HTMLButtonElement | null>(null);
  useEventListener<KeyboardEvent>(typeof window === 'undefined' || !open ? null : window, 'keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    const box = document.getElementById(id);
    const inside = (box !== null && e.composedPath().includes(box)) || document.activeElement === document.body;
    const focused = document.activeElement;
    close();
    if (inside && document.activeElement === focused) key.current?.focus();
  });
  useEventListener<PointerEvent>(typeof document === 'undefined' || !open ? null : document, 'pointerdown', (e) => {
    const box = document.getElementById(id);
    const path = e.composedPath();
    if ((box && path.includes(box)) || (key.current && path.includes(key.current))) return;
    if (document.querySelector('dialog[open]')) return;
    if (keep && path.some((el) => el instanceof Element && el.matches(keep))) return;
    close();
  });
  return { id, key };
}

export const askedToOpen = (part: 'alert' | 'alerts' | 'settings') =>
  typeof location !== 'undefined' && new URLSearchParams(location.search).get('open') === part;
