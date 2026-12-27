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
