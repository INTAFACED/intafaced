import { add, compare, div, formatAmount, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueLoan, UserVenueLoanCoin } from '@intafaced/venue-contracts';
import { HOUR_MS, hourOf } from './account.js';
import type { AccountChange } from './change.js';
import { COIN_UNIT } from './coins.js';

/** Dollars borrowed on coins the person keeps. One loan for an account, however often something is added to it. */
export interface Loan {
  /** The part of the account's coins that stands behind it. It can't be sold and stays theirs. */
  readonly pledged: Map<string, Amount>;
  owed: Amount;
  /** What it has cost so far, with every loan before it. */
  charged: Amount;
  /** The last full hour its interest was counted for. */
  through: number;
}

const ONE = parseAmount('1');
const MONEY_UNIT = parseAmount('0.000001');
const HOURS_A_YEAR = 8_760n;
/** TEST: ours, far below what the exchange lends (half of BTC, 65% of HYPE). At a fifth BTC has to fall by 73% until any of it is sold. */
export const MOST_LENT = parseAmount('0.2');
/** TEST */
export const LEAST_LOAN = parseAmount('20');
/** A rate that is older says nothing about now: with it nothing is charged and nothing new is lent. */
export const RATE_KEPT_MS = 24 * HOUR_MS;

/**
 * External: what the exchange lends on a coin, as a share of its worth (Hyperliquid's page on manual borrows, read 31 Dec 2026). All else follows from it
 * there: it begins to sell halfway between that share and the whole, and takes everything at two thirds of that way.
 */
const LENT_ON: ReadonlyMap<string, Amount> = new Map([
  ['BTC', parseAmount('0.5')],
  ['HYPE', parseAmount('0.65')],
]);
export const LOAN_COINS: readonly string[] = [...LENT_ON.keys()];
export const standsBehind = (coin: string): boolean => LENT_ON.has(coin);

const lentOn = (coin: string): Amount => LENT_ON.get(coin) ?? ZERO;
const sellsAt = (coin: string): Amount => div(add(ONE, lentOn(coin)), 2n * ONE, 'floor');
const takesAllAt = (coin: string): Amount => add(lentOn(coin), div(mul(sub(ONE, lentOn(coin)), 2n * ONE, 'floor'), 3n * ONE, 'floor'));
/**
 * External: it takes a coin over below its price, between 1% and `0.99 × (1 − (share + 2) / 3)`, the more the fuller its own store of that coin is. How full
 * that is nobody publishes, so here it always counts as full: nobody is sold out at a better price than there.
 */
const belowPrice = (coin: string): Amount =>
  max(parseAmount('0.01'), mul(parseAmount('0.99'), sub(ONE, div(add(lentOn(coin), 2n * ONE), 3n * ONE, 'floor')), 'ceil'));
/** External: a fifth of the debt at a time, until what is left stands safely again. */
const AT_A_TIME = 5n;

export type PriceOf = (coin: string) => Amount | null;

/** What the coins behind it count, each at its own share. Null while one of them has no price: nothing is decided on a part. */
function counted({ pledged }: Loan, priceOf: PriceOf, share: (coin: string) => Amount): Amount | null {
  let sum = ZERO;
  for (const [coin, amount] of pledged) {
    const price = priceOf(coin);
    if (price === null) return null;
    sum = add(sum, mul(mul(amount, price, 'floor'), share(coin), 'floor'));
  }
  return sum;
}
const worthOf = (loan: Loan, priceOf: PriceOf): Amount | null => counted(loan, priceOf, () => ONE);

/** What has to stand behind so much debt before it is lent, or while coins come back. */
const neededFor = (owed: Amount): Amount => div(owed, MOST_LENT, 'ceil');
const upTo = (amount: Amount, unit: Amount): Amount => ((amount + unit - 1n) / unit) * unit;

export const pledgedOf = (loan: Loan | undefined, coin: string): Amount => loan?.pledged.get(coin) ?? ZERO;

/** How much of `coin` has to go behind the loan for `amount` more, beside what stands there already. Null: a price is missing. */
export function toPledge(loan: Loan | undefined, { amount, coin }: { readonly amount: Amount; readonly coin: string }, priceOf: PriceOf) {
  const [price, stands] = [priceOf(coin), loan ? worthOf(loan, priceOf) : ZERO];
  if (price === null || price <= ZERO || stands === null) return null;
  const lacks = sub(neededFor(add(loan?.owed ?? ZERO, amount)), stands);
  return lacks <= ZERO ? ZERO : upTo(div(lacks, price, 'ceil'), COIN_UNIT);
}

/** An hour costs its part of the year's rate on all that is owed, and what it costs is owed from then on. Never rounded in the person's favour or ours by more than a millionth. */
const hourCosts = (owed: Amount, yearly: Amount): Amount => upTo(div(mul(owed, yearly, 'ceil'), HOURS_A_YEAR * ONE, 'ceil'), MONEY_UNIT);

export interface LoanRate {
  readonly yearly: Amount;
  readonly atMs: number;
}
export const rateAt = (rate: LoanRate | null, ms: number): Amount | null => (rate && ms - rate.atMs <= RATE_KEPT_MS ? rate.yearly : null);

/** Every full hour since the last look, each on its own and under its own key. An hour whose rate nobody could read costs nothing. */
export function countInterest(tx: AccountChange, rate: LoanRate | null): void {
  const { loan } = tx.state;
  const now = hourOf(tx.now.getTime());
  if (!loan || loan.through >= now) return;
  for (let hour = loan.through + HOUR_MS; hour <= now; hour += HOUR_MS) {
    const yearly = rateAt(rate, hour);
    if (yearly === null || loan.owed === ZERO) continue;
    const costs = hourCosts(loan.owed, yearly);
    loan.charged = add(loan.charged, costs);
    tx.owe(`interest:${hour}`, costs);
  }
  loan.through = now;
  tx.dirty = true;
}

/** The dollars come in, and `more` of the coin goes behind them. */
export function lend(
  tx: AccountChange,
  { asset, amount, coin, more, nonce, asked }: LoanMove & { readonly coin: string; readonly more: Amount },
): void {
  const loan = (tx.state.loan ??= { pledged: new Map(), owed: ZERO, charged: ZERO, through: hourOf(tx.now.getTime()) });
  if (more !== ZERO) loan.pledged.set(coin, add(pledgedOf(loan, coin), more));
  tx.put('loan', `loan:${nonce}`, amount);
  tx.owe(`loan:${nonce}`, amount);
  tell(tx, { moveId: `own-move:${nonce}`, asked, direction: 'in', asset, amount, debt: amount });
}

/**
 * Pays back at most what is owed, and frees as large a part of the coins as of the debt: the price at which the exchange would sell stays where it was. Less
 * comes free while they have fallen so far that the rest needs more of them. Without a price that part is as safe as before, so it comes free all the same.
 */
export function payBack(tx: AccountChange, { asset, amount, nonce, asked }: LoanMove, priceOf: PriceOf): Amount {
  const { loan } = tx.state;
  if (!loan) return ZERO;
  const was = loan.owed;
  const paid = min(amount, was);
  tx.put('loan', `repaid:${nonce}`, -paid);
  tx.owe(`repaid:${nonce}`, -paid);
  tell(tx, { moveId: `own-move:${nonce}`, asked, direction: 'out', asset, amount: paid, debt: -paid });
  if (loan.owed === ZERO) loan.pledged.clear();
  else {
    const [stands, needs] = [worthOf(loan, priceOf), neededFor(loan.owed)];
    const part = (amount: Amount, of: Amount, all: Amount): Amount => (all <= ZERO ? amount : div(mul(amount, of, 'ceil'), all, 'ceil'));
    for (const [coin, amount] of loan.pledged) {
      const rest = max(part(amount, loan.owed, was), stands === null ? ZERO : part(amount, needs, stands));
      loan.pledged.set(coin, min(amount, upTo(rest, COIN_UNIT)));
    }
  }
  return paid;
}

/** Whether they have fallen so far that the exchange sells of them. Not known without every price, and then nothing is sold. */
export function isDue(loan: Loan, priceOf: PriceOf): boolean {
  const holds = counted(loan, priceOf, sellsAt);
  return holds !== null && compare(loan.owed, holds) > 0;
}

/**
 * What the exchange does when the coins behind a loan have fallen too far: it takes coins over for a part of the debt, a fifth of it at a time, and all of
 * them that this takes once even that is too late. A person never owes practice money beyond the coins: what those don't cover is gone.
 */
export function sellBehind(tx: AccountChange, priceOf: PriceOf): boolean {
  const { loan } = tx.state;
  let sold = false;
  while (loan && loan.owed > ZERO) {
    const [holds, last, worth] = [counted(loan, priceOf, sellsAt), counted(loan, priceOf, takesAllAt), worthOf(loan, priceOf)];
    if (holds === null || last === null || worth === null || compare(loan.owed, holds) <= 0) break;
    const part = compare(loan.owed, last) > 0 ? loan.owed : min(loan.owed, upTo(loan.owed / AT_A_TIME, MONEY_UNIT));
    const ref = `sold:${tx.next()}`;
    const takes = [...loan.pledged].flatMap(([coin, amount]) => {
      const price = priceOf(coin) ?? ZERO;
      // Each coin gives as much of the part as it is of what stands behind the loan.
      const share = worth === ZERO ? ZERO : div(mul(part, mul(amount, price, 'floor'), 'ceil'), worth, 'ceil');
      const each = mul(price, sub(ONE, belowPrice(coin)), 'floor');
      const taken = each <= ZERO ? amount : min(amount, upTo(div(share, each, 'ceil'), COIN_UNIT));
      return taken === ZERO ? [] : [{ coin, taken, left: sub(amount, taken), share }];
    });
    // With nothing left behind it, nothing is left of the debt either.
    const paid = takes.every(({ left }) => left === ZERO) && takes.length === loan.pledged.size ? loan.owed : part;
    let rest = paid;
    for (const [i, { coin, taken, left, share }] of takes.entries()) {
      if (left === ZERO) loan.pledged.delete(coin);
      else loan.pledged.set(coin, left);
      tx.hold(coin, `${ref}:${coin}`, -taken);
      const pays = i === takes.length - 1 ? rest : min(rest, share);
      rest = sub(rest, pays);
      const id = `loan-sale:${tx.state.no}-${ref}:${coin}`;
      tell(tx, { moveId: `own-move:${id}`, asked: id, direction: 'out', asset: coin, amount: taken, debt: -pays });
    }
    tx.owe(ref, -paid);
    sold = true;
  }
  // What was more than the debt comes free with it.
  if (sold && loan?.owed === ZERO) loan.pledged.clear();
  return sold;
}

interface LoanMove {
  readonly asset: string;
  readonly amount: Amount;
  readonly nonce: string;
  /** The key of the person's own wish. */
  readonly asked: string;
}
function tell(
  tx: AccountChange,
  one: {
    readonly moveId: string;
    readonly asked: string;
    readonly direction: 'in' | 'out';
    readonly asset: string;
    readonly amount: Amount;
    readonly debt: Amount;
  },
): void {
  const { asked, ...move } = one;
  tx.ownMoves.push({ asked, move: { ...move, with: 'loan', place: '', movedAt: tx.now } });
}

/** What a person reads of it. */
export function loanView(
  loan: Loan | undefined,
  asked: {
    readonly asset: string;
    readonly yearly: Amount | null;
    readonly changes: number;
    readonly free: (coin: string) => Amount;
    readonly priceOf: PriceOf;
  },
): UserVenueLoan {
  const owed = loan?.owed ?? ZERO;
  const stands = loan ? worthOf(loan, asked.priceOf) : ZERO;
  const coins = LOAN_COINS.map((asset): UserVenueLoanCoin => {
    const [price, free, pledged] = [asked.priceOf(asset), asked.free(asset), pledgedOf(loan, asset)];
    // Exactly what `toPledge` takes for it: a millionth more would need a coin that isn't there.
    const holds = price === null || stands === null ? null : mul(add(stands, mul(free, price, 'floor')), MOST_LENT, 'floor');
    const room = holds === null || asked.yearly === null ? null : max(ZERO, (sub(holds, owed) / MONEY_UNIT) * MONEY_UNIT);
    return { asset, free, pledged, price, room, soldBelow: belowPrice(asset), sellsAt: sellsAt(asset) };
  });
  return {
    asset: asked.asset,
    owed,
    charged: loan?.charged ?? ZERO,
    changes: asked.changes,
    yearly: asked.yearly,
    most: MOST_LENT,
    least: LEAST_LOAN,
    coins,
    sells: loan && owed > ZERO ? fallsTo(loan, asked.priceOf) : null,
  };
}

function fallsTo(loan: Loan, priceOf: PriceOf): NonNullable<UserVenueLoan['sells']> {
  const holds = counted(loan, priceOf, sellsAt);
  const [only, second] = loan.pledged;
  const price = only && !second ? div(loan.owed, mul(only[1], sellsAt(only[0]), 'floor'), 'ceil') : null;
  return { fall: holds === null || holds === ZERO ? null : max(ZERO, sub(ONE, div(loan.owed, holds, 'ceil'))), price };
}

export const tooLittle = (amount: Amount): string | null =>
  compare(amount, LEAST_LOAN) < 0 ? `a loan is at least ${formatAmount(LEAST_LOAN)} dollars` : null;
