/** What a shop or a bill is paid with: the dollars in somebody's own wallet, or Spending. */
import type { JSX } from 'react';
import { WAYS } from '@intafaced/money-contract/ways';
import { noBetter } from '../../../base/cents.ts';
import { cmp, isZero, sub } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { known, useLive } from '../../../base/use-live.ts';
import type { Dec } from '../../../plug.ts';
import type { PayNow } from '../../../plug/pay.ts';
import { cash, usePlug } from '../../columns/kit.tsx';
import { canUse } from '../family.tsx';

export type From = 'wallet' | 'spending';
/** One payment out of two places: what is free in the wallet first, and the rest out of savings. */
export interface Parts {
  readonly wallet: Dec;
  readonly savings: Dec;
}
const freeOf = (now: PayNow): Dec | null => (now.most === null || now.saved === null ? null : sub(now.most, now.saved ?? '0'));
/** Both in whole cents, and together exactly what it costs. Null: the wallet has enough alone, or the two together haven't. */
export function partsOf(now: PayNow | undefined, costs: Dec): Parts | null {
  const has = now ? freeOf(now) : null;
  if (!now?.beside || !now.saved || has === null || cmp(costs, has) <= 0) return null;
  const wallet = noBetter(has),
    savings = sub(costs, wallet);
  return cmp(savings, now.saved) <= 0 ? { wallet, savings } : null;
}
export interface OwnWallet {
  /** What can go from it now, without what earns in savings. Undefined: still being read. Null: nobody can say. */
  readonly has: Dec | null | undefined;
  /** Why this much can't go from it, in one sentence. Null: it can. */
  readonly no: (costs: Dec) => string | null;
  /** What is missing for it, where nothing else stands in its way. `most`: of one payment, if that isn't a shop's abroad. Null: nothing is, or more dollars wouldn't help. */
  readonly lacks: (costs: Dec, most?: Dec | null) => Dec | null;
  /** What it takes out of each, where the wallet alone has too little and savings can pay the rest in the same step. */
  readonly parts: (costs: Dec) => Parts | null;
  /** When it was last read. */
  readonly at: number | null;
}
export function useOwnWallet(way: 'shop' | 'bill' = 'shop'): OwnWallet {
  const read = useLive(usePlug().pay?.now ?? NOT_YET),
    now = known(read);
  const has = now ? freeOf(now) : undefined;
  return {
    has,
    parts: (costs) => partsOf(now ?? undefined, costs),
    at: read.is === 'known' ? read.at : null,
    lacks: (costs, most = WAYS[way].most) =>
      now &&
      !now.stopped &&
      has &&
      (most === null || cmp(costs, most) <= 0) &&
      cmp(costs, has) > 0 &&
      !partsOf(now, costs) &&
      !(now.today && cmp(costs, now.today.left) > 0)
        ? sub(costs, has)
        : null,
    no: (costs) => {
      if (!now) return 'Your wallet is still being read.';
      if (now.stopped) return 'You stopped payments from your wallet, so nothing goes out of it.';
      if (has === null || has === undefined) return 'Your wallet can’t be read right now.';
      if (cmp(costs, WAYS[way].most) > 0)
        return way === 'bill'
          ? `One bill from your wallet can be ${cash(WAYS.bill.most)} at most.`
          : `One payment from your wallet to a shop can be ${cash(WAYS.shop.most)} at most.`;
      if (cmp(costs, has) > 0 && !partsOf(now, costs))
        return `Your wallet is ${cash(sub(costs, has))} short.${now.saved && !isZero(now.saved) ? ` ${canUse(now.saved)} more is in Savings.` : ''}`;
      const left = now.today?.left;
      if (left === undefined || cmp(costs, left) <= 0) return null;
      return isZero(left) ? 'Your daily limit is used up.' : `Your daily limit lets ${canUse(left)} go now.`;
    },
  };
}
export function PayFrom({
  is,
  set,
  off,
  has,
}: {
  is: From;
  set(from: From): void;
  off: boolean;
  /** What is in the wallet, and what in Spending. */
  has: readonly [Dec | null | undefined, Dec | null | undefined];
}): JSX.Element {
  const ways = [
    ['wallet', 'Your wallet', has[0]],
    ['spending', 'Spending', has[1]],
  ] as const;
  return (
    <div className="py-from" role="radiogroup" aria-label="Pay from">
      {ways.map(([from, name, holds]) => (
        <button key={from} type="button" role="radio" aria-checked={is === from} disabled={off} onClick={() => set(from)}>
          <span>{name}</span>
          <b>{canUse(holds)}</b>
        </button>
      ))}
    </div>
  );
}
/** The lines of a review that say what leaves the wallet, and what savings. */
export function FromBoth({ of: { wallet, savings } }: { of: Parts }): JSX.Element {
  return (
    <>
      <div>
        <dt>From your wallet</dt>
        <dd>{cash(wallet)}</dd>
      </div>
      <div>
        <dt>From savings</dt>
        <dd>{cash(savings)}</dd>
      </div>
    </>
  );
}
export const BACK_TO_WALLET = 'If it isn’t paid, all of it comes back to your wallet, not to savings.';
