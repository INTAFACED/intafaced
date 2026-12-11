export const FEE_DENOM = 10_000n;

export class AmmMathError extends Error {
  constructor(
    message: string,
    readonly code: 'amm.zero_input' | 'amm.no_liquidity' | 'amm.bad_fee' | 'amm.insufficient_out',
  ) {
    super(message);
    this.name = 'AmmMathError';
  }
}

export function getAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps: number): bigint {
  if (amountIn <= 0n) throw new AmmMathError('amountIn must be positive', 'amm.zero_input');
  if (reserveIn <= 0n || reserveOut <= 0n) throw new AmmMathError('empty reserves', 'amm.no_liquidity');
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 1000) {
    throw new AmmMathError('feeBps out of range', 'amm.bad_fee');
  }

  const amountInWithFee = amountIn * (FEE_DENOM - BigInt(feeBps));
  const numerator = amountInWithFee * reserveOut;
  const denominator = reserveIn * FEE_DENOM + amountInWithFee;
  return numerator / denominator;
}

export function priceImpactBps(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps: number): number {
  const out = getAmountOut(amountIn, reserveIn, reserveOut, feeBps);
  const spotOut = (amountIn * reserveOut) / reserveIn;
  if (spotOut === 0n) return 0;
  if (out >= spotOut) return 0;
  const lost = spotOut - out;
  return Number((lost * 10_000n) / spotOut);
}
