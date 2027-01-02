/** The exits of an order, and what each part of it comes to in cents. What a review says of them is in `exits.ts`. */
import type { Dec, Preview } from '../plug.ts';
import { centsOf, noBetter } from './cents.ts';

/**
 * What each part makes, in the cents it is written in, so that together they are the figure for all of them as `noBetter` writes it: every screen shows the
 * parts and the sum from here. Where one of them isn't known there is no sum either, and each keeps its own.
 */
export function partsInCents<T extends { readonly makes: Dec | null }>(parts: readonly T[]): readonly T[] {
  const made = parts.flatMap(({ makes }) => (makes === null ? [] : [makes]));
  if (!parts.length || made.length !== parts.length) return parts;
  const cents = centsOf(made, noBetter);
  return parts.map((one, i) => ({ ...one, makes: cents[i]! }));
}

/** The stop and the target a review speaks of: what stands once it is through, or what an order brings that still waits for its price. Null: neither. */
export const exitsOf = (v: Preview | null | undefined): { stop: Dec | null; target: Dec | null } | null =>
  v?.exits ?? (v?.effect === 'opens' ? v.ownAt : null) ?? null;
