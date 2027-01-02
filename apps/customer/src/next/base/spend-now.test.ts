import { expect, it } from 'vitest';
import { limitSays } from './spend-now.ts';

const noon = new Date(2027, 0, 1, 12).getTime(),
  soon = new Date(2027, 0, 1, 14, 5).getTime();
const say = (all: string, now: string, more: string | null, { from = soon, unused }: { from?: number; unused?: string } = {}) =>
  limitSays({ all, now, more: more === null ? null : { from, amount: more }, unused }, (x) => `$${Number(x).toFixed(2)}`, noon);

// Catches: a limit that is named without a word on what there is, how much of it waits and when it ends.
it('says what there is in all, how much of it waits, and when the limit lets more of it go', () => {
  expect(say('1133.15', '983.15', '16.85')).toBe(
    '$1133.15 is there in all. Your limit for 24 hours holds back $150.00. $16.85 of it can go from 14:05.',
  );
  expect(say('1133.15', '983.15', '150')).toBe('$1133.15 is there in all. Your limit for 24 hours holds back $150.00 until 14:05.');
  expect(say('1133.15', '983.15', '900', { from: new Date(2027, 0, 2, 9).getTime() })).toMatch(
    /holds back \$150\.00 until tomorrow 09:00\.$/,
  );
  expect(say('1133.15', '983.15', null)).toBe('$1133.15 is there in all. Your limit for 24 hours holds back $150.00 for now.');
  expect(say('50', '0', '20')).toBe('$50.00 is there in all. Your limit for 24 hours holds back $50.00. $20.00 of it can go from 14:05.');
  // "$2.00 in all", "$1.00 now" and $0.99 held back would stand together if the parts of a cent were counted.
  expect(say('2.001', '1.009', null)).toContain('holds back $1.00 for now.');
});
// Catches: "Your limit for 24 hours keeps the rest for 72 h": a length of time longer than the limit itself, and no word on why.
it('names the day and the hour of what waits longer than a day, and why', () => {
  const far = new Date(2027, 0, 4, 12, 27).getTime(),
    why = ' A signed payment counts until its signature runs out, and 24 hours more.';
  expect(say('1879.45', '879.45', '1000', { from: far })).toBe(
    `$1879.45 is there in all. Your limit for 24 hours holds back $1000.00 until 4 Jan, 12:27.${why}`,
  );
  expect(say('1879.45', '879.45', '120.55', { from: far })).toBe(
    `$1879.45 is there in all. Your limit for 24 hours holds back $1000.00. $120.55 of it can go from 4 Jan, 12:27.${why}`,
  );
  // A payment by name can still go for some minutes. That isn't what somebody has to hear.
  expect(say('50', '0', '50', { from: noon + 24 * 3_600_000 + 20 * 60_000 })).toMatch(/holds back \$50\.00 until tomorrow 12:20\.$/);
});
// Catches: "$3.30 of it can go from 14:05" and no more to somebody of whose limit $186.56 is used, most of it by a payment that counts for three days.
it('says after the first small payment by when how much can go altogether, and never more than waits', () => {
  const later = [
      { from: new Date(2027, 0, 1, 23, 22).getTime(), amount: '62.71' },
      { from: new Date(2027, 0, 4, 16, 54).getTime(), amount: '120.55' },
    ],
    several = (all: string) =>
      limitSays({ all, now: '813.44', more: { from: soon, amount: '3.3' }, later }, (x) => `$${Number(x).toFixed(2)}`, noon);
  expect(several('2253.94')).toBe(
    '$2253.94 is there in all. Your limit for 24 hours holds back $1440.50. $3.30 of it can go from 14:05. By 4 Jan, 16:54 it is $186.56. A signed payment counts until its signature runs out, and 24 hours more.',
  );
  // $50.00 waits, and all of it goes before the last one ends.
  expect(several('863.44')).toMatch(/holds back \$50\.00\. \$3\.30 of it can go from 14:05\. By 23:22 it is \$50\.00\.$/);
});
// Catches: "keeps the rest for now" to somebody who has paid nothing and only has more than their limit: nothing ends there, so no hour can be named.
it('names the limit itself where nothing of it is used', () => {
  expect(say('2999', '1000', null, { unused: '1000' })).toBe(
    '$2999.00 is there in all. At most $1000.00 can leave in 24 hours, so $1999.00 has to wait.',
  );
});
// Catches: "At most $1,000 can leave in 24 hours" read as a limit of their own by somebody who never set one, with no word on where it is changed.
it('says who set the limit everybody begins with, and where it is raised', () => {
  const of = (raise: boolean) =>
    limitSays({ all: '1099', now: '1000', more: null, unused: '1000', everybodys: { raise } }, (x) => `$${Number(x).toFixed(2)}`, noon);
  expect(of(false)).toBe(
    '$1099.00 is there in all. INTAFACED starts everybody with a limit of $1000.00 in 24 hours, so $99.00 has to wait. “What can leave” shows what is left of it.',
  );
  expect(of(true)).toMatch(/has to wait\. You can raise it under “What can leave”\.$/);
});
