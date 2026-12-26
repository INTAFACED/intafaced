/**
 * The mailed code that somebody is waiting for, kept for this tab until it runs out. On a phone they leave for their mail, and the browser often
 * loads the page anew when they come back: without this they would have to ask for another code. It opens nothing without that code.
 */
import { z } from 'zod';

const KEY = 'intafaced.door.code';
const waiting = z.object({
  flowId: z.string().guid(),
  name: z.string().min(1).max(320),
  againAt: z.number(),
  until: z.number(),
  /** It was asked for to make an account, not to sign in. */ fresh: z.boolean().optional(),
});
export type Waiting = z.infer<typeof waiting>;

export function keep(one: Waiting | null): void {
  try {
    if (one) sessionStorage.setItem(KEY, JSON.stringify(one));
    else sessionStorage.removeItem(KEY);
  } catch {}
}
export function keptCode(): Waiting | null {
  try {
    const read = waiting.safeParse(JSON.parse(sessionStorage.getItem(KEY) ?? 'null'));
    return read.success && read.data.until > Date.now() ? read.data : null;
  } catch {
    return null;
  }
}
