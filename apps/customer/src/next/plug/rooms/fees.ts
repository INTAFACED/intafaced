/** What everything costs, on one page. Almost all of it stands in the plug already; this is the rest. */
import type { Dec, Live } from '../../plug.ts';
import type { Group } from './group.ts';

export interface FeesPart {
  /** The part of INTAFACED's fee that a group's leader gets where nothing else was agreed, as a share of one. Some leaders have another one. Null: it isn't set, so no group can begin. */
  readonly leadersPart: Live<Dec | null>;
  /** The group this person trades in, with what a trade costs there. Null: none. */
  readonly mine: Live<Group | null>;
}
