/** What the room says about following somebody with practice money: what a yes is about, what the copy does, and how it went. */
import { abs, add, cmp, mul, neg, round, sign, sub } from '../../base/dec.ts';
import { price } from '../../base/format.ts';
import type { Dec, Time } from '../../plug.ts';
import type { AloneHeld } from '../../plug/alone.ts';
import type { FollowAnswer, FollowLook, FollowTerms } from '../../plug/follow.ts';
import type { FollowCopy, NotCopied, TheirTrade } from '../../plug/follow-copy.ts';
import { when } from '../columns/kit.tsx';
import { day, dollars, late, many, percent, rangeWords } from './words.ts';

export const COPY_TITLE = 'Follow them';
/** Just begun, or its service just started: it asks for them at once, and an answer comes in seconds. */
const ASKS_MS = 45_000;
/** The copy acts within seconds. One that has done nothing for so long won't any more. */
const ACTS_MS = 60_000;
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
      words: 'A copy has a stop on every order. How far away? You see what it would have done before you say yes.',
      tries: ['0.1', '0.25'].map((stop) => ({ says: `Stop ${percent(stop)} away`, set: { stop } })),
    };
  if (now - readAt > OLD_MS)
    return {
      words: `They were read on ${day(readAt)}. Read them again before you follow them.`,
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
export function doesWords(t: FollowTerms, { mostLoss, sharpest }: Pick<FollowAnswer, 'mostLoss' | 'sharpest'>): readonly string[] {
  return [
    `It copies their *next* trades *as soon as it sees them*, mostly within seconds.${t.delaySeconds ? ` The answer counted with ${late(t.delaySeconds)}.` : ''} What they hold already is left alone.`,
    t.size === 'theirs'
      ? 'Its trades are *as large beside your money as theirs are beside theirs*.'
      : `It opens at most *${dollars(t.money)} in one market* and ${dollars(mul(t.money, '3', 'floor'))} in all, also after it has earned something.`,
    ...(t.stop === null ? [] : [`Every order has a stop *${percent(t.stop)} away*.`]),
    `Once *${dollars(mul(t.money, mostLoss, 'floor'))}* is lost it closes everything and ends for good.`,
    // A stop is no promise: how far a price really went in one hour says what can lie beyond it.
    `If a price jumps past a stop, the trade closes only where the jump ends. ${sharpest ? `While they traded, a price in their markets moved by up to *${percent(sharpest.part, { up: true })} in one hour* (${sharpest.coin}, ${day(sharpest.at)}). The next jump can be larger.` : 'How far prices jumped in their markets isn’t known.'}`,
    `So it can lose more than its limits say, but never more than the *${dollars(t.money)}* it got.`,
    'If it may have missed how they got out of a trade, it closes its own.',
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
  const total = round(c.made.total, 2, 'floor'),
    is = sign(total);
  if (is === 0)
    return { begins: 'It made', lit: c.state === 'over' ? 'nothing' : 'nothing yet', tone: '', ends: ` on ${dollars(c.terms.money)}.` };
  return {
    begins: c.state === 'over' ? 'It' : 'So far it',
    lit: `${is > 0 ? 'made' : 'lost'} ${dollars(abs(total))}`,
    tone: is > 0 ? 'up' : 'down',
    ends: ` on ${dollars(c.terms.money)}.`,
  };
}
/** What it is doing now. */
export function copyNow(c: FollowCopy, now: Time): string {
  if (c.state === 'waiting') return 'It trades nothing before your last signature.';
  if (c.state === 'over')
    return `It is over${c.ended ? ` since ${when(c.ended)}` : ''}.${c.why ? ` ${c.why}` : ''}${c.closing ? ' What it held is still being closed.' : ''}${c.needsThem ? ' It can’t close what it holds any more. Only your own wallet can.' : ''}`;
  if (c.permission?.over)
    return `Its permission to trade ended ${when(c.permission.until)}. It opens and closes nothing until you let it go on, also when they get out. ${stopsWords(c.holds)}`;
  const { sees } = c;
  if (sees === null && c.began !== null && now - c.began <= ASKS_MS) return 'It begins to follow them now. What they do comes in a moment.';
  if (!sees?.opens)
    return `${sees ? `What they do can’t be read since ${when(sees.upTo)}` : 'What they do can’t be read right now'}. Until it can, it opens nothing. ${stopsWords(c.holds)}`;
  return `It follows them${c.began ? ` since ${when(c.began)}` : ''}.${c.permission?.renews ? ` The exchange lets it trade only until ${when(c.permission.until)}.` : ''}`;
}
/** Only what the exchange has: a stop is promised for none that lacks one, and nothing is said of what nobody can read. */
function stopsWords(holds: FollowCopy['holds']): string {
  if (holds === null) return 'What it holds can’t be read right now either.';
  if (holds.length === 0) return 'It holds nothing.';
  const bare = holds.filter((one) => one.stop === null).map((one) => one.coin);
  return bare.length === 0
    ? 'Every trade it holds has its stop at the exchange.'
    : `Its ${bare.join(' and ')} ${bare.length === 1 ? 'trade has' : 'trades have'} no stop right now.`;
}
export const heldRow = (h: AloneHeld): { readonly name: string; readonly more: string } => ({
  name: `${h.side === 'long' ? 'Long' : 'Short'} ${h.size} ${h.coin}`,
  more: h.stop ? `stop at ${price(h.stop.at, h.stop.at)}` : 'no stop stands',
});
/** A trade of theirs that was left alone looks like a fault, unless the reason stands beside it. */
const NOT_COPIED: Record<NotCopied, string> = {
  before_you: 'left alone, they were in it before you came',
  too_small: 'left alone, too small with your money',
  limited: 'less than their part, your limits held it back',
  money_unknown: 'left alone, nobody could say how big it was for them',
  too_late: 'left alone, it was seen too late',
  closed_here: 'left alone, yours was closed already',
  missed: 'left alone, something they did in between couldn’t be seen',
  no_market: 'left alone, it can’t be traded here, or not with a stop that far away',
};
export const theirRow = (one: TheirTrade, now: Time): { readonly name: string; readonly more: string } => ({
  name: `${when(one.at)} ${one.side === 'buy' ? 'bought' : 'sold'} ${one.size} ${one.coin} at ${price(one.price, one.price)}`,
  more: didWords(one, now),
});
/** What the copy really did about it, and why not more. */
function didWords({ did, why, isPassed, at }: TheirTrade, now: Time): string {
  const traded = did?.size && sign(did.size) !== 0 ? `yours ${did.side === 'sell' ? 'sold' : 'bought'} ${did.size}` : null,
    is = traded ?? (did?.isOnItsWay ? 'yours is on its way' : did?.size === null ? 'what yours did can’t be read right now' : null),
    // Nobody knows yet whether it opened: then what held it back is said, and not that nothing came of it.
    held = traded ? 'less than their part: ' : is ? 'held back by your limits: ' : 'nothing opened for it: ',
    not = did?.words ? held + did.words : why && NOT_COPIED[why];
  if (is || not) return [is, not].filter(Boolean).join(', ');
  if (isPassed) return 'their next one came right after it';
  return now - at < ACTS_MS ? 'yours has done nothing so far' : 'yours stayed as it was';
}
/** Why it holds nothing. Somebody whose trader just traded and who reads "it waits for their next trade" thinks it is broken. */
export const holdsNothing = (c: Pick<FollowCopy, 'state' | 'theirs'>): string =>
  c.state === 'over' ? 'Nothing.' : c.theirs.length ? 'Nothing right now.' : 'Nothing yet. It waits for their next trade.';
/**
 * Page, copy and every reason in whole cents that add up as they stand there: whoever checks them with a pencil gets the same. What was cut from each is
 * given back cent by cent where most was cut. A reason of less than a cent isn't told.
 */
export function inCents(b: {
  readonly byPage: Dec;
  readonly byCopy: Dec;
  readonly reasons: readonly { readonly words: string; readonly amount: Dec }[];
}): {
  readonly byPage: Dec;
  readonly byCopy: Dec;
  readonly reasons: readonly { readonly words: string; readonly amount: Dec }[];
} {
  const cut = (of: Dec): Dec => (sign(of) < 0 ? neg(round(abs(of), 2, 'floor')) : round(of, 2, 'floor')),
    [byPage, byCopy] = [cut(b.byPage), cut(b.byCopy)],
    all = b.reasons.map((one) => ({ ...one, amount: cut(one.amount), rest: sub(one.amount, cut(one.amount)) }));
  let apart = sub(sub(byCopy, byPage), add('0', ...all.map((one) => one.amount)));
  for (const one of [...all].sort((x, y) => cmp(y.rest, x.rest) * (sign(apart) < 0 ? -1 : 1))) {
    if (sign(apart) === 0) break;
    const cent = sign(apart) > 0 ? '0.01' : '-0.01';
    one.amount = add(one.amount, cent);
    apart = sub(apart, cent);
  }
  return { byPage, byCopy, reasons: all.filter((one) => sign(one.amount) !== 0).map(({ words, amount }) => ({ words, amount })) };
}
/** Which time the page and the copy are laid side by side for. It ends with a full hour, so for a while it can lack the end of the copy itself. */
export function upTo(b: { readonly from: Time; readonly until: Time }, ended: Time | null): string {
  const lacks = ended !== null && ended > b.until;
  return `From ${when(b.from)} up to ${when(b.until)}.${lacks ? ` What came after that, also how it ended, is added after the next full hour.` : ''}`;
}
/** The difference in a sentence, in the same words whichever way it went. */
export function apartBy(byPage: Dec, byCopy: Dec): string {
  const by = sub(byCopy, byPage);
  if (cmp(abs(by), '0.01') < 0) return 'Your copy did what the page would have said.';
  return `Your copy has ${dollars(abs(by))} ${sign(by) > 0 ? 'more' : 'less'} than the page would have said. Why:`;
}
