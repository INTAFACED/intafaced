// The parts of brief-cases.mjs that need no model: how it reads the job's calls, drops a line and scores an answer, and
// that each case file is one the runner can run.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { JUDGES, withPicture } from './brief-cases.mjs';

test('a read case with a picture is asked with it, the way a run attaches one; the planted pair covers both sides', () => {
  const pics = mkdtempSync(join(tmpdir(), 'brief-case-pics-'));
  const prompt = 'brief\nsteps\nAnswer with the structured reads only.';
  assert.deepEqual(withPicture(prompt, ['J-x-01 #2'], { id: 'a', step: 'J-x-01 #2' }, pics), { prompt, pictures: {} });
  const { cases } = JSON.parse(readFileSync(JUDGES.read.cases, 'utf8'));
  const withPic = cases.filter((c) => c.picture);
  assert.deepEqual(
    withPic.map((c) => c.kind).sort(),
    ['bad', 'control'],
    'one unstyled screen that must read BROKEN, one laid-out that must not',
  );
  const c = withPic[0];
  const got = withPicture(prompt, [c.step, 'J-y-02 #1'], c, pics);
  assert.ok(existsSync(join(pics, `${c.id}.png`)), 'the picture is copied where the reader may open it');
  assert.match(
    got.prompt,
    /\nBEGIN PICTURES .*\n.*\.png\nJ-y-02 #1: no picture \(answer picture NOT READ\)\nEND PICTURES\nAnswer with the structured reads only\.$/,
  );
  assert.ok(got.prompt.includes(`${c.step}: ${join(pics, `${c.id}.png`)}`));
  assert.deepEqual(Object.keys(got.pictures), [c.step.replace(/\s+/g, '')]);
});
