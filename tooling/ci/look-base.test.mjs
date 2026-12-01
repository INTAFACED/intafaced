import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickBase, report } from './look-base.mjs';

const builds = (good) => (c) => good.includes(c);

test("main's tip builds: it is the base, nothing walked, nothing printed as a notice", () => {
  const tried = [];
  const r = pickBase({ candidates: ['tip', 'a', 'b'], build: (c) => (tried.push(c), true) });
  assert.deepEqual(r, { ok: true, base: 'tip', skipped: [] });
  assert.deepEqual(tried, ['tip']);
  assert.equal(report(r).level, null);
});

test("main's tip does not build: the newest commit before it that builds is the base, with a notice naming both", () => {
  const r = pickBase({ candidates: ['tip', 'a', 'b', 'c'], build: builds(['b', 'c']) });
  assert.deepEqual(r, { ok: true, base: 'b', skipped: ['tip', 'a'] });
  const { level, text } = report(r);
  assert.equal(level, 'notice');
  assert.match(text, /tip, a failed/);
  assert.match(text, /compared with b/);
});

test('planted fault: no commit within the tries builds, so the base fails and the gate has nothing to excuse', () => {
  const r = pickBase({ candidates: ['tip', 'a', 'b'], build: builds([]) });
  assert.equal(r.ok, false);
  assert.deepEqual(r.tried, ['tip', 'a', 'b']);
  assert.equal(report(r).level, 'error');
});

test('a base named by hand is built as named and never walked back', () => {
  const tried = [];
  const r = pickBase({ candidates: ['named', 'a'], build: (c) => (tried.push(c), c === 'a'), named: true });
  assert.equal(r.ok, false);
  assert.deepEqual(tried, ['named']);
  assert.match(r.reason, /named base named does not build/);
});

test('only a true build counts: a build that throws away its answer is a failure, and no candidates is a failure', () => {
  assert.equal(pickBase({ candidates: ['tip'], build: () => 'yes' }).ok, false);
  assert.equal(pickBase({ candidates: [], build: () => true }).ok, false);
});
