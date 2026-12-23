import { describe, expect, it } from 'vitest';
import { exceedsAvailable } from './p2p-model';

describe('exceedsAvailable', () => {
  it('compares exact decimals and only judges a complete quantity', () => {
    expect(exceedsAvailable('530.152143', '530.152142')).toBe(true);
    expect(exceedsAvailable('530.152142', '530.152142')).toBe(false);
    expect(exceedsAvailable('12.5', '530.152142')).toBe(false);
    expect(exceedsAvailable('1000000000000000000', '999999999999999999.999999999999999999')).toBe(true);
    expect(exceedsAvailable('', '5')).toBe(false);
    expect(exceedsAvailable('abc', '5')).toBe(false);
    expect(exceedsAvailable('0', '0')).toBe(false);
    expect(exceedsAvailable('1', '0')).toBe(true);
  });
});
