/** What the room says about following somebody with practice money: what a yes is about, what the copy does, and how it went. */
import { noBetter, noLess } from '../../base/cents.ts';
import { abs, add, cmp, mul, sign, sub } from '../../base/dec.ts';
import { price } from '../../base/format.ts';
import type { Dec, Time } from '../../plug.ts';
import type { AloneHeld } from '../../plug/alone.ts';
import type { FollowAnswer, FollowLook, FollowTerms } from '../../plug/follow.ts';
import type { FollowCopy, NotCopied, TheirTrade } from '../../plug/follow-copy.ts';
import { when } from '../columns/kit.tsx';
import { costs, day, dollars, late, many, percent, rangeWords } from './words.ts';

export const COPY_TITLE = 'Copy trader';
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
export function doesWords(t: FollowTerms, { mostLoss, sharpest }: Pick<FollowAnswer, 'mostLoss' | 'sharpest'>): readonly string[] {
  return [
    `Copy *new* trades *as soon as they are known*, mostly within seconds.${t.delaySeconds ? ` The estimate assumed ${late(t.delaySeconds)}.` : ''} Existing positions are excluded.`,
    `*No borrowed money.* All copied positions together never cost more than *${dollars(t.money)}*, even where the trader borrows. At two and a half times that value, a part is sold.`,
    ...(t.stop === null ? [] : [`Every order has a stop loss *${percent(t.stop)} away*.`]),
    `At a loss of *${costs(mul(t.money, mostLoss, 'ceil'))}*, copying stops permanently and all copied positions close.`,
    // A stop is no promise: how far a price really went in one hour says what can lie beyond it.
    `A gap past a stop loss can increase losses up to the full *${dollars(t.money)}* allocation. ${sharpest ? `While they traded, a price in their markets moved by up to *${percent(sharpest.part, { up: true })} in one hour* (${sharpest.coin}, ${day(sharpest.at)}). The next jump can be larger.` : 'How far prices jumped in their markets isn’t known.'}`,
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
    return `It is over${c.ended ? ` since ${when(c.ended)}` : ''}.${c.why ? ` ${c.why}` : ''}${c.closing ? ' What it held is still being closed.' : ''}${c.needsThem ? ' It can’t close what it holds any more. Only your own wallet can.' : ''}`;
  if (c.permission?.over)
    return `Trading permission ended ${when(c.permission.until)}. Nothing opens or closes until you renew it, also when the trader exits. ${stopsWords(c.holds)}`;
  const { sees } = c;
  if (sees === null && c.began !== null && now - c.began <= ASKS_MS) return 'Copying is starting. Trader activity arrives in a moment.';
  if (!sees?.opens)
    return `${sees ? `Trader activity can’t be read since ${when(sees.upTo)}` : 'Trader activity can’t be read right now'}. New positions are paused. ${stopsWords(c.holds)}`;
  return `Copying active${c.began ? ` since ${when(c.began)}` : ''}.${c.permission?.renews ? ` The exchange lets it trade only until ${when(c.permission.until)}.` : ''}`;
}
/** Only what the exchange has: a stop is promised for none that lacks one, and nothing is said of what nobody can read. */
function stopsWords(holds: FollowCopy['holds']): string {
  if (holds === null) return 'Open positions can’t be read right now either.';
  if (holds.length === 0) return 'No open positions.';
  const bare = holds.filter((one) => one.stop === null).map((one) => one.coin);
  return bare.length === 0 ? 'Every open position has its stop loss at the exchange.' : `No stop loss on ${bare.join(' and ')} right now.`;
}
export const heldRow = (h: AloneHeld): { readonly name: string; readonly more: string } => ({
  name: `${h.side === 'long' ? 'Long' : 'Short'} ${h.size} ${h.coin}`,
  more: h.stop ? `Stop loss ${price(h.stop.at, h.stop.at)}` : 'No stop loss',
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
    nothing = now - at < ACTS_MS ? 'yours has done nothing so far' : 'yours stayed as it was',
    not = did?.words ? held + did.words : why && NOT_COPIED[why];
  // "Less than their part" is only true of something that traded.
  if (!traded && why === 'limited' && !did?.words) return `${is ?? nothing}, your limits held it back`;
  if (is || not) return [is, not].filter(Boolean).join(', ');
  if (isPassed) return 'their next one came right after it';
  return nothing;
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
  const cut = (of: Dec): Dec => (sign(of) < 0 ? noLess(of) : noBetter(of)),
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
  if (cmp(abs(by), '0.01') < 0) return 'Actual and estimated balances differ by less than $0.01.';
  return `Your balance is ${dollars(abs(by))} ${sign(by) > 0 ? 'above' : 'below'} the estimate.`;
}
