import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Catches: a module still loading after a file's last test, whose console line lands in a closing worker and fails a green run; no type or lint sees a config that drops the hook.
test('the customer config keeps a test file open until the modules it started loading have loaded', () => {
  const root = mkdtempSync(join(tmpdir(), 'settle-imports-'));
  try {
    writeFileSync(join(root, 'slow.js'), "await new Promise((done) => setTimeout(done, 1500));\nconsole.log('THE ROOM LOADED');\n");
    writeFileSync(join(root, 'ends-early.test.js'), "test('ends before its room loads', () => void import('./slow.js'));\n");
    const run = spawnSync(
      'npx',
      ['vitest', 'run', '--config', join(PACKAGE_ROOT, 'vite.config.ts'), '--root', root, '--globals', '--reporter=default'],
      {
        cwd: PACKAGE_ROOT,
        encoding: 'utf8',
      },
    );
    const out = run.stdout + run.stderr;
    expect(run.status, out).toBe(0);
    expect(out).toContain('THE ROOM LOADED');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
