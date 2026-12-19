import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { withdrawApprovalDigest, withdrawApprovalLink, withdrawApprovalOf, type PqWithdrawApproval } from './pq-withdraw-approval';

const VISIT = 'ef'.repeat(16);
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
const link = (a: PqWithdrawApproval) => withdrawApprovalLink('https://app.example', VISIT, a);

describe('the withdrawal approval link to the signing page', () => {
  it('reads nothing from another host, another kind, a changed or extra field, or an amount shown apart from the one signed', () => {
    expect(withdrawApprovalOf(link(SEND).replace('sign.', ''))).toBeNull();
    expect(withdrawApprovalOf(link(SEND).replace('.withdraw.', '.address.'))).toBeNull();
    expect(withdrawApprovalOf(link({ ...SEND, to: '0x12' }))).toBeNull();
    expect(withdrawApprovalOf(link({ ...SEND, extra: 1 } as PqWithdrawApproval))).toBeNull();
    expect(withdrawApprovalOf(link({ ...SEND, amount: '2' }))).toBeNull();
    expect(withdrawApprovalOf(link({ ...SEND, amount: '-20' }))).toBeNull();
    expect(withdrawApprovalOf(link({ ...SEND, test: 'yes' } as never))).toBeNull();
    expect(withdrawApprovalOf(link({ ...SEND, from: 'core' } as never))).toBeNull();
  });

  it('signs the account’s own encoding, and any changed field it signs changes it', () => {
    const expected = keccak256(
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
          keccak256(toHex('INTAFACED post-quantum account v1: withdraw')),
          84532n,
          SEND.account as `0x${string}`,
          SEND.to as `0x${string}`,
          2_000_000_000n,
          5n,
          1800000900n,
        ],
      ),
    );
    expect(withdrawApprovalDigest(SEND)).toBe(expected);
    const changed: Partial<PqWithdrawApproval>[] = [
      { to: '0x00000000000000000000000000000000000000c9' },
      { amountWei: '2000000001' },
      { account: '0x00000000000000000000000000000000000c0de2' },
      { chainId: 998 },
      { nonce: '6' },
      { deadline: '1800000901' },
      { from: 'evm' },
    ];
    for (const change of changed) expect(withdrawApprovalDigest({ ...SEND, ...change })).not.toBe(expected);
  });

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
