/** What this browser sent, for whoever counts or shows it. It reads nothing but its own book, so the money rooms can go by it too. */
import * as account from '../../account';
import { owner } from '../../services';
import { derive, perKey } from '../../store';
import { bookOf, ofAccount, type Book, type Entry } from './book';

export const books = perKey((address): Book => bookOf(address));
/** A browser that keeps nothing has no book. Nothing can be sent there, and what the person has is still told. */
const kept = (address: string): Book | null => {
  try {
    return books(address);
  } catch {
    return null;
  }
};
const written = perKey((address) => ({
  read: () => kept(address)?.read() ?? null,
  watch: (onChange: () => void) => kept(address)?.watch(onChange) ?? (() => undefined),
}));
/** All that this browser sent for the wallet, which is the same one whatever account stands behind it. */
export const mine = derive((get): readonly Entry[] | null => {
  const { address } = get(owner);
  return address === null ? [] : get(written(address));
});
/** The moves of the account that stands there now. */
export const its = derive((get): readonly Entry[] | null => {
  const [{ address }, all] = [get(owner), get(mine)];
  const stands = address === null ? null : get(account.standing(address));
  return all?.every((one) => ofAccount(one, stands)) ? all : (all?.filter((one) => ofAccount(one, stands)) ?? null);
});
