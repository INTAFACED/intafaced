import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickBase, report } from './look-base.mjs';

const main = (n) => Array.from({ length: n }, (_, i) => `c${i}`);
/** A main whose newest `broken` commits do not build. */
const brokenFor = (broken) => (c) => Number(c.slice(1)) >= broken;
const counting = (build) => {
  const seen = [];
  return { seen, build: (c) => (seen.push(c), build(c)) };
};

test("main's tip builds: it is the base, nothing else built, no notice", () => {
  const b = counting(() => true);
  const r = pickBase({ candidates: main(64), build: b.build });
  assert.equal(r.ok, true);
  assert.equal(r.base, 'c0');
  assert.deepEqual(b.seen, ['c0']);
  assert.equal(report(r).level, null);
});

test("main's tip does not build: the base is exactly the newest commit that builds, at every depth", () => {
  for (let broken = 1; broken < 64; broken++) {
    const b = counting(brokenFor(broken));
    const r = pickBase({ candidates: main(64), build: b.build });
    assert.equal(r.ok, true, `broken ${broken}`);
    assert.equal(r.base, `c${broken}`, `broken ${broken}`);
    assert.equal(r.back, broken);
    assert.ok(b.seen.length <= 14, `broken ${broken}: ${b.seen.length} builds`);
    assert.equal(b.seen.at(-1), r.base, `broken ${broken}: the checkout ends on the base it returns`);
  }
});

test('the notice names the commits that failed and the base used', () => {
  const r = pickBase({ candidates: main(64), build: brokenFor(9) });
  const { level, text } = report(r);
  assert.equal(level, 'notice');
  assert.match(text, /failed: c0, /);
  assert.doesNotMatch(text, /failed: [^)]*c9[,)]/);
  assert.match(text, /compared with c9, 9 commits back/);
});

test('every base it returns is one it saw build, even on a main that broke, built, and broke again', () => {
  const good = new Set(['c5', 'c6']);
  const b = counting((c) => good.has(c));
  const r = pickBase({ candidates: main(64), build: b.build });
  if (r.ok) {
    assert.ok(good.has(r.base));
    assert.ok(b.seen.includes(r.base));
  }
});

test('planted fault: no commit within reach builds, so the base fails and the gate has nothing to compare with', () => {
  const r = pickBase({ candidates: main(64), build: () => false });
  assert.equal(r.ok, false);
  assert.equal(r.tried.at(-1), 'c63');
  assert.equal(report(r).level, 'error');
});

test('a base named by hand is built as named and never searched', () => {
  const b = counting((c) => c !== 'named');
  const r = pickBase({ candidates: ['named', 'a', 'b'], build: b.build, named: true });
  assert.equal(r.ok, false);
  assert.deepEqual(b.seen, ['named']);
  assert.match(r.reason, /named base named does not build/);
});

test('only a true build counts, and no candidates is a failure', () => {
  assert.equal(pickBase({ candidates: ['tip'], build: () => 'yes' }).ok, false);
  assert.equal(pickBase({ candidates: [], build: () => true }).ok, false);
});

test('planted fault: a base that built once and then fails is no base', () => {
  let n = 0;
  const r = pickBase({ candidates: main(64), build: (c) => (c === 'c9' ? ++n === 1 : brokenFor(9)(c)) });
  assert.equal(r.ok, false);
  assert.match(r.reason, /c9 built once and then failed/);
});
