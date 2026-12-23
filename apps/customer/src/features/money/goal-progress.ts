import { parseAmount } from '../../shared/money';

export type Share = { basisPoints: number; reached: boolean };

export function goalShare(balance: string, target: string | null): Share | null {
  if (target === null) return null;
  try {
    const have = parseAmount(balance);
    const goal = parseAmount(target);
    if (goal <= 0n || have < 0n) return null;
    if (have >= goal) return { basisPoints: 10_000, reached: true };
    return { basisPoints: Number((have * 10_000n) / goal), reached: false };
  } catch {
    return null;
  }
}
