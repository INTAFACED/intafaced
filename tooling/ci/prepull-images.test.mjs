import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const SCRIPT = read('tooling/ci/prepull-images.sh');
const CI = read('.github/workflows/ci.yml');

export function imagesRun(text) {
  const out = new Set();
  for (const m of text.replace(/\\\n/g, ' ').matchAll(/docker run ([^\n]*)/g)) {
    const image = m[1].match(/(?:^|\s)((?:[a-z][a-z0-9.-]*\/)*[a-z][a-z0-9.-]*:[A-Za-z0-9._-]+)(?=\s|$)/);
    if (image) out.add(image[1]);
  }
  return [...out].sort();
}

export function imagesPulled(script) {
  const list = script.match(/^anvil=\(([^)]*)\)/m);
  assert.ok(list, 'prepull-images.sh: the image list changed shape');
  return list[1].trim().split(/\s+/);
}

test('it pulls every image the test infrastructure runs', () => {
  assert.deepEqual(imagesRun(read('.github/actions/test-infra/action.yml')), imagesPulled(SCRIPT).sort());
});

test('the Tests job starts it right after checkout, with its images', () => {
  const job = CI.split(/\n  (?=[a-z-]+:\n)/).find((j) => j.startsWith('test-full:'));
  const steps = job.split('\n      - ');
  const at = steps.findIndex((s) => s.startsWith('uses: actions/checkout@'));
  assert.match(steps[at + 1] ?? '', /run: bash tooling\/ci\/prepull-images\.sh$/, 'the step after checkout');
});

test('fails (planted): an image renamed where it runs, or a list read from the wrong shape', () => {
  const renamed = read('.github/actions/test-infra/action.yml').replaceAll('foundry:v1.5.1', 'foundry:v1.6.0');
  assert.notDeepEqual(imagesRun(renamed), imagesPulled(SCRIPT).sort());
  assert.throws(() => imagesPulled(SCRIPT.replace('anvil=(', 'more=(')), /changed shape/);
  assert.deepEqual(imagesRun('docker run -d --name x -p 1:1 -v "$(dirname "$lib"):/d:ro" -e A=b \\\n  postgres:16-trixie > /dev/null'), [
    'postgres:16-trixie',
  ]);
});
