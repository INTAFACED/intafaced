/**
 * One house, three products: the desk (`ui/desk`), the rest of the desktop (`ui/app`) and the phone (`ui/phone-a`, `ui/phone-b`).
 * This is how one of them opens a room of another. Nobody draws a room of another product.
 */
import type { ReplayPart } from '../plug/replay.ts';
import type { MarketId, Plug } from '../plug.ts';

/** Every room there is. The address, the bar and ⌘K all read this one list, so that a new room is never forgotten. */
export const PLACES = [
  'desk',
  'home',
  'markets',
  'coin',
  'money',
  'activity',
  'results',
  'journal',
  'alerts',
  'agents',
  'developers',
  'account',
  'help',
  'door',
  'replay',
] as const;
/** `deal` is one trade: an address, and no room somebody walks to. */
export type Room = (typeof PLACES)[number] | 'deal';

export interface Visit {
  room: Room;
  market?: MarketId;
  /** A part of that room: "withdraw" in Money, "security" in the account. */
  part?: string;
}

export interface ProductProps {
  plug: Plug;
  /** Where the person wants to be. Absent when the product stands alone, as after `pnpm out desk`. */
  at?: Visit;
  /** Goes to another room, of this product or another: a step that the browser's back undoes. `at` then changes. */
  leave?(to: Visit): void;
  /** The person moved within this room, like the next market on the desk: the address follows, and back still leaves the room. */
  here?(at: Visit): void;
  /** Signs this person out, in the way of whoever opened the product. Absent where nobody signs in, and then nothing offers it. */
  out?(): void;
  /** The person is about to go there: it may load already. */
  ahead?(room: Room): void;
  /** The address of a place, where the house has addresses. The product then keeps its own steps in the browser's history under them. */
  href?(at: Visit): string;
  /** The house has this place in another product, and `leave` goes there. */
  elsewhere?(at: Visit): boolean;
  /** Somebody stands at the door, which lies over this page: until they are through, it takes no press, no key and no step of the browser's history. */
  under?: boolean;
  /** Leads to where somebody signs in, in the way of whoever opened the product. Absent where nobody signs in. */
  enter?(): void;
  /** The recorded hours anybody may see. They come beside the plug: the desk of an account somebody only looks at has nothing of the person's own. */
  recorded?: ReplayPart | undefined;
  /** Increments on sign-out or account switch so hidden sibling rooms in <Activity> unmount synchronously while an active sign-out finishes. */
  scope?: number;
}
