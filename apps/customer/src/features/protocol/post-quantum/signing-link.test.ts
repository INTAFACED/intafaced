import { describe, expect, it } from 'vitest';
import { keysBack, returnLink, signingLink, visitOf } from './signing-link';

const VISIT = 'ab'.repeat(16);
const KEYS = { mainKey: `0x${'a1'.repeat(32)}`, backupKey: `0x${'b2'.repeat(32)}` };

describe('the signing page’s address (J-wallet-27)', () => {
  it('goes to the sign host and comes back to the app with the two public keys', () => {
    const signing = signingLink('https://app.example:8443/uc/safe/post-quantum', VISIT);
    expect(signing).toBe(`https://sign.app.example:8443/#${VISIT}`);
    expect(visitOf(signing)).toBe(VISIT);
    const back = new URL(returnLink(signing, VISIT, KEYS));
    expect(back.origin).toBe('https://app.example:8443');
    expect(keysBack(back.hash, VISIT)).toEqual(KEYS);
  });

  it('takes no keys from a visit this tab did not start, nor keys that are not keys', () => {
    const hash = `#${VISIT}.${KEYS.mainKey}.${KEYS.backupKey}`;
    expect(keysBack(hash, 'cd'.repeat(16))).toBeNull();
    expect(keysBack(hash, null)).toBeNull();
    expect(keysBack(`#${VISIT}.${KEYS.mainKey}.0x12`, VISIT)).toBeNull();
  });

  it('is no signing page on another host or without a visit', () => {
    expect(visitOf(`https://app.example/#${VISIT}`)).toBeNull();
    expect(visitOf('https://sign.app.example/')).toBeNull();
  });
});
