/**
 * What a feature's record holds. A record is a `<name>.feature.ts` beside its code. Agents read it with `pnpm feature "<name>"`, and the gate holds it.
 * The app never imports one, so nobody downloads it. How to write one: docs/agents/features.md.
 */
import type { StateName } from './feature-map';

export interface Feature {
  readonly name: string;
  /** What else people and agents call it. */
  readonly called?: readonly string[];
  /** What it does for a person, in one sentence. */
  readonly for: string;
  /** What no change may break. `for`, `never` and `note` have 80 words together. */
  readonly never: readonly string[];
  /** What the code can't say by itself: a trap, a limit on purpose. Never "not built": the command reads that from the code. */
  readonly note?: string;
  /** The shared states it reads and changes: its neighbours follow from them. */
  readonly reads?: readonly StateName[];
  readonly changes?: readonly StateName[];
  /** What the app's own lists hold of it. Every panel, desk, room and key of those lists stands in a record. */
  readonly panels?: readonly string[];
  readonly desks?: readonly string[];
  readonly rooms?: readonly string[];
  readonly keys?: readonly string[];
  /** The actions of the plug: `plug:protect`, `money:send`, `person:freeze` is the file, and its `do`. */
  readonly does?: readonly string[];
  /** The one place to open for each: a path or `path#name`, else exactly 'not on the desktop' or 'not on the phone'. */
  readonly on: { readonly desktop: string; readonly phone: string };
  /** Where to start reading: a path from the root of the repository, or `path#name` for something inside it. */
  readonly code: readonly string[];
  /** Function names from code's path#name entries that make a decision, as distinct from callers and screens. */
  readonly decides?: readonly string[];
  /** Exact names in the code that belong to it alone. The command looks up where they stand at that moment. */
  readonly marks?: readonly string[];
  /** The tests and walks that guard it. */
  readonly proof: readonly string[];
}
