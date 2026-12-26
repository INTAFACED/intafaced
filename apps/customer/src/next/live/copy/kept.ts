/**
 * The account somebody read before they had one here, kept for this tab for a quarter of an hour. On a phone they leave for their mail, and the browser
 * often loads the page anew when they come back: without this they would have to paste it again.
 */
import { z } from 'zod';
import type { Asked } from '../../plug/copy';

const KEY = 'intafaced.copy.visitor';
/** As long as our service keeps the reading itself. */
export const KEPT_MS = 15 * 60_000;
const keptIs = z.object({
  visitor: z.string().guid(),
  from: z.union([z.strictObject({ address: z.string().max(200) }), z.strictObject({ book: z.string().max(40) })]),
  /** They pressed for the copy, and the account they sign in to may be one that has traded: it is asked there. */
  wants: z.boolean(),
  /** Somebody signed in only looks at it. It is never carried into their account. */
  looks: z.object({ back: z.string().max(400) }).optional(),
  until: z.number(),
});
export type Kept = z.infer<typeof keptIs>;
export function keep(one: Kept | null): void {
  try {
    if (one) sessionStorage.setItem(KEY, JSON.stringify(one));
    else sessionStorage.removeItem(KEY);
  } catch {}
}
export function keptOne(): Kept | null {
  try {
    const read = keptIs.safeParse(JSON.parse(sessionStorage.getItem(KEY) ?? 'null'));
    return read.success && read.data.until > Date.now() ? read.data : null;
  } catch {
    return null;
  }
}

const ASKED = 'intafaced.copy.asked';
/** `of`: the moment of the reading, so that nothing here says whose account it is. */
const askedIs = z.object({
  of: z.number(),
  market: z.string().max(80).nullable(),
  move: z.number().min(-100).max(1_000).nullable(),
  all: z.boolean(),
});
/** What they ask about the account they look at. It outlasts a page that is loaded anew, and never answers for another reading. */
export function keepAsked(of: number, { market, move, all }: Asked): void {
  try {
    sessionStorage.setItem(ASKED, JSON.stringify({ of, market, move, all }));
  } catch {}
}
export function askedOf(of: number): Asked | null {
  try {
    const read = askedIs.safeParse(JSON.parse(sessionStorage.getItem(ASKED) ?? 'null'));
    if (!read.success || read.data.of !== of) return null;
    const { market, move, all } = read.data;
    return { market, move, all };
  } catch {
    return null;
  }
}
