import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { planRefused, refusedIssuePath, refusedPass } from './beta-refused.mjs';
import { ghDeps, marker } from './beta-reports.mjs';

const GOOD = '51b9326f68f8cd98e7092aa864f420022a30e24f';
const BAD1 = 'f48cf29fe7000000000000000000000000000000';
const BAD2 = '7d64cbc974b33ba15cd235f6969bd648a96155d0';
const LATER = '0123456789abcdef0123456789abcdef01234567';
const FINDING =
  'FAIL test-wallet-provider (pid 3922204): TEST_WALLET_PROVIDER_RPC_URLS names https://sepolia-rollup.arbitrum.io, off this machine';
const refusedRound = (sha) => ({
  state: 'up',
  sha: GOOD,
  at: '2026-11-29T12:49:37.550Z',
  refused: { sha, reason: 'the TEST funds check failed, so the stack was stopped', at: '2026-11-29T12:46:44.006Z', findings: [FINDING] },
});
const goodRound = (sha) => ({ state: 'up', sha, at: '2026-11-29T14:00:00.000Z' });

/** A fake gh that records each call and numbers new issues from 900. */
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

test('#11417: a refused round opens one bug+beta issue, a later refused main comments on it once, and a good round on a later main closes it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-refused-'));
  const file = refusedIssuePath(dir);
  const gh = fakeGh();

  // The first refused round opens the issue, naming the refused main, the reason and the check's finding.
  assert.deepEqual(refusedPass({ status: refusedRound(BAD1), file, deps: gh }), [
    'refused issue: main f48cf29fe refused, stuck on 51b9326f6: issue #900',
  ]);
  const opened = gh.calls.filter(([k]) => k === 'open');
  assert.equal(opened.length, 1);
  assert.match(
    opened[0][1],
    /^beta: main f48cf29fe refused \(the TEST funds check failed, so the stack was stopped\); the beta stays on 51b9326f6$/,
  );
  assert.ok(opened[0][2].startsWith(marker(`main-refused:${GOOD}`)));
  assert.ok(opened[0][2].includes(FINDING));

  // The same refusal read again (the next round, nothing moved) does nothing.
  assert.deepEqual(refusedPass({ status: refusedRound(BAD1), file, deps: gh }), []);
  // A later main refused while still stuck on the same commit: one comment on the same issue, never a second issue.
  assert.deepEqual(refusedPass({ status: refusedRound(BAD2), file, deps: gh }), [
    'refused issue: main 7d64cbc97 refused too, commented on #900',
  ]);
  assert.deepEqual(refusedPass({ status: refusedRound(BAD2), file, deps: gh }), []);
  assert.equal(gh.calls.filter(([k]) => k === 'open').length, 1);
  assert.deepEqual(
    gh.calls.filter(([k]) => k === 'comment').map(([, n, body]) => [n, body.includes('main 7d64cbc97')]),
    [[900, true]],
  );

  // Main moved past the refused commit but no move was due yet: still on the stuck commit, so the issue stays open.
  assert.deepEqual(refusedPass({ status: goodRound(GOOD), file, deps: gh }), []);
  // Up on a later main with nothing refused: closed once, and the record is gone.
  assert.deepEqual(refusedPass({ status: goodRound(LATER), file, deps: gh }), ['refused issue: #900 closed, the beta is no longer stuck']);
  assert.deepEqual(
    gh.calls.filter(([k]) => k === 'close').map(([, n]) => n),
    [900],
  );
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(refusedPass({ status: goodRound(LATER), file, deps: gh }), []);
  assert.equal(gh.calls.filter(([k]) => k === 'close').length, 1);

  // A new streak, stuck on the later commit, is its own issue.
  assert.deepEqual(refusedPass({ status: { ...refusedRound(BAD2), sha: LATER }, file, deps: gh }), [
    'refused issue: main 7d64cbc97 refused, stuck on 012345678: issue #901',
  ]);
});

test('#11417: a pass that died after opening the issue adopts it by its marker instead of opening a second', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-refused-'));
  const gh = { ...fakeGh(), find: (key) => (key === `main-refused:${GOOD}` ? 777 : null) };
  gh.open = () => assert.fail('opened a second issue');
  assert.deepEqual(refusedPass({ status: refusedRound(BAD1), file: refusedIssuePath(dir), deps: gh }), [
    'refused issue: main f48cf29fe refused, stuck on 51b9326f6: issue #777',
  ]);
});

test('#11417: nothing refused and nothing filed does nothing; a refusal with no served commit opens nothing', () => {
  assert.deepEqual(planRefused({ status: goodRound(GOOD), filed: null }), []);
  assert.deepEqual(planRefused({ status: { state: 'down', refused: refusedRound(BAD1).refused }, filed: null }), []);
  assert.deepEqual(planRefused({ status: null, filed: null }), []);
});

test('#11417: the gh close comments with the reason, then closes the issue on this repo', () => {
  const calls = [];
  const deps = ghDeps((args, input) => (calls.push([args, input]), { status: 0, stdout: '' }));
  deps.close({ issue: 900, body: 'up on a later main' });
  assert.deepEqual(calls, [
    [['issue', 'comment', '900', '-R', 'INTAFACED/intafaced', '--body-file', '-'], 'up on a later main'],
    [['issue', 'close', '900', '-R', 'INTAFACED/intafaced'], undefined],
  ]);
});
