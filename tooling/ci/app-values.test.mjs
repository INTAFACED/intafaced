import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Drives tooling/ci/app-values.mjs as CI does, on this tree and on planted trees, so it reads only what a run prints.
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(root, 'tooling/ci/app-values.mjs');
const TOKENS = 'packages/ui/src/app/app.css';
// The planted tree carries its own tokens and part, so this test reads nothing only the fix adds.
const PLANTED_TOKENS = "[data-system='app'] {\n  --app-key: var(--lit-primary-bg);\n  --app-t-body: 15px;\n}\n";
const PLANTED_PART = '.app-num {\n  font-size: var(--app-t-body);\n  color: #A6D94E;\n  font-size: 14px;\n}\n';
const PARTS = 'packages/ui/src/app/components/parts.css';

const check = (cwd) => {
  const r = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

/** A git tree holding the APP tokens and the given files. */
function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'app-values-'));
  const all = { [TOKENS]: PLANTED_TOKENS, ...files };
  for (const [p, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

const findings = (out) => out.split('\n').filter((l) => l.startsWith('::error'));

// Catches: a colour literal or a raw font size in an APP part passing CI (#15046); the check is new, and types, lint and
// look-drift (which judges only apps/customer and the lit kit) do not read packages/ui/src/app.
test('fails on a planted #A6D94E and a planted font-size: 14px, naming each line', () => {
  const { status, out } = check(tree({ [PARTS]: PLANTED_PART }));
  assert.equal(status, 1, out);
  assert.deepEqual(findings(out), [
    `::error file=${PARTS},line=3::app-values: colour literal: color: #A6D94E`,
    `::error file=${PARTS},line=4::app-values: font size not a token: font-size: 14px`,
  ]);
});
