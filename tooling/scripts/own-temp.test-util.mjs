import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removedAtExit } from './temp-dir.test-util.mjs';

const MEMORY = '/dev/shm';
const ROOM_BYTES = 256 * 1024 * 1024;

function inMemory() {
  let dir;
  try {
    const { bavail, bsize } = statfsSync(MEMORY);
    if (bavail * bsize < ROOM_BYTES) return null;
    dir = mkdtempSync(join(MEMORY, 'own-temp-'));
    writeFileSync(join(dir, 'runs'), '#!/bin/sh\n', { mode: 0o755 });
    if (spawnSync(join(dir, 'runs')).status === 0) return dir;
  } catch {}
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  return null;
}

/**
 * A folder for everything this test file and its programs put in TMPDIR, gone when it ends. It is in memory if there is room and
 * programs may run there: on a busy disk a file that is replaced by a rename waits until it is written, for up to half a second.
 */
export const ownTemp = () => removedAtExit(inMemory() ?? mkdtempSync(join(tmpdir(), 'own-temp-')));
