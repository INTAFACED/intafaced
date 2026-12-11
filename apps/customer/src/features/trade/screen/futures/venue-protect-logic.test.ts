import { describe, expect, it } from 'vitest';
import { coverage, sizeToClose } from './venue-protect-logic';




describe('sizeToClose', () => {
  it('starts as the whole position, so an exit order for the whole position needs no size typed', () => {
    expect(sizeToClose(null, '0.001')).toBe('0.001');
    expect(coverage(sizeToClose(null, '0.001'), '0.001')).toEqual({ whole: true });
  });
  it('keeps what the person typed, a blank included, over the position', () => {
    expect(sizeToClose('0.0004', '0.001')).toBe('0.0004');
    expect(sizeToClose('', '0.001')).toBe('');
  });
  it('is blank while no position is read', () => {
    expect(sizeToClose(null, null)).toBe('');
  });
});
