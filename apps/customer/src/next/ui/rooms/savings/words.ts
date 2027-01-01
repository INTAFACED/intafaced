/** What the Savings room says. A figure that can't be read is never a zero, and nothing here promises what a borrower will pay. */
import { hundredths, noBetter, noLess } from '../../../base/cents.ts';
import { add, cmp, isZero, neg, sub } from '../../../base/dec.ts';
import type { Move, SavingsNow } from '../../../plug/rooms/savings.ts';
import type { Dec } from '../../../plug.ts';
import { cash, day, when } from '../../columns/kit.tsx';
import { brief, canUse } from '../family.tsx';

/**
 * To the cent below, so nobody reads a cent that isn't there. A loss is written to the cent above: it is never made smaller. Each time money goes in the
 * pool keeps up to a millionth of a dollar, which is no loss.
 */
export function earned(of: Dec): string {
  const lost = of.startsWith('-');
  if (cmp(lost ? neg(of) : of, '0.0001') < 0) return 'Nothing yet';
  if (!lost && !isZero(of) && cmp(of, '0.01') < 0) return 'less than a cent';
  return lost ? `−${cash(noLess(neg(of)))}` : cash(noBetter(of));
}
/** All that lies in it, to the cent below. What the pool kept of a cent when it went in (above) doesn't take that cent away. */
export const savedCents = (worth: Dec): Dec => noBetter(add(worth, '0.0001'));
export const inIt = (worth: Dec): string => cash(savedCents(worth));
export const rateSays = ({ rate }: SavingsNow): string | null =>
  rate && `${hundredths(rate.percent, 'floor')}% a year right now. It changes with what borrowers pay, so it’s no promise.`;
export const paidBy = ({ rate }: SavingsNow): string | null =>
  rate &&
  (rate.paidBy === 'practice'
    ? 'The interest comes from a practice borrower that we play ourselves. None of this is real money.'
    : 'The interest comes from the people who borrow these dollars.');

/** What of it can be spent now, and why the rest can't. */
export function reach(now: SavingsNow): { readonly line: string; readonly warn: boolean } {
  const s = now.savings;
  if (!s) return { line: 'We can’t see the network right now, so nobody can say how much there is. It’s still yours.', warn: true };
  if (isZero(s.worth)) return { line: now.moves.length ? 'Nothing is in it now.' : 'Nothing is in it yet.', warn: false };
  if (s.why === null) return { line: 'All of it can be back in your wallet this second.', warn: false };
  const none = isZero(s.canLeaveNow),
    can = none ? 'None of it can come back right now' : `${canUse(s.canLeaveNow)} of it can come back right now`;
  switch (s.why) {
    case 'lent_out':
      return { line: `${can}. ${none ? 'All of it' : 'The rest'} is lent out, and comes free as borrowers pay it back.`, warn: true };
    case 'on_its_way':
      return { line: 'A part is on its way to your wallet.', warn: false };
    case 'must_sign':
      return {
        line: `${can}, because your last yes has run out. ${
          now.state === 'stopping'
            ? 'Switch it on once more, and then off: all of it comes back.'
            : 'Switch it on again and it moves by itself.'
        }`,
        warn: true,
      };
  }
}
const WAY: Readonly<Record<Move['way'], Readonly<Record<Move['because'], string>>>> = {
  in: { level: 'Into savings', payment: 'Into savings', off: 'Into savings' },
  out: { level: 'Back, your wallet ran low', payment: 'Back, for something you pay', off: 'Back, you switched it off' },
};
export const moveSays = (one: Move): string => WAY[one.way][one.because];
export function moveNow(one: Move): string {
  switch (one.state) {
    case 'sending':
      return 'On its way';
    case 'arrived':
      return 'Arrived. For a few more minutes the network could still undo it';
    case 'done':
      return when(Date.parse(one.at));
    case 'not_done':
      if (one.why === 'wallet_off') return 'Didn’t happen: your wallet was turned off';
      if (one.why === 'frozen') return 'Didn’t happen: your account was frozen';
      return one.why === 'pool_short' ? 'Didn’t happen: the pool ran short' : 'Didn’t happen: the network didn’t take it in time';
  }
}
/** What goes in at the yes, by what the wallet has now. */
export function firstMove(now: SavingsNow, keep: Dec): string | null {
  if (now.held === 'frozen') return 'Your account is frozen, so nothing can go in. Open it again first, under “Your account”.';
  if (now.held !== null) return 'We can’t check right now whether your account is frozen. Until we can, nothing goes in.';
  if (now.free === null) return null;
  const over = sub(now.free, keep);
  if (cmp(over, now.offers.leastMove) < 0)
    return `Your wallet has ${canUse(now.free)}, so nothing goes in yet. What comes in above ${brief(keep)} does.`;
  const { most, from } = now.offers,
    begins = from === null ? 'right after your yes' : `at about ${when(Date.parse(from))}, because you have just paid from it`;
  return `${canUse(cmp(over, most) > 0 ? most : over)} goes in ${begins}, and ${brief(keep)} stays in your wallet.`;
}
/** Why nothing moves by itself, for whoever has it on. */
export function heldSays({ held, plan }: SavingsNow): string | null {
  if (held === null || plan === null) return null;
  return held === 'frozen'
    ? 'Your account is frozen, so nothing moves by itself: nothing goes in, and nothing comes back when your wallet runs low. What is inside stays yours and goes on earning. Switch savings off, and it all comes back to your wallet.'
    : 'We can’t check right now whether your account is frozen, so nothing moves by itself until we can.';
}
/** What a change of theirs does now. Where something keeps their money inside, nobody reads that it comes back by itself. */
export function stateSays({ state, savings }: SavingsNow): string | null {
  switch (state) {
    case 'starting':
      return 'Your yes is on its way to the network. The first money goes in right after it.';
    case 'stopping':
      if (savings?.why === 'must_sign') return 'It’s off, and nothing goes in any more. What is in it stays yours, and goes on earning.';
      if (savings?.why === 'lent_out') return 'It’s off. Nothing goes in any more, and what is in it comes back as soon as it is free.';
      return 'It’s off. Nothing goes in any more, and what is in it comes back by itself.';
    case 'must_sign':
      return 'Nothing goes in any more until you say yes again. What is in it stays yours, and goes on earning.';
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
  if (late) return `${sum} should have gone in at ${when(from)} and hasn’t yet. It’s in your wallet, and we keep trying.`;
  if (next.again)
    return `${sum} should have gone in already, and the network didn’t take it. It’s in your wallet, and we try again at about ${when(from)}.`;
  return from <= now
    ? `${sum} more goes in within the next minute.`
    : `${sum} more goes in at about ${when(from)}, unless you need it before.`;
}
export const lossSays = ({ savings }: SavingsNow): string | null =>
  savings?.lostAt
    ? `A borrower didn’t pay back a loan on ${day(Date.parse(savings.lostAt))}. Everybody in the pool carries a part of that, and yours is in these figures.`
    : null;
