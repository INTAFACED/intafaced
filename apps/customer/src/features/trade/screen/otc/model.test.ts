import { describe, expect, it } from 'vitest';
import { verdictOf } from './model';

describe('status check verdicts', () => {
  it('releases the note only when the service proves the outcome', () => {
    expect(verdictOf('accept', 'bound')).toBe('done');
    expect(verdictOf('accept', 'settled')).toBe('done');
    expect(verdictOf('accept', 'expired')).toBe('not-done');
    expect(verdictOf('accept', 'open')).toBe('unresolved');
    expect(verdictOf('settle', 'settled')).toBe('done');
    expect(verdictOf('settle', 'bound')).toBe('unresolved');
    expect(verdictOf('expire', 'expired')).toBe('done');
    expect(verdictOf('expire', 'bound')).toBe('not-done');
    expect(verdictOf('expire', 'open')).toBe('unresolved');
    expect(verdictOf('accept', 'unknown')).toBe('unresolved');
    expect(verdictOf('request', 'open')).toBe('unresolved');
  });
});
