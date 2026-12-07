// node --test tooling/ci/revert-replay.test.mjs
//
// The scorer for "no break a pull request's own checks could catch reaches main": every revert on main in the 30 days
// to 5 Dec 2026 (25), replayed. A revert whose cause a pull request's own journeys run could have caught is replayed
// through this checkout's journeyTouch and pullPick with the inputs its touch job read (fixtures/revert-replay-30-days.json
// says how each was read): `catch` must run the journey that broke, and a change that stops it fails here; `open` is a
// break the rules still miss, each with its reason, and catching one fails here too until it moves to `catch`, so the
// count stays true. Every other revert is the floor: a break no pull request's own check could have caught, each with
// its class and the evidence for it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JOURNEY_TEST } from './journey-seal.mjs';
import { journeyTouch, namedInputs, namedJourneyIds, pullPick } from './journey-touch.mjs';

const F = JSON.parse(readFileSync(new URL('./fixtures/revert-replay-30-days.json', import.meta.url), 'utf8'));
const idOf = (f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1];

/** What the reverted pull request's own journeys run runs under this checkout's rules. */
const replay = (c) => {
  const journeyFiles = new Set([...F.map.journeys, ...c.added]);
  const named = namedInputs({ ids: namedJourneyIds({ title: c.title, branch: c.branch }), journeyFiles });
  const reach = { map: F.map, behind: 0, journeyFiles, subscribes: (p) => c.subscribes.includes(p), head: null, mode: 'reach' };
  const atHead = (p) => !c.removed.includes(p);
  return pullPick(c.paths, journeyTouch(c.paths, atHead, reach, named, null), { atHead, reach, named });
};
const runsBroken = (c, pick) => pick.files.some((f) => idOf(f) === c.broke[0].split(' ')[0]);

test('the replay holds every revert on main in the 30 days to 5 Dec 2026, each once, each judged', () => {
  const ids = F.reverts.map((c) => c.revert);
  assert.equal(ids.length, 25);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of F.reverts) {
    assert.ok(['catch', 'open', 'floor'].includes(c.verdict), `#${c.revert}: ${c.verdict}`);
    assert.ok(c.reverted.length && c.broke.length, `#${c.revert} names what it reverted and what broke`);
    if (c.verdict !== 'catch') assert.ok(c.why?.length > 20, `#${c.revert} says why`);
  }
});

test('catch: each reverted pull request’s own run now runs the journey that broke', () => {
  const caught = F.reverts.filter((c) => c.verdict === 'catch');
  assert.deepEqual(
    caught.map((c) => c.revert),
    [12811, 11614, 10885, 9691, 9472, 8813, 8548, 8205, 8138],
  );
  for (const c of caught) {
    const pick = replay(c);
    assert.ok(runsBroken(c, pick), `revert #${c.revert}: #${c.reverted[0]}'s run leaves out ${c.broke[0]} (${pick.files.length} files)`);
  }
});

test('open: the breaks the rules still miss, each with its reason; one caught moves to catch', () => {
  const open = F.reverts.filter((c) => c.verdict === 'open');
  assert.deepEqual(
    open.map((c) => c.revert),
    [11599],
  );
  for (const c of open) {
    const pick = replay(c);
    assert.ok(!runsBroken(c, pick), `revert #${c.revert}: #${c.reverted[0]}'s run now runs ${c.broke[0]}: move it to catch`);
  }
});

test('the floor: a break no pull request’s own check could have caught, by class, each with its evidence', () => {
  const floor = F.reverts.filter((c) => c.verdict === 'floor');
  const by = Object.groupBy(floor, (c) => c.class);
  assert.deepEqual(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.map((c) => c.revert)])), {
    'passed-on-its-head': [12191, 11771, 11202, 9543, 7183],
    flaky: [11673, 9028],
    planted: [8773, 8370, 8356, 8230, 8072, 7980, 7936],
    'retired-check': [7633],
  });
  for (const c of floor) assert.ok(c.evidence?.length > 10, `#${c.revert} names its evidence`);
  // A planted fault is a pull request that says so: the test throws on main only, by design.
  for (const c of by.planted) assert.match(c.evidence, /planted fault/);
  // Flaky steps are named, never blamed on the pull request: each names the run and the flaky item or the fix.
  for (const c of by.flaky) assert.match(c.evidence, /main run \d+.*(#\d+)/);
});
