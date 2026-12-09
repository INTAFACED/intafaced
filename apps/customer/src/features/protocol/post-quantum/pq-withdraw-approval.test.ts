import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { withdrawApprovalDigest, type PqWithdrawApproval } from './pq-withdraw-approval';

const SEND: PqWithdrawApproval = {
  account: '0x00000000000000000000000000000000000c0de1',
  chainId: 84532,
  from: 'venue',
  to: '0x00000000000000000000000000000000000000c8',
  amount: '20',
  amountWei: '2000000000',
  leftToday: '50',
  test: true,
  nonce: '5',
  deadline: '1800000900',
  mainKey: `0x${'a1'.repeat(32)}`,
  backupKey: `0x${'b2'.repeat(32)}`,
};

describe('the withdrawal approval link to the signing page', () => {
  it('signs the account’s own HyperEVM-side encoding for a send from there (J-wallet-27 #9)', () => {
    expect(withdrawApprovalDigest({ ...SEND, from: 'evm' })).toBe(
      keccak256(
        encodeAbiParameters(
          [
            { type: 'bytes32' },
            { type: 'uint256' },
            { type: 'address' },
            { type: 'address' },
            { type: 'uint64' },
            { type: 'uint256' },
            { type: 'uint256' },
          ],
          [
            keccak256(toHex('INTAFACED post-quantum account v1: withdraw from HyperEVM')),
            84532n,
            SEND.account as `0x${string}`,
            SEND.to as `0x${string}`,
            2_000_000_000n,
            5n,
            1800000900n,
          ],
        ),
      ),
    );
  });
});
