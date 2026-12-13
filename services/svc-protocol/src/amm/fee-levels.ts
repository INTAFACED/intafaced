import type { ProtocolSwapFeeLevel, ProtocolSwapFees } from '@intafaced/contracts';
import { FEE_MARKET_UNREAD, SWAP_FEE_CAP_UNSET } from '@intafaced/contracts/protocol-swap';
import type { GasPriceQuote } from '../chain/gas-price.js';
import { MAX_UINT256 } from './build.js';

export type SwapFeeRefusal = typeof SWAP_FEE_CAP_UNSET | typeof FEE_MARKET_UNREAD;

export class SwapFeeError extends Error {
  constructor(
    readonly code: SwapFeeRefusal,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'SwapFeeError';
  }
}

export function parseFeeCapWei(raw: string | null | undefined): bigint | null {
  const text = (raw ?? '').trim();
  if (!/^[1-9]\d{0,77}$/.test(text)) return null;
  const value = BigInt(text);
  return value <= MAX_UINT256 ? value : null;
}

export function requireFeeCapWei(cap: bigint | null | undefined): bigint {
  if (cap === null || cap === undefined)
    throw new SwapFeeError(
      SWAP_FEE_CAP_UNSET,
      'PROTOCOL_SWAP_MAX_FEE_PER_GAS_WEI is an owner setting; no fee level is offered until it is set.',
    );
  return cap;
}

/**
 * External: How far above the next block's base fee a level's most per gas sits. A technical bound from EIP-1559, not a price: the
 * base fee can rise at most 12.5% a block, and twice it covers six full blocks in a row (1.125^6 ≈ 2.03), so a sent
 * transaction stays includable that long. The wallet pays the base fee actually charged plus the priority fee, never
 * this most.
 */
const BASE_FEE_HEADROOM = 2n;

function level(baseFee: bigint, priority: bigint, cap: bigint): ProtocolSwapFeeLevel {
  const most = baseFee * BASE_FEE_HEADROOM + priority;
  return { maxFeePerGasWei: most.toString(), maxPriorityFeePerGasWei: priority.toString(), overCap: most > cap };
}

export function feeLevels(quote: GasPriceQuote, capWei: bigint, sponsored = false): ProtocolSwapFees {
  if (quote.baseFeePerGasWei === null || quote.priorityFeeWei === null)
    throw new SwapFeeError(
      FEE_MARKET_UNREAD,
      'this network’s node reports no base fee or no priority-fee history, so no fee level can be priced from the last blocks.',
    );
  const base = BigInt(quote.baseFeePerGasWei);
  const { low, average, high } = quote.priorityFeeWei;
  return {
    asOf: quote.asOf,
    chainId: quote.chainId,
    blocks: quote.blocks,
    percentiles: quote.percentiles,
    baseFeePerGasWei: base.toString(),
    feeCapWei: capWei.toString(),
    levels: {
      slow: level(base, BigInt(low), capWei),
      normal: level(base, BigInt(average), capWei),
      fast: level(base, BigInt(high), capWei),
    },
    sponsored,
  };
}
