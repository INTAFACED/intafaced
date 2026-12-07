import { describe, expect, it } from 'vitest';
import { canAccept } from './breakdown';

const good = { inAmount: '2608.05', outAmount: '1', convertSpreadBps: 20 };

describe('canAccept (BEG-0009)', () => {
  it('accepts a complete quote, including a zero spread', () => {
    expect(canAccept(good)).toBe(true);
    expect(canAccept({ ...good, convertSpreadBps: 0 })).toBe(true);
  });
  it('refuses when pay, get or spread is blank or unreadable', () => {
    expect(canAccept({ ...good, inAmount: '' })).toBe(false);
    expect(canAccept({ ...good, inAmount: '  ' })).toBe(false);
    expect(canAccept({ ...good, outAmount: 'abc' })).toBe(false);
    expect(canAccept({ ...good, outAmount: null })).toBe(false);
    expect(canAccept({ ...good, convertSpreadBps: NaN })).toBe(false);
    expect(canAccept({ ...good, convertSpreadBps: undefined })).toBe(false);
    expect(canAccept(null)).toBe(false);
  });
});
