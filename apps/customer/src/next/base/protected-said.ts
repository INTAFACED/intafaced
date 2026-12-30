/** What is said of protected money in one line, by every screen and every refusal: only about an amount that is in there, and which date ends what. */
import type { Dec } from '../plug.ts';
import type { Account } from '../plug/protected.ts';
import { cmp } from './dec.ts';

/** `sum`: how that screen writes dollars. Without friends somebody who loses the key loses the money, and that is no protection. */
export const protectedWords = (
  { inside, guardians, whole }: Pick<Account, 'inside' | 'guardians' | 'whole'>,
  sum: (of: Dec) => string,
): string => {
  if (inside === null) return 'What is protected can’t be read right now';
  if (cmp(inside, '0.01') < 0) return 'Nothing is protected yet';
  const much = whole ? sum(inside) : `At least ${sum(inside)}`;
  return guardians.length > 0 ? `${much} is protected` : `${much} is in it, and no friend can bring you back`;
};

/** Said where the account is made, and at the account for as long as it is so. */
export const UNWARNED = 'Our warnings about it aren’t on yet. They come on with the next thing your main key signs here, so do one soon.';

/** Why nothing should be sent into it now: whoever gets the account gets that too. Null: nothing speaks against it. */
export function closedWords({
  next,
  heir,
  restsUntil,
  waiting,
  everyday,
}: Pick<Account, 'next' | 'heir' | 'restsUntil' | 'waiting' | 'everyday'>): string | null {
  if (next) return 'Somebody is to take this account over. Send nothing in before that is over.';
  if (heir?.opens != null) return 'Your heir has asked for this account. Show first that you are there, and send nothing in before that.';
  if (restsUntil !== null) return 'It isn’t settled yet whose account this is, so nothing leaves it. Send nothing in before that is over.';
  const goes = waiting.some(
    ({ deed }) =>
      deed.what === 'leave' ||
      deed.what === 'main key' ||
      deed.what === 'unknown' ||
      (deed.what === 'pay' && deed.to.address.toLowerCase() !== everyday?.toLowerCase()),
  );
  return goes
    ? 'Something waits here that can take the money out again. Finish it or stop it first, and send nothing in before that.'
    : null;
}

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
