import { describe, expect, it } from 'vitest';
import { checkCitizenship } from './jurisdiction.js';
import { screeningListFromRows } from './screening.js';

const ROWS_LIST = screeningListFromRows();
const AGREED_CODES = ['CU', 'IR', 'KP', 'SY', 'UA-43', 'UA-40', 'UA-14', 'UA-09', 'UA-65', 'UA-23'];

describe('residence and citizenship read the same rows', () => {
  it.each(AGREED_CODES)('a citizen of %s is refused, wherever they live', (citizenship) => {
    const d = checkCitizenship({ citizenship, screening: ROWS_LIST });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('denied.region_blocked');
    expect(d.blockedBy).toBe('screening');
  });
});
