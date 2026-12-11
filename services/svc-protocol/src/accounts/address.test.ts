import { describe, expect, it } from 'vitest';
import { PROTOCOL_DEFAULT_USER_SALT } from '@intafaced/contracts/protocol-procedures';
import { DEFAULT_USER_SALT } from './address.js';





describe('DEFAULT_USER_SALT', () => {
  it('is the record default, kept literal so the dev deploy script loads before any package build', () => {
    expect(DEFAULT_USER_SALT).toBe(PROTOCOL_DEFAULT_USER_SALT);
  });
});
