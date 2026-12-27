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
  /** Draws the first picture, once. */
  begin(): void;
  /** It had the boxes. */
  stands: boolean;
  /** The keys that open the search, as they are printed on this keyboard: the first on its cap, and both in a line. */
  readonly search: readonly [cap: string, both: string];
  readonly shade: ShadowRoot;
  readonly links: readonly HTMLLinkElement[];
  /** The desk's sheets and letters are here. */
  readonly come: Promise<unknown>;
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
  /** The real desk is whole. True when it goes on standing there for a moment and leaves by itself. */
  stays?: (desk: Element) => boolean;
}
declare global {
  interface Window {
    __ifcFrame?: Frame;
  }
}
