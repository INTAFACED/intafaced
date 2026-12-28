/**
 * The way around on a phone (`ui/phone-around/`): who gets it, and what it and the app tell each other. It is a file of its own that plays before the app is
 * here, so the two only speak through events on the window. Who is new is the same question as on a computer, and seen on either it isn't shown again.
 */
import { comesNew } from '../../app/comes-new.ts';

const HOST = 'phone-around',
  /** The page they are on, in this tab, as on a computer (`around.ts`). */ HERE = 'intafaced.next.around.at';
/** `ready`: the last picture rests, so the app may be busy. `leaves`: their Markets are wanted now, `unusual` with that order chosen. `over`: it is gone. */
export type Tells =
  | { readonly is: 'page'; readonly page: number }
  | { readonly is: 'ready' }
  | { readonly is: 'leaves'; readonly unusual: boolean }
  | { readonly is: 'over' };
/** One market of this moment, written out as the app's own lists write it, and its way as heights from 0 to 16. */
export interface Shown {
  readonly id: string;
  readonly name: string;
  /** Under its name: its short name, and what the list is ordered by. */
  readonly sub: readonly [string, string];
  readonly price: string;
  readonly move: string;
  readonly up: boolean;
  /** A US share counts from New York's close, and says so beside its move (`day.ts`). */
  readonly ny: boolean;
  readonly way: readonly number[] | null;
  /** Its own picture, or null, and the letters that stand in for it. */
  readonly face: readonly [string | null, string];
}
/** The markets of this moment, for the last picture: nothing in it is made up, so without them there is no such picture. */
export interface Today {
  readonly rose: number;
  readonly fell: number;
  readonly under: readonly string[];
  readonly tiles: readonly Shown[];
  readonly busy: readonly Shown[];
  readonly odd: readonly Shown[];
  /** The one it is about, and what is true of it now. */
  readonly star: string;
  readonly says: string;
}
export interface Told {
  readonly four: readonly Shown[];
  readonly today: Today | null;
}
/** The picture of what moves unusually. */
const LAST = 3;
/** A guide that isn't here by then doesn't come any more. */
const COMES_MS = 4_000;

/** The page loaded again while they were in it. Its own address by then is that of Markets. */
const middle = (path: string): boolean => {
  try {
    return /^\/(?:home|trade(?:\/futures)?)?\/?$/.test(path) && sessionStorage.getItem(HERE) !== null;
  } catch {
    return false;
  }
};
const names = (): string[] => {
  try {
    return Object.keys(localStorage);
  } catch {
    return ['intafaced'];
  }
};
let asked: boolean | null = null,
  /** Their link asks for it. */ wanted = false,
  /** It lies over the app, and the app rests under it. */ lies = false,
  /** It can still be seen, also once its last picture rests and the app no longer does. */ stands = false,
  /** Its last picture was seen: Markets stand in that order. */ unusual = false;
const all = new Set<() => void>(),
  tell = (): void => {
    for (const one of all) one();
  };
const hear = (e: Event): void => {
  const said = (e as CustomEvent<Tells>).detail;
  if (said.is === 'page') {
    // Read behind the picture, so that the list stands there when they come.
    if (said.page === LAST) unusual = true;
  } else if (said.is === 'leaves') {
    if (said.unusual) unusual = true;
    lies = stands = false;
  } else {
    lies = false;
    if (said.is === 'over') stands = false;
  }
  if (said.is === 'over') removeEventListener(HOST, hear);
  tell();
};
export const phoneAround = {
  /** Asked before the app keeps anything here. The first answer holds. */
  asks(at: { pathname: string; search: string; hash: string }): boolean {
    // The film has its own way in on a phone, and what it says leads there.
    wanted = new URLSearchParams(at.search).has('around');
    return (asked ??= middle(at.pathname) || ((window.__ifcAround ?? comesNew(at, names())) && !/[?&]from=film(&|$)/.test(at.search)));
  },
  /** Whoever is signed in has been here before, in another browser, unless their link asks for it. True: Markets stand behind it. */
  begin(signedIn: boolean): boolean {
    if (!asked) return false;
    if (signedIn && !wanted && !middle(location.pathname)) {
      phoneAround.over();
      return false;
    }
    // They may have gone on, or be on their way out, before the app came.
    const host = document.getElementById(HOST),
      page = Number(host?.dataset['page'] ?? 0);
    lies = stands = host?.dataset['leaves'] === undefined;
    unusual = page === LAST;
    addEventListener(HOST, hear);
    setTimeout(() => {
      if (stands && !document.getElementById(HOST)) phoneAround.over();
    }, COMES_MS);
    return true;
  },
  /** Something lies over the app. */
  lies: (): boolean => lies,
  /** Its prices are those of this moment as long as somebody can read them. */
  stands: (): boolean => stands,
  unusual: (): boolean => unusual,
  watch(f: () => void): () => void {
    all.add(f);
    return () => {
      all.delete(f);
    };
  },
  prices(told: Told): void {
    dispatchEvent(new CustomEvent(`${HOST}:prices`, { detail: told }));
  },
  over(): void {
    document.getElementById(HOST)?.remove();
    const root = document.getElementById('root');
    if (root) {
      root.inert = false;
      root.style.visibility = '';
    }
    lies = stands = false;
    removeEventListener(HOST, hear);
    try {
      sessionStorage.removeItem(HERE);
    } catch {
      // It is gone from this page.
    }
    tell();
  },
};
