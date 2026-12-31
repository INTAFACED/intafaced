/**
 * The way around: a small window over the desk that shows a new person what is here, and then becomes their desk (`ui/around/`). Here stands only who gets
 * it by itself and whether it is open; what it shows comes as a file of its own.
 */

import { comesNew } from '../../app/comes-new.ts';

/** Whoever has seen its first picture has this in their browser, however they left it. */
export const SEEN = 'intafaced.next.around';
/** The page they are on, in this tab: a reload goes on there. */
const HERE = 'intafaced.next.around.at';
/** The first picture of it, which stands there before the app does (`ui/around/first.ts`), and what somebody pressed on it. */
const AHEAD = 'around-ahead';
export type Pressed = 'on' | 'skip';

declare global {
  interface Window {
    /** What the head script said (`app/boot.ts`), before anything of this visit was kept. */
    __ifcAround?: boolean;
    /** The app has decided and taken over: no picture before it may come any more. */
    __ifcAroundTaken?: true;
  }
}

const inTab = {
  read(): number | null {
    try {
      const at = sessionStorage.getItem(HERE);
      return at === null ? null : Number(at) || 0;
    } catch {
      return null;
    }
  },
  set(at: number | null): void {
    try {
      if (at === null) sessionStorage.removeItem(HERE);
      else sessionStorage.setItem(HERE, String(at));
    } catch {
      // it holds for this page
    }
  },
};
const names = (): string[] => {
  try {
    return Object.keys(localStorage);
  } catch {
    // Who keeps nothing can't be told from somebody new, and would be welcomed at every visit.
    return ['intafaced'];
  }
};

/** `leaves`: the desk has begun to take its place, and hears the hand and the keys again. */
export type Is = 'open' | 'leaves' | null;
let is: Is = null,
  begun = 0,
  may = false,
  asked: { opens: boolean; again: boolean; wanted: boolean } | null = null;
const all = new Set<() => void>();
const set = (to: Is): void => {
  if (to === is) return;
  is = to;
  for (const tell of all) tell();
};
export const around = {
  read: (): Is => is,
  watch(tell: () => void): () => void {
    all.add(tell);
    return () => {
      all.delete(tell);
    };
  },
  /** The page it opens on. */
  begins: (): number => inTab.read() ?? begun,
  /** Whether it opens by itself: for whoever is new here, or was in the middle of it when the page loaded again. The first answer holds. */
  asks(at: { pathname: string; search: string; hash: string }): boolean {
    if (asked) return asked.opens;
    const was = inTab.read(),
      isNew = window.__ifcAround ?? comesNew(at, names());
    begun = was ?? 0;
    asked = {
      opens: isNew || (was !== null && /^\/(?:home|trade\/futures)?$/.test(at.pathname)),
      again: was !== null,
      wanted: new URLSearchParams(at.search).has('around'),
    };
    return asked.opens;
  },
  /** Whoever is signed in has been here before, in another browser. */
  begin(signedIn: boolean): boolean {
    if (!asked?.opens || (signedIn && !asked.again && !asked.wanted)) {
      around.takesOver();
      return false;
    }
    set('open');
    return true;
  },
  /** They asked for it. */
  show(): void {
    begun = 0;
    set('open');
  },
  /** Whether this window has room for it. A phone has none, so nothing there offers it. */
  fits(yes: boolean): void {
    may = yes;
  },
  offers: (): boolean => may && is === null,
  /** They look at this page of it. */
  at(page: number): void {
    inTab.set(page);
    try {
      localStorage.setItem(SEEN, 'seen');
    } catch {
      // `names` says what happens then
    }
  },
  leaves(): void {
    inTab.set(null);
    if (is) set('leaves');
  },
  /** The picture before it, as long as it stands there. */
  ahead: (): HTMLElement | null => document.getElementById(AHEAD),
  /** The window stands: the picture before it goes, and what was pressed on it counts. Undefined: there was none. */
  takesOver(): Pressed | null | undefined {
    const ahead = around.ahead();
    ahead?.remove();
    // One that comes only now would lie over the app, and nobody would take it away (`first.ts`).
    window.__ifcAroundTaken = true;
    return ahead ? ((ahead.dataset.pressed as Pressed | undefined) ?? null) : undefined;
  },
  over(): void {
    around.takesOver();
    inTab.set(null);
    set(null);
  },
};
