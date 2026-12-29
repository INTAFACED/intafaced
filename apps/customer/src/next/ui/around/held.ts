import type { SearchSelection } from '../../base/desk-entry.ts';

/**
 * From Ctrl K on, every key belongs to the search line, also while that is still on its way: the page turns to it, or the desk isn't here yet. A field of its
 * own, unseen, has the keyboard until then. So the browser itself writes, deletes, pastes and puts letters together, on every keyboard, and nothing of it
 * reaches the page or the desk behind. The line then gets all of it once.
 */
export interface Typed {
  readonly words: string;
  /** What is marked in it, or twice the place they write at. */
  readonly at: SearchSelection;
  /** Some of it came out of a chat. The line reads that as one idea. */
  readonly pasted: boolean;
}
export interface Held {
  /** Every key of theirs, for as long as it stands. */
  hears(e: KeyboardEvent): void;
  read(): Typed;
  /** Fulfilled when no letter is half put together, as in Japanese. */
  whole(): Promise<void>;
  /** It has the keyboard. */
  takes(): void;
  off(): void;
}
export const types = (words: string): Typed => ({ words, at: [words.length, words.length], pasted: false });
/** As `isSearchKey` in `base/desk-entry.ts`, which the picture before the app can't bring along. */
export const asksFor = (e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';

const NAME = 'ar-held',
  /** Nothing is sent or left by a key before they see what they wrote. */ STAYS = new Set([
    'Enter',
    'Tab',
    'ArrowUp',
    'ArrowDown',
    'PageUp',
    'PageDown',
  ]);
const readIn = (field: HTMLInputElement): Typed => ({
  words: field.value,
  at: [field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length, field.selectionDirection ?? 'none'],
  pasted: 'pasted' in field.dataset && field.value !== '',
});
/** What is held in there. Null: they didn't ask for the line. */
export const heldIn = (inside: HTMLElement | null): Typed | null => {
  const field = inside?.querySelector<HTMLInputElement>(`.${NAME}`);
  return field ? readIn(field) : null;
};

/** `inside`: it stands in there, and that has the keyboard after it. `cancel`: they pressed Escape. */
export function holds(inside: HTMLElement, from: Typed, cancel: () => void): Held {
  const field = document.createElement('input');
  let joins = false;
  field.className = NAME;
  field.ariaLabel = 'Search';
  field.autocomplete = 'off';
  field.spellcheck = false;
  // Seen by nobody, but a browser gives the keyboard to nothing that is hidden.
  field.style.cssText =
    'position:absolute;left:50%;top:50%;width:1px;height:1px;margin:0;padding:0;border:0;outline:0;opacity:0;pointer-events:none;visibility:visible';
  field.value = from.words;
  if (from.pasted) field.dataset['pasted'] = '';
  field.addEventListener('paste', () => void (field.dataset['pasted'] = ''));
  field.addEventListener('compositionstart', () => void (joins = true));
  field.addEventListener('compositionend', () => void (joins = false));
  inside.append(field);
  field.setSelectionRange(...from.at);
  const takes = (): void => void (document.activeElement === field || field.focus({ preventScroll: true }));
  takes();
  return {
    takes,
    read: () => readIn(field),
    whole: () =>
      joins ? new Promise((ok) => field.addEventListener('compositionend', () => setTimeout(ok), { once: true })) : Promise.resolve(),
    hears(e) {
      e.stopImmediatePropagation();
      // Escape and Enter belong to the letters that are being put together.
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        return cancel();
      }
      if (asksFor(e) || STAYS.has(e.key)) return e.preventDefault();
      // The browser writes it where the keyboard is by now.
      takes();
    },
    off() {
      const had = document.activeElement === field;
      field.remove();
      if (had) inside.focus({ preventScroll: true });
    },
  };
}
