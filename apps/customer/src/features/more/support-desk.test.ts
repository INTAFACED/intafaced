import { describe, expect, it } from 'vitest';
import { supportEmail } from './support-desk';

describe('contact address', () => {
  it('uses a configured address only when it is a plain address, else it is not set', () => {
    expect(supportEmail('help@example.org')).toBe('help@example.org');
    expect(supportEmail('  help@example.org ')).toBe('help@example.org');
    expect(supportEmail('not an address')).toBeNull();
    expect(supportEmail(undefined)).toBeNull();
    expect(supportEmail('   ')).toBeNull();
  });
});
