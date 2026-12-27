import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Waits until the pipe to its worker closes, then removes the one directory it was started for. The system closes that pipe however
 * the worker ends. No code in the worker could do this: none runs there after a signal, or after `terminate()`, which is how vitest
 * ends its threads after every run, green ones too.
 *
 * It looks whether the directory is really gone: `rmSync` stops without a word when a file in it vanishes under its hands, and
 * SQLite removes its own `-wal` and `-shm` at that very moment, while the worker's databases close.
 */
const KEEPER = `process.stdin.resume().once('close', () => {
  const { existsSync, rmSync } = require('node:fs');
  for (let look = 0; look < 20 && existsSync(process.argv[1]); look++)
    rmSync(process.argv[1], { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
})`;

let root: string | null = null;

function ownRoot(): string {
  if (root) return root;
  const made = mkdtempSync(join(tmpdir(), 'practice-'));
  root = made;
  // In a group of its own, so that a Ctrl-C meant for the tests doesn't end it too.
  const keeper = spawn(process.execPath, ['-e', KEEPER, made], {
    cwd: '/',
    detached: true,
    env: { ...process.env, NODE_OPTIONS: '' },
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  // Without a keeper the exit below still cleans up, and the test goes on.
  keeper.on('error', () => undefined);
  keeper.unref();
  if (keeper.stdin instanceof Socket) keeper.stdin.unref();
  // An ordinary end leaves nothing behind even for a moment.
  process.once('exit', () => {
    try {
      rmSync(made, { recursive: true, force: true });
    } catch {}
  });
  return made;
}

/** A new empty directory for a test. It goes when the worker that asked for it ends, however that ends. */
export const ownDir = (prefix: string): string => mkdtempSync(join(ownRoot(), prefix));
