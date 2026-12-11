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

export function movementShares(inflow: string, outflow: string): { inflow: number; outflow: number } | null {
  try {
    const into = parseAmount(inflow);
    const out = parseAmount(outflow);
    if (into < 0n || out < 0n) return null;
    const widest = into > out ? into : out;
    if (widest === 0n) return null;
    return { inflow: Number((into * 10_000n) / widest), outflow: Number((out * 10_000n) / widest) };
  } catch {
    return null;
  }
}
