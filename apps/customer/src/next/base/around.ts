/**
 * The way around: a small window over the desk that shows a new person what is here, and then becomes their desk (`ui/around/`). Here stands only who gets
 * it by itself and whether it is open; what it shows comes as a file of its own.
 */

/** Whoever has seen its first picture has this in their browser, however they left it. */
export const SEEN = 'intafaced.next.around';
/** The page they are on, in this tab: a reload goes on there. */
const HERE = 'intafaced.next.around.at';

declare global {
  interface Window {
    /** What the head script said (`app/boot.ts`), before anything of this visit was kept. */
    __ifcAround?: boolean;
  }
}

/**
 * Somebody who comes for the first time, by a plain address: the front page, Home or the desk itself. Whatever else stands in an address, such as a market or a
 * trade, is where somebody wanted to go. `kept`: the names of everything this browser keeps for us. The head script runs this very function before any file of
 * the app is here, so it stands on its own and reads nothing but what it is given.
 */
export function comesNew(at: { pathname: string; search: string; hash: string }, kept: readonly string[]): boolean {
  const path = at.pathname.replace(/(.)\/+$/, '$1');
  if (!['/', '/home', '/trade/futures'].includes(path) || at.hash.length > 1) return false;
  const said = new URLSearchParams(at.search),
    film = said.get('from') === 'film';
  for (const [name, value] of said) {
    // Where a link was found says nothing about where it leads.
    if (name === 'try' || name.startsWith('utm_')) continue;
    if (!film) return false;
    // At the film's end most press "Open desk" or scroll on. Whoever pressed one certain thing there gets that.
    if (name === 'place' && !['charts', 'trading', 'focus'].includes(value)) return false;
  }
  // The film keeps a few things of its own under our name. They are no visit.
  return !kept.some((name) => name.startsWith('intafaced') && !name.startsWith('intafaced.next.film.'));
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
  asked: { opens: boolean; again: boolean } | null = null;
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
  begins: (): number => begun,
  /** Whether it opens by itself: for whoever is new here, or was in the middle of it when the page loaded again. The first answer holds. */
  asks(at: { pathname: string; search: string; hash: string }): boolean {
    if (asked) return asked.opens;
    const was = inTab.read(),
      isNew = window.__ifcAround ?? comesNew(at, names());
    begun = was ?? 0;
    asked = { opens: isNew || (was !== null && /^\/(?:home|trade\/futures)?$/.test(at.pathname)), again: was !== null };
    return asked.opens;
  },
  /** Whoever is signed in has been here before, in another browser. */
  begin(signedIn: boolean): boolean {
    if (!asked?.opens || (signedIn && !asked.again)) return false;
    set('open');
    return true;
  },
  /** They asked for it. */
  show(): void {
    begun = 0;
    set('open');
  },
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
  over(): void {
    inTab.set(null);
    set(null);
  },
};
