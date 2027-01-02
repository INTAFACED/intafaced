import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { foundersFromSetting, parseSignedRelease, signedByBoth } from './signed.js';
import { signRelease } from './sign.js';

const made = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST sign ${name}`)));
const [one, other] = [made('one'), made('other')];

// Catches: a release the lock can't read, a founder who signs twice, a second founder who signs another text, or somebody else's signature kept as a founder's.
it('two founders sign one file, and the lock reads exactly that', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'release-')), 'release.json');
  const sign = (who: typeof one, extra: Record<string, string> = {}, by = who) =>
    signRelease(new Map(Object.entries({ file, founder: who.address, ...extra }).map(([k, v]) => [`--${k}`, v])), {
      say: () => undefined,
      wallet: async () => ({ sign: (text) => by.signMessage({ message: text }), close: () => undefined }),
    });
  const terms = {
    commit: 'a'.repeat(40),
    accounts: one.address,
    allows: 'trade',
    largest: '50',
    day: '100',
    ends: '2027-02-01T12:00:00Z',
  };
  await expect(sign(one, { ...terms, largest: '0' })).rejects.toThrow(/zero/);
  await expect(sign(one, { ...terms, ends: '' })).rejects.toThrow(/--ends is missing/);
  await sign(one, terms);
  await expect(sign(one)).rejects.toThrow(/signed it already/);
  await expect(sign(other, { largest: '5000' })).rejects.toThrow(/is there already/);
  await expect(sign(other, {}, one)).rejects.toThrow(/nothing was kept/);
  await sign(other);
  const founders = foundersFromSetting(`${one.address},${other.address}`);
  expect(await signedByBoth(parseSignedRelease(readFileSync(file, 'utf8')), founders)).toMatchObject({
    commit: terms.commit,
    allows: ['trade'],
    accounts: [one.address.toLowerCase()],
  });
  await expect(sign(made('a stranger'))).rejects.toThrow(/both have signed/);
});
