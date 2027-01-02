import { isContractCode } from '@intafaced/contracts/wallet-code';
import type { Hex, PublicClient } from 'viem';
import { ChainUnavailableError, classifyChainError } from './availability.js';

const STATE_UNAVAILABLE = 'indexer.state_unavailable';

/**
 * External: "header not found" and "unknown block" are left out on purpose: a load-balanced node that lags the indexer says them
 * for a block it has not seen yet, which is a busy node, not lost state.
 */
const STATE_GONE = /missing trie node|historical state|state (?:is )?not available|pruned/i;

export class StateUnavailableError extends Error {
  readonly code = STATE_UNAVAILABLE;
  constructor(readonly height: number) {
    super(`The node no longer holds the state at block ${height}.`);
    this.name = 'StateUnavailableError';
  }
}

function stateGone(err: unknown): boolean {
  let current = err;
  for (let depth = 0; current !== undefined && current !== null && depth < 12; depth += 1) {
    const { code, message, details } = current as { code?: unknown; message?: unknown; details?: unknown };
    if (typeof code === 'number' && [message, details].some((text) => typeof text === 'string' && STATE_GONE.test(text))) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function failure(err: unknown, what: string, height: number, rpcUrl: string): Error {
  if (stateGone(err)) return new StateUnavailableError(height);
  return classifyChainError(err, what, rpcUrl);
}

const tag = (height: number) => `0x${height.toString(16)}` as Hex;

function quantity(answer: unknown, what: string, rpcUrl: string): bigint {
  if (typeof answer !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(answer)) {
    throw new ChainUnavailableError('indexer.malformed_block', `${what} at ${rpcUrl} answered ${String(answer)}, not a quantity.`);
  }
  return BigInt(answer);
}

export async function readAccount(
  client: PublicClient,
  address: string,
  height: number,
  rpcUrl: string,
): Promise<{ balanceWei: bigint; isContract: boolean }> {
  try {
    const [balance, code] = await Promise.all([
      client.request({ method: 'eth_getBalance', params: [address as Hex, tag(height)] }),
      client.request({ method: 'eth_getCode', params: [address as Hex, tag(height)] }),
    ]);
    if (typeof code !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(code)) {
      throw new ChainUnavailableError('indexer.malformed_block', `getCode(${address}) at ${rpcUrl} answered something that is not code.`);
    }
    return { balanceWei: quantity(balance, `getBalance(${address})`, rpcUrl), isContract: isContractCode(code) };
  } catch (err) {
    if (err instanceof ChainUnavailableError) throw err;
    throw failure(err, `account(${address})`, height, rpcUrl);
  }
}
