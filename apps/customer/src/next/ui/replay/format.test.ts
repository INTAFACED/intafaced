import { afterAll, beforeAll, expect, test } from 'vitest';
import { clock, dateTime, dateWindow, inOwnTime } from './format';

const zone = process.env.TZ;
beforeAll(() => void (process.env.TZ = 'Asia/Makassar'));
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

// Catches: a trade that Activity lists at 10:44 called "02:44 UTC" in its replay (seen on the beta on 26 Dec 2026), and the wrong day where the two differ.
test('the replay tells the time as the rest of the app does, in the person’s own', () => {
  const at = Date.parse('2026-12-26T17:55:30Z');
  expect(clock(at)).toBe('01:55');
  expect(clock(at, true)).toBe('01:55:30');
  expect(dateTime(at)).toBe('27 Dec, 01:55');
  expect(dateWindow(at, at + 600_000)).toBe('27 Dec, 01:55–02:05');
  expect(inOwnTime('It will work from 08:13 UTC.', at)).toBe('It will work from 16:13.');
  expect(inOwnTime('It needs ten minutes from 26 Dec 2026, 17:55 UTC.', at)).toBe('It needs ten minutes from 27 Dec, 01:55.');
  expect(inOwnTime('Nothing to replay.', at)).toBe('Nothing to replay.');
});
