import { type Address, type Hex } from 'viem';
import type { TOKENS_READ_TOO_LARGE, TOKEN_UNSUPPORTED } from '@intafaced/contracts/protocol-tokens';

export const MAX_LOGS = 20_000;

export interface SyncLog {
  pool: Address;
  tx: Hex;
  logIndex: number;
  block: bigint;
  time: number;
  reserve0: bigint;
  reserve1: bigint;
}
export interface SwapLog {
  pool: Address;
  tx: Hex;
  logIndex: number;
  block: bigint;
  time: number;
  wallet: Address;
  amount0In: bigint;
  amount1In: bigint;
  amount0Out: bigint;
  amount1Out: bigint;
}

export class TokensReadError extends Error {
  constructor(
    readonly code: typeof TOKENS_READ_TOO_LARGE | typeof TOKEN_UNSUPPORTED,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}
