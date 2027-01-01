/** Somebody can have several protected accounts: the one they made, and any they inherited. Which of them a page is about is always seen on it. */
import { useEffect, useState, type JSX } from 'react';
import { cmp } from '../../../base/dec.ts';
import type { SomeRead } from '../../../base/known.ts';
import type { Account, Request } from '../../../plug/protected.ts';
import { usePlug, useSomeRead } from '../../columns/kit.tsx';
import { useWhy } from '../../columns/state.tsx';
import type { Act } from '../../columns/trail.ts';
import { addressIn } from './ends.ts';
import { sum } from './rescue.tsx';
import { calledOf, same, short } from './said.ts';

/** Read, and nothing of worth is in it. */
export const isEmpty = ({ inside }: Account): boolean => inside !== null && cmp(inside, '0.01') < 0;
export const comesHere = (account: Account): boolean => account.key === 'next' && account.next?.by === 'main key';
/** Their friends named the new main key that this browser holds. */
export const friendsBring = (account: Account): boolean => account.key === 'next' && account.next?.by === 'guardians';
export const alarmed = (account: Account): boolean =>
  account.key !== 'next' && (!!account.next || account.waiting.length > 0 || !!account.heir?.opens);
export const requestFor = (all: readonly Request[] | null, account: Account | null): Request | null =>
  all?.find((one) => account !== null && same(one.account, account.address)) ?? null;

/** Why nobody can say yet whether they have a protected account. */
export function useUnread(): string | null {
  const part = usePlug().protected;
  return useWhy('Your protected money', part?.offer, part?.accounts);
}
export interface Picked {
  readonly all: SomeRead<Account>;
  /** As `useUnread` says it. */
  readonly unread: string | null;
  /** It was read, and they have none. */
  readonly none: boolean;
  /** Null: they have none, or the one that is asked for isn't known here, or not yet. */
  readonly account: Account | null;
  /** Null: one that isn't in the list. */
  pick(address: string | null): void;
}
/**
 * The one a link or a button names, else the first. One that is named and not found is never answered with another one. What somebody picked holds for
 * this page alone: the next one, also of the same kind, is about the account that it names. `bad`: also those that only their word says are theirs.
 */
export function usePicked({ do: what, id }: Act, bad = false): Picked {
  const part = usePlug().protected,
    unread = useUnread(),
    own = useSomeRead(part?.accounts),
    looked = useSomeRead(bad ? part?.looked : undefined),
    all = [...own, ...looked],
    page = `${what} ${id ?? ''}`,
    [picked, set] = useState<{ page: string; at: string | null } | null>(null),
    at = picked?.page === page ? picked.at : (addressIn(id) ?? undefined),
    // A warning on a phone opens this page and names no address, so the one that something was asked of stands first.
    begin = all.find(alarmed) ?? all[0],
    first = begin?.address;
  // Back on the same page later it is the one the page names again.
  useEffect(() => () => set(null), [page]);
  // The list sorts itself anew while the page is open. The one that stands there stays, whatever comes before it.
  useEffect(() => {
    if (at === undefined && first !== undefined) set({ page, at: first });
  }, [at, first, page]);
  return {
    all,
    unread,
    none: unread === null && !all.length,
    account: at === undefined ? (begin ?? null) : (all.find((one) => same(one.address, at)) ?? null),
    pick: (address) => set({ page, at: address }),
  };
}
export function Which({ all: some, account, pick }: Picked): JSX.Element | null {
  const all = [...some];
  if (all.length < (account ? 2 : 1)) return null;
  return (
    <div className="k-which" role="group" aria-label="Which account">
      {all.map((one) => {
        const on = one === account;
        return (
          <button key={one.address} type="button" aria-pressed={on} className={on ? 'on' : ''} onClick={() => pick(one.address)}>
            <b>{calledOf(one)}</b>
            <small>
              {alarmed(one) ? 'pending request' : comesHere(one) ? 'can come to this device' : sum(one.inside)}, {short(one.address)}
            </small>
          </button>
        );
      })}
    </div>
  );
}
