import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll } from 'vitest';
import { PracticeStore } from './store.js';

/** In CI the files lie in memory: its disk is slow, and its machine is thrown away, so a run that is stopped leaves nothing in anybody's memory. */
const PLACE = process.env['CI'] && existsSync('/dev/shm') ? '/dev/shm' : tmpdir();

/**
 * Where a new account file with nothing in it lies, each time another one. The store builds that empty file once, and every test opens a copy of its
 * own as the store opens any other. Call this once at the top of a test file: its files go when its tests have ended.
 */
export function freshFiles(): () => string {
  let dir: string | null = null;
  let files = 0;
  const begin = (): string => {
    const own = mkdtempSync(join(PLACE, 'practice-'));
    dir = own;
    const empty = join(own, 'empty.sqlite');
    new PracticeStore(empty).close();
    // Each copy gets its own epoch when it is opened, as a new file does.
    const db = new DatabaseSync(empty);
    db.exec("DELETE FROM venue WHERE k = 'epoch'");
    db.close();
    return own;
  };
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  return () => {
    const own = dir ?? begin();
    const path = join(own, `accounts-${++files}.sqlite`);
    copyFileSync(join(own, 'empty.sqlite'), path);
    return path;
  };
}
