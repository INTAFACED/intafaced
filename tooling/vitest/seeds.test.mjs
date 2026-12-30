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
