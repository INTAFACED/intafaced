import { MoneyError, parseAmount, type Amount } from '@intafaced/ledger-client';
import { PayError } from './internal.js';

export function refundAmountFrom(text: string): Amount {
  let amount: Amount;
  try {
    amount = parseAmount(text);
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error;
    throw new PayError(`Refund amount is not one the ledger can carry (${error.message}). Nothing was moved.`, 'pay.invalid_amount');
  }
  if (amount <= 0n) throw new PayError('Refund amount must be above zero. Nothing was moved.', 'pay.invalid_amount');
  return amount;
}
