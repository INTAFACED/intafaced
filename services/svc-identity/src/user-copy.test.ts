import { describe, expect, it } from 'vitest';
import { userCopy } from './user-copy.js';
import { INSURED_REFUSED } from './auth/insured-refuse.js';

describe('userCopy — catalog keys, never invented English', () => {
  it('renders the dotted key when the key is not in the catalog', () => {
    const missing = 'identity.auth.this.key.does.not.exist';
    const rendered = userCopy(missing);

    expect(rendered).toBe(missing);
    expect(rendered).not.toMatch(/ /);
    expect(rendered).not.toMatch(/invalid credentials|please try|something went wrong|could not find/i);
  });

  it('does not invent English or screening copy for unkeyed auth/KYC codes', () => {
    const credentials = userCopy('auth.invalid_credentials');
    expect(credentials).toBe('auth.invalid_credentials');
    expect(credentials).not.toMatch(/ /);
    expect(credentials).not.toMatch(/invalid credentials/i);

    const screening = userCopy('identity.kyc.screening.this.key.does.not.exist');
    expect(screening).toBe('identity.kyc.screening.this.key.does.not.exist');
    expect(screening).not.toMatch(/sanction|ofac|pep list|cleared|blocked person/i);
    expect(screening).not.toMatch(/ /);
  });

  it('refuses an insured claim — returns the named refuse key, never the sentence', () => {
    expect(userCopy('Deposits are insured by the house.')).toBe(INSURED_REFUSED);
    expect(userCopy('insured')).toBe(INSURED_REFUSED);
    expect(userCopy('uninsured account')).not.toBe(INSURED_REFUSED);
    expect(userCopy('error.notFound')).not.toMatch(/insured/i);
  });
});
