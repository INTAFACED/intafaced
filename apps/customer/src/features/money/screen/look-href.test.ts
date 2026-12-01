import { describe, expect, it } from 'vitest';
import { withLook } from './look-href';

describe('withLook', () => {
  it("carries the page's look onto the room's own address changes", () => {
    expect(withLook('/money?withdraw=partner', '?look=c')).toBe('/money?withdraw=partner&look=c');
    expect(withLook('/money', '?withdraw=partner&look=b')).toBe('/money?look=b');
  });
  it('leaves the address as it is with no look', () => {
    expect(withLook('/money?withdraw=partner', '')).toBe('/money?withdraw=partner');
    expect(withLook('/money', '?withdraw=partner')).toBe('/money');
  });
});
