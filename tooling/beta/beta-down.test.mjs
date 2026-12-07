// #12396: the beta out of `up` for more than 10 minutes is one bug+beta issue, closed when it is up again. On 2 Dec 2026
// the beta read `down` from 02:27 to 02:46 UTC and nothing told anyone. Driven through beta-host.mjs, which serve runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as host from './beta-host.mjs';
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

/** A beta folder and one pass of serve's down check at `now` with the status `status` (null: no status file). */
function beta() {
  const paths = host.betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-down-')));
  fs.mkdirSync(paths.root, { recursive: true });
  return (status, deps, now) => {
    if (status) fs.writeFileSync(paths.status, JSON.stringify(status));
    else fs.rmSync(paths.status, { force: true });
    assert.equal(typeof host.downTick, 'function', 'serve has a down check: beta-host.mjs downTick');
    return host.downTick(paths, { deps, now });
  };
}

test('#12396: out of up for more than 10 minutes opens one issue; up again closes it', () => {
  const pass = beta();
  const gh = fakeGh();
  assert.deepEqual(pass(down, gh, T0), []);
  assert.equal(host.DOWN_ISSUE_AFTER_MS, 10 * MIN);
  assert.deepEqual(pass({ ...down, state: 'updating' }, gh, T0 + 9 * MIN), [], 'not yet 10 minutes');
  assert.deepEqual(pass(down, gh, T0 + 11 * MIN), ['down issue: the beta is down since 2026-12-02T02:27:50.000Z: issue #900']);
  const opened = gh.calls.filter(([k]) => k === 'open');
  assert.equal(opened.length, 1);
  assert.match(opened[0][1], /^beta: not up for more than 10 minutes \(down: checkout of bbbb failed/);
  assert.ok(opened[0][2].startsWith(marker('beta-down:2026-12-02T02:27:50.000Z')));
  // The repo is public: git's stderr names the box's paths, which never reach the issue.
  const withPath = {
    ...down,
    reason: 'checkout of bbbb failed: fatal: unable to read /home/someone/.intafaced/beta/checkout/.git/objects/ab',
  };
  const other = beta();
  const gh2 = fakeGh();
  other(withPath, gh2, T0);
  other(withPath, gh2, T0 + 11 * MIN);
  const [, title2, body2] = gh2.calls.find(([k]) => k === 'open');
  assert.ok(!/home|someone/.test(title2 + body2), title2);
  assert.match(body2, /unable to read <path>/);
  // Still down: never a second issue.
  assert.deepEqual(pass(down, gh, T0 + 15 * MIN), []);
  assert.equal(gh.calls.filter(([k]) => k === 'open').length, 1);
  // Up again: closed once.
  assert.deepEqual(pass(up, gh, T0 + 19 * MIN), ['down issue: #900 closed, the beta is up again']);
  assert.deepEqual(pass(up, gh, T0 + 20 * MIN), []);
  assert.equal(gh.calls.filter(([k]) => k === 'close').length, 1);
});

test('#12396: a short dip that comes back up within 10 minutes files nothing, and the next dip counts from its own start', () => {
  const pass = beta();
  const gh = fakeGh();
  pass(down, gh, T0);
  pass(up, gh, T0 + 5 * MIN);
  pass(down, gh, T0 + 6 * MIN);
  assert.deepEqual(pass(down, gh, T0 + 12 * MIN), []);
  assert.deepEqual(gh.calls, []);
});

test('#12396: a pass that died after opening the issue adopts it by its marker', () => {
  const pass = beta();
  const gh = { ...fakeGh(), find: () => 777, open: () => assert.fail('opened a second issue') };
  pass(down, gh, T0);
  assert.deepEqual(pass(down, gh, T0 + 11 * MIN), ['down issue: the beta is down since 2026-12-02T02:27:50.000Z: issue #777']);
});

test('#12396: no status at all counts as not up; blocked and refused count too', () => {
  for (const status of [null, { state: 'blocked' }, { state: 'refused' }]) {
    const pass = beta();
    const gh = fakeGh();
    pass(status, gh, T0);
    assert.equal(pass(status, gh, T0 + 11 * MIN).length, 1, JSON.stringify(status));
    assert.equal(gh.calls.filter(([k]) => k === 'open').length, 1);
  }
});
