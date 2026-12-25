/** Markets: what is chosen in the list and what is traded at the right are the same. Whichever of the two was touched last leads. */

export interface Together {
  /** A group was chosen, and the right side hasn't followed yet. */
  due: boolean;
  /** Nothing is being filled in at the right: the coin's own page stands there. */
  free: boolean;
  /** The one at the right, and the one that stood there before. */
  on: string | null;
  was: string | null;
  /** Whether it belongs to the group that is shown. */
  inside: boolean;
  /** The first of that group, as the list stands. */
  first: string | null;
}
/**
 * What follows now. `open`: the group's first market opens at the right. `all`: something else was opened there, by the search or in the picture, so
 * the list shows all of them again. `wait`: an order is being filled in, and stays until they leave it. Null: they are the same already.
 */
export function follows({ due, free, on, was, inside, first }: Together): { open: string } | 'all' | 'wait' | null {
  if (on === null || inside) return null;
  if (on !== was) return 'all';
  // One that only left "Yours", because its star was taken off, stays where it is.
  if (!due || first === null) return null;
  return free ? { open: first } : 'wait';
}
