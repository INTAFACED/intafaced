import { describe, expect, it } from 'vitest';
import { parsePasted } from './amount-input-logic.js';

describe('parsePasted (paste and locale separators)', () => {
  const en = { precision: 8 };
  const de = { precision: 8, decimalSeparator: ',' as const };

  it('refuses two amounts split by a tab or a line break (two cells or two lines, #9955)', () => {
    expect(parsePasted('12\t34', { precision: 2 })).toBeNull();
    expect(parsePasted('12\n34', { precision: 2 })).toBeNull();
    expect(parsePasted('12\r\n34', { precision: 2 })).toBeNull();
    expect(parsePasted('12\u202834', { precision: 2 })).toBeNull();
    expect(parsePasted('1 234\t5', de)).toBeNull();
    // A copied cell's own trailing line break or tab is not a second amount.
    expect(parsePasted('1234.5\n', en)).toBe('1234.5');
    expect(parsePasted('\t42\r\n', en)).toBe('42');
    expect(parsePasted('1\u2009234,56', de)).toBe('1234.56');
  });
});
