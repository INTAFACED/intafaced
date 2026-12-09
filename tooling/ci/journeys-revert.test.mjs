import test from 'node:test';
import assert from 'node:assert/strict';
import { revertSteps } from './journeys-revert.mjs';
// The second look's parts (intafaced #14658) through the module, so this file loads on the code before them and the
// 7 Dec replay fails there by its own assert: main's code starts nothing again.
import * as revert from './journeys-revert.mjs';

test('7 Dec 2026 replayed: main still red after its revert closed unmerged starts the revert again, bounded (intafaced #14658)', () => {
  // Red run 47783969698 on 65ef3c5f8d: J-wallet-13 #1 to #4 failed outright; find run 47787711602 named f5d9dee22d
  // (#14444) and opened #14471, armed at once. #14471 closed unmerged at 12:04 UTC (it conflicted with #14518); every
  // later main run still failed the four steps, and nothing opened another revert for 18 hours.
  const BAD = '65ef3c5f8dc4c69b25091de58c205b66c3b34f19';
  const steps = ['J-wallet-13#1', 'J-wallet-13#2', 'J-wallet-13#3', 'J-wallet-13#4'];
  const wallet13 = (status) => ({
    suites: [
      {
        title: 'J-wallet-13.pw.mjs',
        file: 'J-wallet-13.pw.mjs',
        specs: [1, 2, 3, 4].map((n) => ({ title: `J-wallet-13 #${n} x`, file: 'J-wallet-13.pw.mjs', tests: [{ status }] })),
      },
    ],
  });
  const red = wallet13('unexpected');
  // The first look stays silent on a step already red, which is why main stayed red: no new break, no revert.
  assert.deepEqual(revertSteps(red, red), []);
  const regression = new Set(['J-wallet-13']);
  // The second look: an open regression break issue and no live revert, so the four steps go again.
  assert.deepEqual(
    revert.rearmSteps?.({ now: red, regression, live: new Set() }) ?? [],
    steps,
    'still red with no live revert: the revert starts again',
  );
  const { REVERT_TRIES_MAX, conflictCount, conflictMark, giveUpNotes, rearmPlan, rearmSteps, revertPullState, withdrawable } = revert;
  // Known-good states start nothing again: a live revert names them, no regression issue, a give-up issue open, a green run.
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(steps) }), []);
  assert.deepEqual(rearmSteps({ now: red, regression: new Set(), live: new Set() }), []);
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(), stopped: regression }), []);
  assert.deepEqual(rearmSteps({ now: wallet13('expected'), regression, live: new Set() }), []);
  assert.deepEqual(rearmSteps({ now: red, fresh: steps, regression, live: new Set() }), [], "a new break is the first look's");

  // It starts on the first red's find (bad 65ef3c5f8d), whose finished run no longer covers the steps.
  const find = (status) => ({ display_title: `Main bisect ${BAD} ${steps.join(',')}`, status });
  const settle = { display_title: `Main bisect eac7c4ff5167b63baf3fab25723d4a25c13b686f ${steps.join(',')} settle`, status: 'completed' };
  assert.deepEqual(rearmPlan([settle, find('completed')], steps), { groups: [{ bad: BAD, steps }], busy: [], spent: [], unknown: [] });
  assert.deepEqual(rearmPlan([find('in_progress'), find('completed')], steps).busy, steps, 'a find still going: wait for it');
  assert.deepEqual(rearmPlan(Array(REVERT_TRIES_MAX).fill(find('completed')), steps).spent, steps, 'bounded: then it stops');
  assert.deepEqual(rearmPlan([settle], steps).unknown, steps, 'a settle run is no find');

  // #14471 as GitHub lists it now: closed unmerged, ready. It no longer stands, so open rebuilds the branch.
  const pull = (o) => ({ number: 14471, head: { ref: 'revert/auto-f5d9dee22d' }, state: 'open', draft: false, merged_at: null, ...o });
  assert.deepEqual(revertPullState([pull({ state: 'closed' })]), { ready: null, draft: null, merged: null, closed: 1 });
  assert.equal(revertPullState([pull({})]).ready?.number, 14471, 'one open and ready stands');
  assert.equal(revertPullState([pull({ state: 'closed', merged_at: '2026-12-07T12:00:00Z' })]).merged?.number, 14471);
  assert.equal(revertPullState([pull({ draft: true })]).draft?.number, 14471, 'a draft waits for the probe');
  assert.equal(revertPullState([pull({ state: 'closed', draft: true })]).closed, 0, 'a withdrawn draft is no try');
  assert.equal(revertPullState([pull({ head: { ref: 'fix/14471' } })]).ready, null, 'only a revert/auto- branch');

  // Its conflicts count toward the same bound, only the App's marks, only for this culprit.
  const SHA = 'f5d9dee22d0000000000000000000000000000aa';
  const app = (body) => ({ user: { login: 'intafaced-mac-agents[bot]' }, body });
  assert.equal(
    conflictCount([app(`x ${conflictMark(SHA)}`), app('no mark'), { user: { login: 'someone' }, body: conflictMark(SHA) }], SHA),
    1,
  );
  assert.equal(conflictCount([app(conflictMark('0'.repeat(40)))], SHA), 0);

  // The give-up: one issue a journey, naming the culprit and why.
  const notes = giveUpNotes({ steps, why: 'tried 3 times', culprit: '#14444, commit `f5d9dee22d`' });
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'Revert on main stopped: J-wallet-13');
  assert.match(notes[0].body, /#14444/);
  assert.match(notes[0].body, /tried 3 times/);

  // The draft opened right after the find: only an open draft revert is withdrawn.
  assert.equal(withdrawable(pull({ draft: true })), true);
  assert.equal(withdrawable(pull({})), false, 'a ready revert is never withdrawn');
  assert.equal(withdrawable(pull({ draft: true, state: 'closed' })), false);
  assert.equal(withdrawable(pull({ draft: true, head: { ref: 'fix/1' } })), false);
});
