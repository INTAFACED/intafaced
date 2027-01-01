/** What the room says about following somebody with practice money: what a yes is about, what the copy does, and how it went. */
import { noBetter } from '../../base/cents.ts';
import { abs, cmp, mul, sign, sub } from '../../base/dec.ts';
import type { Dec, Time } from '../../plug.ts';
import type { AloneHeld } from '../../plug/alone.ts';
import type { FollowAnswer, FollowLook, FollowTerms } from '../../plug/follow.ts';
import type { FollowCopy } from '../../plug/follow-copy.ts';
import { when } from '../columns/kit.tsx';
import { day, dollars, late, many, percent, rangeWords } from './words.ts';

export const COPY_TITLE = 'Copy trader';
/** Once nobody read the trader for so long, the copy opens nothing: whoever looks at it should know. */
const BEHIND_MS = 3 * 60_000;
/** An answer is about days that are over. After this long it says little about the trader of today. */
const OLD_MS = 7 * 86_400_000;

/** One press that takes away what stands in the way: other terms, or their trades read anew. */
export interface Try {
  readonly says: string;
  readonly set: Partial<FollowTerms> | 'again';
}
/** What stands in the way of following by this answer. Null: nothing. */
export function notYet(look: FollowLook, now: Time): { readonly words: string; readonly tries: readonly Try[] } | null {
  const readAt = look.readAt ?? look.askedAt;
  if (look.never) return { words: look.never, tries: [] };
  if (look.terms.atStart === 'join')
    return {
      words: 'A copy never joins trades they are in already, so look at them without that first.',
      tries: [{ says: 'Without their open trades', set: { atStart: 'leave' } }],
    };
  if (look.terms.stop === null)
    return {
      words: 'Choose a stop loss for every copied order. Review the estimated result before you start.',
      tries: ['0.1', '0.25'].map((stop) => ({ says: `Stop loss ${percent(stop)} away`, set: { stop } })),
    };
  if (now - readAt > OLD_MS)
    return {
      words: `Last updated ${day(readAt)}. Refresh before copying.`,
      tries: [{ says: 'Read again', set: 'again' }],
    };
  return null;
}

/** What the answer holds against them, and the yes it needs by name. Null: it was a sure gain, and the press itself is the yes. */
export function askFirst(a: FollowAnswer): { readonly says: string; readonly yes: string } | null {
  if (a.elsewhere.length > 0)
    return { says: 'They made no trade from this address in this time.', yes: 'I know that they trade from another account' };
  if (a.verdict === 'cannot' || !a.between)
    return { says: 'Nobody can say what following them would have left you.', yes: 'I know that nobody can say' };
  const end = `${dollars(a.money)} would have become ${rangeWords(a.between)}`;
  if (a.verdict === 'less') return { says: `You would have lost money: ${end}.`, yes: 'I know that it lost money' };
  if (a.few)
    return {
      says: `${a.orders ? `Only ${many(a.orders.closed, 'finished trade')}` : 'Too few trades'}, so what they made may just as well be luck.`,
      yes: 'I know that it may be luck',
    };
  if (a.verdict === 'unclear')
    return { says: `Nobody can say whether it was a gain or a loss: ${end}.`, yes: 'I know that it may be a loss' };
  return null;
}
/** All that the yes is about, in sentences. A piece between two stars is lit. */
export function doesWords(t: FollowTerms, mostLoss: Dec): readonly string[] {
  return [
    `Copy *new* trades *${t.delaySeconds ? `about ${late(t.delaySeconds)} later` : 'as soon as they are known'}*. Existing positions are excluded.`,
    t.size === 'theirs'
      ? 'Position sizes *match the trader’s as a share of account value*.'
      : `At most *${dollars(t.money)} in one market* and ${dollars(mul(t.money, '3', 'floor'))} in all, at any time.`,
    ...(t.stop === null ? [] : [`Every order has a stop loss *${percent(t.stop)} away*.`]),
    `At a loss of *${dollars(mul(t.money, mostLoss, 'floor'))}*, copying stops permanently and all copied positions close.`,
    `A gap past a stop loss can increase losses up to the full *${dollars(t.money)}* allocation.`,
    'If the trader may have exited, the copied position closes.',
  ];
}

/** The first line about a copy: what it made, or that nobody can say right now. */
export function copyHead(c: FollowCopy): {
  readonly begins: string;
  readonly lit: string;
  readonly tone: '' | 'up' | 'down';
  readonly ends: string;
} {
  if (c.state === 'waiting') return { begins: 'It waits for', lit: 'your wallet', tone: '', ends: '.' };
  if (c.began === null) return { begins: '', lit: 'It never traded', tone: '', ends: '.' };
  if (!c.made) return { begins: 'What it made', lit: 'can’t be read right now', tone: '', ends: '.' };
  // Cut toward less, as the money it brings back is: a loss never reads smaller than it is, and the two add up to what it got.
  const total = noBetter(c.made.total),
    is = sign(total);
  if (is === 0)
    return { begins: 'It made', lit: c.state === 'over' ? 'nothing' : 'nothing yet', tone: '', ends: ` on ${dollars(c.terms.money)}.` };
  return {
    begins: c.state === 'over' ? 'Final PnL' : 'PnL to date',
    lit: `${is > 0 ? '+' : '−'}${dollars(abs(total))}`,
    tone: is > 0 ? 'up' : 'down',
    ends: ` on ${dollars(c.terms.money)}.`,
  };
}
/** What it is doing now. */
export function copyNow(c: FollowCopy, now: Time): string {
  if (c.state === 'waiting') return 'Copying starts after your final signature.';
  if (c.state === 'over')
    return `It is over${c.ended ? ` since ${when(c.ended)}` : ''}.${c.why ? ` ${c.why}` : ''}${c.closing ? ' What it held is still being closed.' : ''}`;
  if (c.asOf === null || now - c.asOf > BEHIND_MS)
    return `${c.asOf ? `Trader activity can’t be read since ${when(c.asOf)}` : 'Trader activity can’t be read right now'}. New positions are paused. Check the stop loss on each open position.`;
  return `Copying active${c.began ? ` since ${when(c.began)}` : ''}.`;
}
export const heldRow = (h: AloneHeld): { readonly name: string; readonly more: string } => ({
  name: `${h.side === 'long' ? 'Long' : 'Short'} ${h.size} ${h.coin}`,
  more: h.stop ? `Stop loss ${h.stop.at}` : 'No stop loss',
});
/** The difference in a sentence, in the same words whichever way it went. */
export function apartBy(byPage: Dec, byCopy: Dec): string {
  const by = sub(byCopy, byPage);
  if (cmp(abs(by), '0.01') < 0) return 'Actual and estimated balances differ by less than $0.01.';
  return `Your balance is ${dollars(abs(by))} ${sign(by) > 0 ? 'above' : 'below'} the estimate.`;
}
