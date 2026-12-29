/** What the two halves of the desk's frame share: the first picture (`first.ts`, in the head script) and the rest (`index.ts`). */
import type { Rect } from '../ui/desk/boxes/layout';

/** A person's number, null for a visitor, undefined as long as nobody can say who this is. */
export type Who = string | null | undefined;
export interface Told {
  tell?: (userId: string | null) => void;
}
export interface Unpacked {
  readonly note: string;
  readonly image: HTMLImageElement;
  readonly here: Promise<void>;
}
export interface Frame {
  /** Whose desk stands: at first whoever is likely, and once the server has `said` it, whoever it is. */
  who: Who;
  said: boolean;
  /** The real desk is here. */
  over: boolean;
  /** Their last picture stands over all of it. */
  shown: boolean;
  /** They pressed something while it stood there: they want the real desk, the moment that is on the page. */
  touched: boolean;
  /** The finger or button that is down. */
  finger?: number;
  /** Draws the first picture, once. */
  begin(): void;
  /**
   * The server has said who this is, null for a visitor. The head script asks it (`shared/early-question.ts`), but where all files are in the cache the app
   * is often quicker and asks by itself. So the app says it too, each time somebody signs in or out (`features/session/page-session.ts`).
   */
  tell(userId: string | null): void;
  /** It had the boxes. */
  stands: boolean;
  /** The keys that open the search, as they are printed on this keyboard: the first on its cap, and both in a line. */
  readonly search: readonly [cap: string, both: string];
  readonly shade: ShadowRoot;
  readonly links: readonly HTMLLinkElement[];
  /** The desk's sheets and letters are here. */
  readonly come: Promise<unknown>;
  /** Finds the real desk, Home or phone. */
  readonly real: string;
  /** The note beside the last picture of this page, if this person has one (`live/last-picture.ts`). */
  note(who: Who): string | null;
  /** What this person kept here under that name, as it stands there. */
  own(who: Who, name: string): string | null;
  /** The desk the film leads to, for whoever sits there. */
  film(): string | null;
  /** The file with the other half. With another one the boxes may stand elsewhere. */
  readonly rest: string | undefined;
  /** The size of the window and of the page in it. */
  size(): string;
  /** Two visits with the same one have their boxes in the same places. */
  sign(who: Who): string;
  /** An empty desk in place of the one that stood. */
  room(): { summit: HTMLElement; main: HTMLElement; measure(): Frame['area'] };
  /** Goes on with it when that holds nothing up: at once where the app's files are still a while away, and otherwise only when the page rests. */
  spare(go: () => void): void;
  /** How much room its boxes have. */
  area: { w: number; h: number };
  /** The size it had when that was measured. */
  drawn: string;
  place(box: HTMLElement, at: Rect): void;
  /** Fetches the picture that this note names and unpacks it, beside the page's own work and once for each note. */
  unpack(note: string): Unpacked;
  /** Hears who this is, and whether that is who was likely. */
  told?: (same: boolean) => void;
  /** Hears that the server has said who this is (`last.ts`). */
  known?: () => void;
  /** The real desk is whole, or something else stands there. True when their last picture goes on lying there for a moment and leaves by itself. */
  stays?: (desk?: Element | null) => boolean;
  /** Takes their last picture out of sight at once, for whatever reason (`last.ts`). `moved`: it is still theirs, and what they pressed on it to open still opens. */
  away?: (moved?: true) => void;
  /** Hears of every key before anything else on the page. */
  key?: (e: KeyboardEvent) => void;
  /** Speculatively preloads a lazy phone room's chunks as soon as early tap intent is captured. */
  preloadRoom?: (room: string) => void;
}
export interface EarlyIntent {
  readonly room: 'home' | 'markets' | 'money' | 'activity' | 'search';
  readonly at: number;
}
declare global {
  interface Window {
    __ifcFrame?: Frame;
    __ifcIntent?: EarlyIntent;
  }
}
