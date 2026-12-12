import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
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
  const always = script.match(/^anvil=\(([^)]*)\)/m);
  const ahead = script.match(/^ahead=\(([^)]*)\)/m);
  assert.ok(always && ahead, 'prepull-images.sh: the image lists changed shape');
  return { always: always[1].trim().split(/\s+/), ahead: ahead[1].trim().split(/\s+/) };
}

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
