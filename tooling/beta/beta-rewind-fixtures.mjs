import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDirs = [];
export function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

export function writeDistApp(html, extraFiles = {}) {
  const dir = makeTempDir('rewind-app-');
  fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
  for (const [rel, content] of Object.entries(extraFiles)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

export function makeBaseTape(events, overrides = {}) {
  return {
    version: 1,
    sessionId: overrides.sessionId ?? `sess_${randomBytes(4).toString('hex')}`,
    actor: overrides.actor ?? `a_${randomBytes(8).toString('hex')}`,
    startedAtMs: overrides.startedAtMs ?? 1_760_000_000_000,
    servedCommit: overrides.servedCommit ?? 'abc1234',
    initialRoute: overrides.initialRoute ?? '/desk?symbol=BTC-PERP',
    viewport: overrides.viewport ?? { width: 1280, height: 800, dpr: 1 },
    reducedMotion: overrides.reducedMotion ?? false,
    initialStorage: overrides.initialStorage ?? {},
    events,
    ...(overrides.blobs ? { blobs: overrides.blobs } : {}),
  };
}

export function removeTempDirs() {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

/**
 * Runs the bodies of several tests beside each other, `atOnce` at a time and in the order given, while each keeps its own
 * test, name and result. Only for a test with a browser context, a tape and folders of its own. `begin` lets them start.
 */
export function besideEachOther(test, atOnce) {
  const waiting = [];
  let free = 0;
  const next = () => {
    while (free > 0 && waiting.length) {
      free -= 1;
      waiting
        .shift()()
        .finally(() => {
          free += 1;
          next();
        });
    }
  };
  const whole = async (run) => {
    const cleanups = [];
    try {
      return await run({ after: (fn) => cleanups.push(fn) });
    } finally {
      for (const fn of cleanups) await fn();
    }
  };
  const beside = (name, run) => {
    const { promise, resolve, reject } = Promise.withResolvers();
    promise.catch(() => {}); // told by its own test, which may only ask for it later
    waiting.push(() => whole(run).then(resolve, reject));
    test(name, () => promise);
    next(); // `begin` may have come first: node runs a `before` as soon as it is registered
  };
  const begin = () => {
    free = atOnce;
    next();
  };
  return { beside, begin };
}

/**
 * Runs a replay whose press can never be made, without sitting out the real seconds the replayer gives it: the press is
 * really tried five times, and when Playwright then only waits half a second between two more tries, the time is up at
 * once. Everything after that is the replayer's own answer to a press it had to give up. Timers outside `run` stay real.
 */
export async function withPressTimeUp(run) {
  const inside = new AsyncLocalStorage();
  const real = globalThis.setTimeout;
  let timeUp = null;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (inside.getStore() && ms > 4_000 && ms <= 10_000) timeUp = fn;
    return timeUp && ms === 500 && inside.getStore() ? real(timeUp, 0) : real(fn, ms, ...args);
  };
  try {
    return await inside.run(true, run);
  } finally {
    globalThis.setTimeout = real;
  }
}
