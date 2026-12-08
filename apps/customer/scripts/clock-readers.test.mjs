// The year-ahead run takes only the test files that read the real clock (clock-readers.mjs); these show that a normal
// run fails a file that reads the clock and is not listed, so the list cannot leave a reader out.
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { aheadFiles, clockTests, PACKAGE_ROOT, readers } from './clock-readers.mjs';

const probes = [];
afterEach(() => {
  for (const p of probes.splice(0)) rmSync(p, { force: true });
});

/** Runs one throwaway test file under the app's own config, outside the year-ahead run. */
function run(body) {
  const name = `scripts/clock-probe-${process.pid}-${probes.length}.test.mjs`;
  const path = join(PACKAGE_ROOT, name);
  probes.push(path);
  writeFileSync(path, `import { expect, it, vi } from 'vitest';\n${body}\n`);
  const env = { ...process.env };
  delete env.INTAFACED_CLOCK_AHEAD;
  delete env.INTAFACED_CLOCK_READS;
  delete env.INTAFACED_TEST_RESULTS;
  const r = spawnSync('npx', ['vitest', 'run', '--config', 'vite.config.ts', '--reporter=dot', name], {
    cwd: PACKAGE_ROOT,
    encoding: 'utf8',
    env,
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

describe('the clock watch in every normal run', () => {
  it('fails a test file that reads the clock and is not listed, naming the fix', () => {
    const r = run(`it('reads now', () => { expect(Date.now()).toBeGreaterThan(0); });`);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('reads the real clock');
    expect(r.out).toContain('clock-readers.mjs --add');
  });

  it('fails one whose fake timers start at the real time', () => {
    const r = run(`it('fakes now', () => { vi.useFakeTimers(); expect(1).toBe(1); vi.useRealTimers(); });`);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('fake timers started at the real time');
  });

  it('passes one that never reads the clock, or pins the fake clock to a date', () => {
    expect(run(`it('adds', () => { expect(new Date(0).getTime() + 1).toBe(1); });`).code).toBe(0);
    const pinned = run(
      `it('pins', () => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 0, 1)); expect(Date.now()).toBe(Date.UTC(2026, 0, 1)); vi.useRealTimers(); });`,
    );
    expect(pinned.code, pinned.out).toBe(0);
  });
});

describe('the year-ahead run', () => {
  it('takes only the listed files, the render recordings apart from the rest', () => {
    const ahead = clockTests('app', { INTAFACED_CLOCK_AHEAD: '1' });
    expect(ahead).toEqual({ include: aheadFiles('app'), passWithNoTests: true });
    expect([...aheadFiles('app'), ...aheadFiles('render')].sort()).toEqual([...readers(), 'tests/**/*.test.*'].sort());
    expect(
      readers().some((f) => f.startsWith('tests/')),
      'the real-app tests run a year ahead whole, unlisted',
    ).toBe(false);
    expect(aheadFiles('render').every((f) => f.endsWith('.compare.tsx'))).toBe(true);
  });

  it('every other run watches the clock', () => {
    expect(clockTests('app', {})).toEqual({ setupFiles: [join(PACKAGE_ROOT, 'scripts/clock-reads-setup.mjs')] });
  });
});
