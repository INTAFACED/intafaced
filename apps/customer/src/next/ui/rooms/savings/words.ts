/** What the Savings room says. A figure that can't be read is never a zero, and nothing here promises what a borrower will pay. */
import { hundredths, noBetter, noLess } from '../../../base/cents.ts';
import { cmp, isZero, neg, sub } from '../../../base/dec.ts';
import type { Move, SavingsNow } from '../../../plug/rooms/savings.ts';
import type { Dec } from '../../../plug.ts';
import { day, when } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { brief, canUse } from '../family.tsx';

/**
 * To the cent below, so nobody reads a cent that isn't there. A loss is written to the cent above: it is never made smaller. Each time money goes in the
 * pool keeps up to a millionth of a dollar, which is no loss.
 */
export function earned(of: Dec): string {
  const lost = of.startsWith('-');
  if (cmp(lost ? neg(of) : of, '0.0001') < 0) return 'None yet';
  if (!lost && !isZero(of) && cmp(of, '0.01') < 0) return 'less than $0.01';
  return lost ? `−${cash(noLess(neg(of)))}` : cash(noBetter(of));
}
/** All that lies in it, to the cent below: what somebody can really take out, and the same as in Money and in "You can spend". */
export const savedCents = noBetter;
export const inIt = (worth: Dec): string => cash(savedCents(worth));
export const rateSays = ({ rate }: SavingsNow): string | null =>
  rate && `${hundredths(rate.percent, 'floor')}% a year. Variable, not guaranteed.`;
export const paidBy = ({ rate }: SavingsNow): string | null =>
  rate &&
  (rate.paidBy === 'practice'
    ? 'Interest comes from a borrower we simulate. None of this is real money.'
    : 'Interest is paid by borrowers.');

const placeOf = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
/** For whoever has another wallet since. What lies at the one before it comes back there, and is no money that they can pay with here. */
export const elsewhereSays = ({ elsewhere, state }: SavingsNow): string | null =>
  elsewhere === undefined
    ? null
    : state === 'off'
      ? `Savings is off. Withdrawals went to your previous wallet, ${placeOf(elsewhere)}.`
      : `Held by your previous wallet, ${placeOf(elsewhere)}. Withdrawals go to that wallet. Payments from your current wallet can’t use this balance.`;
/** What of it can be spent now, and why the rest can't. */
export function reach(now: SavingsNow): { readonly line: string; readonly warn: boolean } {
  const s = now.savings;
  if (!s) return { line: 'Savings balance unavailable. Check again later.', warn: true };
  if (isZero(s.worth)) return { line: now.moves.length ? 'No money in savings.' : 'No deposits yet.', warn: false };
  if (s.why === null) return { line: 'All of it can be withdrawn now.', warn: false };
  const none = isZero(s.canLeaveNow),
    can = none ? 'Nothing can be withdrawn right now' : `${canUse(s.canLeaveNow)} can be withdrawn right now`;
  switch (s.why) {
    case 'lent_out':
      return { line: `${can}. ${none ? 'All of it' : 'The rest'} is lent out and becomes available as borrowers repay.`, warn: true };
    case 'on_its_way':
      return { line: `A withdrawal is on its way to your ${now.elsewhere ? 'previous ' : ''}wallet.`, warn: false };
    case 'must_sign':
      if (now.elsewhere) return { line: `${can}. Your previous wallet’s approval has expired.`, warn: true };
      return {
        line: `${can}. Your approval has expired. ${
          now.state === 'stopping'
            ? 'Turn savings on again, then off, to withdraw everything.'
            : 'Turn savings on again to resume automatic transfers.'
        }`,
        warn: true,
      };
  }
}
const WAY: Readonly<Record<Move['way'], Readonly<Record<Move['because'], string>>>> = {
  in: { level: 'Deposit', payment: 'Deposit', off: 'Deposit' },
  out: { level: 'Withdrawal, wallet balance low', payment: 'Withdrawal, for a payment', off: 'Withdrawal, savings turned off' },
};
export const moveSays = (one: Move): string => WAY[one.way][one.because];
export function moveNow(one: Move): string {
  switch (one.state) {
    case 'sending':
      return 'On its way';
    case 'arrived':
      return 'Arrived. The network could still undo it for a few minutes';
    case 'done':
      return when(Date.parse(one.at));
    case 'not_done':
      if (one.why === 'wallet_off') return 'Failed: wallet payments were off';
      if (one.why === 'frozen') return 'Failed: account was frozen';
      return one.why === 'pool_short' ? 'Failed: not enough cash in the pool' : 'Failed: the network didn’t accept it in time';
  }
}
/** Why nothing new goes in, though it is on: the coin itself doesn't trade at a dollar. What is inside comes out and pays all the same. */
export function dollarSays({ dollar, coin }: SavingsNow): string | null {
  if (!dollar || dollar.isOne) return null;
  return dollar.price === null
    ? `The ${coin} price can’t be checked right now. No deposits until it can. Withdrawals and payments go on.`
    : `${coin} trades at $${dollar.price}. No deposits until it is between $0.99 and $1.01. Withdrawals and payments go on.`;
}
/** What goes in at the yes, by what the wallet has now. */
export function firstMove(now: SavingsNow, keep: Dec): string | null {
  if (now.held === 'frozen') return 'Your account is frozen. No deposits until you unfreeze it in “Your account”.';
  if (now.held !== null) return 'Account status can’t be checked right now. No deposits until it can.';
  const off = dollarSays(now);
  if (off) return off;
  if (now.free === null) return null;
  const over = sub(now.free, keep);
  if (cmp(over, now.offers.leastMove) < 0)
    return `Wallet balance ${canUse(now.free)}. No deposit yet. Only money above ${brief(keep)} goes into savings.`;
  const { most, from } = now.offers,
    begins = from === null ? 'right after you confirm' : `at about ${when(Date.parse(from))}, because of your recent payment`;
  return `${canUse(cmp(over, most) > 0 ? most : over)} goes into savings ${begins}. ${brief(keep)} stays in your wallet.`;
}
/** Why nothing moves by itself, for whoever has it on. */
export function heldSays({ held, plan }: SavingsNow): string | null {
  if (held === null || plan === null) return null;
  return held === 'frozen'
    ? 'Your account is frozen. No automatic deposits, and no withdrawals when your wallet runs low. Your savings keep earning. Turn savings off to withdraw everything to your wallet.'
    : 'Account status can’t be checked right now. Automatic transfers are paused until it can.';
}
/** What a change of theirs does now. Where something keeps their money inside, nobody reads that it comes back by itself. */
export function stateSays({ state, savings, canSignStop }: SavingsNow): string | null {
  switch (state) {
    case 'starting':
      return 'Waiting for the network to confirm. The first deposit follows right after.';
    case 'stopping': {
      // As long as their approval stands, nobody reads that there can be no more.
      const off = canSignStop ? 'Savings is off.' : 'Savings is off. No more deposits.';
      if (savings?.why === 'must_sign') return `${off} Your balance stays yours and keeps earning.`;
      if (savings?.why === 'lent_out') return `${off} Your balance is withdrawn as soon as it’s available.`;
      return `${off} Your balance is withdrawn automatically.`;
    }
    case 'must_sign':
      return 'No more deposits until you approve again. Your balance stays yours and keeps earning.';
    default:
      return null;
  }
}
const LATE_MS = 60_000;
/** What goes in by itself, and when. A time that has passed isn't promised again: it says that nothing happened. */
export function nextSays({ next, walletOff, held }: SavingsNow, now: number = Date.now()): string | null {
  if (!next || walletOff || held !== null) return null;
  const [sum, from] = [cash(next.amount), Date.parse(next.from)],
    late = now - from > LATE_MS;
  if (late) return `Deposit of ${sum} was due at ${when(from)} and hasn’t gone through. The money is in your wallet. We’ll keep trying.`;
  if (next.again) return `Deposit of ${sum} wasn’t accepted by the network. The money is in your wallet. Next try at about ${when(from)}.`;
  return from <= now ? `Next deposit: ${sum} within a minute.` : `Next deposit: ${sum} at about ${when(from)}, unless you need it before.`;
}
export const lossSays = ({ savings }: SavingsNow): string | null =>
  savings?.lostAt
    ? `A borrower defaulted on ${day(Date.parse(savings.lostAt))}. Everyone in the pool shares the loss. These figures include your share.`
    : null;
