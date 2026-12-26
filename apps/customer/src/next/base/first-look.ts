import type { Book, CopyPart } from '../plug/copy.ts';
import { cmp } from './dec.ts';
import { hrefOf, visitAt } from '../places.ts';

// A request can come from Home itself or from another room before Home mounts.
// It carries no account data and lasts only until the requested screen opens.
const requests = new WeakMap<CopyPart, true | (() => void)>();

export function firstLook(copy: CopyPart, home: () => void): void {
  const open = requests.get(copy);
  if (typeof open === 'function') open();
  else requests.set(copy, true);
  home();
}

export function onFirstLook(copy: CopyPart, open: () => void): () => void {
  if (requests.get(copy) === true) open();
  requests.set(copy, open);
  return () => {
    if (requests.get(copy) === open) requests.delete(copy);
  };
}

/** Which of the lent accounts is offered: one with a trade that has no stop says the most, and the largest of those. */
export const offeredOf = (books: readonly Book[] | null | undefined): Book | undefined =>
  books?.filter((b) => b.noStop > 0).reduce<Book | undefined>((most, b) => (most && cmp(most.worth, b.worth) >= 0 ? most : b), undefined) ??
  books?.[0];
/** The page they are on now, for the way back. Their account settings are only a menu they passed through: from there it is Home. */
export const pageNow = (): string =>
  visitAt(location).room === 'account' ? hrefOf({ room: 'home' }) : location.pathname + location.search + location.hash;
