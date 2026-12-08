// prepull-images.sh pulls the images the test jobs' later steps run. An image renamed in one place and not the other
// turns the pull into wasted bandwidth and the saving back into a wait, so both lists are read from their files here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const SCRIPT = read('tooling/ci/prepull-images.sh');
const CI = read('.github/workflows/ci.yml');

/** The images a `docker run` in the text starts: the first word after its options that names a tagged image. */
export function imagesRun(text) {
  const out = new Set();
  for (const m of text.replace(/\\\n/g, ' ').matchAll(/docker run ([^\n]*)/g)) {
    const image = m[1].match(/(?:^|\s)((?:[a-z][a-z0-9.-]*\/)*[a-z][a-z0-9.-]*:[A-Za-z0-9._-]+)(?=\s|$)/);
    if (image) out.add(image[1]);
  }
  return [...out].sort();
}

/** The images the script pulls: { always, ahead }. */
export function imagesPulled(script) {
  const always = script.match(/^anvil=\(([^)]*)\)/m);
  const ahead = script.match(/^ahead=\(([^)]*)\)/m);
  assert.ok(always && ahead, 'prepull-images.sh: the image lists changed shape');
  return { always: always[1].trim().split(/\s+/), ahead: ahead[1].trim().split(/\s+/) };
}

test('it pulls every image the test infrastructure runs, and the year-ahead Postgres with --ahead', () => {
  const { always, ahead } = imagesPulled(SCRIPT);
  assert.deepEqual(imagesRun(read('.github/actions/test-infra/action.yml')), [...always].sort());
  assert.deepEqual(imagesRun(read('tooling/ci/postgres-ahead.sh')), ahead);
});

test('the Tests and both year-ahead jobs start it right after checkout, each with its images', () => {
  const AHEAD = read('.github/workflows/year-ahead.yml');
  const job = (text, name) => text.split(/\n  (?=[a-z-]+:\n)/).find((j) => j.startsWith(`${name}:`));
  for (const [text, name, flag] of [
    [CI, 'test-full', ''],
    [AHEAD, 'tests', ' --ahead'],
    [AHEAD, 'rust', ' --postgres-ahead'],
  ]) {
    const steps = job(text, name).split('\n      - ');
    const at = steps.findIndex((s) => s.startsWith('uses: actions/checkout@'));
    assert.match(steps[at + 1] ?? '', new RegExp(`run: bash tooling/ci/prepull-images\\.sh${flag}$`), `${name}: the step after checkout`);
  }
});

test('fails (planted): an image renamed where it runs, or a list read from the wrong shape', () => {
  const { always } = imagesPulled(SCRIPT);
  const renamed = read('.github/actions/test-infra/action.yml').replaceAll('foundry:v1.5.1', 'foundry:v1.6.0');
  assert.notDeepEqual(imagesRun(renamed), [...always].sort());
  assert.throws(() => imagesPulled(SCRIPT.replace('ahead=(', 'more=(')), /changed shape/);
  assert.deepEqual(imagesRun('docker run -d --name x -p 1:1 -v "$(dirname "$lib"):/d:ro" -e A=b \\\n  postgres:16-trixie > /dev/null'), [
    'postgres:16-trixie',
  ]);
});
