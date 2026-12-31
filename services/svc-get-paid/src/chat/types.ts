/**
 * Where somebody stands in a group, as the chat itself says. `admin`: the doorman never touches them. `bare`: there, without what opens the rooms.
 * `unmade`: what opens the rooms is gone, so it says nothing about anybody.
 */
export type Where = 'in' | 'admin' | 'bare' | 'unmade' | 'out' | 'banned';
export interface Place {
  readonly id: string;
  /** Discord: the role that opens the rooms for members. */
  readonly role: string | null;
}
/** What a chat told the doorman. */
export type Heard =
  /** Somebody opened the doorman with a code, by themselves or in a group. */
  | { is: 'code'; at: number; code: string; account: string; name: string; place: { id: string; title: string } | null }
  /** Somebody asks to come in. */
  | { is: 'asks'; at: number; account: string; name: string; place: string }
  /** Somebody's place in a group has changed, whoever did it. */
  | { is: 'moved'; at: number; account: string; place: string }
  /** Our own rights in a group have changed. `by`: who did it. */
  | { is: 'ours'; at: number; by: string; place: { id: string; title: string } }
  | { is: 'other'; at: number };

/** Somebody who said yes to us in a chat and came back to a page of ours. */
export interface Arrival {
  readonly account: string;
  readonly name: string;
  /** The group they let us into with the same yes. */
  readonly place: { readonly id: string; readonly title: string } | null;
  /**
   * Brings them there. The rooms for members stay shut until the doorman opens them. `there`: they were already. `full`: they are in as many as the chat
   * lets anybody be.
   */
  enter(place: Place): Promise<'came' | 'there' | 'banned' | 'full'>;
}

export interface ChatAdapter {
  /** Where a person opens the chat with a code of theirs. */
  door(code: string): Promise<string>;
  /** Where a leader lets the doorman into a group of theirs. */
  bringDoor(code: string): Promise<string>;
  /** `seen`: when they were last in. Whoever came there only after it had left meanwhile, and is `out`. */
  look(place: Place, account: string, seen: Date | null): Promise<Where>;
  letIn(place: Place, account: string): Promise<void>;
  takeOut(place: Place, account: string): Promise<void>;
  /** The link by which somebody asks to come in. It opens nothing by itself. */
  link(place: Place): Promise<string>;
  /** Whoever came back with this code of the chat's own. It works once. Without it, a chat sends nobody back. */
  comes?(code: string, leader: boolean): Promise<Arrival>;
  /** Makes what opens the rooms for members if it isn't there, and says which it is. */
  prepare?(place: Place): Promise<string>;
  /** What stops the doorman there, in words for the leader. Null: nothing. */
  check(place: Place): Promise<string | null>;
  tell(account: string, words: string): Promise<void>;
  /** What it heard after `after`. Waits up to `seconds` for something. */
  hear(after: number | null, seconds: number, signal: AbortSignal): Promise<readonly Heard[]>;
}

/** The chat asks us to wait. */
export class Busy extends Error {
  constructor(readonly ms: number) {
    super('the chat asks us to wait');
  }
}
/** The chat says no to this one thing. */
export class ChatNo extends Error {}
