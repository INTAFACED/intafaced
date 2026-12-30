/** What this browser sent, for whoever counts or shows it. It reads nothing but its own book, so the money rooms can go by it too. */
import * as account from '../../account';
import { paidElsewhere } from '../../money/copied';
import { owner } from '../../services';
import { derive, perKey, type Store } from '../../store';
import { bookOf, ofAccount, open, WALLET_MS, type Book, type Entry } from './book';

export const books = perKey((address): Book => bookOf(address));
/** A browser that keeps nothing has no book. Nothing can be sent there, and what the person has is still told. */
const kept = (address: string): Book | null => {
  try {
    return books(address);
  } catch {
    return null;
  }
};
/** A page that comes back from the browser's memory wasn't told what another tab wrote meanwhile, so nothing is held longer than this. */
const HELD_MS = 2_000;
/**
 * What a page shows of the book. Every figure of the money rests on it and asks for it at each new price, and each time the browser's whole store was gone
 * through. While somebody watches, the book itself says when it changes, also when another tab wrote in it. Whoever sends something reads the store itself.
 */
const written = perKey((address): Store<readonly Entry[] | null> => {
  let watching = 0;
  let seen: { readonly is: readonly Entry[] | null; readonly at: number } | null = null;
  const now = () => kept(address)?.read() ?? null;
  return {
    read() {
      if (watching === 0) return now();
      const at = performance.now();
      if (!seen || Math.abs(at - seen.at) > HELD_MS) seen = { is: now(), at };
      return seen.is;
    },
    watch(onChange) {
      seen = null;
      const off = kept(address)?.watch(() => {
        seen = null;
        onChange();
      });
      if (!off) return () => undefined;
      watching += 1;
      let gone = false;
      return () => {
        if (!gone) watching -= 1;
        gone = true;
        off();
      };
    },
  };
});
/** Whether a deposit from this browser has no answer yet: the wallet may have sent it, or still will. */
export const depositUnanswered = (address: string): boolean =>
  (kept(address.toLowerCase())?.read() ?? []).some(
    (one) => one.kind === 'deposit' && open(one) && Date.now() - (one.sentAt ?? one.at) < WALLET_MS,
  );
/** All that this browser sent for the wallet, which is the same one whatever account stands behind it. */
export const mine = derive((get): readonly Entry[] | null => {
  const { address } = get(owner);
  return address === null ? [] : get(written(address));
});
/**
 * The moves of the account that stands there now. A deposit goes to the one that stood there when it arrived, which can be another than the one it was
 * sent for: then nothing of it is on its way here, and the wallet's own list tells where it went.
 */
export const its = derive((get): readonly Entry[] | null => {
  const [{ address }, all, elsewhere] = [get(owner), get(mine), paidElsewhere(get)];
  const stands = address === null ? null : get(account.standing(address));
  const here = (one: Entry) =>
    ofAccount(one, stands) && !(one.kind === 'deposit' && one.tx !== null && elsewhere?.has(one.tx.toLowerCase()) === true);
  return all?.every(here) ? all : (all?.filter(here) ?? null);
});
