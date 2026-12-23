export const MAX_SWAP_SLIPPAGE_BPS = 5_000;
const SLIPPAGE_DENOM = 10_000n;

export function swapMinOutFloor(quoteOut: bigint, slippageBps: number): bigint | null {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > MAX_SWAP_SLIPPAGE_BPS) return null;
  if (quoteOut <= 0n) return null;
  const floor = (quoteOut * (SLIPPAGE_DENOM - BigInt(slippageBps))) / SLIPPAGE_DENOM;
  return floor > 0n ? floor : null;
}
