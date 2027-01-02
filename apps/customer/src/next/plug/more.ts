/** The rooms that came later (`/my/card`), as Search, Home and "Everything you can do" name them. None of it is in anybody's first download. */
import type { Live } from '../plug.ts';

export interface MoreRoom {
  /** Its address: `card` is `/my/card`. */
  readonly name: string;
  readonly title: string;
  /** What people call it. Typed whole, any of these is this room. */
  readonly called: readonly string[];
  /** Other words that lead to it in Search. */
  readonly also: string;
  /** What it does for a person, in one short sentence. */
  readonly tells: string;
  /** Its sign, one of those in `ui/columns/kit.tsx`. */
  readonly sign: string;
  /** Under which words it stands in "Everything you can do". */
  readonly under: 'trade' | 'pay' | 'keep';
  /** It runs, and there is nothing in it for this person yet: no list offers it, and its own address still opens it. */
  readonly closed?: true;
  /** What people look for by a name of its own and do on a part of it. Search offers each wherever it offers the room. */
  readonly parts?: readonly Held[];
}
/** One thing inside a room, by the name they would look for. */
export interface Held {
  readonly id: string;
  readonly title: string;
  readonly called: readonly string[];
  readonly tells: string;
  /** Where it stands, after `/my/`: "passes/<its number>". */
  readonly part: string;
}
export interface More {
  /** Those that run now, as the front door says it. Whoever watches it fetches the list, and no room. */
  readonly rooms: Live<readonly MoreRoom[]>;
  /** Where something goes on for this person, and what: "$42.10 left today." Loading only until it is known where, so that no row comes in between later. */
  readonly goes: Live<readonly { readonly room: MoreRoom; readonly now: string }[]>;
  /** What Search finds of theirs in those rooms. Whoever watches it fetches the rooms that hold something. */
  readonly holds: Live<readonly Held[]>;
  /** The engine of a room, fetched for whoever opens it. What it is, only that room knows. */
  part(name: string): Promise<unknown>;
}
