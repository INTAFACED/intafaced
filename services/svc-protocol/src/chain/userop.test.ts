import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { encodeSignatureEnvelope, getUserOperationHash, type UserOperation } from './userop.js';

const ENTRY_POINT: Address = '0x0000000071727De22E5E9d8BAf0edAc6f37da032';
const ACCOUNT: Address = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SIGNATURE = `0x${'ab'.repeat(65)}` as Hex;

function op(overrides: Partial<UserOperation> = {}): UserOperation {
  return {
    sender: ACCOUNT,
    nonce: 7n,
    callData: '0xdeadbeef',
    callGasLimit: 100_000n,
    verificationGasLimit: 200_000n,
    preVerificationGas: 50_000n,
    maxFeePerGas: 1_000_000_000n,
    maxPriorityFeePerGas: 100_000_000n,
    signature: encodeSignatureEnvelope('owner', SIGNATURE),
    ...overrides,
  };
}

describe('the operation hash', () => {
  it('excludes the signature — otherwise nothing could sign it', () => {
    const a = getUserOperationHash({ userOp: op(), entryPoint: ENTRY_POINT, chainId: 8453 });
    const b = getUserOperationHash({
      userOp: op({ signature: encodeSignatureEnvelope('session', `0x${'cd'.repeat(65)}` as Hex) }),
      entryPoint: ENTRY_POINT,
      chainId: 8453,
    });
    expect(a).toBe(b);
  });
});
