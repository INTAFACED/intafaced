import { afterEach, expect, test, vi } from 'vitest';
import { eightHoursAhead } from './ahead.testkit';
import { clock, coinOf, dateTime, dateWindow, inOwnTime, keptApart, plainEventWords, plainNames } from './format';

afterEach(() => void vi.restoreAllMocks());

// Catches: a trade that Activity lists at 10:44 called "02:44 UTC" in its replay (seen on the beta on 26 Dec 2026), and the wrong day where the two differ.
test('the replay tells the time as the rest of the app does, in the person’s own', () => {
  eightHoursAhead();
  const at = Date.parse('2026-12-26T17:55:30Z');
  expect(clock(at)).toBe('01:55');
  expect(clock(at, true)).toBe('01:55:30');
  expect(dateTime(at)).toBe('27 Dec, 01:55');
  expect(dateWindow(at, at + 600_000)).toBe('27 Dec, 01:55–02:05');
  expect(inOwnTime('It will work from 08:13 UTC.', at)).toBe('It will work from 16:13.');
  expect(inOwnTime('It needs ten minutes from 26 Dec 2026, 17:55 UTC.', at)).toBe('It needs ten minutes from 27 Dec, 01:55.');
  expect(inOwnTime('Nothing to replay.', at)).toBe('Nothing to replay.');
});

// Catches: the ANT of a borrowed account called "xyz:ANT" beside a badge "xy" in its ten minutes (seen on the beta on 26 Dec 2026).
test('a market is called what it is called everywhere else, without the place it came from', () => {
  expect(coinOf('xyz:ANT-PERP')).toBe('ANT');
  expect(coinOf('kPEPE-PERP')).toBe('kPEPE');
  expect(plainEventWords('Future B · Bought 3 xyz:ANT at $12.5')).toBe('Bought 3 ANT at $12.5');
  expect(plainNames('Close 100% of xyz:XYZ100 at market')).toBe('Close 100% of XYZ100 at market');
  expect(plainNames('Too short: hold it until 18:15 UTC.')).toBe('Too short: hold it until 18:15 UTC.');
});

// Catches: "Do nothing" and "Long 4 BTC" on one spot, because both lines ended low and each name was stopped at the edge for itself (27 Dec 2026).
test('two names stay apart where both lines end at one value, also at an edge', () => {
  // both at the lower edge, both at the upper one, and both past it
  expect(keptApart(52, 92, 40, 14, 72)).toEqual([32, 72]);
  expect(keptApart(14, 14, 40, 14, 72)).toEqual([14, 54]);
  expect(keptApart(200, 240, 40, 14, 72)).toEqual([32, 72]);
  // with room, each stands at its own line
  expect(keptApart(60, 200, 40, 36, 272)).toEqual([60, 200]);
  expect(keptApart(150, 150, 40, 36, 272)).toEqual([130, 170]);
});
