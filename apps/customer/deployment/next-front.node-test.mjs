import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const customer = dirname(dirname(fileURLToPath(import.meta.url)));

// Catches: a shipped site whose visitors get the old front although the setting gives everybody the new one, and one that can't go back.
test('the page of the shipped site says that the new front is for everybody while the setting says so', () => {
  const dir = mkdtempSync(join(tmpdir(), 'next-front-'));
  const page = join(dir, 'index.html');
  const starts = (everyone) => {
    const run = spawnSync('sh', ['-ec', '. "$1"', 'sh', join(customer, 'next-front.envsh')], {
      env: { PATH: process.env.PATH, CUSTOMER_PAGE: page, IDENTITY_NEXT_FRONT_EVERYONE: everyone },
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    return readFileSync(page, 'utf8').match(/data-front-for-everybody/g)?.length ?? 0;
  };
  try {
    copyFileSync(join(customer, 'index.html'), page);
    // A container that starts again keeps its page: the mark stands there once, or not at all.
    assert.deepEqual([starts(''), starts('yes'), starts('yes'), starts('')], [0, 1, 1, 0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
