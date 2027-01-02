/**
 * The first questions of somebody new: "is this real money", "how do I close my trade". The first is answered from what this account is, in one line. The
 * second is no question for an answer: who asks how to do a thing is shown the thing itself.
 */
import { room } from './deeds.ts';
import { asksRealMoney, asksRealPrices } from './our-words.ts';
import type { Seen } from './rows.ts';

/** Null: it isn't asked, or this isn't an account whose money came from us. */
export function realMoney(s: Seen, t: string) {
  const prices = asksRealPrices(t);
  if ((!prices && !asksRealMoney(t)) || s.plug.mode !== 'practice') return null;
  return {
    title: prices ? 'The prices are real. The money isn’t.' : 'It isn’t real money',
    note: 'The money here came from us, to trade with at real prices. It can’t leave, and you can’t lose any of your own with it.',
    more: [{ id: 'money', title: 'See your money', do: room(s, 'money') }],
  };
}
