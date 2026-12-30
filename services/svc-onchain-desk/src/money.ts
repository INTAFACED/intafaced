import { DECIMALS, formatAmount, parseUnboundedAmount, type Amount } from '@intafaced/money-math';
import type { Token } from './chain/network.js';
import { Refusal } from './errors.js';

const step = (token: Pick<Token, 'decimals'>): bigint => 10n ** BigInt(DECIMALS - token.decimals);
/** A price of one token in another, and our exact amounts, carry 18 decimals. */
export const ONE: Amount = 10n ** BigInt(DECIMALS);
/** More than any token here has in all. A thousand parts of it still fit every contract and every answer. */
const MOST_WHOLE = 10n ** 15n;

/** What a person typed as the token's smallest units. Refuses zero and anything finer than the token can carry. */
export function toUnits(token: Token, text: string): bigint {
  const amount = parseUnboundedAmount(text);
  if (amount % step(token) !== 0n)
    throw new Refusal('onchain_desk.amount_invalid', `${text} has more decimals than ${token.symbol}, which has ${token.decimals}.`);
  const units = amount / step(token);
  if (units <= 0n || units > MOST_WHOLE * 10n ** BigInt(token.decimals))
    throw new Refusal('onchain_desk.amount_invalid', 'The amount must be more than zero, and not absurd.');
  return units;
}

/** Smallest units as whole tokens, for the wire. */
export const wire = (token: Pick<Token, 'decimals'>, units: bigint): string => formatAmount(units * step(token));

export const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;
