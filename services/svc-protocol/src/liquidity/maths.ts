const FEE_DENOM = 10_000n;
const MINIMUM_LIQUIDITY = 1_000n;

export function sqrt(y: bigint): bigint {
  if (y < 0n) throw new RangeError('sqrt of a negative');
  if (y < 4n) return y === 0n ? 0n : 1n;
  let z = y;
  let x = y / 2n + 1n;
  while (x < z) {
    z = x;
    x = (y / x + x) / 2n;
  }
  return z;
}

export function optimalPair(r0: bigint, r1: bigint, d0: bigint, d1: bigint): { amount0: bigint; amount1: bigint } {
  if (d0 <= 0n || d1 <= 0n) throw new RangeError('both amounts must be above zero');
  if (r0 === 0n || r1 === 0n) return { amount0: d0, amount1: d1 };
  const b = (d0 * r1) / r0;
  if (b <= d1) return { amount0: d0, amount1: b };
  return { amount0: (d1 * r0) / r1, amount1: d1 };
}

export function sharesFor(supply: bigint, r0: bigint, r1: bigint, a0: bigint, a1: bigint): bigint {
  if (supply === 0n) {
    const root = sqrt(a0 * a1);
    return root > MINIMUM_LIQUIDITY ? root - MINIMUM_LIQUIDITY : 0n;
  }
  const s0 = (a0 * supply) / r0;
  const s1 = (a1 * supply) / r1;
  return s0 < s1 ? s0 : s1;
}

export function shareOfPoolAfter(supply: bigint, shares: bigint): number {
  return bpsOf(shares, (supply === 0n ? MINIMUM_LIQUIDITY : supply) + shares);
}

export { getAmountOut as amountOut } from '../amm/math.js';

export function swapPart(reserveIn: bigint, amountIn: bigint, feeBps: number): bigint {
  const g = FEE_DENOM - BigInt(feeBps);
  const dg = FEE_DENOM + g;
  const root = sqrt(reserveIn * reserveIn * dg * dg + 4n * g * FEE_DENOM * amountIn * reserveIn);
  return (root - reserveIn * dg) / (2n * g);
}

export function floorBy(amount: bigint, bps: number): bigint {
  return (amount * (FEE_DENOM - BigInt(bps))) / FEE_DENOM;
}

function bpsOf(part: bigint, whole: bigint): number {
  return whole === 0n ? 0 : Number((part * FEE_DENOM) / whole);
}

export function parseFeeTiers(raw: string | undefined): number[] | null {
  const text = (raw ?? '').trim();
  if (text === '') return null;
  const tiers = text.split(',').map((part) => part.trim());
  if (!tiers.every((part) => /^(0|[1-9][0-9]{0,3})$/.test(part) && Number(part) <= 1000))
    throw new Error('PROTOCOL_AMM_FEE_TIERS_BPS must be whole bps from 0 to 1000, comma-separated (blank offers only a custom fee)');
  return [...new Set(tiers.map(Number))].sort((a, b) => a - b);
}

export interface EntryDeposit {
  shares: bigint;
  amount0: bigint;
  amount1: bigint;
}

export function entryOf(
  incoming: readonly { from: string; value: bigint; deposit: { amount0: bigint; amount1: bigint } | null }[],
): { shares: bigint; amount0: bigint; amount1: bigint; rootK: bigint } | null {
  let shares = 0n;
  let amount0 = 0n;
  let amount1 = 0n;
  let rootK = 0n;
  for (const transfer of incoming) {
    if (!/^0x0{40}$/i.test(transfer.from) || !transfer.deposit) return null;
    shares += transfer.value;
    amount0 += transfer.deposit.amount0;
    amount1 += transfer.deposit.amount1;
    rootK += sqrt(transfer.deposit.amount0 * transfer.deposit.amount1);
  }
  return shares === 0n ? null : { shares, amount0, amount1, rootK };
}

export interface PositionFigures {
  amount0: bigint;
  amount1: bigint;
  shareOfPoolBps: number;
  feesEarned: { amount0: bigint; amount1: bigint } | null;
  impermanentLoss: {
    held0: bigint;
    held1: bigint;
    now0: bigint;
    now1: bigint;
    diff0: bigint;
    diff1: bigint;
    valueHeld1: bigint;
    valueNow1: bigint;
    diffBps: number;
    closedFormBps: number;
  } | null;
}

export function positionFigures(
  shares: bigint,
  supply: bigint,
  r0: bigint,
  r1: bigint,
  entry: { shares: bigint; amount0: bigint; amount1: bigint; rootK: bigint } | null,
): PositionFigures {
  const amount0 = supply === 0n ? 0n : (shares * r0) / supply;
  const amount1 = supply === 0n ? 0n : (shares * r1) / supply;
  const base = { amount0, amount1, shareOfPoolBps: bpsOf(shares, supply) };
  if (!entry || supply === 0n || r0 === 0n || entry.amount0 === 0n || entry.amount1 === 0n)
    return { ...base, feesEarned: null, impermanentLoss: null };

  const nowNumerator = sqrt(r0 * r1) * entry.shares;
  const entryNumerator = entry.rootK * supply;
  const grown = nowNumerator > entryNumerator ? nowNumerator - entryNumerator : 0n;
  const feesEarned = { amount0: (amount0 * grown) / nowNumerator, amount1: (amount1 * grown) / nowNumerator };

  const held0 = (entry.amount0 * shares) / entry.shares;
  const held1 = (entry.amount1 * shares) / entry.shares;
  const valueHeld1 = (held0 * r1) / r0 + held1;
  const valueNow1 = (amount0 * r1) / r0 + amount1;
  const diffBps = valueHeld1 === 0n ? 0 : Number(((valueNow1 - valueHeld1) * FEE_DENOM) / valueHeld1);
  const n = r1 * entry.amount0;
  const d = r0 * entry.amount1;
  const closedFormBps = Number((2n * sqrt(n * d) * FEE_DENOM) / (n + d)) - Number(FEE_DENOM);
  return {
    ...base,
    feesEarned,
    impermanentLoss: {
      held0,
      held1,
      now0: amount0,
      now1: amount1,
      diff0: amount0 - held0,
      diff1: amount1 - held1,
      valueHeld1,
      valueNow1,
      diffBps,
      closedFormBps,
    },
  };
}
