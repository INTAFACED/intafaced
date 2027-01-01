import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';

const TRIP = resolve('tooling/ci/trip.py');
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A repository with one commit, the difference a builder has on top of it, and a fresh copy to take the trip to. */
function trip(words, change = {}) {
  const dir = (name) => (made.push(mkdtempSync(join(tmpdir(), name))), made.at(-1));
  const [here, there, temp] = [dir('trip-here-'), dir('trip-there-'), dir('trip-temp-')];
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', ...a], { cwd });
  git(here, 'init', '--quiet');
  writeFileSync(join(here, 'a.txt'), 'of main\n');
  git(here, 'add', '-A');
  git(here, 'commit', '--quiet', '-m', 'main');
  const base = `${git(here, 'rev-parse', 'HEAD')}`.trim();
  git(there, 'clone', '--quiet', here, '.');
  writeFileSync(join(here, 'a.txt'), 'of the builder\n');
  writeFileSync(join(here, 'new.bin'), Buffer.from([0, 1, 2, 255]));
  git(here, 'add', '-A');
  const tree = `${git(here, 'write-tree')}`.trim();
  const patch = execFileSync(
    'python3',
    ['-Ic', 'import sys,lzma,base64;print(base64.b64encode(lzma.compress(sys.stdin.buffer.read())).decode(),end="")'],
    {
      input: git(here, 'diff', '--cached', '--binary', '--full-index', base),
    },
  ).toString();
  writeFileSync(join(temp, 'trip.json'), JSON.stringify({ id: 'x', base, tree, folder: '.', words, env: {}, patch, ...change }));
  const step = (name) =>
    spawnSync('python3', ['-I', TRIP, name, temp], {
      cwd: there,
      env: { ...process.env, CI: 'true', GITHUB_ACTIONS: 'true' },
      encoding: 'utf8',
    });
  return { step, answer: () => JSON.parse(readFileSync(join(temp, 'answer.json'), 'utf8')) };
}
const text = (answer, pipe) => Buffer.concat(answer.said.filter(([n]) => n === pipe).map(([, b]) => Buffer.from(b, 'base64'))).toString();

test('a command runs on the very files of the builder, and its words and exit code come home', () => {
  const t = trip(['sh', '-c', 'cat a.txt; wc -c < new.bin; echo "CI=$CI" >&2; exit 3']);
  assert.equal(t.step('files').status, 0);
  assert.equal(t.step('run').status, 0);
  const answer = t.answer();
  assert.deepEqual([answer.code, answer.same, answer.whole], [3, true, true]);
  assert.match(text(answer, 1), /^of the builder\n\s*4\n$/);
  assert.equal(text(answer, 2), 'CI=\n');
});

test('nothing runs on other files than the builder has', () => {
  const t = trip(['true'], { tree: '4b825dc642cb6eb9a060e54bf8d69288fbee4904' });
  const r = t.step('files');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /aren't the builder's files/);
});

test('a command that changes files says so', () => {
  const t = trip(['sh', '-c', 'echo more >> a.txt']);
  t.step('files');
  t.step('run');
  assert.equal(t.answer().same, false);
});

// A cache entry saved on main is restored by every pull request and by the merge checks.
test('code that nobody reviewed never runs on main', () => {
  const workflow = readFileSync('.github/workflows/trip.yml', 'utf8');
  assert.match(workflow, /^ {2}trip:\n(?: {4}.*\n)*? {4}if: github\.ref == 'refs\/heads\/trips'\n/m);
  assert.equal(workflow.match(/^ {4}runs-on:/gm).length, 1);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/m);
});
