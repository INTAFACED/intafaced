/**
 * Which test files read the real clock, held by every normal run.
 *
 * CI runs the unit tests twice: as they are, and again with the wall clock a year ahead (tooling/ci/clock-ahead.sh), so
 * a test that passes only until a date typed into it goes red today. A test file that never reads the real clock gives
 * the same result on any date, so the year-ahead run takes only the files listed in clock-readers.json
 * (INTAFACED_CLOCK_AHEAD=1, vite.config.ts), not every Customer file a second time.
 *
 * This file keeps the list true. In every normal run it watches the clock: `Date.now()`, `new Date()` and `Date()` called
 * from this repository's code (the app's or the test's, not vitest's or a library's own), and fake timers left at the real
 * time (`vi.useFakeTimers()` with no `vi.setSystemTime` or `now`). A test file that reads the clock and is not listed
 * fails, naming the fix. With INTAFACED_CLOCK_READS=<file> set, it appends the reader there instead
 * (`node scripts/clock-readers.mjs --write` rewrites the list from a whole run).
 */
import { appendFileSync } from 'node:fs';
import { relative } from 'node:path';
import { afterAll, expect, vi } from 'vitest';
import { listed, PACKAGE_ROOT } from './clock-readers.mjs';

const RealDate = globalThis.Date;
// Past this many reads with no frame of this repository's code, the file counts as a reader: unknown is never "no".
const MAX_LOOKS = 2000;
let read = '';
let looks = 0;
let fakeAtRealTime = false;
// Installing fake timers reads the real clock once to start them; that read is judged by fakeAtRealTime, not counted.
let installing = false;

const OWN = /\/(apps|packages|services|tooling)\//;
function note() {
  if (read || installing) return;
  if (++looks > MAX_LOOKS) {
    read = `more than ${MAX_LOOKS} clock reads, none placed`;
    return;
  }
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 14;
  const stack = new Error().stack ?? '';
  Error.stackTraceLimit = limit;
  const own = stack
    .split('\n')
    .slice(3)
    .find((f) => OWN.test(f) && !f.includes('node_modules') && !f.includes('/scripts/clock-reads-setup.mjs'));
  if (own) read = own.trim();
}

globalThis.Date = new Proxy(RealDate, {
  construct(target, args, newTarget) {
    if (args.length === 0) note();
    return Reflect.construct(target, args, newTarget);
  },
  apply(target, self, args) {
    note();
    return Reflect.apply(target, self, args);
  },
  get(target, key, receiver) {
    if (key === 'now') {
      return () => {
        note();
        return target.now();
      };
    }
    return Reflect.get(target, key, receiver);
  },
});

const useFakeTimers = vi.useFakeTimers.bind(vi);
const setSystemTime = vi.setSystemTime.bind(vi);
vi.useFakeTimers = (config) => {
  const fakesDate = !config?.toFake || config.toFake.includes('Date');
  if (fakesDate && config?.now === undefined) fakeAtRealTime = true;
  installing = true;
  try {
    return useFakeTimers(config);
  } finally {
    installing = false;
  }
};
vi.setSystemTime = (time) => {
  fakeAtRealTime = false;
  installing = true;
  try {
    return setSystemTime(time);
  } finally {
    installing = false;
  }
};

afterAll(() => {
  const why = read || (fakeAtRealTime ? 'fake timers started at the real time' : '');
  if (!why) return;
  const file = relative(PACKAGE_ROOT, expect.getState().testPath ?? '');
  const out = process.env.INTAFACED_CLOCK_READS;
  if (out) {
    appendFileSync(out, `${JSON.stringify({ file, why })}\n`);
    return;
  }
  if (!listed(file)) {
    throw new Error(
      `${file} reads the real clock (${why}) but is not in apps/customer/scripts/clock-readers.json, so the year-ahead run ` +
        'would skip it. Add it: node apps/customer/scripts/clock-readers.mjs --add ' +
        file,
    );
  }
});
