import { describe, expect, it } from 'vitest';
import { refusalCode } from './store';

describe('refusalCode', () => {
  it('returns the identity code the service sent', () => {
    expect(refusalCode('identity.watchlist_cap_exceeded: over the cap')).toBe('identity.watchlist_cap_exceeded');
  });

  it('returns a version conflict as its own code', () => {
    expect(refusalCode('preferences.version_conflict')).toBe('preferences.version_conflict');
  });

  it('falls back to not-saved when no code is named', () => {
    expect(refusalCode('network down')).toBe('not-saved');
    expect(refusalCode(undefined)).toBe('not-saved');
  });
});
