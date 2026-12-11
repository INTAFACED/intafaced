import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const WORKFLOWS = '.github/workflows';

export function tempCopies(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.match(/\bcp\s+((?:[\w./-]+\s+)+)"?\$RUNNER_TEMP\b/);
    if (m) out.push(m[1].trim().split(/\s+/));
  }
  return out;
}

export function relativeImports(src) {
  return [...src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)['"](\.\.?\/[^'"]+)['"]/g)].map((m) => m[1]);
}

export function missingBeside(files, read = (f) => readFileSync(f, 'utf8')) {
  const copied = new Set(files.map((f) => basename(f)));
  const missing = [];
  for (const f of files.filter((x) => /\.m?js$/.test(x))) {
    for (const rel of relativeImports(read(f))) {
      if (!rel.startsWith('./') || rel.slice(2).includes('/') || !copied.has(basename(rel)))
        missing.push(`${f} imports ${rel} (${join(dirname(f), rel)}), not copied beside it`);
    }
  }
  return missing;
}

test('a planted fault: a script copied alone whose import stays behind is named', () => {
  const read = () => "import { countCall } from './api-count.mjs';\n";
  assert.deepEqual(tempCopies('        run: cp tooling/ci/bisect-main.mjs "$RUNNER_TEMP/bisect-main.mjs"'), [
    ['tooling/ci/bisect-main.mjs'],
  ]);
  assert.deepEqual(missingBeside(['tooling/ci/bisect-main.mjs'], read), [
    'tooling/ci/bisect-main.mjs imports ./api-count.mjs (tooling/ci/api-count.mjs), not copied beside it',
  ]);
  assert.deepEqual(
    missingBeside(['tooling/ci/bisect-main.mjs', 'tooling/ci/api-count.mjs'], (f) => (f.endsWith('bisect-main.mjs') ? read() : '')),
    [],
  );
});

test('every script a workflow copies into $RUNNER_TEMP has its relative imports copied with it', () => {
  const steps = readdirSync(WORKFLOWS)
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => tempCopies(readFileSync(join(WORKFLOWS, f), 'utf8')));
  assert.ok(
    steps.some((s) => s.includes('tooling/ci/bisect-main.mjs')),
    'the bisect copy step is still found',
  );
  assert.deepEqual(
    steps.flatMap((s) => missingBeside(s)),
    [],
  );
});
