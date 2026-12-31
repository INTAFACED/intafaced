import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

// Catches a Monday trade counted in the wrong week when the worker inherits the developer's time zone.
it('starts the customer clock in UTC by default and respects a requested zone', () => {
  const day = (zone) => {
    const env = { ...process.env };
    if (zone === undefined) delete env.TZ;
    else env.TZ = zone;
    const probe = `
      await import('./vitest.config.ts');
      const sunday = new Date('2026-12-13T20:00:00Z');
      console.log(JSON.stringify([process.env.TZ, sunday.getDate(), sunday.getDay()]));
    `;
    return JSON.parse(
      execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
        cwd: new URL('../', import.meta.url),
        env,
        encoding: 'utf8',
      }),
    );
  };
  expect(day(undefined)).toEqual(['UTC', 13, 0]);
  expect(day('Asia/Makassar')).toEqual(['Asia/Makassar', 14, 1]);
});
