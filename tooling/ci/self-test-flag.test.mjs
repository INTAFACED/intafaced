import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const FROZEN = new Set([
  'tooling/ci/brand-scan.mjs',
  'tooling/ci/dependency-audit.mjs',
  'tooling/ci/look-gate/look-gate.mjs',
  'tooling/ci/secret-rotation-readiness-scan.mjs',
  'tooling/scripts/matching-ledger-load-test.mjs',
]);

const FLAG = /['"]--self-test['"]/;
const SCRIPT = /^tooling\/.+\.mjs$/;
const WORKFLOW = /^\.github\/workflows\/.+\.ya?ml$/;

const testFileOf = (path) => path.replace(/\.mjs$/, '.test.mjs');

function findings(files) {
  const out = [];
  for (const [path, text] of files) {
    if (SCRIPT.test(path) && !path.endsWith('.test.mjs') && FLAG.test(text) && !FROZEN.has(path))
      out.push(
        `${path}: reads a --self-test flag. Move its cases into ${testFileOf(path)} (node:test; the tooling-tests gate runs it on every PR) and delete the flag.`,
      );
    if (!WORKFLOW.test(path)) continue;
    text.split('\n').forEach((line, i) => {
      if (!line.includes('--self-test')) return;
      for (const [script] of line.matchAll(/tooling\/[\w./-]+\.mjs/g))
        if (!FROZEN.has(script))
          out.push(
            `${path}:${i + 1}: runs ${script} --self-test. Delete the step: its cases run from ${testFileOf(script)} in the tooling-tests gate.`,
          );
    });
  }
  for (const path of FROZEN)
    if (files.has(path) && !FLAG.test(files.get(path)))
      out.push(`${path}: no longer reads a --self-test flag. Delete its line from FROZEN in tooling/ci/self-test-flag.test.mjs.`);
    else if (!files.has(path)) out.push(`${path}: does not exist. Delete its line from FROZEN in tooling/ci/self-test-flag.test.mjs.`);
  return out;
}

function checkout() {
  const paths = execFileSync('git', ['ls-files', '-z', 'tooling', '.github/workflows'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    .split('\0')
    .filter((p) => SCRIPT.test(p) || WORKFLOW.test(p));
  return new Map(paths.map((p) => [p, readFileSync(p, 'utf8')]));
}

test('this checkout: no script outside FROZEN reads a --self-test flag, and no workflow runs one', () => {
  assert.deepEqual(findings(checkout()), []);
});

test('the fault it was written for: a tool with its own --self-test, run by a CI step', () => {
  const files = new Map([
    ['tooling/ci/ci-affected.mjs', "if (process.argv.includes('--self-test')) selfTest();\n"],
    ['.github/workflows/ci.yml', 'steps:\n      - run: node tooling/ci/ci-affected.mjs --self-test\n'],
    ...[...FROZEN].map((p) => [p, "argv.includes('--self-test')"]),
  ]);
  assert.deepEqual(findings(files), [
    'tooling/ci/ci-affected.mjs: reads a --self-test flag. Move its cases into tooling/ci/ci-affected.test.mjs (node:test; the tooling-tests gate runs it on every PR) and delete the flag.',
    '.github/workflows/ci.yml:2: runs tooling/ci/ci-affected.mjs --self-test. Delete the step: its cases run from tooling/ci/ci-affected.test.mjs in the tooling-tests gate.',
  ]);
});
