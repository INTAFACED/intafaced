import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { executableInGit } from './git-mode.mjs';

// Catches: model-check and run-tlc refusing check.sh as not executable on NTFS (#16310), or passing one git records as 100644, which CI then cannot run.
test("git's recorded mode decides, whatever the file system says (NTFS has no exec bit); an untracked file goes by the file system", () => {
  const dir = mkdtempSync(join(tmpdir(), 'git-mode-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git('init', '-q');
    git('config', 'core.fileMode', 'false');
    for (const f of ['recorded-exec.sh', 'recorded-plain.sh', 'untracked.sh']) writeFileSync(join(dir, f), '#!/bin/sh\n');
    chmodSync(join(dir, 'recorded-plain.sh'), 0o755);
    git('add', 'recorded-exec.sh', 'recorded-plain.sh');
    git('update-index', '--chmod=+x', 'recorded-exec.sh');
    git('update-index', '--chmod=-x', 'recorded-plain.sh');
    chmodSync(join(dir, 'recorded-exec.sh'), 0o644);
    assert.equal(executableInGit(dir, 'recorded-exec.sh'), true);
    assert.equal(executableInGit(dir, 'recorded-plain.sh'), false);
    assert.equal(executableInGit(dir, 'untracked.sh'), false);
    chmodSync(join(dir, 'untracked.sh'), 0o755);
    assert.equal(executableInGit(dir, 'untracked.sh'), true);
    assert.equal(executableInGit(dir, 'missing.sh'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
