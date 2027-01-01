import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const FILE = fileURLToPath(new URL('./begins.ts', import.meta.url));
/** What `says` comes to on a computer in that zone. A process of its own: one that runs already may keep the zone it began with. */
const there = (zone: string, says: string): unknown =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--no-warnings',
        '--experimental-strip-types',
        '--input-type=module',
        '-e',
        `import { begins, daysBefore, hourDays } from ${JSON.stringify(FILE)};
         const at = (iso) => Date.parse(iso), iso = (ms) => new Date(ms).toISOString().slice(0, 16);
         console.log(JSON.stringify(${says}));`,
      ],
      { env: { ...process.env, TZ: zone, NODE_OPTIONS: '' }, encoding: 'utf8' },
    ),
  );

// Catches: a "Today" that began at one fixed place's midnight for everybody, while Activity beside it began at the person's own.
it('begins a day at the person’s own midnight, wherever they are', () => {
  const all = `['day', 'week', 'year'].map((by) => iso(begins(at('2027-01-06T02:30:00Z'), by)))`;
  expect(there('America/New_York', all)).toEqual(['2027-01-05T05:00', '2027-01-04T05:00', '2027-01-01T05:00']);
  expect(there('Asia/Makassar', all)).toEqual(['2027-01-05T16:00', '2027-01-03T16:00', '2026-12-31T16:00']);
  expect(there('America/New_York', `(({ days, zone }) => [...days.map(iso), zone])(hourDays(at('2027-01-06T02:30:00Z'), 2))`)).toEqual([
    '2027-01-05T05:00',
    '2027-01-04T05:00',
    '',
  ]);
});
it('counts a day with a changed clock as the 23 hours it has', () => {
  expect(there('Europe/Berlin', `(begins(at('2027-03-29T10:00:00Z'), 'day') - daysBefore(at('2027-03-29T10:00:00Z'), 1)) / 3600000`)).toBe(
    23,
  );
});
// Catches: a range of "today" that holds half an hour of yesterday.
it('uses the exchange’s days where midnight falls inside an hour, and says so', () => {
  expect(
    there(
      'Asia/Kolkata',
      `(({ days, week, lastWeek, zone }) => [...[...days, week, lastWeek].map(iso), zone])(hourDays(at('2027-01-06T02:30:00Z'), 2))`,
    ),
  ).toEqual(['2027-01-06T00:00', '2027-01-05T00:00', '2027-01-04T00:00', '2026-12-28T00:00', ' UTC']);
});
