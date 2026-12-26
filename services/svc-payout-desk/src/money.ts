import { DECIMALS, formatAmount, parseAmount, type Amount } from '@intafaced/money-math';
import { TOKEN_DECIMALS } from './chain/network.js';

const STEP = 10n ** BigInt(DECIMALS - TOKEN_DECIMALS);

/** Our exact amount as the token's smallest units. Refuses anything finer than the token can carry. */
export function toTokenUnits(amount: Amount): bigint {
  if (amount % STEP !== 0n) throw new Error(`${formatAmount(amount)} has more decimals than the token`);
  return amount / STEP;
}

export function fromTokenUnits(units: bigint): Amount {
  return units * STEP;
}

/** Postgres pads `numeric` with zeros; the wire does not. */
export function wire(value: string | Amount): string {
  return formatAmount(parseAmount(value));
}
