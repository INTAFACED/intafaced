/** Every sentence about a copied account, in one place. Nothing is left out, scaled or replaced without one. */
import type { z } from 'zod';
import type { ACCOUNT_COPY_BOOKS, accountCopyViewSchema } from '@intafaced/contracts/trade-account-copy-procedures';
import { sign } from '../../base/dec.ts';
import { dayIn, monthShort, yearOf } from '../../base/shared.ts';
import type { Book, CopiedPast, CopyFailed, Found, NotTheSame } from '../../plug/copy.ts';
import { holed, JOINED_MS } from '../money/past';
import { cents, coinOf, shown } from '../orders/words';

export type View = z.output<typeof accountCopyViewSchema>;
export type Reading = NonNullable<View['reading']>;
type Left = NonNullable<View['copy']>['left'][number];
type Turned = NonNullable<View['copy']>['turned'][number];

const FAILED: Readonly<Record<NonNullable<Reading['failure']>, { readonly why: CopyFailed; readonly words: string }>> = {
  not_an_address: { why: 'not an address', words: 'That is not an address. One begins with 0x and has 42 characters.' },
  nothing_there: { why: 'nothing there', words: 'Hyperliquid says there is nothing on this address.' },
  nothing_to_copy: {
    why: 'nothing to copy',
    words: 'What this address holds is in vaults, staking, predictions or coins we don’t have yet.',
  },
  no_answer: { why: 'no answer', words: 'Hyperliquid didn’t answer. Nothing has changed here. Try again.' },
  unreadable: { why: 'unreadable', words: 'Something in this account can’t be read yet. Nothing has changed here.' },
  too_many_waiting: { why: 'too many people', words: 'Very many people are reading an account right now. Try again in a minute.' },
  too_often: { why: 'too often', words: 'You had many accounts read just now. Wait a minute, or make an account here.' },
};
export const failed = ({ failure, others }: Reading): { readonly why: CopyFailed; readonly words: string } => {
  const said = FAILED[failure ?? 'unreadable'];
  if (failure !== 'nothing_there' || others.length === 0) return said;
  return { ...said, words: `${said.words} It has ${counted(others.length, 'other account')}: choose one.` };
};
export const NOT_SENT = 'We couldn’t ask our own server. Nothing has changed here. Try again.';
/** A public account that was offered to them a while ago. */
export const NOT_LENT = 'That public account isn’t offered any more. Borrow another one.';
/** Somebody signed in wants to borrow one. */
export const NONE_LENT = 'No public account is offered right now. Try again in a minute.';
export const LENT_LATE = 'Reading it takes longer than usual. Try again in a minute.';
export const LENT_OFTEN = 'You had many accounts read just now. Wait a minute, then try again.';
/** About what a looked-at account did before. Nobody has to press anything: it is asked for again by itself, but for a reading that is gone. */
export const BEFORE_AGAIN = 'This can’t be read right now. We keep asking.';
export const BEFORE_MISSING = 'Hyperliquid didn’t tell what this account did before. We ask again in a minute.';
export const BEFORE_MANY = 'Many people want to see what an account did before. We ask again in a minute.';
export const BEFORE_GONE = 'This account was read too long ago to ask what it did before. Leave it and open it again.';
/** While a press goes on by itself. */
export const TRYING = 'Our own server doesn’t answer right now. We keep trying by ourselves.';
/** It never answered in all that time, so nobody can say that nothing has changed. */
export const NO_ANSWER = 'Our own server didn’t answer, so we don’t know whether that worked. Try again in a moment.';
export const NO_WALLET = 'Your account here isn’t ready yet. Try again in a moment.';

export const ASKS = 'You have already traded here. This puts that account aside and opens the copy in its place. “Clear” brings it back.';
/** They pasted an account before they signed in, and another one may stand here already. */
export const STANDS_ASKS =
  'This opens the copy in place of your current account here. “Clear” brings an account you traded on back. An older copy you never traded on goes: paste its address to see it again.';
export const CLEAR_ASKS = 'You have traded on this copy. Clearing it takes that back too, and your account from before returns as it was.';
export const REFUSED: Readonly<Record<'money_on_its_way' | 'still_owed' | 'read_again', string>> = {
  money_on_its_way: 'Money is on its way to or from your account here. Try again once that has arrived.',
  still_owed: 'You still owe dollars you borrowed here. Pay them back first, then this works.',
  read_again: 'This was read too long ago. Read the account again.',
};
export const RESTLESS = 'It was trading while we read it, so something of that second may be missing.';
export const ORDERS_CUT =
  'Hyperliquid names at most 100 waiting orders at once. This account may have more, and those aren’t here. One could be a stop.';
export const BY_KEY = 'That is a key that only trades. This is the account it trades for.';

const counted = (many: number, one: string): string => `${shown(String(many))} ${one}${many === 1 ? '' : 's'}`;
/** One side of a prediction market: the exchange counts it among the coins, with a number for a name. */
const isPrediction = (name: string): boolean => /^[#+]\d+$/.test(name);
/** The exchange numbers some of its coin markets instead of naming them. */
const named = (name: string): string => (isPrediction(name) ? 'a prediction' : name.startsWith('@') ? 'a coin' : coinOf(name));
const worthOf = (worth: string | null): string => (worth === null ? 'Its price isn’t known' : `Worth $${cents(worth)}`);

function leftWords({ what, name, side, size, worth, why }: Left): string {
  const market = named(name);
  if (what === 'position')
    return `Your ${market} ${side} isn’t here: we don’t have that market. $${cents(worth ?? '0')} in size. Its result so far is in the dollars.`;
  if (what === 'coin' && isPrediction(name))
    return `${shown(size)} ${size === '1' ? 'share' : 'shares'} of a prediction aren’t here: we don’t have those markets. ${worthOf(worth)}.`;
  if (what === 'coin') return `${shown(size)} ${market} aren’t here: we don’t have that coin. ${worthOf(worth)}.`;
  const order = `Your order to ${side} ${market}`;
  if (why === 'in_slices') return `${order} in many small pieces isn’t here: we don’t have that kind.`;
  if (why === 'unknown_kind') return `${order} isn’t here: we don’t know that kind.`;
  if (why === 'closes_nothing') return `${order} isn’t here: it only closes, and nothing is open for it to close.`;
  if (why === 'coin_missing') return `${order} isn’t here: the copy doesn’t hold that much of it.`;
  if (why === 'too_many') return `${order} isn’t here: an account holds 1,000 orders, and this one is far from the price.`;
  return `${order} isn’t here: we don’t have that market.`;
}
export const leftOf = (left: Left): NotTheSame => ({
  what: left.what === 'position' ? 'trade' : left.what,
  name: named(left.name),
  worth: left.worth,
  words: leftWords(left),
});

export const turnedOf = ({ coin, amount, dollars, why }: Turned): NotTheSame => {
  const owed = sign(amount) < 0;
  const many = `${shown(owed ? amount.slice(1) : amount)} ${coin}`;
  const words =
    why === 'other_dollar'
      ? `${many} became $${cents(dollars)}.`
      : owed
        ? `The ${many} you owe there were paid back: $${cents(dollars.replace('-', ''))} less in dollars.`
        : `${many} became $${cents(dollars)}, because the loan there stood on it.`;
  return { what: 'coin', name: coin, worth: dollars, words };
};

/** One quiet line for all of it, or null when everything is here. */
export function lineOf({ left, leftInAll, turned }: Pick<NonNullable<View['copy']>, 'left' | 'leftInAll' | 'turned'>): string | null {
  const wordOf = ({ what, name }: Left) => (what === 'position' ? 'trade' : what === 'coin' && isPrediction(name) ? 'prediction' : what);
  const parts = (['trade', 'order', 'coin', 'prediction'] as const).flatMap((word) => {
    const many = left.filter((one) => wordOf(one) === word).length;
    return many === 0 ? [] : [counted(many, word)];
  });
  const more = leftInAll - left.length;
  if (more > 0) parts.push(`${shown(String(more))} more`);
  const out =
    parts.length === 0 ? [] : [`${parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`} left out`];
  const now = [...new Set(turned.map(({ coin }) => coin))];
  if (now.length > 0) out.push(`${now.join(', ')} counted as dollars`);
  return out.length === 0 ? null : out.join('; ');
}

const NAMED = 3;
/** "Lately in BTC, HYPE, NVDA and more". It was picked some minutes ago: how many trades are open, only the reading knows. */
export function bookOf({ id, worth, trades, markets, noStop }: z.output<(typeof ACCOUNT_COPY_BOOKS)['output']>['books'][number]): Book {
  const names = markets.slice(0, NAMED).map(coinOf),
    last = markets.length > NAMED ? 'more' : names.length > 1 ? names.pop() : undefined;
  const words = `Lately in ${names.join(', ')}${last ? ` and ${last}` : ''}`;
  return { id, words, worth, trades, markets, noStop };
}

/** What it was worth before it was read. The exchange counts vaults and staking in, and nothing of the person's other accounts. */
export function historyOf({
  found,
  others,
}: {
  found: Pick<NonNullable<Reading['found']>, 'address' | 'elsewhere' | 'history'> | null;
  others: Reading['others'];
}): Found['history'] {
  if (!found?.history) return null;
  const inside = !found.address || (found.elsewhere !== null && sign(found.elsewhere) !== 0) ? ' Includes vaults and staking.' : '';
  const outside = others.length > 0 ? ' Excludes other accounts.' : '';
  const points = found.history.map(({ at, worth }) => ({ t: Date.parse(at), v: Number(worth) }));
  return { points: holed(points, JOINED_MS), words: `Deposits and withdrawals affect this line.${inside}${outside}` };
}

/** Since when everything that happened is with our service: nothing from before the copy is there yet, or all of it is. */
export const NONE_YET = Infinity;
export const ALL_HERE = -Infinity;

type Past = NonNullable<NonNullable<View['copy']>['past']>;
/** The day where the person is: "29 Oct", and the year when it isn't this one. */
const day = (at: string): string => {
  const [when, now] = [Date.parse(at), Date.now()];
  const year = yearOf(when, 'device');
  return `${Number(dayIn(when, 'device').slice(8))} ${monthShort(when, 'device')}${year === yearOf(now, 'device') ? '' : ` ${year}`}`;
};
function pastWords({ state, trades, tradesFrom, left, older }: Past): string {
  if (state === 'coming') return 'Its past trades are still being read.';
  if (state === 'missing') return 'Hyperliquid didn’t give its past trades.';
  const since = tradesFrom === null ? '' : `, from ${day(tradesFrom)} on`;
  const more = left === 0 ? '' : ` ${shown(String(left))} in markets we don’t have yet didn’t.`;
  const rest = older ? ' Its older funding is still being read.' : '';
  return `${trades === 0 ? 'No past trade' : counted(trades, 'past trade')} came along${since}.${more}${rest}`;
}
export const pastOf = (past: Past): CopiedPast => ({
  state: past.state,
  trades: past.trades,
  from: past.tradesFrom === null ? null : Date.parse(past.tradesFrom),
  funding: past.fundingFrom === null ? null : Date.parse(past.fundingFrom),
  older: past.older,
  left: past.left,
  words: pastWords(past),
});
