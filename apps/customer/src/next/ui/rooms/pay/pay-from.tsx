/** What a shop or a bill is paid with: the dollars in somebody's own wallet, or Spending. */
import type { JSX } from 'react';
import { WAYS, type WayId } from '@intafaced/money-contract/ways';
import { noBetter, noLess } from '../../../base/cents.ts';
import { add, cmp, isZero, sign, sub } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { HALTED } from '../../../base/stopped.ts';
import { known, useLive } from '../../../base/use-live.ts';
import type { Dec } from '../../../plug.ts';
import type { PayNow } from '../../../plug/pay.ts';
import { ENGLISH } from '../../../speech/speech.ts';
import { usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { limitWords, overLimit, useRaise } from '../../pay/limit-words.ts';
import { canUse } from '../family.tsx';
import './pay-from.css';

export type From = 'wallet' | 'spending';
/** One payment out of two places: what is free in the wallet first, and the rest out of savings. */
export interface Parts {
  readonly wallet: Dec;
  readonly savings: Dec;
}
/** What lies in the open wallet itself and can go now. Null: nobody can say. */
export const freeOf = (now: PayNow): Dec | null => (now.most === null || now.saved === null ? null : sub(now.most, now.saved ?? '0'));
/** Both in whole cents, and together exactly what it costs. Null: the wallet has enough alone, or the two together haven't. */
export function partsOf(now: PayNow | undefined, costs: Dec): Parts | null {
  const has = now ? freeOf(now) : null;
  if (!now?.beside || !now.saved || has === null || cmp(costs, has) <= 0) return null;
  const wallet = noBetter(has),
    savings = sub(costs, wallet);
  return cmp(savings, now.saved) <= 0 ? { wallet, savings } : null;
}
/** What savings then move to the wallet by themselves, because this payment takes it below half of what they keep there. Null: nothing, or nobody can say. */
export function refillOf(now: PayNow | undefined, { wallet, savings }: Parts): Dec | null {
  const has = now ? freeOf(now) : null;
  if (!now?.refills || !now.saved || has === null) return null;
  const { to, least } = now.refills,
    [rest, left] = [sub(has, wallet), sub(now.saved, savings)],
    wants = sub(to, rest),
    comes = cmp(left, wants) < 0 ? left : wants;
  return cmp(add(rest, rest), to) < 0 && cmp(comes, least) >= 0 && sign(noBetter(comes)) > 0 ? comes : null;
}
/** What is missing for it once savings have given what they can, so that no transfer and no loan brings more than that. Null: nothing is, or nobody can say. */
export function shortOf(now: PayNow | undefined, costs: Dec, alone = false): Dec | null {
  const has = now ? freeOf(now) : null;
  if (!now || has === null || cmp(costs, has) <= 0) return null;
  if (alone || !now.beside || !now.saved) return sub(costs, has);
  const left = sub(sub(costs, noBetter(has)), noBetter(now.saved));
  return sign(left) > 0 ? left : null;
}
/** Savings take in what comes, and give back up to a millionth less. So one cent more is brought, or the bill would be a cent short again. */
export const bringFor = (now: PayNow | null | undefined, short: Dec | null, alone = false): Dec | null =>
  short !== null && !alone && now?.beside && now.savings === 'on' ? add(noLess(short), '0.01') : short;
/** Their own money goes before a loan: some of it lies in savings and can't join here, or nobody has said yet whether any does. */
export const savingsFirst = (now: PayNow | null | undefined, alone = false): boolean =>
  now?.savings === 'reading' || ((alone || !now?.beside) && !!now?.saved && sign(noBetter(now.saved)) > 0);
/** That in words. What lies in savings and can't help here is named too. */
export const shortSays = (now: PayNow, short: Dec, alone = false): string =>
  !now.saved || isZero(now.saved)
    ? `${now.brought ?? 'Your wallet'} is ${cash(noLess(short))} short.`
    : alone || !now.beside
      ? `Your wallet is ${cash(noLess(short))} short. ${canUse(now.saved)} more is in Savings.`
      : `Your wallet and savings are ${cash(noLess(short))} short.`;
/** Their limit for 24 hours, where it lets less go than this: how much goes now, and when more does. Null: it isn't in the way. */
export const limitNo = (now: PayNow | null | undefined, costs: Dec): string | null =>
  now && overLimit(now, costs) ? limitWords(now, ENGLISH, costs) : null;
/** Under that sentence: the page where they ask for a higher one. Nothing where that wouldn't let this go. */
export function RaiseLimit({ costs }: { costs: Dec | null }): JSX.Element | null {
  const step = useRaise(costs);
  return step ? (
    <button type="button" className="press quiet" onClick={() => void step.start()}>
      {step.words}
    </button>
  ) : null;
}
/** Before what leaves it: which wallet that is. */
export const fromSays = (of: { readonly brought?: string | null | undefined } | null | undefined): string =>
  of?.brought ? `From ${of.brought}` : 'From your wallet';
export interface OwnWallet {
  /** What can go from it now, without what earns in savings. Undefined: still being read. Null: nobody can say. */
  readonly has: Dec | null | undefined;
  /** Its name, where it is one they brought. Null: it is the one we made. */
  readonly brought: string | null;
  /** That one isn't connected any more: why, for `WalletCut`, which has both ways on. Null: it is open. */
  readonly shut: string | null;
  /** Payments are paused for everybody, so Spending can't pay a shop or a bill either. */
  readonly halted: boolean;
  /** Why this much can't go from it, in one sentence. Null: it can. */
  readonly no: (costs: Dec) => string | null;
  /** What is missing for it, where nothing else stands in its way. `most`: of one payment, if that isn't a shop's abroad. Null: nothing is, or more dollars wouldn't help. */
  readonly lacks: (costs: Dec, most?: Dec | null) => Dec | null;
  /** So much is brought for it: that, and a cent where savings take it in. */
  readonly brings: (short: Dec | null) => Dec | null;
  /** No loan yet: savings still have something of theirs that can't join here, or aren't read. */
  readonly savingsFirst: boolean;
  /** What it takes out of each, where the wallet alone has too little and savings can pay the rest in the same step. */
  readonly parts: (costs: Dec) => Parts | null;
  /** What a payment out of both makes savings do right after it. Nothing where they do nothing. */
  readonly after: (of: Parts) => string | null;
  /** Whether it is more than one such payment can be. Then only another amount helps, and nothing else is in the way. */
  readonly tooMuch: (costs: Dec) => boolean;
  /** When it was last read. */
  readonly at: number | null;
}
/** `way`: what it is paid for, because each has a most of its own. `alone`: where no part can come out of savings, as at a till. A pass has none either. */
export function useOwnWallet(way: Extract<WayId, 'shop' | 'bill' | 'pass'> = 'shop', alone: boolean = way === 'pass'): OwnWallet {
  const read = useLive(usePlug().pay?.now ?? NOT_YET),
    now = known(read),
    parts = (costs: Dec): Parts | null => (alone ? null : partsOf(now ?? undefined, costs)),
    short = (costs: Dec): Dec | null => shortOf(now ?? undefined, costs, alone);
  const has = now ? freeOf(now) : undefined;
  return {
    has,
    brought: now?.brought ?? null,
    shut: now?.shut ? (now.cant ?? null) : null,
    halted: !!now?.halted,
    parts,
    brings: (lacks) => bringFor(now, lacks, alone),
    savingsFirst: savingsFirst(now, alone),
    after: (of) => thenSays(now ?? undefined, of),
    tooMuch: (costs) => cmp(costs, WAYS[way].most) > 0,
    at: read.is === 'known' ? read.at : null,
    lacks: (costs, most = WAYS[way].most) =>
      now && !now.halted && !now.stopped && !now.cant && (most === null || cmp(costs, most) <= 0) && limitNo(now, costs) === null
        ? short(costs)
        : null,
    no: (costs) => {
      if (!now) return 'Your wallet is still being read.';
      if (now.halted) return HALTED;
      if (now.stopped) return 'You stopped payments from your wallet, so nothing goes out of it.';
      if (now.cant) return now.cant;
      if (has === null || has === undefined)
        return now.brought ? `${now.brought} can’t be read right now.` : 'Your wallet can’t be read right now.';
      if (cmp(costs, WAYS[way].most) > 0)
        return way === 'bill'
          ? `One bill from your wallet can be ${cash(WAYS.bill.most)} at most.`
          : way === 'pass'
            ? `One pass can be ${cash(WAYS.pass.most)} at most.`
            : `One payment from your wallet to a shop can be ${cash(WAYS.shop.most)} at most.`;
      // Before what is missing: more dollars don't help against a limit.
      const limit = limitNo(now, costs),
        lacks = short(costs);
      return limit ?? (lacks && shortSays(now, lacks, alone));
    },
  };
}
export function PayFrom({
  is,
  set,
  off,
  has,
  brought = null,
}: {
  is: From;
  set(from: From): void;
  off: boolean;
  /** What is in the wallet, and what in Spending. */
  has: readonly [Dec | null | undefined, Dec | null | undefined];
  brought?: string | null;
}): JSX.Element {
  const ways = [
    ['wallet', brought ?? 'Your wallet', has[0]],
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
/** Said before the yes: otherwise savings go down by more than this payment took, and nobody knows why. */
export const thenSays = (now: PayNow | undefined, of: Parts): string | null => {
  const comes = refillOf(now, of);
  return comes && now?.refills
    ? `Savings then move ${canUse(comes)} to your wallet, because you keep ${cash(now.refills.to)} there.`
    : null;
};
export const BACK_TO_WALLET = 'If it isn’t paid, all of it comes back to your wallet, not to savings.';
