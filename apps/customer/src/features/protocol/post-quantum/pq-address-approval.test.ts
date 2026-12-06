import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { approvalOf } from './pq-approval';
import {
  addressApprovalDigest,
  addressApprovalFrom,
  addressApprovalLink,
  addressApprovalOf,
  type PqAddressApproval,
} from './pq-address-approval';

// J-wallet-27 #5: the room asks the signing page to approve adding or cancelling a withdrawal address by address only; the
// page signs the bytes it works out itself from what it shows, the account's own encoding.
const VISIT = 'cd'.repeat(16);
const ADD: PqAddressApproval = {
  account: '0x00000000000000000000000000000000000c0de1',
  chainId: 84532,
  action: 'add',
  to: '0x00000000000000000000000000000000000000c8',
  delaySeconds: '60',
  nonce: '3',
  deadline: '1800000900',
  mainKey: `0x${'a1'.repeat(32)}`,
  backupKey: `0x${'b2'.repeat(32)}`,
};

describe('the withdrawal-address approval link to the signing page', () => {
  it('carries the approval to the app’s own sign. host and reads it back whole; the trading-key reader reads nothing from it', () => {
    const link = addressApprovalLink('https://app.example', VISIT, ADD);
    expect(new URL(link).host).toBe('sign.app.example');
    expect(addressApprovalOf(link)).toEqual({ visit: VISIT, approval: ADD });
    expect(approvalOf(link)).toBeNull();
  });

  it('reads nothing from another host, another kind, an unknown action, or a changed or extra field', () => {
    const link = addressApprovalLink('https://app.example', VISIT, ADD);
    expect(addressApprovalOf(link.replace('sign.', ''))).toBeNull();
    expect(addressApprovalOf(link.replace('.address.', '.approve.'))).toBeNull();
    expect(addressApprovalOf(addressApprovalLink('https://app.example', VISIT, { ...ADD, action: 'send' } as never))).toBeNull();
    expect(addressApprovalOf(addressApprovalLink('https://app.example', VISIT, { ...ADD, to: '0x12' }))).toBeNull();
    expect(addressApprovalOf(addressApprovalLink('https://app.example', VISIT, { ...ADD, extra: 1 } as PqAddressApproval))).toBeNull();
  });

  it('sends the prepared fields and the two keys only: the service’s digest stays behind', () => {
    const { mainKey, backupKey, ...fields } = ADD;
    expect(addressApprovalFrom({ ...fields, digest: `0x${'ef'.repeat(32)}` } as never, { mainKey, backupKey })).toEqual(ADD);
  });

  it('signs the account’s own encoding, and any changed field, the action included, changes it', () => {
    const expected = keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
        [
          keccak256(toHex('INTAFACED post-quantum account v1: add withdrawal address')),
          84532n,
          ADD.account as `0x${string}`,
          ADD.to as `0x${string}`,
          3n,
          1800000900n,
        ],
      ),
    );
    expect(addressApprovalDigest(ADD)).toBe(expected);
    const changed: Partial<PqAddressApproval>[] = [
      { action: 'cancel' },
      { to: '0x00000000000000000000000000000000000000c9' },
      { account: '0x00000000000000000000000000000000000c0de2' },
      { chainId: 998 },
      { nonce: '4' },
      { deadline: '1800000901' },
    ];
    for (const change of changed) expect(addressApprovalDigest({ ...ADD, ...change })).not.toBe(expected);
  });
});
