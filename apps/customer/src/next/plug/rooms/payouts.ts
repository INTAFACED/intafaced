/** A firm pays a whole list of people out of its owner's own wallet. The service says every sum and every state here, and a screen works out neither. */
import type { DeskRoom, RoomDesk, RoomPayout as Served, RoomSummary } from '@intafaced/payout-desk-contract/room';
import type { Live, Refused } from '../../plug.ts';

export type { DeskRoom, RoomDesk, RoomSummary };
/** What is wrong with a list, or has to be read before somebody approves it. `line`: the person it is about. Null: all of them. */
export interface Problem {
  readonly line: number | null;
  readonly level: 'error' | 'warning';
  readonly says: string;
  /** Somebody on it was paid for the same thing before, so whoever approves says what this is for. */
  readonly paidBefore: boolean;
  /** The amount was read, and has parts of a cent: "58.068" can't be a thousand times as much any more. */
  readonly isTooFine?: boolean;
}
export interface RoomPayout extends Omit<Served, 'problems' | 'newer'> {
  readonly problems: readonly Problem[];
}
export interface Invitation {
  readonly firm: string;
  /** The @name that asks. */
  readonly by: string;
  readonly joined: boolean;
}
/** A list as somebody wrote it. `heading`: the row that names its columns, where the app put it there and not they. */
export interface ListText {
  readonly csv: string;
  readonly heading?: string;
}
/** It is done, and this is what there is now. Or it isn't, and why. */
export type Payouts<T> = { readonly is: T } | Refused;

interface Told {
  read(): string | null;
  watch(tell: () => void): () => void;
}
export interface PayoutsPart {
  /** Who is signed in. Null: a visitor. */
  readonly owner: Told;
  /** By address: the wallet that is open here, which signs, and the one we made, which a desk pays from. Null: none, or nobody has said. Only the desk's own (`RoomDesk.wallet`) pays. */
  readonly wallets?: { readonly open: Told; readonly made?: Told | undefined };
  /** Their desk, the firms they approve for, and the payouts of both. */
  readonly now: Live<DeskRoom>;
  /** One line while a payout waits for them. Null: none does. */
  readonly waits: Live<string | null>;
  /** One desk for each account. `approver`: an @name, or null. Whether anybody is called that is never said. */
  open(name: string, approver: string | null): Promise<Payouts<RoomDesk>>;
  /** Another second person, while the one before hasn't joined. */
  approver(name: string | null): Promise<Payouts<RoomDesk>>;
  /** What the second person's link opens. For everybody else it leads nowhere. */
  invitation(code: string): Promise<Payouts<Invitation>>;
  join(code: string): Promise<Payouts<Invitation>>;
  /** Null: there is none, or none of theirs. Throws while nobody can say. */
  look(id: string): Promise<RoomPayout | null>;
  /** `id`: one for each list somebody wrote, so that a second press makes no second payout. */
  make(id: string, title: string, list: ListText): Promise<Payouts<RoomPayout>>;
  change(of: RoomPayout, list: ListText): Promise<Payouts<RoomPayout>>;
  /** Their yes, for the list as it stood in front of them: what the wallet signs is checked against it. `payAgainFor`: what it is for, where somebody on it was paid before. */
  approve(seen: RoomPayout, payAgainFor?: string): Promise<Payouts<RoomPayout>>;
  /** It goes out no more, as long as it hasn't yet. Where they had signed it, their wallet also gives its dollars free. */
  takeBack(id: string): Promise<Payouts<RoomPayout>>;
  /** The dollars of a cancelled one that are still kept (`held`), now and not only when what was signed ends. */
  release(of: RoomPayout): Promise<Payouts<RoomPayout>>;
  /** The same list once more, which nobody has approved. */
  goOn(id: string): Promise<Payouts<RoomPayout>>;
}
