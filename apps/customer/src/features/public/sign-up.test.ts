import { describe, expect, it } from 'vitest';
import { birthDateIso } from './sign-up';

describe('birthDateIso', () => {
  // Catches: the plain day-first field read month first, so 03 04 1994 opens an account born on 4 March, or a day that does
  // not exist sent on for the trading checks.
  it('reads the day first, takes YYYY-MM-DD as it is, and refuses a day that does not exist', () => {
    for (const typed of ['14 03 1994', '14/03/1994', '14.03.1994', '14031994', ' 14 3 1994 ', '1994-03-14'])
      expect(birthDateIso(typed), typed).toBe('1994-03-14');
    expect(birthDateIso('03 04 1994')).toBe('1994-04-03');
    for (const typed of ['31 02 1994', '00 01 1994', '14 13 1994', '1994', '', '14 03 94', 'fourteen'])
      expect(birthDateIso(typed), typed).toBeNull();
  });
});
