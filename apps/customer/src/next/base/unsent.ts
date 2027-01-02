/** A payment that was signed and never sent. Whoever has that signature could still hand it in, so it counts in the limit until the network can't take it any more. */
import { usd } from './cents.ts';
import { clockOf } from './from-when.ts';
import { moment } from './moment.ts';
import { clockTime, dayDate } from './shared.ts';
import { cmp } from './dec.ts';
import type { Dec, Time } from '../plug.ts';
import type { PayItem } from '../plug/pay.ts';
import { ENGLISH, type Speech } from '../speech/speech.ts';

/** `until`: a little later it counts no more, also where nobody does anything. */
export interface Unsent {
  amount: Dec;
  until: Time;
}
/** The largest one that they can leave: it gives the most room back. */
export function unsentIn(items: readonly PayItem[]): Unsent | undefined {
  let most: Unsent | undefined;
  for (const { heldBack, setAside, final, ends, may, amount } of items)
    if (heldBack && setAside && !final && ends !== null && may.includes('stop') && (!most || cmp(amount, most.amount) > 0))
      most = { amount, until: ends };
  return most;
}
/** Said after what the limit lets go now, with a space before it: the one thing that gives them room sooner. */
export function unsentSays(
  one: Unsent | undefined,
  at: Time = Date.now(),
  { lang, say, money, date }: Speech = ENGLISH,
  shown: (amount: Dec) => string = (amount) => money(usd(amount)),
): string {
  if (!one) return '';
  const { amount, until } = one,
    clock = clockOf(until, at),
    // The sentence before this one can name the same time tomorrow.
    when =
      lang !== 'en'
        ? `${date(dayDate(until), until)}, ${clockTime(until)}`
        : moment(until, at) === clockTime(until)
          ? `${clock} today`
          : clock;
  return ` ${say('{amount} of your limit is held for a payment that wasn’t sent.', { amount: shown(amount) })} ${say(
    'Leave that payment in Pay to free it sooner, or wait until shortly after {when}.',
    { when },
  )}`;
}
