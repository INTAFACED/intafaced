/**
 * What the desk opens as soon as it stands: a layout or a scan that somebody copied elsewhere in the app. It names only its id, and whoever opens it looks
 * that up among the things of the person who is signed in, so it can never open somebody else's.
 */
export type Wanted = { readonly is: 'desk' | 'scan'; readonly id: string };
/** Nobody waits longer for a desk. What is asked for before that would come up under an order somebody has begun since. */
const GOOD_MS = 30_000;
let waits: (Wanted & { readonly until: number }) | null = null;

export function want(one: Wanted): void {
  waits = { ...one, until: Date.now() + GOOD_MS };
}
/** Takes it, once. Null: nothing of this kind waits. */
export function wanted(is: Wanted['is']): string | null {
  if (waits?.is !== is) return null;
  const { id, until } = waits;
  waits = null;
  return Date.now() < until ? id : null;
}
