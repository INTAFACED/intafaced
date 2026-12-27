import { describe, expect, it } from 'vitest';
import { webhookSecretMatches } from './wire.js';

const SECRET = 's'.repeat(40);

describe('the webhook secret', () => {
  it('matches only the configured secret, and a missing or short configured secret refuses everything', () => {
    expect(webhookSecretMatches(SECRET, SECRET)).toBe(true);
    expect(webhookSecretMatches(SECRET, `${SECRET.slice(0, -1)}t`)).toBe(false);
    expect(webhookSecretMatches(SECRET, undefined)).toBe(false);
    expect(webhookSecretMatches(undefined, '')).toBe(false);
    expect(webhookSecretMatches('short', 'short')).toBe(false);
  });
});
// Measured before the change, run 2.
