/** A trading group: what its leader's link says before somebody joins, and which one they are in. */
import type { Dec, Live, Refused } from '../../plug.ts';

/** Shares of a trade's value: "0.00045" is $0.45 of every $1,000. The first three together are what a trade costs. */
export interface GroupCost {
  /** Where the order fills, for one that fills at once. */
  readonly exchange: Dec;
  readonly leader: Dec;
  /** What is left for INTAFACED. */
  readonly ours: Dec;
  /** What INTAFACED takes of the same trade where there is no group. */
  readonly alone: Dec;
  /** What the wallet signs: no order may ever cost more than this beside the exchange. Selling a coin can cost more than a trade. */
  readonly most: Dec;
}
export interface Group {
  /** The part of the link that names it. */
  readonly code: string;
  readonly name: string;
  /** What the leader calls themselves; nobody checked it. Null: they gave no name. */
  readonly ledBy: string | null;
  /** Their wallet, which nobody else can have: what a name can't prove, this does. */
  readonly leader: string;
  /** Which terms these are. Joining is refused when they are others by then. */
  readonly version: number;
  readonly cost: GroupCost;
}
export interface GroupPart {
  /** What a leader's link leads to. Null: to no group. */
  invite(code: string): Live<Group | null>;
  /** Asks again for one that couldn't be read. Null: for the group they are in. */
  again(code: string | null): void;
  /** Somebody stands at this link: it is kept for them, also through signing up and a day later, until they join. */
  opens(code: string): void;
  /** The link that is kept for them. */
  readonly invited: Live<string | null>;
  /** Neither in a group nor invited to one, so no list offers the room. */
  readonly none: Live<boolean>;
  /** One line for Home while an invitation waits. */
  readonly waits: Live<string | null>;
  /** The group this person trades in. Null: none. */
  readonly mine: Live<Group | null>;
  /**
   * Joins on the terms that were read, never on others, or says yes to newer ones of the group they are in. The wallet signs the most an order may ever pay beside the exchange, and nothing where it
   * already did. Pressed twice, it happens once.
   */
  join(group: Group): Promise<Refused | null>;
  /** Ends it, without a signature. From then on no order of theirs carries a part for that leader. */
  leave(group: Group): Promise<Refused | null>;
}
