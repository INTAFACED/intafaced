import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { addressApprovalOf } from './pq-address-approval';
import { approvalOf } from './pq-approval';
import {
  passkeyApprovalDigest,
  passkeyApprovalFrom,
  passkeyApprovalLink,
  passkeyApprovalOf,
  type PqPasskeyApproval,
} from './pq-passkey-approval';

// J-wallet-27 #8: the room asks the signing page to approve removing one passkey by address only; the page signs the
// bytes it works out itself from what it shows, the account's own encoding.
const VISIT = 'ef'.repeat(16);
const MAIN = `0x${'a1'.repeat(32)}`;
const BACKUP = `0x${'b2'.repeat(32)}`;
const REMOVE: PqPasskeyApproval = {
  account: '0x00000000000000000000000000000000000c0de1',
  chainId: 84532,
  remove: 'main',
  key: MAIN,
  nonce: '7',
  deadline: '1800000900',
  mainKey: MAIN,
  backupKey: BACKUP,
};

describe('the passkey-removal approval link to the signing page', () => {
  it('carries the approval to the app’s own sign. host and reads it back whole; no other reader reads it', () => {
    const link = passkeyApprovalLink('https://app.example', VISIT, REMOVE);
    expect(new URL(link).host).toBe('sign.app.example');
    expect(passkeyApprovalOf(link)).toEqual({ visit: VISIT, approval: REMOVE });
    expect(approvalOf(link)).toBeNull();
    expect(addressApprovalOf(link)).toBeNull();
  });

  it('reads nothing from another host, another kind, a key not the account’s in the place named, or a changed or extra field', () => {
    const link = passkeyApprovalLink('https://app.example', VISIT, REMOVE);
    const of = (approval: unknown) => passkeyApprovalOf(passkeyApprovalLink('https://app.example', VISIT, approval as PqPasskeyApproval));
    expect(passkeyApprovalOf(link.replace('sign.', ''))).toBeNull();
    expect(passkeyApprovalOf(link.replace('.passkey.', '.address.'))).toBeNull();
    expect(of({ ...REMOVE, remove: 'both' })).toBeNull();
    expect(of({ ...REMOVE, key: BACKUP })).toBeNull();
    expect(of({ ...REMOVE, remove: 'backup' })).toBeNull();
    expect(of({ ...REMOVE, extra: 1 })).toBeNull();
  });

  it('sends the prepared fields and the two keys only: the service’s digest stays behind', () => {
    const { mainKey, backupKey, ...fields } = REMOVE;
    expect(passkeyApprovalFrom({ ...fields, digest: `0x${'ef'.repeat(32)}` } as never, { mainKey, backupKey })).toEqual(REMOVE);
  });

  it('signs the account’s own encoding, and any changed field, which passkey included, changes it', () => {
    const expected = keccak256(
      encodeAbiParameters(
        [
          { type: 'bytes32' },
          { type: 'uint256' },
          { type: 'address' },
          { type: 'bytes32' },
          { type: 'bool' },
          { type: 'uint256' },
          { type: 'uint256' },
        ],
        [
          keccak256(toHex('INTAFACED post-quantum account v1: remove passkey')),
          84532n,
          REMOVE.account as `0x${string}`,
          MAIN as `0x${string}`,
          false,
          7n,
          1800000900n,
        ],
      ),
    );
    expect(passkeyApprovalDigest(REMOVE)).toBe(expected);
    const changed: Partial<PqPasskeyApproval>[] = [
      { remove: 'backup', key: BACKUP },
      { account: '0x00000000000000000000000000000000000c0de2' },
      { chainId: 998 },
      { nonce: '8' },
      { deadline: '1800000901' },
    ];
    for (const change of changed) expect(passkeyApprovalDigest({ ...REMOVE, ...change })).not.toBe(expected);
  });
});
