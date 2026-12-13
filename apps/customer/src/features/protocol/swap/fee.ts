import type { ProtocolSwapFees } from '@intafaced/contracts/protocol-swap';
import { toBaseUnits } from '../wallet/transfer';
import { formatUnits } from './swap-math';

export const FEE_LEVELS = ['slow', 'normal', 'fast'] as const;
type FeeLevel = (typeof FEE_LEVELS)[number];
export type FeeChoice = FeeLevel | 'custom';

export type ChosenFee =
  { ok: true; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { ok: false; reason: 'custom_invalid' | 'over_cap' | 'under_base' };

const GWEI_DECIMALS = 9;

export const toGwei = (wei: bigint) => formatUnits(wei, GWEI_DECIMALS, GWEI_DECIMALS);

export function chosenFee(fees: ProtocolSwapFees, choice: FeeChoice, customGwei: string): ChosenFee {
  const cap = BigInt(fees.feeCapWei);
  if (choice !== 'custom') {
    const level = fees.levels[choice];
    if (level.overCap) return { ok: false, reason: 'over_cap' };
    return { ok: true, maxFeePerGas: BigInt(level.maxFeePerGasWei), maxPriorityFeePerGas: BigInt(level.maxPriorityFeePerGasWei) };
  }
  const most = toBaseUnits(customGwei, GWEI_DECIMALS);
  if (most === null) return { ok: false, reason: 'custom_invalid' };
  if (most > cap) return { ok: false, reason: 'over_cap' };
  if (most < BigInt(fees.baseFeePerGasWei)) return { ok: false, reason: 'under_base' };
  const normal = BigInt(fees.levels.normal.maxPriorityFeePerGasWei);
  return { ok: true, maxFeePerGas: most, maxPriorityFeePerGas: normal < most ? normal : most };
}

export function feeFields(fee: Extract<ChosenFee, { ok: true }>): { maxFeePerGas: string; maxPriorityFeePerGas: string } {
  return { maxFeePerGas: `0x${fee.maxFeePerGas.toString(16)}`, maxPriorityFeePerGas: `0x${fee.maxPriorityFeePerGas.toString(16)}` };
}
