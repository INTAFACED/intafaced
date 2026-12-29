/**
 * Whoever knows the desk asks for its search as soon as its first picture stands, and writes on. Nothing of the app hears a key by then, so the head script
 * does (`src/app/boot.ts`): from Ctrl K on, a field of the browser's own has every key, unseen, until the desk's search takes it once (`base/first-keys.ts`).
 * Before that nothing they press is sent, chosen or left.
 */
import { asksFor, holds, types, type Held } from '../ui/around/held';

export interface Keys {
  /** What they write in. Null: they didn't ask for the search, or don't want it any more. */
  line: Held | null;
  /** They asked for it here, also when they have left it since. */
  asked: boolean;
  /** Somebody else hears the keys from now on. */
  ends(): void;
}

/** `asks`: the press that brought them here was for the search. */
export default function keys(asks: boolean): void {
  const leaves = (): void => {
      all.line?.off();
      all.line = null;
    },
    opens = (): void => {
      all.asked = true;
      all.line = holds(document.documentElement, types(''), leaves);
    },
    hears = (e: KeyboardEvent): void => {
      if (all.line) return all.line.hears(e);
      if (!asksFor(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      opens();
    },
    all: Keys = {
      line: null,
      asked: false,
      ends() {
        removeEventListener('keydown', hears, true);
        leaves();
      },
    };
  addEventListener('keydown', hears, true);
  window.__ifcKeys = all;
  if (asks) opens();
}

declare global {
  interface Window {
    __ifcKeys?: Keys;
  }
}
