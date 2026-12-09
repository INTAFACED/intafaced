// A test's temp folder goes when its process exits, on a pass and on a failure (#14832).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const HELPER = pathToFileURL(join(import.meta.dirname, 'temp-dir.test-util.mjs')).href;

/** Runs a process that makes two folders (one with a file in it) under an empty TMPDIR, then exits by `end`. */
function leftAfter(end) {
  const root = mkdtempSync(join(tmpdir(), 'temp-dir-check-'));
  try {
    const script = `import { mkdtempSync, writeFileSync } from 'node:fs';
      import { join } from 'node:path';
      const { removedAtExit } = await import(${JSON.stringify(HELPER)});
      writeFileSync(join(removedAtExit(mkdtempSync(join(process.env.TMPDIR, 'a-'))), 'f'), 'x');
      removedAtExit(mkdtempSync(join(process.env.TMPDIR, 'b-')));
      ${end}`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, TMPDIR: root },
      encoding: 'utf8',
    });
    return { status: run.status, left: readdirSync(root) };
  } finally {
    rmSync(root, { recursive: true, force: true });
    assert.ok(!existsSync(root));
  }
}

// Catches: removedAtExit no longer removing the folders (a dropped exit hook, or a folder with files in it kept), which
// lets the box's tmp prune keep fixtures for good; nothing typed or linted sees what a process leaves on disk.
test('a passing process leaves nothing in TMPDIR', () => {
  assert.deepEqual(leftAfter(''), { status: 0, left: [] });
});

// Catches: cleanup only on a passing run (an `after()` that a thrown error skips), the case that left 1,395 beta-round
// folders; no type, schema or lint sees what a failing process leaves behind.
test('a failing process leaves nothing in TMPDIR', () => {
  const { status, left } = leftAfter("throw new Error('the test failed');");
  assert.notEqual(status, 0);
  assert.deepEqual(left, []);
});
