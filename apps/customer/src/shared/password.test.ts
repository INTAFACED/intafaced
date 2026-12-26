import { describe, expect, it } from 'vitest';
import { passwordIssue } from './password';

describe('password rules mirrored from the identity service', () => {
  it('accepts a good password and flags the same four mistakes the server refuses', () => {
    expect(passwordIssue('correct horse battery', 'correct horse battery')).toBeNull();
    expect(passwordIssue('short', 'short')).toBe('tooShort');
    const atLimit = 'éa'.repeat(24);
    expect(new TextEncoder().encode(atLimit).length).toBe(72);
    expect(passwordIssue(atLimit, atLimit)).toBeNull();
    expect(passwordIssue(atLimit + 'x', atLimit + 'x')).toBe('tooLong');
    const emoji = '😀'.repeat(6);
    expect(passwordIssue(emoji, emoji)).toBeNull();
    expect(passwordIssue('aaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaa')).toBe('repeated');
    expect(passwordIssue('correct horse battery', 'correct horse batterY')).toBe('mismatch');
  });
});
