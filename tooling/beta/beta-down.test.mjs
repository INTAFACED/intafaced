// #12396: the beta out of `up` for more than 10 minutes is one bug+beta issue, closed when it is up again. On 2 Dec 2026
// the beta read `down` from 02:27 to 02:46 UTC and nothing told anyone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DOWN_ISSUE_AFTER_MS, downIssuePath, downPass, planDown } from './beta-down.mjs';
import { marker } from './beta-reports.mjs';

const T0 = Date.parse('2026-12-02T02:27:50Z');
const MIN = 60_000;
const down = {
  state: 'down',
  sha: 'a'.repeat(40),
  reason: 'checkout of bbbb failed: error: unable to read tree',
  at: '2026-12-02T02:27:50Z',
};
const up = { state: 'up', sha: 'a'.repeat(40), at: '2026-12-02T02:46:00Z' };

function fakeGh() {
  const calls = [];
  let next = 900;
  return {
    calls,
    find: (key) => (calls.push(['find', key]), null),
    open: (a) => (calls.push(['open', a.title, a.body]), next++),
    comment: (a) => calls.push(['comment', a.issue, a.body]),
    close: (a) => calls.push(['close', a.issue, a.body]),
  };
}

test('#12396: out of up for more than 10 minutes opens one issue; up again closes it', () => {
  assert.equal(DOWN_ISSUE_AFTER_MS, 10 * MIN);
  const file = downIssuePath(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-down-')));
  const gh = fakeGh();
  assert.deepEqual(downPass({ status: down, file, deps: gh, now: T0 }), []);
  assert.deepEqual(downPass({ status: { ...down, state: 'updating' }, file, deps: gh, now: T0 + 9 * MIN }), [], 'not yet 10 minutes');
  assert.deepEqual(downPass({ status: down, file, deps: gh, now: T0 + 11 * MIN }), [
    'down issue: the beta is down since 2026-12-02T02:27:50.000Z: issue #900',
  ]);
  const opened = gh.calls.filter(([k]) => k === 'open');
  assert.equal(opened.length, 1);
  assert.match(opened[0][1], /^beta: not up for more than 10 minutes \(down: checkout of bbbb failed/);
  assert.ok(opened[0][2].startsWith(marker('beta-down:2026-12-02T02:27:50.000Z')));
  // Still down: never a second issue.
  assert.deepEqual(downPass({ status: down, file, deps: gh, now: T0 + 15 * MIN }), []);
  assert.equal(gh.calls.filter(([k]) => k === 'open').length, 1);
  // Up again: closed once.
  assert.deepEqual(downPass({ status: up, file, deps: gh, now: T0 + 19 * MIN }), ['down issue: #900 closed, the beta is up again']);
  assert.deepEqual(downPass({ status: up, file, deps: gh, now: T0 + 20 * MIN }), []);
  assert.equal(gh.calls.filter(([k]) => k === 'close').length, 1);
  assert.equal(fs.existsSync(file), false);
});

test('#12396: a short dip that comes back up within 10 minutes files nothing, and the next dip counts from its own start', () => {
  const file = downIssuePath(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-down-')));
  const gh = fakeGh();
  downPass({ status: down, file, deps: gh, now: T0 });
  downPass({ status: up, file, deps: gh, now: T0 + 5 * MIN });
  downPass({ status: down, file, deps: gh, now: T0 + 6 * MIN });
  assert.deepEqual(downPass({ status: down, file, deps: gh, now: T0 + 12 * MIN }), []);
  assert.deepEqual(gh.calls, []);
});

test('#12396: a pass that died after opening the issue adopts it by its marker', () => {
  const file = downIssuePath(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-down-')));
  const gh = { ...fakeGh(), find: () => 777, open: () => assert.fail('opened a second issue') };
  downPass({ status: down, file, deps: gh, now: T0 });
  assert.deepEqual(downPass({ status: down, file, deps: gh, now: T0 + 11 * MIN }), [
    'down issue: the beta is down since 2026-12-02T02:27:50.000Z: issue #777',
  ]);
});

test('#12396: no status at all counts as not up; blocked and refused count too', () => {
  for (const status of [null, { state: 'blocked' }, { state: 'refused' }]) {
    const { actions } = planDown({ status, filed: { since: T0 }, now: T0 + 11 * MIN });
    assert.equal(actions.length, 1, JSON.stringify(status));
    assert.equal(actions[0].kind, 'open');
  }
});
