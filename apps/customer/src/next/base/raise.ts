/** A higher limit for 24 hours: whether it would let a payment go that today's refuses, and the one sentence and the one press that every place offers it with. */
import { usd } from './cents.ts';
import { cmp } from './dec.ts';
import { clockOf } from './from-when.ts';
import type { Visit } from './house.ts';
import { clockTime, dayDate } from './shared.ts';
import type { Dec, Time } from '../plug.ts';
import type { Raise } from '../plug/pay.ts';
import { ENGLISH, type Speech } from '../speech/speech.ts';

/** `waits`: the one they asked for already lets it go. `ask`: one they can ask for would. Null: none does. */
export function raiseFor(raise: Raise | undefined, much: Dec): 'ask' | 'waits' | null {
  if (!raise || cmp(much, raise.to) > 0) return null;
  const { waits } = raise;
  return waits && (waits.day === null || cmp(much, waits.day) <= 0) ? 'waits' : 'ask';
}
const whole = (of: Dec): string => usd(of, { bare: true });
/** Said after what the limit lets go now, with a space before it. Nothing where a higher one doesn't help. */
export function raiseSays(
  raise: Raise | undefined,
  much: Dec | null,
  at: Time = Date.now(),
  { lang, say, money, date }: Speech = ENGLISH,
): string {
  const is = much === null ? null : raiseFor(raise, much);
  if (!raise || is === null) return '';
  if (is === 'ask')
    return ` ${say('You can raise it to {amount}. That counts 24 hours after you ask.', { amount: money(whole(raise.to)) })}`;
  const { day, from } = raise.waits!,
    when = lang === 'en' ? clockOf(from, at) : `${date(dayDate(from), from)}, ${clockTime(from)}`;
  return ` ${say('Your {amount} a day counts from {when}.', { amount: money(whole(day ?? raise.to)), when })}`;
}
/** To the page where they ask for it. Nothing is asked for by coming here. */
export const raiseIt = (leave: ((to: Visit) => void) | undefined): { words: string; start: () => Promise<void> } | undefined =>
  leave && { words: 'Raise your daily limit', start: async () => leave({ room: 'more', part: 'limits' }) };
