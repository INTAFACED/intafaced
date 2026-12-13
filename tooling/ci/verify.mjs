#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_UNREPORTED } from './unreported-suites.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');

const passthrough = process.argv.slice(2).filter((a) => a !== '--');

const runId = `verify-${Date.now()}-${randomUUID().slice(0, 8)}`;
const journalDir = join(repoRoot, '.intafaced-run', 'infra');
rmSync(journalDir, { recursive: true, force: true });

const env = { ...process.env, INTAFACED_RUN_ID: runId };

const steps = [
  ['doctrine gates', 'pnpm gates'],
  ['format', 'pnpm format:check'],
  ['build · typecheck · test', ['pnpm', 'exec', 'turbo', 'run', 'build', 'typecheck', 'test', ...passthrough].join(' ')],
];

let failed = null;

for (const [label, command] of steps) {
  const result = spawnSync(command, { cwd: repoRoot, env, shell: true, stdio: 'inherit' });
  const code = result.status ?? 1;
  if (code !== 0) {
    failed = { label, command, code };
    break;
  }
}

const verdict = spawnSync(process.execPath, [join(here, 'infra-verdict.mjs')], { cwd: repoRoot, env, stdio: 'inherit' });
const verdictCode = verdict.status ?? 0;

if (failed) {
  console.error(`\n✖ pnpm verify FAILED at: ${failed.label}  (${failed.command})\n`);
  process.exit(failed.code);
}

if (verdictCode === 2) {
  console.log('⚠ pnpm verify — every step passed, but the run was INCOMPLETE. Do not call this green; see the block above.\n');
  process.exit(0);
}
if (verdictCode !== 0) process.exit(verdictCode);

if (ALL_UNREPORTED.length > 0) {
  console.log(
    `✓ pnpm verify — every step passed, and every suite that reports in ran. ` +
      `${ALL_UNREPORTED.length} suite(s) still cannot report either way; they are named above.\n`,
  );
  process.exit(0);
}

console.log('✓ pnpm verify — every step passed, and every infrastructure-backed suite actually ran.\n');
