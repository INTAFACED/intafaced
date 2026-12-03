import { describe, expect, it } from 'vitest';
import { signDirection } from './numbers.js';

describe('signDirection (reads a formatted, signed string)', () => {
  it('reads the leading sign', () => {
    expect(signDirection('+$134.46 (+4.02%)')).toBe('up');
    expect(signDirection('+1.24%')).toBe('up');
    expect(signDirection('−0.28%')).toBe('down'); // U+2212
    expect(signDirection('-0.28%')).toBe('down');
    expect(signDirection('−$1.20 (−0.30%)')).toBe('down');
  });

  it('treats an all-zero change as flat whatever its sign', () => {
    expect(signDirection('0.00%')).toBe('flat');
    expect(signDirection('+0.00%')).toBe('flat');
    expect(signDirection('+$0.00 (+0.00%)')).toBe('flat');
    expect(signDirection('−0.00%')).toBe('flat');
  });

  it('treats unknown and unsigned text as flat', () => {
    expect(signDirection(null)).toBe('flat');
    expect(signDirection(undefined)).toBe('flat');
    expect(signDirection('')).toBe('flat');
    expect(signDirection('—')).toBe('flat');
    expect(signDirection('1.24%')).toBe('flat');
  });
});
