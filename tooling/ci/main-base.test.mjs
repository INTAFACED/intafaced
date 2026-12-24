import test from 'node:test';
import assert from 'node:assert/strict';
import { firstOfDay, forgiveLate, pickBase } from './main-base.mjs';
import { baseRef, runsEverything } from './ci-affected.mjs';

const run = (id, conclusion, { day = '2026-12-08', status = 'completed', sha = `a${id}` } = {}) => ({
  id,
  head_sha: sha,
  status,
  conclusion: status === 'completed' ? conclusion : null,
  created_at: `${day}T0${Math.min(id, 9)}:00:00Z`,
});
const self = run(7, null, { status: 'in_progress' });
const all = () => true;
const pick = (runs, contains = all) => pickBase({ self, head: self.head_sha, runs: [...runs, self], contains });

test("a push to main tests what changed since main's newest green run", () => {
  const got = pick([run(1, 'success'), run(2, 'success'), run(3, 'success')]);
  assert.equal(got.sha, 'a3');
});

test("a red run after the green one leaves the base at the green one, so the red change's tests run again", () => {
  const got = pick([run(1, 'success'), run(2, 'success'), run(3, 'failure'), run(4, 'failure')]);
  assert.equal(got.sha, 'a2', 'main stays red until the tests the red changes broke pass');
});

// Catches: a red desk frame on main, which runs after the merge until the launch, making every later run test everything again.
test('a run red only in the checks that come after the merge is a base; one red anywhere else, or unread, is not', async () => {
  const desk = [
    { name: 'Tests (1/9)', conclusion: 'success' },
    { name: 'Perp desk frame (3/14)', conclusion: 'failure' },
  ];
  const tests = [...desk, { name: 'Tests (2/9)', conclusion: 'failure' }];
  const runs = [run(1, 'failure'), run(2, 'success'), run(3, 'failure'), run(4, 'failure'), run(5, 'failure')];
  const asked = [];
  const of = (jobs) => async (r) => (asked.push(r.id), jobs[r.id] ?? null);
  assert.equal(pick(await forgiveLate(runs, of({ 3: desk, 4: desk, 5: tests }), true)).sha, 'a4');
  assert.deepEqual(asked.sort(), [3, 4, 5], 'nothing older than the newest green run is asked');
  assert.equal(pick(await forgiveLate(runs, of({ 5: desk }), false)).sha, 'a2', 'from the launch a red one is red');
  assert.equal(pick(await forgiveLate(runs, of({}), true)).sha, 'a2');
});

test('a run still going, cancelled, or on a commit this one does not contain is never the base', () => {
  const got = pick(
    [
      run(1, 'success'),
      run(2, 'success'),
      run(3, 'cancelled'),
      run(4, null, { status: 'in_progress' }),
      run(5, 'success', { sha: 'side' }),
    ],
    (sha) => sha !== 'side',
  );
  assert.equal(got.sha, 'a2');
});

test("the day's first run tests everything, and a red one keeps every run full until one is green", () => {
  const firstToday = pickBase({
    self: run(3, null, { status: 'in_progress', day: '2026-12-09' }),
    head: 'a3',
    runs: [run(1, 'success'), run(2, 'success')],
    contains: all,
  });
  assert.equal(firstToday.sha, null);
  assert.match(firstToday.why, /first run on main of 2026-12-09/);
  const runs = [run(1, 'success', { day: '2026-12-07' }), run(2, 'failure'), run(3, 'failure'), run(4, 'success'), run(5, 'success')];
  assert.equal(pick(runs).sha, 'a5', 'green since the red full run: the base moves on');
  const redFull = pick([run(1, 'success', { day: '2026-12-07' }), run(2, 'failure'), run(3, 'failure')]);
  assert.equal(redFull.sha, null, 'nothing but a full run brings back what a full run found red');
  assert.match(redFull.why, /run 2, the full run of 2026-12-08, was red/);
});

test("a run cancelled before it started doesn't take the day's full run from the next one", () => {
  const runs = [run(1, 'success', { day: '2026-12-07' }), run(2, 'cancelled')];
  assert.equal(firstOfDay(self, runs), true);
  assert.equal(pick(runs).sha, null);
});

test('no green run on the line, nothing to read: everything runs', () => {
  assert.equal(pick([run(1, 'success', { day: '2026-12-07' }), run(2, 'failure'), run(3, 'failure')], (s) => s !== 'a1').sha, null);
  assert.equal(pick([run(1, 'success', { day: '2026-12-07' }), run(2, 'success')], () => false).sha, null);
});

test('ci-affected: a push to main with a base classifies its change; without one it runs everything', () => {
  const push = { GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'push' };
  assert.equal(runsEverything(push), true);
  assert.equal(runsEverything({ ...push, MAIN_BASE: 'a2' }), false);
  assert.equal(baseRef({ ...push, MAIN_BASE: 'a2' }), 'a2');
  assert.equal(baseRef({ GITHUB_BASE_REF: 'main' }), 'origin/main');
  assert.equal(baseRef({}), 'origin/main');
});
