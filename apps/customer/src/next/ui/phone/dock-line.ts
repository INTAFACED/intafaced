/**
 * The words in the line of the dock. Until the search is there this only keeps them, so that no letter is lost; from then on they are the search's own, and
 * whatever it does with them stands in the field.
 */
import type { KeyboardEvent } from 'react';

/** What the search is to the line. */
export interface Search {
  c: {
    read(): { open: boolean; text: string };
    watch(f: () => void): () => void;
    open(): void;
    type(text: string): void;
    /** The words of before hold another order. */ goesOn?(): boolean;
  };
  clear(): void;
  /** Something stands to be read and confirmed. */ asks(): boolean;
  press(e: KeyboardEvent): void;
}
export type Line = ReturnType<typeof createLine>;
export function createLine() {
  let kept = { open: false, text: '' },
    search: Search | null = null;
  const heard = new Set<() => void>(),
    tell = (): void => {
      for (const f of heard) f();
    },
    read = (): { open: boolean; text: string } => search?.c.read() ?? kept;
  const say = (text: string): void => {
    if (search) {
      if (!read().open) search.c.open();
      search.c.type(text);
      return;
    }
    kept = { open: true, text };
    tell();
  };
  return {
    watch: (f: () => void): (() => void) => {
      heard.add(f);
      return () => void heard.delete(f);
    },
    text: (): string => read().text,
    opened: (): boolean => read().open,
    asks: (): boolean => search?.asks() ?? false,
    /** Opens the line with these words in it. */
    say,
    /** It was touched again. What was done a moment ago would stand here unmarked, and the next words would be typed behind it. */
    back: (): void => (search?.c.goesOn?.() ? search.c.open() : say('')),
    /** Whatever the line opened, the words are gone from it, and they don't come back when it is touched again. */
    clear: (): void => (search ? search.clear() : say('')),
    press: (e: KeyboardEvent): void => {
      if (search) search.press(e);
      // Nobody has read yet what the words mean, so nothing is done by them.
      else if (e.key === 'Enter') e.preventDefault();
    },
    join: (it: Search): (() => void) => {
      if (kept.open) {
        it.c.open();
        it.c.type(kept.text);
      }
      kept = { open: false, text: '' };
      search = it;
      const off = it.c.watch(tell);
      tell();
      return () => {
        off();
        search = null;
      };
    },
  };
}
