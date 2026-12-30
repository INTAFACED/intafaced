/** Somebody can have several protected accounts: the one they made, and any they inherited. Which of them a page is about is always seen on it. */
import { useState, type JSX } from 'react';
import { cmp } from '../../../base/dec.ts';
import type { Account, Request } from '../../../plug/protected.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { addressIn } from './ends.ts';
import { sum } from './rescue.tsx';
import { short } from './protect.tsx';

export const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
/** An inherited one keeps the name of whoever left it. */
export const calledOf = (account: Account): string => account.name ?? 'Your account';
/** Read, and nothing of worth is in it. */
export const isEmpty = ({ inside }: Account): boolean => inside !== null && cmp(inside, '0.01') < 0;
export const comesHere = (account: Account): boolean => account.key === 'next' && account.next?.by === 'main key';
export const alarmed = (account: Account): boolean =>
  account.key !== 'next' && (!!account.next || account.waiting.length > 0 || !!account.heir?.opens);
export const requestFor = (all: readonly Request[] | null, account: Account | null): Request | null =>
  all?.find((one) => account !== null && same(one.account, account.address)) ?? null;

export interface Picked {
  readonly all: readonly Account[];
  /** Null: they have none, or the one that is asked for isn't known here, or not yet. */
  readonly account: Account | null;
  /** Null: one that isn't in the list. */
  pick(address: string | null): void;
}
/** The one a link or a button names, else the first. One that is named and not found is never answered with another one. */
export function usePicked(id: string | undefined): Picked {
  const all = useKnown(usePlug().protected?.accounts) ?? [],
    [at, set] = useState<string | null | undefined>(addressIn(id) ?? undefined);
  return {
    all,
    account: at === undefined ? (all[0] ?? null) : (all.find((one) => at !== null && same(one.address, at)) ?? null),
    pick: set,
  };
}
export function Which({ all, account, pick }: Picked): JSX.Element | null {
  if (all.length < 2) return null;
  return (
    <div className="k-which" role="group" aria-label="Which account">
      {all.map((one) => {
        const on = one === account;
        return (
          <button key={one.address} type="button" aria-pressed={on} className={on ? 'on' : ''} onClick={() => pick(one.address)}>
            <b>{calledOf(one)}</b>
            <small>
              {alarmed(one) ? 'something waits' : comesHere(one) ? 'can come to this device' : sum(one.inside)}, {short(one.address)}
            </small>
          </button>
        );
      })}
    </div>
  );
}
