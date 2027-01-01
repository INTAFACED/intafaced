import { expect, it } from 'vitest';
import { limitSays } from './spend-now.ts';

// Catches: a limit that is named without a word on what there is and when it ends.
it('says what there is in all, and when the limit lets more of it go', () => {
  const noon = new Date(2027, 0, 1, 12).getTime(),
    soon = new Date(2027, 0, 1, 14, 5).getTime(),
    say = (all: string, now: string, more: string | null, from = soon) =>
      limitSays({ all, now, more: more === null ? null : { from, amount: more } }, (x) => `$${x}`, noon);
  expect(say('1133.15', '983.15', '16.85')).toBe(
    '$1133.15 is there in all. Your limit for 24 hours keeps the rest. $16.85 more can go from 14:05.',
  );
  expect(say('1133.15', '983.15', '150')).toBe('$1133.15 is there in all. Your limit for 24 hours keeps the rest until 14:05.');
  expect(say('1133.15', '983.15', '900', new Date(2027, 0, 2, 9).getTime())).toMatch(/keeps the rest until tomorrow 09:00\.$/);
  expect(say('1133.15', '983.15', null)).toBe('$1133.15 is there in all. Your limit for 24 hours keeps the rest for now.');
  expect(say('50', '0', '20')).toBe('$50 is there in all. Your limit for 24 hours is used up. $20 can go from 14:05.');
  expect(say('50', '0', '50')).toBe('$50 is there in all. Your limit for 24 hours is used up. All of it can go from 14:05.');
  // Paid just before midnight, the limit ends the day after tomorrow: "from in 24 h 59 min" stood there.
  const far = noon + 48 * 3_600_000 + 60_000;
  expect(say('50', '0', '20', far)).toBe('$50 is there in all. Your limit for 24 hours is used up. $20 can go in 48 h 1 min.');
  expect(say('50', '0', '50', far)).toMatch(/is used up\. All of it can go in 48 h 1 min\.$/);
  expect(say('1133.15', '983.15', '150', far)).toMatch(/keeps the rest for 48 h 1 min\.$/);
  expect(say('50', '0', null)).toBe('$50 is there in all. Your limit for 24 hours is used up.');
});
