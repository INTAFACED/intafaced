import { useId, useRef } from 'react';
import { useEventListener } from '../../../shared/outside';

/**
 * A popover's id and key: a press outside closes it, and so does Escape wherever focus is, which puts focus back on the key
 * when it was inside (or nowhere, once the control it was on has gone). A modal dialog over it takes both first.
 * `keep` names what else may be pressed without closing it.
 */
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

/**
 * Whether the address asks for this part of the desk to start open (`?open=alerts`, from a page elsewhere in the app;
 * `?open=positions` is the Positions panel's All venues tab, where /trade/positions forwards).
 */
export const askedToOpen = (part: 'alerts' | 'settings' | 'positions') =>
  typeof location !== 'undefined' && new URLSearchParams(location.search).get('open') === part;
