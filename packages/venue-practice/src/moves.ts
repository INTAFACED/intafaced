import { compare, formatAmount, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { WithdrawalEnd } from '@intafaced/venue-sim';
import type { AccountChange } from './change.js';
import type { Withdrawn } from './store.js';

/** External: what the real exchange keeps of a withdrawal, taken out of what arrives (Hyperliquid's bridge page, read 22 Dec 2026). */
export const WITHDRAWAL_FEE = parseAmount('1');
/** The TEST chain is paid within seconds. The real exchange says about five minutes. */
export const WITHDRAWAL_ARRIVAL_SECONDS = 10;

/** Dollars leave the account the moment it is asked, so they can't be spent twice. They come back if they can't be paid. */
export function takeOut(
  tx: AccountChange,
  {
    asset,
    amount,
    destination,
    nonce,
  }: { readonly asset: string; readonly amount: Amount; readonly destination: string; readonly nonce: string },
): void {
  tx.put('withdrawal', `withdrawal:${nonce}`, -amount);
  tx.withdrawals.push({
    nonce,
    asset,
    amount,
    destination: destination.toLowerCase(),
    status: 'pending',
    fee: { known: true, value: ZERO },
    networkFee: { known: true, value: WITHDRAWAL_FEE },
    requestedAt: tx.now,
    leftAt: tx.now,
    arrivalSeconds: WITHDRAWAL_ARRIVAL_SECONDS,
  });
}

export function settle(tx: AccountChange, w: Withdrawn, { outcome, txHash }: WithdrawalEnd): void {
  if (outcome === 'failed') tx.put('returned', `returned:${w.nonce}`, w.amount);
  tx.withdrawals.push({
    ...w,
    status: outcome,
    ...(outcome === 'done' ? { arrivedAt: tx.now, ...(txHash ? { txHash: txHash.toLowerCase() } : {}) } : {}),
  });
  tx.dirty = true;
}

export function payIn(
  tx: AccountChange,
  { asset, amount, ref }: { readonly asset: string; readonly amount: Amount; readonly ref: string },
): void {
  tx.put('deposit', `deposit:${ref}`, amount);
  tx.arrivals.push({ arrivalId: ref, kind: 'deposit', asset, amount, arrivedAt: tx.now });
}

/** More dollars from us, while everything goes on. They are money that came in and no profit, and each has a number of its own, so none comes twice. */
export function give(
  tx: AccountChange,
  { asset, amount, nth }: { readonly asset: string; readonly amount: Amount; readonly nth: number },
): void {
  tx.put('grant', `grant:${nth}`, amount);
  tx.arrivals.push({ arrivalId: `granted:${tx.state.no}-${nth}`, kind: 'transfer_in', asset, amount, arrivedAt: tx.now });
}

/** From one account of a person to another of theirs. It is money that went or came on both and a profit on neither. */
export function moveOwn(
  from: AccountChange,
  to: AccountChange,
  {
    nonce,
    asked,
    asset,
    amount,
    places,
  }: { readonly nonce: string; readonly asked: string; readonly asset: string; readonly amount: Amount; readonly places: OwnPlaces },
): void {
  const moved = { moveId: `own-move:${nonce}`, with: 'sub_account', asset, amount, movedAt: from.now } as const;
  // Booked under the wish itself, so that the books refuse a second one too.
  from.put('own_move', `own-move:${asked}`, -amount);
  to.put('own_move', `own-move:${asked}`, amount);
  from.ownMoves.push({ asked, move: { ...moved, direction: 'out', place: places.to } });
  to.ownMoves.push({ asked, move: { ...moved, direction: 'in', place: places.from } });
}

/** The addresses the two accounts are known by. */
interface OwnPlaces {
  readonly from: string;
  readonly to: string;
}

/** What reaches the wallet. */
export const arrivesOf = (w: Withdrawn): Amount => {
  const kept = w.networkFee.known ? w.networkFee.value : ZERO;
  return compare(w.amount, kept) > 0 ? sub(w.amount, kept) : ZERO;
};

/** What is wrong with a withdrawal whatever the account holds, or null. */
export function withdrawalProblem(amount: Amount, destination: string, toMoney: (a: Amount) => Amount): string | null {
  if (!/^0x[0-9a-f]{40}$/i.test(destination)) return 'dollars go to a wallet address';
  if (toMoney(amount) !== amount) return 'a withdrawal has at most 6 decimal places';
  if (compare(amount, WITHDRAWAL_FEE) <= 0) return `a withdrawal is more than its fee of ${formatAmount(WITHDRAWAL_FEE)}`;
  return null;
}
