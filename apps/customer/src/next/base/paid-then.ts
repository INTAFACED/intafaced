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
/** Why nobody can say now what was paid, for a question in full: it is being read, a list is silent, or the worth of one fee isn't known. Null: none of these. */
export function notPaid(plug: Plug, ask: string): { title: string; words: readonly string[] } | null {
  if (!plug.rest) return null;
  const reads = [
      ...(plug.rest.answers ? [plug.rest.answers.read()] : []),
      plug.rest.paid?.read() ?? { is: 'loading' as const },
      plug.events.read(),
    ],
    lost = reads.find((one) => one.is === 'unknown'),
    why = lost?.is === 'unknown' ? lost.why : plug.rest.uncounted?.(ask);
  if (why) return { title: 'What you paid can’t be read right now', words: [why] };
  return reads.some((one) => one.is === 'loading') ? { title: 'Reading your account…', words: [] } : null;
}
export function paidThen(plug: Plug, text: string): PaidThen | null {
  const ask = paidAsk(text);
  if (!ask || !plug.rest) return null;
  const who = plug.who.read();
  if ('value' in who && who.value.as === 'visitor') return null;
  const told = plug.rest.told(ask);
  if (told) return { told };
  const why = notPaid(plug, ask);
  if (why) return { told: null, ...why };
  return {
    told: null,
    title: 'I can’t say what you paid then',
    words: ['This answer reaches 7 days back. Activity has every fee and payment, day by day.'],
  };
}
/** What answers a question about the account isn't here yet, or didn't come: said instead of "no answer". Null: it is here. */
export function notHere(plug: Plug): { title: string; words: readonly string[] } | null {
  const now = plug.rest?.answers?.read();
  if (!now || 'value' in now) return null;
  return now.is === 'unknown'
    ? { title: 'This can’t be answered right now', words: [now.why] }
    : { title: 'Reading your account…', words: [] };
}
