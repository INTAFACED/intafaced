/**
 * "You can spend": what somebody can pay with now, without an open trade paying for it.
 *
 * Two pockets pay: Spending, and the own wallet. Savings that can come out this second fill up the wallet. Trading never pays. What may leave it is
 * told beside the number and is no part of it, because it takes minutes and a yes of its own (`leave.ts`). Borrowed money is no part of it either.
 * Each figure comes from the one book that keeps it, and one that couldn't be read is named as unread. It never counts as nothing.
 */
import { max, min, must, type Amount } from './night/sums.js';

const ZERO: Amount = 0n;

export type Pocket = 'spending' | 'savings' | 'wallet';
/** `card`: a card or a till, which needs its yes at once and so reaches Spending alone: savings come out a moment later, or not at all. `own`: a payment the person confirms in the app. */
export type By = 'card' | 'own';

export interface Pockets {
  /** `held`: for shops that haven't collected yet. `bills`: put aside for bills with a date. */
  readonly spending: { readonly balance: Amount; readonly held: Amount; readonly bills: Amount } | null;
  /** What can come out this second. Undefined: there are none. */
  readonly savings?: Amount | null;
  /** `promised`: signed away and not seen by the network yet. Undefined: there is none. */
  readonly wallet?: { readonly balance: Amount; readonly promised: Amount } | null;
}
export interface Part {
  readonly pocket: Pocket;
  /** What of it can pay. Below zero: more was collected than was there. Null: not read. */
  readonly amount: Amount | null;
}
export interface Spendable {
  /** All that was read, never below zero. Null: none of it was. */
  readonly now: Amount | null;
  /** What of it a card can take. */
  readonly card: Amount | null;
  readonly parts: readonly Part[];
  /** These couldn't be read, so there may be more. */
  readonly unread: readonly Pocket[];
}

const REACH: Readonly<Record<By, readonly Pocket[]>> = { card: ['spending'], own: ['spending', 'savings', 'wallet'] };

function partsOf({ spending, savings, wallet }: Pockets): Part[] {
  return [
    { pocket: 'spending', amount: spending && spending.balance - spending.held - spending.bills },
    ...(savings === undefined ? [] : [{ pocket: 'savings', amount: savings } as const]),
    ...(wallet === undefined ? [] : [{ pocket: 'wallet', amount: wallet && max(ZERO, wallet.balance - wallet.promised) } as const]),
  ];
}
function reach(parts: readonly Part[], by: By): Amount | null {
  const read = parts.filter(({ pocket, amount }) => REACH[by].includes(pocket) && amount !== null);
  // Without Spending nobody knows whether something is owed there, and a card has nowhere to take it from.
  if (read.length === 0 || (by === 'card' && must(read[0]).pocket !== 'spending')) return null;
  return max(
    ZERO,
    read.reduce((all, { amount }) => all + must(amount), ZERO),
  );
}

export function spendable(pockets: Pockets): Spendable {
  const parts = partsOf(pockets);
  return {
    now: reach(parts, 'own'),
    card: reach(parts, 'card'),
    parts,
    unread: parts.flatMap(({ pocket, amount }) => (amount === null ? [pocket] : [])),
  };
}

export type Paying =
  /** What each pocket gives, in the order in which they are asked. Together exactly the amount. */
  | { readonly is: 'pays'; readonly from: readonly { readonly pocket: Pocket; readonly amount: Amount }[] }
  /** `short`: so much is missing. */
  | { readonly is: 'short'; readonly short: Amount }
  /** Not enough of what was read, and these weren't. Nobody may call it too little. */
  | { readonly is: 'unread'; readonly pockets: readonly Pocket[] };

/** Which pocket pays an amount above zero. What Spending owes is paid first. */
export function payFrom(pockets: Pockets, amount: Amount, by: By): Paying {
  if (amount <= ZERO) throw new RangeError('A payment needs an amount above zero.');
  const parts = partsOf(pockets).filter(({ pocket }) => REACH[by].includes(pocket));
  const spending = must(parts[0]).amount;
  if (spending === null) return { is: 'unread', pockets: ['spending'] };
  const from: { pocket: Pocket; amount: Amount }[] = [];
  let owed = max(ZERO, -spending);
  let left = amount;
  for (const { pocket, amount: has } of parts) {
    if (has === null || has <= ZERO) continue;
    const back = min(owed, has);
    owed -= back;
    const gives = min(left, has - back);
    if (gives > ZERO) from.push({ pocket, amount: gives });
    left -= gives;
  }
  if (left === ZERO) return { is: 'pays', from };
  const unread = parts.flatMap(({ pocket, amount: has }) => (has === null ? [pocket] : []));
  return unread.length > 0 ? { is: 'unread', pockets: unread } : { is: 'short', short: left + owed };
}
