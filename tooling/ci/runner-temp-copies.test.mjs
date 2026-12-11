/**
 * A script a workflow copies out of the checkout into $RUNNER_TEMP runs there alone, so every file it imports by a
 * relative path must be copied beside it in the same step. From 22 Nov (#9788) to 29 Nov every Bisect main run died at
 * its first line, `Cannot find module '/home/runner/work/_temp/api-count.mjs'`, because bisect-main.mjs gained an
 * import of ./api-count.mjs and main-bisect.yml still copied bisect-main.mjs alone (run 46215784349).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const WORKFLOWS = '.github/workflows';

/** Every `cp <files…> "$RUNNER_TEMP…"` in a workflow's text, as the list of files each one copies. Pure. */
export function tempCopies(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.match(/\bcp\s+((?:[\w./-]+\s+)+)"?\$RUNNER_TEMP\b/);
    if (m) out.push(m[1].trim().split(/\s+/));
  }
  return out;
}

/** The relative files a script imports (static `from './x'` and `import('./x')`). Pure. */
export function relativeImports(src) {
  return [...src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)['"](\.\.?\/[^'"]+)['"]/g)].map((m) => m[1]);
}

/** What one copy step leaves out: each relative import of a copied script that is not copied with it. */
export function missingBeside(files, read = (f) => readFileSync(f, 'utf8')) {
  const copied = new Set(files.map((f) => basename(f)));
  const missing = [];
  for (const f of files.filter((x) => /\.m?js$/.test(x))) {
    for (const rel of relativeImports(read(f))) {
      // Copied flat into $RUNNER_TEMP, a sibling import resolves only if that sibling is in the same copy.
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
