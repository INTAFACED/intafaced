import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { addressApprovalOf } from './pq-address-approval';
import { approvalOf } from './pq-approval';
import {
  weiOf,
  withdrawApprovalDigest,
  withdrawApprovalFrom,
  withdrawApprovalLink,
  withdrawApprovalOf,
  type PqWithdrawApproval,
} from './pq-withdraw-approval';

// J-wallet-27 #6: the room asks the signing page to approve one withdrawal by address only; the page shows what is sent,
// how much and to where, and signs the bytes it works out itself from those fields, the account's own encoding.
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
  it('carries the withdrawal to the app’s own sign. host and reads it back whole; the other readers read nothing from it', () => {
    expect(new URL(link(SEND)).host).toBe('sign.app.example');
    expect(withdrawApprovalOf(link(SEND))).toEqual({ visit: VISIT, approval: SEND });
    expect(approvalOf(link(SEND))).toBeNull();
    expect(addressApprovalOf(link(SEND))).toBeNull();
  });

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

  it('sends the prepared fields, the TEST flag and the two keys only: the service’s digest stays behind', () => {
    const { mainKey, backupKey, test, ...fields } = SEND;
    expect(withdrawApprovalFrom({ ...fields, digest: `0x${'ef'.repeat(32)}` } as never, test, { mainKey, backupKey })).toEqual(SEND);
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

  it('reads a decimal USDC amount as the venue’s 8-decimal wei, and nothing else', () => {
    expect(weiOf('20')).toBe(2_000_000_000n);
    expect(weiOf('0.5')).toBe(50_000_000n);
    expect(weiOf('1.00000001')).toBe(100_000_001n);
    for (const bad of ['', '-1', '1.123456789', '01', '1e3', '.5']) expect(weiOf(bad)).toBeNull();
  });
});
