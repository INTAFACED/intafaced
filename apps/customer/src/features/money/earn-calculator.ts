import { formatAmount, parseAmount } from '../../shared/money';

const DAYS_PER_YEAR = 365;
export const CALCULATOR_MAX_DAYS = 3650;

export type EarnCalculation = { perDay: string; total: string; days: number };

export function earnCalculation(input: { amount: string; aprBps: number; days: number }): EarnCalculation | null {
  if (!Number.isInteger(input.aprBps) || input.aprBps < 0) return null;
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > CALCULATOR_MAX_DAYS) return null;
  let principal: bigint;
  try {
    principal = parseAmount(input.amount.trim());
  } catch {
    return null;
  }
  if (principal <= 0n) return null;
  const annual = (principal * BigInt(input.aprBps)) / 10_000n;
  const perDay = annual / BigInt(DAYS_PER_YEAR);
  return { perDay: formatAmount(perDay), total: formatAmount(perDay * BigInt(input.days)), days: input.days };
}
