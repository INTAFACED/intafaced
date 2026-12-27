/** A trading group: what its leader's link says before somebody joins, and which one they are in. */
import type { Dec, Live, Refused } from '../plug.ts';

/** Shares of a trade's value: "0.00045" is $0.45 of every $1,000. The first three together are what a trade costs. */
export interface GroupCost {
  /** Where the order fills, for one that fills at once. */
  readonly exchange: Dec;
  readonly leader: Dec;
  /** What is left for INTAFACED. */
  readonly ours: Dec;
  /** What the wallet signs: no trade may ever cost more than this beside the exchange. */
  readonly most: Dec;
}
export interface Group {
  /** The part of the link that names it. */
  readonly code: string;
  readonly name: string;
  /** What the leader calls themselves; nobody checked it. Null: they gave no name. */
  readonly ledBy: string | null;
  /** Which terms these are. Joining is refused when they are others by then. */
  readonly version: number;
  readonly cost: GroupCost;
}
export interface GroupPart {
  /** What a leader's link leads to. Null: to no group. */
  invite(code: string): Live<Group | null>;
  /** Asks again for one that couldn't be read. */
  again(code: string): void;
  /** The group this person trades in. Null: none. */
  readonly mine: Live<Group | null>;
  /**
   * Joins on the terms that were read, never on others. The wallet signs the most a trade may ever pay beside the exchange, and nothing where it
   * already did. Pressed twice, it happens once.
   */
  join(group: Group): Promise<Refused | null>;
  /** Ends it, without a signature. From then on no order of theirs carries a part for that leader. */
  leave(group: Group): Promise<Refused | null>;
}
