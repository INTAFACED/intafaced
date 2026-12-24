/**
 * The account somebody read before they had one here, kept for this tab for a quarter of an hour. On a phone they leave for their mail, and the browser
 * often loads the page anew when they come back: without this they would have to paste it again.
 */
import { z } from 'zod';

const KEY = 'intafaced.copy.visitor';
/** As long as our service keeps the reading itself. */
export const KEPT_MS = 15 * 60_000;
const keptIs = z.object({
  visitor: z.string().guid(),
  from: z.union([z.strictObject({ address: z.string().max(200) }), z.strictObject({ book: z.string().max(40) })]),
  /** They pressed for the copy, and the account they sign in to may be one that has traded: it is asked there. */
  wants: z.boolean(),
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
