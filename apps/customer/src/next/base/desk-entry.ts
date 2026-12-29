import { createContext } from 'react';
import type { Step } from '../plug';
import { isApple } from './keys';

/** The last argument to setSelectionRange keeps Shift+Arrow extending from the same end. */
export type SearchSelection = readonly [number, number, ('forward' | 'backward' | 'none')?];

/** What was pressed before the desk stood. Never replay a key event. */
export interface Entry {
  cancel(): void;
  hasSide(): boolean;
  /** The order side they chose meanwhile. */
  take(keys: Readonly<Record<string, string>>): string | null;
  /** They asked for the search, and what they typed for it is held here until its field takes it. */
  searching(): boolean;
  /** The selection before the first field takes the words. */
  selection(): SearchSelection;
  words(): string;
  /** Some of it came out of a chat. Asked before `words`. */
  pasted(): boolean;
}
export const DeskEntry = createContext<Entry | null>(null);

export type Popup = 'account' | 'settings' | 'desks' | 'add';
/** How somebody who comes from the film sits down (`enter/from-film.ts`). It is only shown: no desk of theirs changes by it. */
export interface Seat {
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
/** The size the desk is drawn at, also while it is hidden and the page has the size of another room. Null: nobody says so, and the page's own size counts. */
export const DeskSize = createContext<number | null>(null);

export const isSearchKey = (e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';

/** What stands in the search line they are writing in right now. Null: they are nowhere in one. */
export function searchLine(): string | null {
  const at = document.activeElement;
  return at instanceof HTMLInputElement && at.getAttribute('role') === 'combobox' ? at.value : null;
}

const held = new Set<Entry>();
/** Somebody is typing for a search that isn't here yet, so a digit or a sign is a part of it and nothing else (`base/size.ts`). */
export const searchHeld = (): boolean => [...held].some((one) => one.searching());
/** It writes something, whichever keys that takes on their keyboard: AltGr on Windows and Option on a Mac write letters too. */
export const writesLetter = (e: KeyboardEvent): boolean =>
  [...e.key].length === 1 && !e.metaKey && (e.getModifierState('AltGraph') || (!e.ctrlKey && (!e.altKey || isApple())));

/**
 * From Ctrl K on, every letter belongs to the search. Until its field stands on the desk they are held here, so that an "s" on the way there
 * can't choose Sell. `typed`: they were already writing in another page's search.
 */
export function listenForSearch(typed: string | null = null): Entry {
  let all = typed,
    anchor = typed?.length ?? 0,
    caret = anchor,
    chat = false;
  // Keep offsets in the same units as an input's selectionStart and selectionEnd.
  const selection = (): SearchSelection =>
    caret < anchor ? [caret, anchor, 'backward'] : [anchor, caret, caret === anchor ? 'none' : 'forward'];
  const replace = (text: string): void => {
    const [from, to] = selection();
    if (from === 0 && to === all?.length) chat = false;
    all = all!.slice(0, from) + text + all!.slice(to);
    anchor = caret = from + text.length;
    if (!all) chat = false;
  };
  const move = (e: KeyboardEvent): void => {
    const key = e.key,
      erase = key === 'Backspace' || key === 'Delete',
      left = key === 'ArrowLeft' || key === 'Backspace' || key === 'Home',
      word = e.ctrlKey || e.altKey;
    if (anchor !== caret && erase) return replace('');
    if (key === 'Home' || key === 'End' || e.metaKey) caret = left ? 0 : all!.length;
    else if (!e.shiftKey && !word && anchor !== caret) caret = selection()[left ? 0 : 1];
    else if (left) {
      const before = all!.slice(0, caret);
      caret -= word ? (before.match(/\S+\s*$|\s+$/)?.[0].length ?? 0) : ([...before].at(-1)?.length ?? 0);
    } else {
      const after = all!.slice(caret);
      caret += word ? (after.match(/^\s*\S+|^\s+/)?.[0].length ?? 0) : ([...after][0]?.length ?? 0);
    }
    if (erase) replace('');
    else if (!e.shiftKey) anchor = caret;
  };
  const controller = new AbortController(),
    cancel = () => {
      all = null;
      held.delete(entry);
      controller.abort();
    };
  window.addEventListener(
    'keydown',
    (e) => {
      if (isSearchKey(e)) all ??= '';
      else if (all === null) return;
      else if (writesLetter(e)) replace(e.key);
      else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'a') {
        anchor = 0;
        caret = all.length;
      } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Backspace', 'Delete'].includes(e.key)) move(e);
      else if (e.metaKey || e.ctrlKey || e.altKey) return;
      else if (e.key === 'Escape') cancel();
      else if (!['Enter', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true, signal: controller.signal },
  );
  window.addEventListener(
    'paste',
    (e) => {
      const words = all === null ? '' : (e.clipboardData?.getData('text') ?? '');
      if (!words) return;
      const [from, to] = selection();
      replace((from === 0 && to === all?.length ? words.trim() : words).replace(/[\r\n]+/g, ' '));
      chat = true;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true, signal: controller.signal },
  );
  const entry: Entry = {
    cancel,
    hasSide: () => false,
    take: () => null,
    searching: () => all !== null,
    selection,
    pasted: () => chat && !!all,
    words() {
      const words = all ?? '';
      cancel();
      return words;
    },
  };
  held.add(entry);
  return entry;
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
    selection: () => [0, 0],
    words: () => '',
    pasted: () => false,
  };
}
