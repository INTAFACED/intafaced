/** Their limit for 24 hours in the forms that pay: what it lets go, in the language of the form, and the way to a higher one where that helps. */
import { useContext } from 'react';
import { clockTime, dayIn } from '../../../shared/time.ts';
import { noBetter } from '../../base/cents.ts';
import { cmp } from '../../base/dec.ts';
import { raiseFor, raiseIt, raiseSays } from '../../base/raise.ts';
import { unsentSays } from '../../base/unsent.ts';
import type { Dec } from '../../plug.ts';
import type { PayNow } from '../../plug/pay.ts';
import type { Speech } from '../../speech/speech.ts';
import { HouseIs, useKnown, usePlug, type Step } from '../columns/kit.tsx';
import { dayOf } from './more-words.ts';
import { sum } from './words.ts';

/** More than their limit lets go now, whatever there is to pay with. */
export const overLimit = ({ today }: PayNow, much: Dec): boolean => !!today && cmp(much, today.left) > 0;
/** The way to a higher limit, where theirs refuses so much, one they can ask for would let it go, and nothing else is in the way. */
export function useRaise(much: Dec | null): Step | undefined {
  const now = useKnown(usePlug().pay?.now),
    { leave } = useContext(HouseIs);
  return now &&
    much !== null &&
    !now.off &&
    !now.stopped &&
    !now.cant &&
    !now.halted &&
    overLimit(now, much) &&
    raiseFor(now.today?.raise, much) === 'ask'
    ? raiseIt(leave)
    : undefined;
}
/** What their limit for 24 hours lets go now, when more can, and whether a higher one would let `much` go. The engine says it in English, and here the same figures say it. */
export function limitWords({ today, keeps }: PayNow, speech: Speech, much: Dec | null = null): string {
  const { lang, say, money, date } = speech,
    raise = raiseSays(today?.raise, much, Date.now(), speech);
  if (lang === 'en' && keeps) return keeps.words + raise;
  const { left = '0', more = null } = today ?? {},
    next = more && dayIn(more.from) !== dayIn(Date.now()) ? `${date(dayOf(more.from), more.from)}, ` : '';
  const now = [
    left === '0'
      ? say('Your limit lets nothing more go now.')
      : say('Your limit lets {amount} go now.', { amount: money(sum(noBetter(left))) }),
    more ? say('More from {when}: {amount}.', { when: next + clockTime(more.from), amount: money(sum(noBetter(more.amount))) }) : '',
  ]
    .filter(Boolean)
    .join(' ');
  return now + unsentSays(today?.unsent, Date.now(), speech) + raise;
}
