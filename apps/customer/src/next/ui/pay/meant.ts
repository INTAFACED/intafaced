/**
 * "Send anna 20", "split dinner with leo and anna 90": what a sentence about paying people says, read once for Home, the phone and the desk. It only fills in a
 * form: whoever is called that is looked up there, and nothing goes anywhere by it.
 */
import { someRead } from '../../base/known.ts';
import { plain as bare } from '../../base/command/plain.ts';
import { POLITE, readPay, type PaySaid } from '../../base/pay-said.ts';
import type { Plug } from '../../plug.ts';
import { known } from '../columns/trail.ts';
import type { PayAsked } from './form.ts';
import { listOf } from './more-words.ts';
import { EVERY, short as briefly } from './words.ts';

export interface PayMeant {
  readonly said: PaySaid;
  readonly title: string;
  readonly note: string;
}
/** "Pay trading 50" is about a place of their own, and no person. */
const PLACES =
  /^(?:trading|wallet|spending|savings?|vault|pot|safe|exchange|futures|spot|account|desk|bank|card|cash|fees?|everyone|everybody|them|him|her)$/i;
/** Dollars, and the coins that everybody names, also while the list of what is traded isn't there yet. */
const COIN = /^(?:usdc?|usdt|dollars?|eth|ether|ethereum|btc|bitcoin|sol|solana)$/i;
/** "Send eth 0.5" is half a coin, and nobody called eth is paid fifty cents. Whoever means a person of that name writes the @. */
function isCoin(plug: Plug, name: string, words: string): boolean {
  if (words.toLowerCase().includes(`@${name.toLowerCase()}`)) return false;
  const is = (one: string | null | undefined): boolean => one?.toLowerCase() === name.toLowerCase();
  return (
    COIN.test(name) ||
    !!known(plug.daily?.assets.read())?.some((a) => is(a.symbol) || is(a.name)) ||
    !!known(plug.holdings.read())?.some((h) => is(h.asset) || is(h.name))
  );
}
/** A word somebody is called by: "@ben", "trader_783165a38938", "783_ben". "Usd100", "5k" and "20usdc" are sums. */
const isCalled = (w: string): boolean =>
  /^@./.test(w) ||
  (/^(?=.*\d)(?=.*[\p{L}_])[\p{L}\p{N}_.'’-]+$/u.test(w) && !/^(?:(?:usdc?|usdt)\d[\d.]*k?|\d+(?:\.\d+)?\p{L}*[.'’-]*)$/iu.test(w));
/** What is said of a payment without whom it names: the digits in "@trader_783165a38938", or in the "Agent 47" somebody saved, say who and never how much. */
export function withoutNames(plug: Plug, said: string): string {
  let left = said.split(/\s+/);
  const saved = (known(plug.money?.people.read()) ?? [])
    .map((p) => bare(p.name ?? ''))
    .filter((name) => /\d/.test(name) && /\p{L}/u.test(name))
    .sort((x, y) => y.length - x.length);
  for (const name of saved)
    for (let from = 0; from < left.length; from++)
      for (let to = left.length; to > from; to--)
        if (bare(left.slice(from, to).join(' ')) === name) left = [...left.slice(0, from), ...left.slice(to)];
  return left.filter((w) => !isCalled(w.replace(/^[("'“]+|[)"'”,;:]+$/g, ''))).join(' ');
}
/** A sentence about paying people. An address or a name they gave one stays with the form for addresses. */
export function payMeant(plug: Plug, words: string): PayMeant | null {
  if (known(plug.pay?.here.read()) !== true) return null;
  const said = readPay(words.trim().replace(POLITE, ''));
  if (!said || said.names.some((n) => PLACES.test(n))) return null;
  const { way, amount, names, note, every, link } = said,
    calls = new Set(someRead(plug.money?.people.read()).flatMap((p) => (p.name ? [p.name.toLowerCase()] : [])));
  if (way === 'pay' && !names.length && !link) return null;
  // A handle is one word. "My wallet", "trading account" or "the landlord" is a place of their own, or somebody whom the form for sending asks about.
  if (way === 'pay' && names.some((n) => /\s/.test(n) || isCoin(plug, n, words))) return null;
  if (way === 'pay' && names.length === 1 && calls.has(names[0]!.toLowerCase())) return null;
  if (names.length > 1 && way === 'pay') return null;
  // "Send agent 47", where somebody saved is called that: the 47 is who, and nobody called agent gets it.
  if (way === 'pay' && amount && !/\d/.test(withoutNames(plug, words))) return null;
  const who = listOf(names.map((n) => `@${n}`)),
    much = amount ? briefly(amount) : null;
  return {
    said,
    title:
      way === 'split'
        ? [names.length || !note ? 'Split' : `Split the ${note}:`, much ?? 'a bill', who && `with ${who}`].filter(Boolean).join(' ')
        : way === 'ask'
          ? `Ask ${who} for ${much ?? 'money'}`
          : link
            ? `A link with ${much ?? 'money'} in it`
            : `Pay ${who}${much ? ` ${much}` : ''}${every ? ` ${EVERY[every]}` : ''}`,
    note: way === 'pay' ? 'fills in the form, and pays nothing yet' : 'fills in the form, and asks nobody yet',
  };
}
/** What the form is filled in with, from what was said. */
export const askedBy = ({ way, amount, names, note, every, link, me }: PaySaid): PayAsked => ({
  way,
  names,
  me,
  link,
  ...(amount ? { amount } : {}),
  ...(note ? { note } : {}),
  ...(every ? { every } : {}),
});
/** From Search on the desk to the form in Pay. It stands in no address, is kept nowhere, and is taken once. */
let waits: PayAsked | null = null;
export const handAsked = (asked: PayAsked): void => void (waits = asked);
export function takeAsked(): PayAsked | null {
  const asked = waits;
  waits = null;
  return asked;
}
