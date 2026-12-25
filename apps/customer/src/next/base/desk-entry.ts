import { createContext } from 'react';

/** Only a side shortcut may cross the gap while the desk module loads. Never replay a key event. */
export const DeskEntry = createContext<ReturnType<typeof listenForSide> | null>(null);

export function listenForSide() {
  let chord = '';
  const controller = new AbortController();
  const stop = () => controller.abort();
  const cancel = () => {
    chord = '';
    stop();
  };
  const { signal } = controller;
  window.addEventListener('blur', cancel, { signal });
  window.addEventListener('pointerdown', cancel, { signal, capture: true });
  document.addEventListener('visibilitychange', cancel, { signal });
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || e.key === 'Shift') return;
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        document.hidden ||
        document.querySelector('dialog[open], :popover-open, [role=menu]') ||
        (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable],[role=listbox]'))
      )
        return cancel();
      if (e.key === 'Escape') return cancel();
      if (!/^[bs]$/i.test(e.key)) return;
      chord = (e.shiftKey ? 'Shift+' : '') + e.key.toUpperCase();
      e.preventDefault();
      e.stopPropagation();
    },
    { capture: true, signal },
  );
  return {
    cancel,
    hasSide: () => !!chord,
    take(keys: Readonly<Record<string, string>>): string | null {
      const action = chord && Object.keys(keys).find((k) => keys[k] === chord);
      cancel();
      return action && /^(Buy|Sell) at (market|limit)$/.test(action) ? action : null;
    },
  };
}
