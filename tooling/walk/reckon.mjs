// What each movement of the trader's day has to come to, worked out from agreed terms before the app or the chain is asked (day/after.mjs).
// Nothing here reads a screen: an amount the app shows is judged by this and is never where an expectation comes from.
import { fail, units } from './kit.mjs';

const ONE = 10n ** 18n;
/**
 * What each way costs, as it was agreed and never as a difference of two amounts. The practice exchange keeps a dollar of whatever leaves it
 * (`WITHDRAWAL_FEE` in packages/venue-practice/src/moves.ts, which reckon.test.mjs holds this to). Paying a person and saving cost them nothing.
 */
export const TERMS = { 'out of trading': '1', 'to a person': '0', 'into savings': '0' };

/** An amount to its last digit. */
export function exact(n) {
  const size = n < 0n ? -n : n;
  const part = String(size % ONE)
    .padStart(18, '0')
    .replace(/0+$/, '');
  return `${n < 0n ? '-' : ''}$${size / ONE}${part && `.${part}`}`;
}
/** Down to a whole cent. */
export const centsDown = (n) => n - (n % (ONE / 100n));

/** One movement as agreed: `out` leaves `from`, and `to` gets it less the fee of that way. */
export function movement(what, { way, from, to, out }) {
  const fee = units(TERMS[way] ?? fail(`no terms are agreed for "${way}"`));
  return { what, from, to, out, fee, arrives: out - fee };
}
/** What the review said and what each side's balance really did, each against the terms alone. So two that agree with each other can both be wrong. */
export function judge(one, { review, left, came }) {
  const wrong = [
    ['the review says what leaves is', review.out, one.out],
    ['the review says the fee is', review.fee, one.fee],
    ['the review says what arrives is', review.arrives, one.arrives],
    [`what left ${one.from} is`, left, one.out],
    [`what came to ${one.to} is`, came, one.arrives],
  ].flatMap(([said, is, should]) => (is === should ? [] : `${said} ${exact(is)}, and by the terms it is ${exact(should)}`));
  if (wrong.length) fail(`${one.what}: ${wrong.join('; ')}`);
}
const same = (one, seen) => one.from === seen.from && one.to === seen.to && one.arrives === seen.amount;
const told = ({ from, to, amount }) => `${exact(amount)} from ${from} to ${to}`;
/** Every movement on record is one of the agreed, and each of those is there once. */
export function once(agreed, seen) {
  const left = [...agreed];
  const wrong = [];
  for (const one of seen) {
    const at = left.findIndex((each) => same(each, one));
    if (at >= 0) left.splice(at, 1);
    else wrong.push(`${told(one)} ${agreed.some((each) => same(each, one)) ? 'moved twice' : 'was agreed by nobody'}`);
  }
  wrong.push(...left.map((one) => `${one.what} is not on record`));
  if (wrong.length) fail(wrong.join('; '));
}
/** Whatever is still held back belongs to one agreed movement, and no two holds to the same. */
export function holdsBelong(agreed, holds) {
  const left = [...agreed];
  for (const one of holds) {
    const at = left.findIndex((each) => same(each, one));
    if (at < 0) fail(`${told(one)} is held, and no movement accounts for it`);
    left.splice(at, 1);
  }
}
/** What lies in each place after all of them, from what lay there before. */
export function stands(before, agreed) {
  const now = { ...before };
  for (const { from, to, out, arrives } of agreed) {
    now[from] = (now[from] ?? 0n) - out;
    now[to] = (now[to] ?? 0n) + arrives;
  }
  return now;
}
/**
 * Whether the screen shows this very stop, and if not, what it shows instead. `said` is what the trade's own place tells ("BTC long: all 0.01 BTC, at
 * 58,000"), and the stop is the exchange's first record of it (`stopOf` in day/after.mjs). A price that stands anywhere else never gets here.
 */
export function tellsStop(coin, [, side, , remaining, trigger, state], said) {
  const [, size, at] =
    new RegExp(`^${coin} ${side === 'sell' ? 'long' : 'short'}: all ([\\d,.]*\\d) ${coin}, at ([\\d,.]*\\d)$`).exec(said) ?? [];
  const is = (shown, should) => shown !== undefined && units(shown) === units(should);
  return (
    (state === 'waiting' && is(size, remaining) && is(at, trigger)) ||
    `“${said}”, and the exchange holds ${side} ${remaining} at ${trigger}, ${state}`
  );
}
