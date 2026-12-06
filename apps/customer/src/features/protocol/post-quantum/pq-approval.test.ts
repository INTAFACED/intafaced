import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import {
  approvalDigest,
  approvalFrom,
  approvalLink,
  approvalOf,
  expiryOf,
  signedBack,
  signedReturnLink,
  signerOf,
  type PqApproval,
} from './pq-approval';

// J-wallet-27 #4: the room asks the signing page for one approval by address only, and gets back only a signature and
// which passkey made it; the page signs the bytes it works out itself from what it shows.
const VISIT = 'ab'.repeat(16);
const APPROVAL: PqApproval = {
  account: '0x00000000000000000000000000000000000c0de1',
  chainId: 31337,
  key: '0x00000000000000000000000000000000000000a1',
  name: 'pq-trading valid_until 1800000000000',
  nonce: '0',
  deadline: '1800000900',
  mainKey: `0x${'a1'.repeat(32)}`,
  backupKey: `0x${'b2'.repeat(32)}`,
};
const SIGNATURE = `0x${'cd'.repeat(7856)}`;

describe('the approval link to the signing page', () => {
  it('carries the approval to the app’s own sign. host and reads it back whole', () => {
    const link = approvalLink('https://app.example', VISIT, APPROVAL);
    expect(new URL(link).host).toBe('sign.app.example');
    expect(approvalOf(link)).toEqual({ visit: VISIT, approval: APPROVAL });
  });

  it('reads nothing from another host, a visit that is not this kind, or a changed or extra field', () => {
    const link = approvalLink('https://app.example', VISIT, APPROVAL);
    expect(approvalOf(link.replace('sign.', ''))).toBeNull();
    expect(approvalOf(link.replace(`#${VISIT}`, '#abc'))).toBeNull();
    expect(approvalOf(link.replace('.approve.', '.other.'))).toBeNull();
    expect(approvalOf(approvalLink('https://app.example', VISIT, { ...APPROVAL, name: 'pq-trading' }))).toBeNull();
    expect(approvalOf(approvalLink('https://app.example', VISIT, { ...APPROVAL, key: '0x12' }))).toBeNull();
    expect(approvalOf(approvalLink('https://app.example', VISIT, { ...APPROVAL, extra: 1 } as PqApproval))).toBeNull();
  });

  it('sends the prepared fields and the two keys only: the service’s digest stays behind, and the page reads the link', () => {
    const { mainKey, backupKey, ...fields } = APPROVAL;
    const prepared = { ...fields, digest: `0x${'ef'.repeat(32)}` };
    const approval = approvalFrom(prepared, { mainKey, backupKey });
    expect(approval).toEqual(APPROVAL);
    expect(approvalOf(approvalLink('https://app.example', VISIT, approval))).toEqual({ visit: VISIT, approval: APPROVAL });
    expect(approvalOf(approvalLink('https://app.example', VISIT, { ...prepared, mainKey, backupKey }))).toBeNull();
  });

  it('works out the account’s own 32 bytes from the fields shown, and any changed field changes them', () => {
    const expected = keccak256(
      encodeAbiParameters(
        ['bytes32', 'uint256', 'address', 'address', 'bytes32', 'uint256', 'uint256'].map((type) => ({ type })),
        [
          keccak256(toHex('INTAFACED post-quantum account v1: approve trading key')),
          31337n,
          APPROVAL.account,
          APPROVAL.key,
          keccak256(toHex(APPROVAL.name)),
          0n,
          1800000900n,
        ],
      ),
    );
    expect(approvalDigest(APPROVAL)).toBe(expected);
    for (const changed of [
      { chainId: 1 },
      { account: '0x00000000000000000000000000000000000c0de2' },
      { key: '0x00000000000000000000000000000000000000a2' },
      { name: 'pq-trading valid_until 1800000000001' },
      { nonce: '1' },
      { deadline: '1800000901' },
    ])
      expect(approvalDigest({ ...APPROVAL, ...changed })).not.toBe(expected);
    expect(expiryOf(APPROVAL.name)).toBe(1800000000000);
  });

  it('names which passkey signed, and neither for any other key', () => {
    expect(signerOf(APPROVAL, APPROVAL.mainKey)).toBe('main');
    expect(signerOf(APPROVAL, APPROVAL.backupKey)).toBe('backup');
    expect(signerOf(APPROVAL, `0x${'c3'.repeat(32)}`)).toBeNull();
  });

  it('goes back to the app it belongs to with the signature, read only for this tab’s visit', () => {
    const link = signedReturnLink(`https://sign.app.example/#${VISIT}.approve.x`, VISIT, 'backup', SIGNATURE);
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe('https://app.example/uc/safe/post-quantum');
    expect(signedBack(url.hash, VISIT)).toEqual({ by: 'backup', signature: SIGNATURE });
    expect(signedBack(url.hash, 'cd'.repeat(16))).toBeNull();
    expect(signedBack(url.hash, null)).toBeNull();
    expect(signedBack(url.hash.replace('.backup.', '.other.'), VISIT)).toBeNull();
    expect(signedBack(url.hash.slice(0, -2), VISIT)).toBeNull();
  });
});
