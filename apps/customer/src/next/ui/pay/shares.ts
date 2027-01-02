/** Who pays how much of a bill, to the cent. All shares together are always the bill, or `left` says by how much they aren't. */
import { noBetter } from '../../base/cents.ts';
import { add, cmp, div, isDec, isZero, mul, places, sub } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';

export interface Shares {
  /** Null: the one who asks isn't in it. */
  readonly mine: Dec | null;
  readonly each: ReadonlyMap<string, Dec>;
  /** What nobody pays yet. Below zero: they pay more than the bill. */
  readonly left: Dec;
}
const CENT = '0.01';
/** Money between people has no part of a cent. */
export const inWholeCents = (x: Dec): boolean => isDec(x) && places(x) <= 2;
/**
 * The bill in equal shares. Where a share was typed (`own`) it stands, and the others share the rest. What doesn't divide is a few cents: whoever
 * asks takes them, and where they aren't in it, the first few pay a cent more.
 */
export function sharesOf(total: Dec, who: readonly string[], me: boolean, own: ReadonlyMap<string, Dec> = new Map()): Shares {
  const free = who.filter((id) => !own.has(id)),
    typed = who.reduce<Dec>((n, id) => add(n, own.get(id) ?? '0'), '0'),
    rest = sub(total, typed),
    heads = free.length + (me ? 1 : 0);
  const each = new Map(who.map((id) => [id, own.get(id) ?? '0'] as const));
  // Where the typed shares come to the bill or to more, there is nothing left to share.
  if (!heads || cmp(rest, '0') <= 0) return { mine: me ? '0' : null, each, left: rest };
  const one = noBetter(div(rest, String(heads), 'floor'));
  let over = sub(rest, mul(one, String(heads), 'half-up'));
  for (const id of free) {
    const more = !me && !isZero(over);
    each.set(id, more ? add(one, CENT) : one);
    if (more) over = sub(over, CENT);
  }
  return { mine: me ? add(one, over) : null, each, left: '0' };
}
/** The one amount that all of them pay, or null where it differs. */
export function sameFor(of: Shares): Dec | null {
  const [first, ...others] = [...of.each.values()];
  return first !== undefined && others.every((x) => cmp(x, first) === 0) ? first : null;
}
