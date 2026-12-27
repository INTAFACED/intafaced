import { createContext } from 'react';
import type { Step } from '../plug';

/** What was pressed before the desk stood. Never replay a key event. */
export interface Entry {
  cancel(): void;
  hasSide(): boolean;
  /** The order side they chose meanwhile. */
  take(keys: Readonly<Record<string, string>>): string | null;
  /** They asked for the search, and what they typed for it is held here until its field takes it. */
  searching(): boolean;
  words(): string;
}
export const DeskEntry = createContext<Entry | null>(null);

export type Popup = 'account' | 'settings' | 'desks' | 'add';
/** How somebody who comes from the film sits down (`enter/from-film.ts`). It is only shown: no desk of theirs changes by it. */
export interface Seat {
  /** They come from there right now. After a reload, or on a later visit, they don't. */
  readonly arrives: boolean;
  /** The desk, and the box in front of its tabs. */
  readonly desk: string | null;
  readonly box: string | null;
  /** The charts they looked at there, the main one first: each coin and the time of its candles. */
  readonly charts: readonly { readonly coin: string; readonly step: Step }[];
  /** What they pressed there, to open over the desk. Whoever asks first gets it, and nobody after that. */
  take(): Popup | null;
  /** They came from the film in this tab and still sit where it put them. Until then it stands before a desk of their own too, which stays as they left it. */
  sits(): boolean;
  /** They chose another desk or changed this one. */
  gotUp(): void;
}
export const DeskSeat = createContext<Seat | null>(null);
/** The size a desk will be drawn at that is built before anybody sees it. Null: it stands, and the page has that size already. */
export const DeskSize = createContext<number | null>(null);

export const isSearchKey = (e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';

/** What stands in the search line they are writing in right now. Null: they are nowhere in one. */
export function searchLine(): string | null {
  const at = document.activeElement;
  return at instanceof HTMLInputElement && at.getAttribute('role') === 'combobox' ? at.value : null;
}

/**
 * From Ctrl K on, every letter belongs to the search. Until its field stands on the desk they are held here, so that an "s" on the way there
 * can't choose Sell. `typed`: they were already writing in another page's search.
 */
export function listenForSearch(typed: string | null = null): Entry {
  let held = typed;
  const controller = new AbortController(),
    cancel = () => {
      held = null;
      controller.abort();
    };
  window.addEventListener(
    'keydown',
    (e) => {
      if (isSearchKey(e)) held ??= '';
      else if (held === null || e.metaKey || e.ctrlKey || e.altKey) return;
      else if (e.key === 'Escape') cancel();
      else if (e.key === 'Backspace') held = held.slice(0, -1);
      else if ([...e.key].length === 1) held += e.key;
      else if (!['Enter', 'Tab', 'Delete', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true, signal: controller.signal },
  );
  return {
    cancel,
    hasSide: () => false,
    take: () => null,
    searching: () => held !== null,
    words() {
      const all = held ?? '';
      cancel();
      return all;
    },
  };
}

/** Only a side shortcut may cross the gap while the desk module loads. */
export function listenForSide(): Entry {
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
    searching: () => false,
    words: () => '',
  };
}
