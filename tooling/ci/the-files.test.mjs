import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { parse } from 'yaml';

/** What every step called "The files" runs, in the two workflows that take the whole repository on many machines. */
const scripts = ['ci.yml', 'real-app-journeys.yml'].flatMap((file) =>
  Object.values(parse(fs.readFileSync(`.github/workflows/${file}`, 'utf8')).jobs).flatMap((job) =>
    (job.steps ?? []).filter((step) => step.name === 'The files').map((step) => step.run),
  ),
);

const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'the-files-')));
after(() => fs.rmSync(box, { recursive: true, force: true }));

const realGit = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
const git = (...args) => {
  const r = spawnSync(realGit, ['-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

const hub = path.join(box, 'hub/org/app');
git('init', '--quiet', '--initial-branch=main', hub);
git('-C', hub, 'config', 'uploadpack.allowFilter', 'true');
git('-C', hub, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
for (const n of [1, 2, 3, 4, 5]) {
  fs.writeFileSync(path.join(hub, 'file.txt'), `${n}\n`);
  git('-C', hub, 'add', '.');
  git('-C', hub, 'commit', '--quiet', '-m', `commit ${n}`);
}
const tip = git('-C', hub, 'rev-parse', 'HEAD');

// `git fetch` as a machine meets it: the first SLOW connections stand still, and BROKEN ones end with nothing.
fs.mkdirSync(path.join(box, 'bin'));
fs.writeFileSync(
  path.join(box, 'bin/git'),
  `#!/usr/bin/env bash
if [ "$1" = fetch ]; then
  n=$(basename "$PWD")
  if [ "$n" -le "\${SLOW:-0}" ]; then exec sleep 60; fi
  if [ "$n" -le "\${BROKEN:-0}" ]; then exit 128; fi
fi
exec ${realGit} "$@"
`,
  { mode: 0o755 },
);

let machines = 0;
function machine(env = {}) {
  const home = path.join(box, `machine-${(machines += 1)}`);
  const work = path.join(home, 'work');
  fs.mkdirSync(work, { recursive: true });
  const run = spawnSync('bash', ['-e', '-c', scripts[0]], {
    cwd: work,
    encoding: 'utf8',
    timeout: 50_000,
    env: {
      ...process.env,
      PATH: `${path.join(box, 'bin')}:${process.env.PATH}`,
      RUNNER_TEMP: path.join(home, 'temp'),
      GITHUB_SERVER_URL: `file://${path.join(box, 'hub')}`,
      GITHUB_REPOSITORY: 'org/app',
      GITHUB_SHA: tip,
      TOKEN: 'not-a-token',
      PATIENCE: '2',
      ...env,
    },
  });
  return { ...run, work, git: (...args) => git('-C', work, ...args) };
}

test('every job takes its files with the same step', () => {
  assert.ok(scripts.length > 12, `${scripts.length} steps`);
  assert.equal(new Set(scripts).size, 1);
});

test('the files of this commit are there, two commits deep, with main, and nothing of the token stays', () => {
  const m = machine();
  assert.equal(m.status, 0, m.stderr);
  assert.equal(fs.readFileSync(path.join(m.work, 'file.txt'), 'utf8'), '5\n');
  assert.equal(m.git('rev-parse', 'HEAD'), tip);
  assert.equal(m.git('rev-parse', 'refs/remotes/origin/main'), tip);
  assert.equal(m.git('rev-list', '--count', 'HEAD'), '2');
  assert.equal(m.git('status', '--porcelain'), '');
  assert.doesNotMatch(fs.readFileSync(path.join(m.work, '.git/config'), 'utf8'), /extraheader|basic/i);
});

test('an older commit, main’s last commits and the whole history come when a job asks for them', () => {
  const older = machine({ SHA: git('-C', hub, 'rev-parse', 'HEAD~2') });
  assert.equal(fs.readFileSync(path.join(older.work, 'file.txt'), 'utf8'), '3\n');
  assert.equal(machine({ HISTORY: '4' }).git('rev-list', '--count', 'HEAD'), '4');
  const all = machine({ HISTORY: 'all' });
  assert.equal(all.git('rev-list', '--count', 'HEAD'), '5');
  assert.equal(all.git('rev-parse', '--is-shallow-repository'), 'false');
});

test('three connections that stand still cost a moment, not the job', () => {
  const m = machine({ SLOW: '3' });
  assert.equal(m.status, 0, m.stderr);
  // On a busy machine the fourth can take longer than its two seconds as well.
  assert.ok(m.stdout.match(/asking once more/g).length >= 3, m.stdout);
  assert.equal(m.git('rev-parse', 'HEAD'), tip);
  assert.equal(m.git('status', '--porcelain'), '');
});

test('when no connection brings the files, the step is red', () => {
  const m = machine({ BROKEN: '8' });
  assert.equal(m.status, 1);
  assert.match(m.stdout, /::error title=The files::/);
  assert.equal(fs.existsSync(path.join(m.work, '.git')), false);
});
