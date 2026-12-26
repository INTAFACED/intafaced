/** Somebody eight hours ahead of UTC, on every machine: a test's process doesn't always take a zone that is set while it runs. */
import { vi } from 'vitest';

export function eightHoursAhead(): void {
  const there = (d: Date) => new Date(d.getTime() + 8 * 3_600_000);
  vi.spyOn(Date.prototype, 'getHours').mockImplementation(function (this: Date) {
    return there(this).getUTCHours();
  });
  vi.spyOn(Date.prototype, 'getMinutes').mockImplementation(function (this: Date) {
    return there(this).getUTCMinutes();
  });
  vi.spyOn(Date.prototype, 'getDate').mockImplementation(function (this: Date) {
    return there(this).getUTCDate();
  });
  vi.spyOn(Date.prototype, 'getMonth').mockImplementation(function (this: Date) {
    return there(this).getUTCMonth();
  });
}
