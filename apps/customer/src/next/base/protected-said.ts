/** What is said of protected money in one line, by every screen and every refusal: only about an amount that is in there, and which date ends what. */
import type { Dec } from '../plug.ts';
import type { Account } from '../plug/protected.ts';
import { cmp } from './dec.ts';

/** `sum`: how that screen writes dollars. */
export const protectedWords = (inside: Dec | null, sum: (of: Dec) => string): string =>
  inside === null
    ? 'What is protected can’t be read right now'
    : cmp(inside, '0.01') < 0
      ? 'Nothing is protected yet'
      : `${sum(inside)} is protected`;

/**
 * While nothing leaves. Two times end two things, and they can lie weeks apart: from the first the new key can take the account over, and on the second
 * a claim that nobody finished lapses. After a stop there is one, and no claim. Null: money can leave.
 */
export function restsWords(
  { now, next, restsUntil }: Pick<Account, 'now' | 'next' | 'restsUntil'>,
  at: (ms: number) => string,
): string | null {
  if (restsUntil === null) return null;
  if (next?.by !== 'guardians') return `The claim was stopped. Nothing leaves until ${at(restsUntil)}.`;
  const lapses = `a claim that nobody finishes lapses on ${at(next.until)}`;
  return now < next.from
    ? `Nothing leaves now. The new key can take the account over from ${at(next.from)}. If it doesn’t, ${lapses}.`
    : `Nothing leaves until the new key takes the account over. It can now. If it doesn’t, ${lapses}.`;
}
