import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { approvalOf } from './pq-approval';
import {
  evmMoveApprovalDigest,
  evmMoveApprovalFrom,
  evmMoveApprovalLink,
  evmMoveApprovalOf,
  type PqEvmMoveApproval,
} from './pq-evm-move-approval';
import { withdrawApprovalOf } from './pq-withdraw-approval';

// J-wallet-27 #9: the room asks the signing page to approve one move to the account's HyperEVM side by address only; the
// page shows how much moves, and signs the bytes it works out itself from those fields, the account's own encoding.
const VISIT = 'cd'.repeat(16);
const MOVE: PqEvmMoveApproval = {
  account: '0x00000000000000000000000000000000000c0de1',
  chainId: 84532,
  amount: '10',
  amountWei: '1000000000',
  test: true,
  nonce: '9',
  deadline: '1800000900',
  mainKey: `0x${'a1'.repeat(32)}`,
  backupKey: `0x${'b2'.repeat(32)}`,
};
const link = (a: PqEvmMoveApproval) => evmMoveApprovalLink('https://app.example', VISIT, a);

describe('the HyperEVM move approval link to the signing page', () => {
  it('carries the move to the app’s own sign. host and reads it back whole; the other readers read nothing from it', () => {
    expect(new URL(link(MOVE)).host).toBe('sign.app.example');
    expect(evmMoveApprovalOf(link(MOVE))).toEqual({ visit: VISIT, approval: MOVE });
    expect(approvalOf(link(MOVE))).toBeNull();
    expect(withdrawApprovalOf(link(MOVE))).toBeNull();
  });

  it('reads nothing from another host, another kind, an extra field, or an amount shown apart from the one signed', () => {
    expect(evmMoveApprovalOf(link(MOVE).replace('sign.', ''))).toBeNull();
    expect(evmMoveApprovalOf(link(MOVE).replace('.evm-move.', '.withdraw.'))).toBeNull();
    expect(evmMoveApprovalOf(link({ ...MOVE, extra: 1 } as PqEvmMoveApproval))).toBeNull();
    expect(evmMoveApprovalOf(link({ ...MOVE, amount: '1' }))).toBeNull();
  });

  it('sends the prepared fields, the TEST flag and the two keys only: the service’s digest stays behind', () => {
    const { mainKey, backupKey, test, ...fields } = MOVE;
    expect(evmMoveApprovalFrom({ ...fields, digest: `0x${'ef'.repeat(32)}` } as never, test, { mainKey, backupKey })).toEqual(MOVE);
  });

  it('signs the account’s own encoding, and any changed field it signs changes it', () => {
    const expected = keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'uint256' }, { type: 'uint256' }],
        [
          keccak256(toHex('INTAFACED post-quantum account v1: move to HyperEVM')),
          84532n,
          MOVE.account as `0x${string}`,
          1_000_000_000n,
          9n,
          1800000900n,
        ],
      ),
    );
    expect(evmMoveApprovalDigest(MOVE)).toBe(expected);
    for (const change of [{ amountWei: '1000000001' }, { chainId: 998 }, { nonce: '10' }, { deadline: '1800000901' }])
      expect(evmMoveApprovalDigest({ ...MOVE, ...change })).not.toBe(expected);
  });
});
