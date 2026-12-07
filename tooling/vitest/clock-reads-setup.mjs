/**
 * Which test files can depend on the date, held by every normal run of a package that lists them (clock-readers.mjs).
 *
 * CI runs the unit tests twice: as they are, and again with the wall clock a year ahead (tooling/ci/clock-ahead.sh), so
 * a test that passes only until a date typed into it goes red today. In that run Postgres (SQL `now()`) and the dev
 * chains (block time) are a year ahead too, and every process the tests start reads the shifted clock. A test file
 * whose result cannot move with the date gives the same result on any date, so the year-ahead run takes only the
 * files the package lists in clock-readers.json.
 *
 * This file keeps the list true. In every normal run it watches each test file and counts it as able to depend on the
 * date when it:
 *   - reads the clock: `Date.now()`, `new Date()` or `Date()` called from this repository's code (the package's or the
 *     test's, not vitest's or a library's own), or more reads than it can place;
 *   - starts fake timers at the real time (`vi.useFakeTimers()` with no `now` and no `vi.setSystemTime`);
 *   - opens a connection to anything outside this process (Postgres, Redis, NATS, the dev chains, any service), or any
 *     TLS connection (a certificate is checked against the clock), or a socket by path;
 *   - starts a child process or a worker thread, which read the clock where this file cannot see.
 * Unknown is never "no". A test file that counts and is not listed fails, naming the fix. With INTAFACED_CLOCK_READS=<file>
 * set (`node tooling/vitest/clock-readers.mjs --write <package>`) it appends each such file there instead, and refuses
 * every outside connection, child process and worker, so recording touches nothing outside the run.
 */
import { appendFileSync, existsSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, vi } from 'vitest';
import { LIST, listed, READS_ENV, target } from './clock-readers.mjs';

// Past this many clock reads with no frame of this repository's code, the file counts: unknown is never "no".
const MAX_LOOKS = 2000;
const OWN = /\/(apps|packages|services|tooling)\//;
const SELF = '/tooling/vitest/clock-read';
const RECORDING = process.env[READS_ENV] || '';
const require = createRequire(import.meta.url);

/** The package a test file belongs to: the nearest folder above it with a package.json. */
function packageOf(file) {
  let dir = dirname(file);
  while (dir !== dirname(dir) && !existsSync(join(dir, 'package.json'))) dir = dirname(dir);
  return dir;
}

function refused(what) {
  return Object.assign(new Error(`clock-readers recording refuses ${what}: the file is listed, nothing outside is touched`), {
    code: 'ECONNREFUSED',
  });
}

/** Counts the current file, once, with why; while recording, writes it down at once (a file may crash before afterAll). */
function counted(state, why) {
  if (state.read) return;
  state.read = why;
  if (RECORDING && state.file) appendFileSync(RECORDING, `${JSON.stringify({ file: state.file, why })}\n`);
}

/**
 * The watch is installed once per worker and its finding cleared for each test file: a worker that keeps its globals
 * from one file to the next runs this file again, and a second proxy around the first would count every read twice.
 */
function watchDate(state) {
  // Installing fake timers reads the real clock once to start them; that read is judged by fakeAtRealTime, not counted.
  // A stack read can itself read the clock (a source-map hook): that read is the watch's own, not counted.
  let looking = false;
  const note = () => {
    if (state.read || state.installing || looking) return;
    if (++state.looks > MAX_LOOKS) {
      counted(state, `more than ${MAX_LOOKS} clock reads, none placed`);
      return;
    }
    looking = true;
    const limit = Error.stackTraceLimit;
    try {
      Error.stackTraceLimit = 14;
      const stack = new Error().stack ?? '';
      const own = stack
        .split('\n')
        .slice(3)
        .find((f) => OWN.test(f) && !f.includes('node_modules') && !f.includes(SELF));
      if (own) counted(state, `reads the clock ${own.trim()}`);
    } finally {
      Error.stackTraceLimit = limit;
      looking = false;
    }
  };
  const RealDate = globalThis.Date;
  const realNow = RealDate.now;
  // One watched `Date.now`, which calls the real one itself: a test that saves `Date.now`, replaces it with a function
  // calling the saved one, and puts it back (svc-notify's guests/verification.test.ts) keeps working, its own function
  // read as it set it.
  const watchedNow = function now() {
    note();
    return realNow.call(RealDate);
  };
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
      if (key === 'now' && target.now === realNow) return watchedNow;
      return Reflect.get(target, key, receiver);
    },
    set(target, key, value, receiver) {
      // Putting the watched function back puts the real one back underneath it.
      return Reflect.set(target, key, key === 'now' && value === watchedNow ? realNow : value, receiver);
    },
  });
}

const LOOPBACK = new Set([undefined, null, '', 'localhost', '127.0.0.1', '::1', '0.0.0.0', '::']);

/**
 * Connections out of this process. A plain connection to a server this same process listens on (a test's own HTTP
 * server) stays in this process's clock and is not counted; any other, and every TLS one, is.
 */
function watchSockets(state) {
  const net = require('node:net');
  const tls = require('node:tls');
  const servers = new Set();
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {
    servers.add(this);
    this.once('close', () => servers.delete(this));
    return listen.apply(this, args);
  };
  const ownPorts = () => new Set([...servers].map((s) => s.address()?.port).filter(Boolean));
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const to = target(args);
    const inside = !(this instanceof tls.TLSSocket) && !to.path && LOOPBACK.has(to.host) && ownPorts().has(to.port);
    if (!inside) {
      counted(state, `connects to ${to.path ?? `${to.host ?? 'localhost'}:${to.port}`}`);
      if (RECORDING) {
        const err = refused(`a connection to ${to.path ?? `${to.host ?? 'localhost'}:${to.port}`}`);
        process.nextTick(() => this.destroy(err));
        return this;
      }
    }
    return connect.apply(this, args);
  };
}

/** Child processes and worker threads: what they run reads the clock out of this file's sight. */
function watchProcesses(state) {
  const cp = require('node:child_process');
  const watched = (name, real) => {
    const fn = function (...args) {
      counted(state, `starts a child process (${name} ${String(args[0]).slice(0, 80)})`);
      if (RECORDING) throw refused(`a child process (${name})`);
      return real.apply(this, args);
    };
    // Every property the real one carries, `util.promisify`'s own form (exec's and execFile's { stdout, stderr })
    // watched the same way: a bare wrapper made `promisify(execFile)` resolve to stdout alone.
    const { [promisify.custom]: custom, ...rest } = Object.getOwnPropertyDescriptors(real);
    Object.defineProperties(fn, rest);
    if (typeof custom?.value === 'function') Object.defineProperty(fn, promisify.custom, { ...custom, value: watched(name, custom.value) });
    return fn;
  };
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[name] = watched(name, cp[name]);
  const wt = require('node:worker_threads');
  const Worker = wt.Worker;
  wt.Worker = class extends Worker {
    constructor(...args) {
      counted(state, 'starts a worker thread');
      if (RECORDING) throw refused('a worker thread');
      super(...args);
    }
  };
  syncBuiltinESMExports();
}

/** vi's fake timers, watched for a clock left at the real time; once per vitest instance, which a worker may renew. */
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

const WATCH = Symbol.for('intafaced.clock-watch.packages');
let state = globalThis[WATCH];
if (!state) {
  state = globalThis[WATCH] = { read: '', looks: 0, fakeAtRealTime: false, installing: false, file: '' };
  watchDate(state);
  watchSockets(state);
  watchProcesses(state);
}
if (!vi[WATCH]) {
  watchFakeTimers(state);
  vi[WATCH] = true;
}
const testPath = expect.getState().testPath ?? '';
const pkg = packageOf(testPath);
Object.assign(state, { read: '', looks: 0, fakeAtRealTime: false, installing: false, file: relative(pkg, testPath) });

afterAll(() => {
  if (!state.read && state.fakeAtRealTime) counted(state, 'starts fake timers at the real time');
  if (!state.read || RECORDING) return;
  const file = relative(pkg, testPath);
  if (!listed(pkg, file)) {
    const where = relative(join(import.meta.dirname, '..', '..'), pkg);
    throw new Error(
      `${file} can depend on the date (it ${state.read}) but is not in ${where}/${LIST}, so the year-ahead run would ` +
        `skip it. Add it: node tooling/vitest/clock-readers.mjs --add ${where} ${file}`,
    );
  }
});
