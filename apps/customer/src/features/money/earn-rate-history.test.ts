import { describe, expect, it } from 'vitest';
import { rowDiffers } from './earn-rate-history';

describe('the side-by-side table', () => {
  it('marks a row whose cells are not all the same', () => {
    expect(rowDiffers(['4%', '4%'])).toBe(false);
    expect(rowDiffers(['4%', '6%'])).toBe(true);
    expect(rowDiffers(['Not set'])).toBe(false);
  });
});
