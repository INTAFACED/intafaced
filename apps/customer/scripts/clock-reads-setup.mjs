import { appendFileSync } from 'node:fs';
import { relative } from 'node:path';
import { afterAll, expect, vi } from 'vitest';
import { listed, PACKAGE_ROOT } from './clock-readers.mjs';

const MAX_LOOKS = 2000;
const OWN = /\/(apps|packages|services|tooling)\//;

function watchDate() {
  const state = { read: '', looks: 0, fakeAtRealTime: false, installing: false };
  const note = () => {
    if (state.read || state.installing) return;
    if (++state.looks > MAX_LOOKS) {
      state.read = `more than ${MAX_LOOKS} clock reads, none placed`;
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
    if (own) state.read = own.trim();
  };
  globalThis.Date = new Proxy(globalThis.Date, {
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
  return state;
}

function watchFakeTimers(state) {
  const useFakeTimers = vi.useFakeTimers.bind(vi);
  const setSystemTime = vi.setSystemTime.bind(vi);
  vi.useFakeTimers = (config) => {
    const fakesDate = !config?.toFake || config.toFake.includes('Date');
    if (fakesDate && config?.now === undefined) state.fakeAtRealTime = true;
    state.installing = true;
    try {
      return useFakeTimers(config);
    } finally {
      state.installing = false;
    }
  };
  vi.setSystemTime = (time) => {
    state.fakeAtRealTime = false;
    state.installing = true;
    try {
      return setSystemTime(time);
    } finally {
      state.installing = false;
    }
  };
}

const WATCH = Symbol.for('intafaced.clock-watch');
const state = (globalThis[WATCH] ??= watchDate());
if (!vi[WATCH]) {
  watchFakeTimers(state);
  vi[WATCH] = true;
}
Object.assign(state, { read: '', looks: 0, fakeAtRealTime: false, installing: false });

afterAll(() => {
  const why = state.read || (state.fakeAtRealTime ? 'fake timers started at the real time' : '');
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
