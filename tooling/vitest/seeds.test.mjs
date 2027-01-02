import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { changedSinceMain, storySeeds } from './seeds.mjs';

const stories = { count: 3, failed: [7, 2], about: ['desk'], from: undefined };

// Catches: somebody's change that turns red by a story about something else, and a change to the thing itself that plays only old ones.
test('new stories where their code changed, or where nobody can say, and the same ones everywhere else', () => {
  assert.deepEqual(
    storySeeds(stories, () => false),
    [7, 2, 1, 3],
  );
  for (const says of [true, null]) {
    const [one, two] = [storySeeds(stories, () => says), storySeeds(stories, () => says)];
    assert.deepEqual([one.slice(0, 2), one.length, new Set(one).size], [[7, 2], 5, 5]);
    assert.notDeepEqual(one, two);
  }
  assert.deepEqual(
    storySeeds({ ...stories, from: '41' }, () => false),
    [41, 42, 43],
  );
});

// Catches a replay silently testing no stories or the same invalid seed over and over.
test('one batch plays the same stories as separate replays and rejects invalid input', () => {
  const replay = (from, count) => storySeeds({ ...stories, from, count }, () => assert.fail('explicit seeds do not need Git'));
  const singles = Array.from({ length: 8 }, (_, i) => replay(String(100 + i), 1)[0]);
  assert.deepEqual(replay('100', 8), singles);
  assert.deepEqual(replay('0', 2), [0, 1]);
  assert.deepEqual(replay('79999010000', 2), [79999010000, 79999010001]);
  for (const from of ['100..107', '1,2', ' ', 'NaN', 'Infinity', '3.5', '9007199254740992']) assert.throws(() => replay(from, 1), /SEED/);
  assert.throws(() => replay(String(Number.MAX_SAFE_INTEGER), 2), /SEED/);
  for (const count of [0, -1, 0.5, NaN, Infinity]) {
    assert.throws(() => replay('1', count), /count/);
    assert.throws(() => storySeeds({ ...stories, count }, () => false), /count/);
  }
});

// Catches: a change that isn't seen because it isn't committed yet, or stands in another commit than the last one.
test('sees a change beside main, and says when it cannot', () => {
  const root = mkdtempSync(join(tmpdir(), 'seeds-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', ...args], { cwd: root, stdio: 'pipe' });
  const write = (file, text) => writeFileSync(join(root, file), text);
  try {
    git('init', '-q');
    mkdirSync(join(root, 'desk'));
    write('desk/a', '1');
    git('add', '.');
    git('commit', '-qm', 'main');
    assert.equal(changedSinceMain(['desk'], { root, ci: true }), null);
    assert.equal(changedSinceMain(['desk'], { root, ci: false }), null);
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    write('other', '1');
    git('add', '.');
    git('commit', '-qm', 'something else');
    for (const ci of [true, false]) assert.equal(changedSinceMain(['desk'], { root, ci }), false);
    write('desk/a', '2');
    assert.equal(changedSinceMain(['desk'], { root, ci: false }), true);
    git('commit', '-qam', 'the desk');
    assert.equal(changedSinceMain(['desk'], { root, ci: true }), true);
    write('other', '2');
    git('commit', '-qam', 'something else again');
    assert.equal(changedSinceMain(['desk'], { root, ci: false }), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
