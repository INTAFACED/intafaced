/**
 * "Fees this week", "my funding last week": what was paid in a time of the calendar, said in as few words as people type. The search of every screen
 * asks here, so that Home, the desk and the phone give one answer: the account's own, `rest.told`.
 */
import type { Plug } from '../plug.ts';
import type { Told } from '../plug/rest.ts';

const SHORT =
  /^(?:my )?(fees?|funding) (?:paid )?(?:(?:in|on|over|for) )?(?:the )?((?:this|last|past|previous) (?:week|\d+ days)|yesterday|(?:(?:this|last) )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)$/i;
/** The question in full: without "did I pay" the account would tell what a trade costs. Null: other words. */
export function paidAsk(text: string): string | null {
  const said = SHORT.exec(
    text
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/ ?\?+$/, ''),
  );
  return said && `what did I pay in ${said[1]} ${said[2]}`;
}
/** `told`: the answer. Else why there is none now: one line, and what stands under it. */
export type PaidThen = { told: Told } | { told: null; title: string; words: readonly string[] };
export function paidThen(plug: Plug, text: string): PaidThen | null {
  const ask = paidAsk(text);
  if (!ask || !plug.rest) return null;
  const who = plug.who.read();
  if ('value' in who && who.value.as === 'visitor') return null;
  const told = plug.rest.told(ask);
  if (told) return { told };
  const reads = [plug.fills.read(), plug.events.read()],
    lost = reads.find((one) => one.is === 'unknown');
  if (lost?.is === 'unknown') return { told: null, title: 'What you paid can’t be read right now', words: [lost.why] };
  if (reads.some((one) => one.is === 'loading')) return { told: null, title: 'Reading your account…', words: [] };
  return {
    told: null,
    title: 'I can’t say what you paid then',
    words: ['This answer reaches 7 days back. Activity has every fee and payment, day by day.'],
  };
}
