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
 * Runs a replay whose press can never be made, without sitting out the real seconds the replayer gives it: the press is
 * really tried five times, and when Playwright then only waits half a second between two more tries, the time is up at
 * once. What the replayer does with a press it had to give up is all its own. Nothing else may run beside it.
 */
export async function withPressTimeUp(run) {
  const real = globalThis.setTimeout;
  let timeUp = null;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms > 4_000 && ms <= 10_000) timeUp = fn;
    return timeUp && ms === 500 ? real(timeUp, 0) : real(fn, ms, ...args);
  };
  try {
    return await run();
  } finally {
    globalThis.setTimeout = real;
  }
}
